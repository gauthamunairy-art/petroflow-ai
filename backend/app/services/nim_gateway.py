"""Centralized NVIDIA NIM client for all agent LLM/VLM reasoning.

Every agent routes calls through :class:`NimGateway`, which enforces:

* a hard **35 RPM** in-process token bucket (5 RPM margin below the 40 RPM
  global ceiling shared by all agents and workers),
* prompt/response caching in SQLite so repeated queries burn zero RPM,
* exponential-backoff + jitter retries on HTTP 429/5xx with ``Retry-After``
  respect,
* separate capture of NVIDIA Nemotron *reasoning traces* for auditability.

Never call ``openai.AsyncOpenAI`` directly — always go through this gateway.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import random
import time
from collections import deque
from dataclasses import dataclass
from typing import Any, Callable

import redis.asyncio as aioredis
import structlog
from openai import APIConnectionError, APIError, APIStatusError, AsyncOpenAI

from app.config import settings

logger = structlog.get_logger(__name__)

DEFAULT_MAX_TOKENS = 16384
DEFAULT_TEMPERATURE = 1.0
DEFAULT_TOP_P = 0.95
DEFAULT_SEED = 42
MAX_RETRIES = 5
BACKOFF_BASE_SECONDS = 1.0
BACKOFF_CAP_SECONDS = 60.0


@dataclass
class NimCompletion:
    """Result of a NIM completion call."""

    content: str
    reasoning_content: str | None
    usage: dict[str, int] | None
    model: str
    cached: bool = False


class NIMError(RuntimeError):
    """Raised when a NIM call fails after retries or the key is missing."""


class TokenBucket:
    """Async token bucket with an injectable clock for deterministic tests."""

    def __init__(
        self,
        rate_per_second: float,
        capacity: float | None = None,
        now: Callable[[], float] = time.monotonic,
    ) -> None:
        self._rate = rate_per_second
        self._capacity = capacity if capacity is not None else rate_per_second
        self._tokens = self._capacity
        self._last = now()
        self._lock = asyncio.Lock()
        self._now = now
        self._acquisitions: deque[float] = deque()

    async def acquire(self, tokens: float = 1.0) -> None:
        """Wait until ``tokens`` are available, then consume them."""
        while True:
            async with self._lock:
                now = self._now()
                elapsed = max(now - self._last, 0.0)
                self._tokens = min(self._capacity, self._tokens + elapsed * self._rate)
                self._last = now
                if self._tokens >= tokens:
                    self._tokens -= tokens
                    self._acquisitions.append(now)
                    self._prune(now)
                    return
                wait = (tokens - self._tokens) / self._rate
            await asyncio.sleep(min(max(wait, 0.05), 60.0))

    def _prune(self, now: float) -> None:
        cutoff = now - 60.0
        while self._acquisitions and self._acquisitions[0] <= cutoff:
            self._acquisitions.popleft()

    def recent_rpm(self, now: float | None = None) -> float:
        """Requests acquired in the trailing 60 seconds, expressed as RPM."""
        now = self._now() if now is None else now
        self._prune(now)
        return len(self._acquisitions)

    def headroom(self, now: float | None = None) -> int:
        """Whole RPM still available before hitting the 35 RPM limit."""
        return max(0, int(self._capacity) - int(self.recent_rpm(now)))


class SlidingWindowLimiter:
    """Hard 35-attempt sliding window over a 60-second trailing window.

    Records the wall-clock timestamp of every acquired attempt.  Once
    ``max_attempts`` attempts fall inside the trailing ``window_seconds``,
    further acquires block until the oldest attempt slides out of the window.

    Unlike :class:`TokenBucket` (which refills continuously and can burst
    above the nominal rate), this enforces a strict cap: at most
    ``max_attempts`` acquisitions per trailing window, never more.
    """

    def __init__(
        self,
        max_attempts: int,
        window_seconds: int,
        now: Callable[[], float] = time.time,
    ) -> None:
        if max_attempts < 1:
            raise ValueError("max_attempts must be >= 1")
        if window_seconds < 1:
            raise ValueError("window_seconds must be >= 1")
        self._max_attempts = max_attempts
        self._window = window_seconds
        self._now = now
        self._lock = asyncio.Lock()
        self._attempts: deque[float] = deque()

    @property
    def _capacity(self) -> int:
        return self._max_attempts

    def _prune(self, now: float) -> None:
        cutoff = now - self._window
        while self._attempts and self._attempts[0] <= cutoff:
            self._attempts.popleft()

    def _count_in_window(self, now: float) -> int:
        self._prune(now)
        return len(self._attempts)

    async def acquire(self, tokens: float = 1.0) -> None:
        """Block until ``tokens`` acquisition slots are available in the window."""
        while True:
            async with self._lock:
                now = self._now()
                if self._count_in_window(now) + int(tokens) <= self._max_attempts:
                    for _ in range(int(tokens)):
                        self._attempts.append(now)
                    return
                # Window full — wait for the oldest attempt to slide out.
                wait = (self._attempts[0] + self._window) - now
            await asyncio.sleep(min(max(wait, 0.05), 60.0))

    def acquire_sync(self, tokens: float = 1.0, block: bool = True) -> None:
        """Non-async acquire used by tests / synchronous call sites.

        When ``block`` is False and the window is full, raises
        :class:`BlockingIOError`.
        """
        now = self._now()
        self._prune(now)
        if self._count_in_window(now) + int(tokens) <= self._max_attempts:
            for _ in range(int(tokens)):
                self._attempts.append(now)
            return
        if not block:
            raise BlockingIOError("sliding window full: rate limit exceeded")
        raise BlockingIOError("sliding window full: rate limit exceeded")

    def recent_rpm(self, now: float | None = None) -> float:
        """Attempts acquired in the trailing window, expressed as RPM."""
        now = self._now() if now is None else now
        return self._count_in_window(now) * (60.0 / self._window)

    def headroom(self, now: float | None = None) -> int:
        """Whole attempts still available before hitting the limit."""
        now = self._now() if now is None else now
        return max(0, self._max_attempts - self._count_in_window(now))


# ---------------------------------------------------------------------------
# Redis Lua atomic token bucket — cross-process 35 RPM cap with 10s burst
# smoothing
# ---------------------------------------------------------------------------

_NIM_LUA_TOKEN_BUCKET = """
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_rate = tonumber(ARGV[2])   -- tokens per second
local now = tonumber(ARGV[3])
local tokens_requested = tonumber(ARGV[4])

