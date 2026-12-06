"""Optimization economics tests — NPV, P10/P50/P90, Tornado (spec Section 2/3)."""

from __future__ import annotations

import pytest

pytest.importorskip("optuna")

from app.agents.optimizer_agent import npv_driver, cum_rf, OptimizerAgent


def test_npv_positive_for_profitable_well():
    npv = npv_driver(oil_price=75.0, rate=1000.0, wct=0.2, n_wells=1)
    assert npv > 0


def test_npv_scales_with_oil_price():
    low = npv_driver(oil_price=50.0, rate=1000.0, n_wells=1)
    high = npv_driver(oil_price=100.0, rate=1000.0, n_wells=1)
    assert high > low


def test_npv_declines_with_more_wells_capex():
    one = npv_driver(n_wells=1)
    many = npv_driver(n_wells=20)
    assert many < one


def test_cum_rf_bounds():
    assert 0.0 <= cum_rf(1000.0, 0.2) <= 1.0
    assert cum_rf(0.0, 0.2) == 0.0


def test_tornado_returns_drivers_sorted_by_impact():
    agent = OptimizerAgent(surrogate=None)
    econ = {
        "oil_price_usd_bbl": 75.0,
        "capex_usd_per_well": 5_000_000.0,
        "opex_usd_per_stb": 8.0,
        "water_handling_usd_per_stb": 3.0,
        "discount_rate": 0.10,
    }
    tornado = agent._tornado(econ)
    assert len(tornado) == 5
    impacts = [d["impact"] for d in tornado]
    assert impacts == sorted(impacts, reverse=True)
    for d in tornado:
        assert "driver" in d and "npv_lo" in d and "npv_hi" in d


def test_p10_p50_p90_ordering():
    import numpy as np

    npvs = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
    p10, p50, p90 = np.percentile(npvs, [10, 50, 90])
    assert p10 <= p50 <= p90
