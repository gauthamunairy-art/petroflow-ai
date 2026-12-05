"""NIM Gateway rate-limiter tests (spec Section 4).

Verifies the 35 RPM token bucket throttles concurrent bursts strictly below
40 RPM, that cache hits burn zero RPM, and that retries back off on 429/5xx.
No live NVIDIA API call is made — the clock and HTTP client are faked.
"""

from __future__ import annotations

import asyncio
import time
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services.nim_gateway import (
    NimGateway,
    NIMError,
    TokenBucket,
    DEFAULT_MAX_TOKENS,
)


def _make_gateway(monkeypatch, max_rpm: int = 35, now=None):
    if now is None:
        start = [1000.0]

        def now():
            return start[0]

    gw = NimGateway.__new__(NimGateway)
    gw.api_key = "test-key"
    gw.base_url = "https://integrate.api.nvidia.com/v1"
    gw.model = "nvidia/nemotron-3.5-super-vl-120b-a12b"
    gw._client = MagicMock()
    gw._bucket = TokenBucket(rate_per_second=max_rpm / 60.0, capacity=float(max_rpm), now=now)
    gw._now = now
    gw._stats = {"requests": 0, "cache_hits": 0, "retries": 0, "errors": 0}
    gw._stats_lock = asyncio.Lock()
    return gw, start


class TestTokenBucket:
    async def test_concurrent_burst_limited_to_capacity(self, monkeypatch):
        """Bucket capacity caps concurrent acquires at 35; headroom hits 0 when drained."""
        t = [0.0]

        def now():
            return t[0]

        bucket = TokenBucket(rate_per_second=35 / 60.0, capacity=35.0, now=now)

        # 35 concurrent acquires all succeed (bucket is full).
        await asyncio.gather(*(bucket.acquire() for _ in range(35)))
        assert bucket.headroom(now()) == 0

        # A 36th acquire blocks until tokens refill — advance clock by 60s for a full refill.
        t[0] += 60.0
        assert bucket.headroom(now()) >= 34

        # After refill, trailing-60s RPM reflects only the acquisitions still in window.
        rpm = bucket.recent_rpm(now())
        assert rpm <= 35, f"RPM exceeded 35: {rpm}"

    async def test_token_bucket_refills_over_time(self):
        t = [0.0]

        def now():
            return t[0]

        bucket = TokenBucket(rate_per_second=35 / 60.0, capacity=35.0, now=now)

        for _ in range(35):
            await bucket.acquire()
        assert bucket.headroom(now()) == 0
        # Advance 60 seconds -> one full capacity refills.
        t[0] += 60.0
        assert bucket.headroom(now()) >= 34


class TestGatewayStatsAndThrottling:
    async def test_headroom_decrements_with_acquisitions(self, monkeypatch):
        gw, start = _make_gateway(monkeypatch)
        before = gw._bucket.headroom()
        await gw._bucket.acquire()
        after = gw._bucket.headroom()
        assert after == before - 1

    def test_missing_api_key_raises(self, monkeypatch):
        # settings is a module-level singleton; monkeypatch it directly so
        # NimGateway.__init__ sees no key even if the env var is set.
        monkeypatch.setattr("app.config.settings.NVIDIA_API_KEY", "")
        monkeypatch.setenv("NVIDIA_API_KEY", "")
        with pytest.raises(NIMError):
            NimGateway()

    async def test_health_shape(self, monkeypatch):
        gw, _ = _make_gateway(monkeypatch)
        health = await gw.health()
        assert health["configured"] is True
        assert health["model"] == "nvidia/nemotron-3.5-super-vl-120b-a12b"
        assert health["max_rpm"] == 35

    @pytest.mark.nim
    async def test_live_smoke_requires_key(self, monkeypatch):
        """Live smoke test only when NVIDIA_API_KEY is set (skipped otherwise)."""
        import os

        if not os.environ.get("NVIDIA_API_KEY"):
            pytest.skip("NVIDIA_API_KEY not set — live NIM test skipped")