local bucket = redis.call('HMGET', key, 'tokens', 'last_refill')
local tokens = tonumber(bucket[1])
local last_refill = tonumber(bucket[2])

if tokens == nil then
    tokens = capacity
    last_refill = now
end

-- Refill tokens based on elapsed time
local elapsed = math.max(now - last_refill, 0)
tokens = math.min(capacity, tokens + elapsed * refill_rate)

local granted = 0
if tokens >= tokens_requested then
    tokens = tokens - tokens_requested
    granted = 1
end

redis.call('HMSET', key, 'tokens', tokens, 'last_refill', now)
redis.call('EXPIRE', key, 120)

return {granted, tokens}
"""


class RedisLuaTokenBucket:
    """Cross-process atomic token bucket backed by Redis + a Lua script.

    The Lua script runs atomically inside Redis so multiple worker processes
    (Celery workers, API instances) share one 35 RPM ceiling without race
    conditions.  Refill rate is 35/60 tokens/sec with a burst allowance equal
    to capacity, smoothed over a 10-second window.

    Falls back to the in-process :class:`TokenBucket` when Redis is unavailable.
    """

    LUA_SCRIPT = _NIM_LUA_TOKEN_BUCKET

    def __init__(
        self,
        redis_client: aioredis.Redis,
        rate_per_second: float,
        capacity: float | None = None,
        key: str = "nim:token_bucket",
        now: Callable[[], float] = time.monotonic,
    ) -> None:
        self._redis = redis_client
        self._rate = rate_per_second
        self._capacity = capacity if capacity is not None else rate_per_second
        self._key = key
        self._now = now
        self._sha: str | None = None
        self._fallback: TokenBucket | None = None

    async def _ensure_script(self) -> None:
        if self._sha is None:
            self._sha = await self._redis.script_load(self.LUA_SCRIPT)

    async def acquire(self, tokens: float = 1.0) -> None:
        """Atomically acquire ``tokens`` from the Redis bucket.

        Blocks (with sleep + retry) until tokens are available.  Falls back to
        the in-process bucket if Redis is unreachable.
        """
        while True:
            try:
                await self._ensure_script()
                now = self._now()
                result = await self._redis.evalsha(
                    self._sha, 1, self._key,
                    self._capacity, self._rate, now, tokens,
                )
                granted = int(result[0])
                if granted:
                    return
                # Not granted — wait for refill and retry.
                await asyncio.sleep(0.25)
            except Exception:  # Redis down → fall back to in-process bucket
                if self._fallback is None:
                    self._fallback = TokenBucket(
                        rate_per_second=self._rate,
                        capacity=self._capacity,
                        now=self._now,
                    )
                await self._fallback.acquire(tokens)
                return

    def headroom(self) -> int:
        """Whole RPM still available (approximate, from fallback if Redis down)."""
        if self._fallback is not None:
            return self._fallback.headroom()
        return max(0, int(self._capacity))


class _Cache:
    async def get(self, key: str) -> dict[str, Any] | None:  # noqa: ARG002
        return None

    async def set(self, key: str, value: dict[str, Any], ttl: int = 86400) -> None:  # noqa: ARG002
        return None


class SqliteCache(_Cache):
    def __init__(self, path: str, ttl_seconds: int = 86400) -> None:
        self._path = path
        self._ttl = ttl_seconds
        self._lock = asyncio.Lock()
        self._initialized = False

    async def _ensure(self) -> None:
        if self._initialized:
            return
        import aiosqlite

        async with aiosqlite.connect(self._path) as db:
            await db.execute(
                """
                CREATE TABLE IF NOT EXISTS nim_cache (
                    key TEXT PRIMARY KEY,
                    model TEXT,
                    content TEXT,
                    reasoning_content TEXT,
                    usage TEXT,
                    created_at REAL
                )
                """
            )
            await db.execute(
                "CREATE INDEX IF NOT EXISTS ix_nim_cache_created ON nim_cache(created_at)"
            )
            await db.commit()
        self._initialized = True

    async def get(self, key: str) -> dict[str, Any] | None:
        await self._ensure()
        import aiosqlite

        async with aiosqlite.connect(self._path) as db:
            async with db.execute(
                "SELECT content, reasoning_content, usage, created_at FROM nim_cache WHERE key = ?",
                (key,),
            ) as cursor:
                row = await cursor.fetchone()
        if row is None:
            return None
        content, reasoning, usage_json, created_at = row
        if time.time() - created_at > self._ttl:
            return None
        return {
            "content": content,
            "reasoning_content": reasoning,
            "usage": json.loads(usage_json) if usage_json else None,
            "cached": True,
        }

    async def set(self, key: str, value: dict[str, Any], ttl: int | None = None) -> None:
        await self._ensure()
        import aiosqlite

        async with aiosqlite.connect(self._path) as db:
            await db.execute(
                "INSERT OR REPLACE INTO nim_cache (key, model, content, reasoning_content, usage, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (
                    key,
                    value.get("model", ""),
                    value.get("content", ""),
                    value.get("reasoning_content"),
                    json.dumps(value.get("usage") or {}),
                    time.monotonic(),
                ),
            )
            await db.commit()


class NimGateway:
    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str | None = None,
        max_rpm: int | None = None,
        cache_path: str | None = None,
        cache_ttl_seconds: int | None = None,
        now: Callable[[], float] = time.monotonic,
    ) -> None:
        self.api_key = api_key or settings.NVIDIA_API_KEY
        if not self.api_key:
            raise NIMError("NVIDIA_API_KEY is not set — NIM calls are impossible without it")
        self.base_url = base_url or settings.NVIDIA_BASE_URL
        self.model = model or settings.NVIDIA_MODEL
        max_rpm = settings.NIM_MAX_RPM if max_rpm is None else max_rpm
        self._client = AsyncOpenAI(base_url=self.base_url, api_key=self.api_key)
        self._now = now

        # Phase 0: hard 35-attempt sliding window over a 60s trailing window.
        # Replaces the continuous-refill token bucket (which could burst above
        # the nominal rate) and the cross-process Redis bucket (no Redis in
        # Phase 0 — in-process only, durable persistence deferred).
        self._bucket: SlidingWindowLimiter = SlidingWindowLimiter(
            max_attempts=max_rpm, window_seconds=60, now=now
        )
        self._redis = None

        resolved_cache_path: str = str(
            cache_path if cache_path is not None else settings.STUDY_ROOT / "nim_cache.sqlite"
        )
        self._cache: _Cache = SqliteCache(
            resolved_cache_path, ttl_seconds=cache_ttl_seconds or settings.NIM_CACHE_TTL_SECONDS
        )
        self._stats = {
            "requests": 0,
            "cache_hits": 0,
            "retries": 0,
            "errors": 0,
        }
        self._stats_lock = asyncio.Lock()

    # ------------------------------------------------------------------ public API

    async def complete(
        self,
        messages: list[dict[str, Any]],
        *,
        temperature: float = DEFAULT_TEMPERATURE,
        top_p: float = DEFAULT_TOP_P,
        max_tokens: int = DEFAULT_MAX_TOKENS,
        seed: int = DEFAULT_SEED,
        enable_thinking: bool = True,
        tools: list[dict[str, Any]] | None = None,
        tool_choice: str | None = None,
        use_cache: bool = True,
        stream: bool = False,
    ) -> NimCompletion:
        """Standard NIM completion with thinking enabled (spec Section 4)."""
        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "top_p": top_p,
            "max_tokens": max_tokens,
            "seed": seed,
            "parallel_tool_calls": True,
            "extra_body": {"chat_template_kwargs": {"enable_thinking": enable_thinking}},
            "stream": stream,
        }
        if tools:
            payload["tools"] = tools
        if tool_choice:
            payload["tool_choice"] = tool_choice

        key = self._hash_key(payload)
        if use_cache:
            hit = await self._cache.get(key)
            if hit is not None:
                async with self._stats_lock:
                    self._stats["cache_hits"] += 1
                return NimCompletion(
                    content=hit["content"],
                    reasoning_content=hit.get("reasoning_content"),
                    usage=hit.get("usage"),
                    model=self.model,
                    cached=True,
                )

        await self._bucket.acquire()
        try:
            completion = await self._call_with_retry(payload)
        except Exception:
            async with self._stats_lock:
                self._stats["errors"] += 1
            raise

        result = self._extract(completion, stream=stream)
        async with self._stats_lock:
            self._stats["requests"] += 1
        if use_cache:
            await self._cache.set(
                key,
                {
                    "model": self.model,
                    "content": result.content,
                    "reasoning_content": result.reasoning_content,
                    "usage": result.usage,
                },
            )
        return result

    async def complete_vision(
        self,
        messages: list[dict[str, Any]],
        *,
        temperature: float = DEFAULT_TEMPERATURE,
        top_p: float = DEFAULT_TOP_P,
        max_tokens: int = DEFAULT_MAX_TOKENS,
        seed: int = DEFAULT_SEED,
        enable_thinking: bool = True,
        use_cache: bool = True,
    ) -> NimCompletion:
        """Multimodal completion (PDF pages / well-log images via image_url blocks)."""
        return await self.complete(
            messages,
            temperature=temperature,
            top_p=top_p,
            max_tokens=max_tokens,
            seed=seed,
            enable_thinking=enable_thinking,
            use_cache=use_cache,
        )

    # ------------------------------------------------------------------ internals

    async def _call_with_retry(self, payload: dict[str, Any]) -> Any:
        last_exc: Exception | None = None
        for attempt in range(1, MAX_RETRIES + 1):
            try:
                return await self._client.chat.completions.create(**payload)
            except APIStatusError as exc:
                last_exc = exc
                status = exc.status_code
                retry_after = self._parse_retry_after(exc)
                if status in (429, 500, 502, 503, 504) and attempt < MAX_RETRIES:
                    delay = retry_after if retry_after is not None else self._backoff(attempt)
                    async with self._stats_lock:
                        self._stats["retries"] += 1
                    logger.warning(
                        "nim_http_status",
                        status=status,
                        attempt=attempt,
                        retry_after_seconds=retry_after,
                        delay_seconds=round(delay, 2),
                    )
                    await asyncio.sleep(delay)
                    continue
                logger.error("nim_fatal_status", status=status, exc=str(exc)[:200])
                raise NIMError(f"NIM API error HTTP {status}: {exc}") from exc
            except (APIConnectionError, APIError) as exc:
                last_exc = exc
                if attempt < MAX_RETRIES:
                    delay = self._backoff(attempt)
                    async with self._stats_lock:
                        self._stats["retries"] += 1
                    logger.warning("nim_transient_error", attempt=attempt, delay_seconds=round(delay, 2), error=str(exc)[:200])
                    await asyncio.sleep(delay)
                    continue
                logger.error("nim_fatal_error", error=str(exc)[:200])
                raise NIMError(f"NIM API request failed: {exc}") from exc
        assert last_exc is not None
        raise NIMError(f"NIM API request failed after {MAX_RETRIES} attempts: {last_exc}")

    @staticmethod
    def _backoff(attempt: int) -> float:
        return min(BACKOFF_BASE_SECONDS * 2 ** (attempt - 1) + random.uniform(0, 1.0), BACKOFF_CAP_SECONDS)

    @staticmethod
    def _parse_retry_after(exc: APIStatusError) -> float | None:
        try:
            header = exc.response.headers.get("retry-after") if exc.response is not None else None
        except Exception:
            return None
        if header is None:
            return None
        try:
            return float(header)
        except ValueError:
            return None  # HTTP-date form not supported; fall back to backoff

    @staticmethod
    def _hash_key(payload: dict[str, Any]) -> str:
        blob = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        return hashlib.sha256(blob).hexdigest()

    @staticmethod
    def _extract(completion: Any, stream: bool) -> NimCompletion:
        if stream:
            # Collected by the caller via stream_complete(); this path is unused.
            raise NotImplementedError("use stream_complete() for streaming")
        choice = completion.choices[0]
        message = choice.message
        content = getattr(message, "content", None) or ""
        reasoning = getattr(message, "reasoning_content", None)
        usage = None
        if getattr(completion, "usage", None) is not None:
            usage = {
                "prompt_tokens": getattr(completion.usage, "prompt_tokens", None),
                "completion_tokens": getattr(completion.usage, "completion_tokens", None),
                "total_tokens": getattr(completion.usage, "total_tokens", None),
            }
        return NimCompletion(
            content=content,
            reasoning_content=reasoning,
            usage=usage,
            model=getattr(completion, "model", None) or "",
            cached=False,
        )

    async def stream_complete(
        self,
        messages: list[dict[str, Any]],
        *,
        temperature: float = DEFAULT_TEMPERATURE,
        top_p: float = DEFAULT_TOP_P,
        max_tokens: int = DEFAULT_MAX_TOKENS,
        seed: int = DEFAULT_SEED,
        enable_thinking: bool = True,
        tools: list[dict[str, Any]] | None = None,
        use_cache: bool = True,
    ):
        """Yield ``(text_delta, reasoning_delta)`` tuples from a streaming NIM call."""
        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "top_p": top_p,
            "max_tokens": max_tokens,
            "seed": seed,
            "parallel_tool_calls": True,
            "extra_body": {"chat_template_kwargs": {"enable_thinking": enable_thinking}},
            "stream": True,
        }
        if tools:
            payload["tools"] = tools

        key = self._hash_key(payload)
        if use_cache:
            hit = await self._cache.get(key)
            if hit is not None:
                async with self._stats_lock:
                    self._stats["cache_hits"] += 1
                content = hit["content"]
                reasoning = hit.get("reasoning_content") or ""
                for i in range(0, len(content), 16):
                    yield content[i : i + 16], reasoning
                return

        await self._bucket.acquire()
        try:
            stream = await self._call_with_retry(payload)
        except Exception:
            async with self._stats_lock:
                self._stats["errors"] += 1
            raise

        collected_content = []
        collected_reasoning = []
        model_name = ""
        try:
            async for chunk in stream:
                model_name = getattr(chunk, "model", "") or model_name
                for choice in chunk.choices:
                    delta = choice.delta
                    text = getattr(delta, "content", None) or ""
                    reasoning = getattr(delta, "reasoning_content", None)
                    if text:
                        collected_content.append(text)
                    if reasoning:
                        collected_reasoning.append(reasoning)
                    yield text, reasoning or ""
        finally:
            async with self._stats_lock:
                self._stats["requests"] += 1
            full_content = "".join(collected_content)
            full_reasoning = "".join(collected_reasoning) or None
            if use_cache:
                await self._cache.set(
                    key,
                    {
                        "model": self.model,
                        "content": full_content,
                        "reasoning_content": full_reasoning,
                        "usage": None,
                    },
                )

    # ------------------------------------------------------------------ observability

    async def stats(self) -> dict[str, Any]:
        async with self._stats_lock:
            stats = dict(self._stats)
        stats["recent_rpm"] = self._bucket.recent_rpm()
        stats["headroom_rpm"] = self._bucket.headroom()
        stats["max_rpm"] = int(self._bucket._capacity)
        return stats

    async def health(self) -> dict[str, Any]:
        return {
            "configured": bool(self.api_key),
            "model": self.model,
            "base_url": self.base_url,
            "max_rpm": int(self._bucket._capacity),
            **await self.stats(),
        }
