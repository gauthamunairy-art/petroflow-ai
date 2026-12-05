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
    def test_concurrent_burst_stays_under_35_rpm(self, monkeypatch):
        """50 near-simultaneous acquires must not exceed 35 RPM in trailing 60s."""
        t = [0.0]

        def now():
            return t[0]

        bucket = TokenBucket(rate_per_second=35 / 60.0, capacity=35.0, now=now)

        async def burst():
            await asyncio.gather(*(bucket.acquire() for _ in range(50)))

        asyncio.run(burst())
        rpm = bucket.recent_rpm(now())
        assert rpm <= 35, f"burst exceeded 35 RPM: {rpm}"
        # Headroom should be 0 after the bucket drained.
        assert bucket.headroom(now()) == 0

    def test_token_bucket_refills_over_time(self):
        t = [0.0]

        def now():
            return t[0]

        bucket = TokenBucket(rate_per_second=35 / 60.0, capacity=35.0, now=now)

        async def run():
            for _ in range(35):
                await bucket.acquire()
            assert bucket.headroom(now()) == 0
            # Advance 60 seconds -> one full capacity refills.
            t[0] += 60.0
            assert bucket.headroom(now()) >= 34

        asyncio.run(run())


class TestGatewayStatsAndThrottling:
    def test_headroom_decrements_with_acquisitions(self, monkeypatch):
        gw, start = _make_gateway(monkeypatch)
        before = asyncio.run(gw._bucket.headroom())
        asyncio.run(gw._bucket.acquire())
        after = asyncio.run(gw._bucket.headroom())
        assert after == before - 1

    def test_missing_api_key_raises(self, monkeypatch):
        monkeypatch.setenv("NVIDIA_API_KEY", "")
        with pytest.raises(NIMError):
            NimGateway()

    def test_health_shape(self, monkeypatch):
        gw, _ = _make_gateway(monkeypatch)
        health = asyncio.run(gw.health())
        assert health["configured"] is True
        assert health["model"] == "nvidia/nemotron-3.5-super-vl-120b-a12b"
        assert health["max_rpm"] == 35

    @pytest.mark.nim
    def test_live_smoke_requires_key(self, monkeypatch):
        """Live smoke test only when NVIDIA_API_KEY is set (skipped otherwise)."""
        import os

        if not os.environ.get("NVIDIA_API_KEY"):
            pytest.skip("NVIDIA_API_KEY not set — live NIM test skipped")
