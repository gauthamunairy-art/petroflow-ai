"""Publication-Grade 3D Reservoir & Engineering Chart Renderer for Corporate PDF Reports.

Uses headless Matplotlib (`Agg`) with strict figure cleanup (`plt.close` + `gc.collect`)
so peak RAM stays low (<50 MB) on Render Free (512 MB) while rendering crisp 160-DPI PNGs.
"""

from __future__ import annotations

import gc
import io
from typing import Any

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.colors import LinearSegmentedColormap
from mpl_toolkits.mplot3d import Axes3D  # noqa: F401

# Corporate Petroleum Engineering Palette (Print + Screen Ready)
NAVY = "#0F1E36"
SLATE = "#475569"
MUTED = "#64748B"
GRID_C = "#E2E8F0"
GOLD = "#C89B3C"
AMBER = "#D97706"
EMERALD = "#059669"
BLUE = "#2563EB"
RED = "#DC2626"
TEAL = "#0D9488"
BG_LIGHT = "#F8FAFC"

OIL_CMAP = LinearSegmentedColormap.from_list(
    "petro_oil", ["#1D4ED8", "#38BDF8", "#FDE047", "#EA580C", "#991B1B"]
)
PERM_CMAP = LinearSegmentedColormap.from_list(
    "petro_perm", ["#0F172A", "#1E3A8A", "#0D9488", "#EAB308", "#FEF08A"]
)

SM3_TO_STB = 6.28981
BAR_TO_PSIA = 14.5038


def _style_ax(ax: Any, title: str, xlabel: str = "", ylabel: str = "") -> None:
    ax.set_facecolor("#FFFFFF")
    ax.set_title(title, fontsize=9.5, fontweight="bold", color=NAVY, pad=7, loc="left")
    if xlabel:
        ax.set_xlabel(xlabel, fontsize=8, color=SLATE, labelpad=3)
    if ylabel:
        ax.set_ylabel(ylabel, fontsize=8, color=SLATE, labelpad=3)
    ax.tick_params(labelsize=7.5, colors=SLATE, length=3)
    ax.grid(True, linestyle="--", linewidth=0.5, color=GRID_C, alpha=0.9)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    for spine in ("left", "bottom"):
        ax.spines[spine].set_color("#CBD5E1")
        ax.spines[spine].set_linewidth(0.8)


def _fig_to_png(fig: Any, dpi: int = 160) -> bytes:
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=dpi, bbox_inches="tight", facecolor="#FFFFFF")
    plt.close(fig)
    gc.collect()
    return buf.getvalue()


def _extract_3d_arrays(sim: dict[str, Any]) -> dict[str, Any] | None:
    gm = sim.get("grid_meta") or {}
    nx, ny, nz = int(gm.get("nx") or 0), int(gm.get("ny") or 0), int(gm.get("nz") or 0)
    if nx <= 0 or ny <= 0 or nz <= 0:
        return None
    n = nx * ny * nz
    poro_raw = gm.get("poro") or []
    perm_raw = gm.get("permx_md") or []
    snaps = sim.get("snapshots") or []
    if not snaps:
        return None

    def _to_3d(arr: list[Any], default: float) -> np.ndarray:
        if len(arr) == n:
            return np.asarray(arr, dtype=float).reshape((nz, ny, nx))
        return np.full((nz, ny, nx), default, dtype=float)

    poro = _to_3d(poro_raw, 0.2)
    perm = _to_3d(perm_raw, 100.0)
    so_init = _to_3d(snaps[0].get("oil_sat") or [1.0 - x for x in (snaps[0].get("sw") or [])], 0.78)
    so_final = _to_3d(snaps[-1].get("oil_sat") or [1.0 - x for x in (snaps[-1].get("sw") or [])], 0.55)
    p_final = _to_3d(snaps[-1].get("pressure_bar") or [], 220.0)
    return {
        "nx": nx,
        "ny": ny,
        "nz": nz,
        "poro": poro,
        "perm": perm,
        "so_init": so_init,
        "so_final": so_final,
        "p_final": p_final,
        "day_final": float(snaps[-1].get("day", 0.0)),
        "wells": sim.get("wells") or [],
    }


def _plot_3d_block(
    ax: Any,
    arr_3d: np.ndarray,
    wells: list[dict[str, Any]],
    rec_well_names: set[str],
    *,
    title: str,
    cmap: Any,
    vmin: float,
    vmax: float,
    cbar_label: str,
) -> None:
    nz, ny, nx = arr_3d.shape
    # Extract outer shell & downsampled interior for fast, crisp 3D isometric rendering on 512MB RAM
    kk, jj, ii = np.meshgrid(np.arange(nz), np.arange(ny), np.arange(nx), indexing="ij")
    is_shell = (kk == 0) | (kk == nz - 1) | (jj == 0) | (jj == ny - 1) | (ii == 0) | (ii == nx - 1)
    active = arr_3d > -1e9
    mask = is_shell & active
    xs = ii[mask]
    ys = jj[mask]
    zs = -kk[mask]  # Depth downwards
    vals = arr_3d[mask]

    # Subsample cleanly if very large (>6000 shell cells)
    if len(xs) > 6000:
        step = max(1, len(xs) // 5500)
        xs, ys, zs, vals = xs[::step], ys[::step], zs[::step], vals[::step]

    marker_sz = max(10, min(55, int(1400 / max(nx * ny, 25))))
    sc = ax.scatter(
        xs, ys, zs, c=vals, cmap=cmap, vmin=vmin, vmax=vmax,
        marker="s", s=marker_sz, alpha=0.88, edgecolors="none", depthshade=True,
    )

    # Plot 3D wellbores sticking clearly above top layer
    z_top = 0.9
    z_bot = -(nz - 1) - 0.2
    for idx, w in enumerate(wells[:18]):
        wi = float(np.clip(w.get("i", nx // 2), 0, nx - 1))
        wj = float(np.clip(w.get("j", ny // 2), 0, ny - 1))
        wname = str(w.get("name", f"W{idx+1}"))
        is_inj = str(w.get("type", "")).upper() == "INJECTOR"
        is_rec = wname in rec_well_names
        col = BLUE if is_inj else (AMBER if is_rec else EMERALD)
        ax.plot([wi, wi], [wj, wj], [z_bot, z_top], color=col, linewidth=1.8 if is_rec else 1.3, zorder=10)
        ax.scatter(
            [wi], [wj], [z_top],
            color=col,
            marker="*" if is_rec else ("v" if is_inj else "o"),
            s=75 if is_rec else 30,
            edgecolors="#FFFFFF",
            linewidths=0.5,
            zorder=11,
        )
        if idx < 10 or is_rec:
            ax.text(wi, wj, z_top + 0.25, wname[:10], fontsize=6.2, fontweight="bold", color=NAVY, ha="center")

    ax.set_title(title, fontsize=9.2, fontweight="bold", color=NAVY, pad=6)
    ax.set_xlabel("I (East)", fontsize=7, color=SLATE, labelpad=1)
    ax.set_ylabel("J (North)", fontsize=7, color=SLATE, labelpad=1)
    ax.set_zlabel("Layer K", fontsize=7, color=SLATE, labelpad=1)
    ax.tick_params(labelsize=6.5, colors=SLATE)
    ax.view_init(elev=27, azim=-48)
    ax.xaxis.pane.fill = False
    ax.yaxis.pane.fill = False
    ax.zaxis.pane.fill = False
    ax.grid(True, linestyle=":", linewidth=0.4, color="#CBD5E1")
    cb = plt.colorbar(sc, ax=ax, shrink=0.62, pad=0.08, aspect=18)
    cb.set_label(cbar_label, fontsize=7, color=SLATE)
    cb.ax.tick_params(labelsize=6.5, colors=SLATE)


def render_3d_reservoir_models(sim: dict[str, Any], rec_wells: list[dict[str, Any]] | None = None) -> bytes | None:
    """Render side-by-side 3D Isometric Static (log10 Perm) & Dynamic (Final Oil Sat) Reservoir Views."""
    data = _extract_3d_arrays(sim)
    if not data:
        return None
    rec_names = {str(w.get("name", "")) for w in (rec_wells or [])}
    log_k = np.log10(np.clip(data["perm"], 0.1, 1e5))

    fig = plt.figure(figsize=(10.4, 4.3), facecolor="#FFFFFF")
    ax1 = fig.add_subplot(1, 2, 1, projection="3d")
    ax2 = fig.add_subplot(1, 2, 2, projection="3d")

    _plot_3d_block(
        ax1,
        log_k,
        data["wells"],
        rec_names,
        title=f"3D Static Model — Permeability ({data['nx']}x{data['ny']}x{data['nz']})",
        cmap=PERM_CMAP,
        vmin=float(np.percentile(log_k, 2)),
        vmax=max(float(np.percentile(log_k, 98)), float(np.percentile(log_k, 2)) + 0.5),
        cbar_label="log10 Perm (mD)",
    )
    yrs = data["day_final"] / 365.25
    _plot_3d_block(
        ax2,
        data["so_final"],
        data["wells"],
        rec_names,
        title=f"3D Dynamic Sweep — Final Oil Sat (t={yrs:.1f} yr)",
        cmap=OIL_CMAP,
        vmin=0.15,
        vmax=0.85,
        cbar_label="Oil Saturation (So)",
    )
    fig.suptitle(
        "Legend: Green = Producer | Blue = Injector | Gold Star = Recommended Infill",
        fontsize=7.5,
        color=MUTED,
        y=0.02,
    )
    plt.tight_layout(rect=[0, 0.04, 1, 1])
    return _fig_to_png(fig, dpi=155)


def render_2d_reservoir_maps(sim: dict[str, Any], rec_wells: list[dict[str, Any]] | None = None) -> bytes | None:
    """Render 3-panel 2D engineering maps: Initial So, Final So sweep, and Vertical Pressure/Sweep Cross-Section."""
    data = _extract_3d_arrays(sim)
    if not data:
        return None
    nz, ny, nx = data["nz"], data["ny"], data["nx"]
    k_mid = nz // 2
    j_mid = ny // 2
    rec_names = {str(w.get("name", "")) for w in (rec_wells or [])}

    fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.15), facecolor="#FFFFFF")

    im0 = axes[0].imshow(data["so_init"][k_mid], origin="lower", cmap=OIL_CMAP, vmin=0.15, vmax=0.85, aspect="auto")
    _style_ax(axes[0], f"Initial Oil Sat (Layer K={k_mid+1})", "I Index", "J Index")
    axes[0].grid(False)
    cb0 = fig.colorbar(im0, ax=axes[0], fraction=0.046, pad=0.03)
    cb0.ax.tick_params(labelsize=6.5)

    im1 = axes[1].imshow(data["so_final"][k_mid], origin="lower", cmap=OIL_CMAP, vmin=0.15, vmax=0.85, aspect="auto")
    _style_ax(axes[1], f"Final Oil Sat Sweep (Layer K={k_mid+1})", "I Index", "J Index")
    axes[1].grid(False)
    for idx, w in enumerate(data["wells"][:20]):
        wi = float(np.clip(w.get("i", 0), 0, nx - 1))
        wj = float(np.clip(w.get("j", 0), 0, ny - 1))
        wname = str(w.get("name", ""))
        is_inj = str(w.get("type", "")).upper() == "INJECTOR"
        is_rec = wname in rec_names
        axes[1].scatter(
            [wi], [wj],
            c=BLUE if is_inj else (AMBER if is_rec else EMERALD),
            marker="*" if is_rec else ("v" if is_inj else "o"),
            s=70 if is_rec else 28,
            edgecolors="#FFFFFF",
            linewidths=0.6,
            zorder=5,
        )
        if idx < 8 or is_rec:
            axes[1].annotate(wname[:8], (wi, wj), textcoords="offset points", xytext=(3, 3), fontsize=6, color="#FFFFFF", fontweight="bold")
    cb1 = fig.colorbar(im1, ax=axes[1], fraction=0.046, pad=0.03)
    cb1.ax.tick_params(labelsize=6.5)

    # Vertical Cross-Section (K vs I at mid-J) colored by Final Pressure
    xsec = data["p_final"][:, j_mid, :]
    im2 = axes[2].imshow(xsec, origin="upper", cmap="viridis", aspect="auto")
    _style_ax(axes[2], f"Vertical Cross-Section Pressure (J={j_mid+1})", "I Index", "Layer K (Top->Bot)")
    axes[2].grid(False)
    cb2 = fig.colorbar(im2, ax=axes[2], fraction=0.046, pad=0.03)
    cb2.set_label("bar", fontsize=6.5, color=SLATE)
    cb2.ax.tick_params(labelsize=6.5)

    plt.tight_layout()
    return _fig_to_png(fig, dpi=155)


def render_production_and_opm_chart(
    base_sim: dict[str, Any],
    opt_sim: dict[str, Any] | None,
    opm_base: dict[str, Any] | None,
    opm_rec: dict[str, Any] | None,
    unit_system: str = "FIELD",
) -> bytes | None:
    """Render 2-panel production forecast: Oil Rate + Water Cut (top) and Cum Oil + Pressure (bottom)."""
    ts_base = (base_sim or {}).get("timeseries") or {}
    if not ts_base.get("days"):
        return None
    is_field = str(unit_system).upper() == "FIELD"
    q_mul = SM3_TO_STB if is_field else 1.0
    q_unit = "stb/d" if is_field else "sm3/d"
    c_mul = (SM3_TO_STB / 1e6) if is_field else 1e-6
    c_unit = "MMstb" if is_field else "MMsm3"
    p_mul = BAR_TO_PSIA if is_field else 1.0
    p_unit = "psia" if is_field else "bar"

    t_b = np.asarray(ts_base["days"], dtype=float) / 365.25
    q_b = np.asarray(ts_base["oil_rate_sm3d"], dtype=float) * q_mul
    w_b = np.asarray(ts_base.get("water_cut") or np.zeros_like(t_b), dtype=float) * 100.0
    c_b = np.asarray(ts_base.get("cum_oil_sm3") or np.zeros_like(t_b), dtype=float) * c_mul
    p_b = np.asarray(ts_base.get("avg_pressure_bar") or np.zeros_like(t_b), dtype=float) * p_mul

    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(10.2, 5.4), facecolor="#FFFFFF", sharex=True)

    # Top panel: Oil Rate & Water Cut
    _style_ax(ax1, "Field Oil Production Rate & Water Cut Forecast", "", f"Oil Rate ({q_unit})")
    ax1.plot(t_b, q_b, linestyle="--", linewidth=1.6, color=SLATE, label="Base NFA (Proxy)")
    if opt_sim and (opt_sim.get("timeseries") or {}).get("days"):
        ts_o = opt_sim["timeseries"]
        t_o = np.asarray(ts_o["days"], dtype=float) / 365.25
        q_o = np.asarray(ts_o["oil_rate_sm3d"], dtype=float) * q_mul
        w_o = np.asarray(ts_o.get("water_cut") or np.zeros_like(t_o), dtype=float) * 100.0
        ax1.plot(t_o, q_o, linewidth=2.1, color=NAVY, label="Recommended FDP")
        ax1.fill_between(t_o, np.interp(t_o, t_b, q_b), q_o, where=(q_o >= np.interp(t_o, t_b, q_b)), color=GOLD, alpha=0.18)
    else:
        t_o, w_o = t_b, w_b

    if opm_base and opm_base.get("converged") and (opm_base.get("timeseries") or {}).get("days"):
        ts_opm = opm_base["timeseries"]
        t_op = np.asarray(ts_opm["days"], dtype=float) / 365.25
        q_op = np.asarray(ts_opm["oil_rate_sm3d"], dtype=float) * q_mul
        ax1.plot(t_op, q_op, linewidth=2.2, color=EMERALD, label="OPM Flow Verified (Base)")

    if opm_rec and opm_rec.get("converged") and (opm_rec.get("timeseries") or {}).get("days"):
        ts_or = opm_rec["timeseries"]
        t_or = np.asarray(ts_or["days"], dtype=float) / 365.25
        q_or = np.asarray(ts_or["oil_rate_sm3d"], dtype=float) * q_mul
        ax1.plot(t_or, q_or, linewidth=2.2, color=TEAL, linestyle="-.", label="OPM Flow Verified (Rec)")

    ax1r = ax1.twinx()
    ax1r.plot(t_o, w_o, linewidth=1.3, color=BLUE, alpha=0.8, linestyle=":", label="Water Cut (%)")
    ax1r.set_ylabel("Water Cut (%)", fontsize=8, color=BLUE)
    ax1r.set_ylim(0, 102)
    ax1r.tick_params(labelsize=7.5, colors=BLUE)
    ax1r.spines["top"].set_visible(False)

    h1, l1 = ax1.get_legend_handles_labels()
    h2, l2 = ax1r.get_legend_handles_labels()
    ax1.legend(h1 + h2, l1 + l2, loc="upper right", fontsize=7.2, frameon=True, facecolor="#FFFFFF", edgecolor=GRID_C)

    # Bottom panel: Cumulative Oil & Average Reservoir Pressure
    _style_ax(ax2, "Cumulative Oil Recovery & Average Reservoir Pressure", "Forecast Time (Years)", f"Cum. Oil ({c_unit})")
    ax2.plot(t_b, c_b, linestyle="--", linewidth=1.6, color=SLATE, label="Base Cum. Oil")
    if opt_sim and (opt_sim.get("timeseries") or {}).get("days"):
        ts_o = opt_sim["timeseries"]
        t_o = np.asarray(ts_o["days"], dtype=float) / 365.25
        c_o = np.asarray(ts_o.get("cum_oil_sm3") or np.zeros_like(t_o), dtype=float) * c_mul
        p_o = np.asarray(ts_o.get("avg_pressure_bar") or np.zeros_like(t_o), dtype=float) * p_mul
        ax2.plot(t_o, c_o, linewidth=2.1, color=GOLD, label="Recommended Cum. Oil")
    else:
        t_o, p_o = t_b, p_b

    if opm_base and opm_base.get("converged") and (opm_base.get("timeseries") or {}).get("days"):
        ts_opm = opm_base["timeseries"]
        t_op = np.asarray(ts_opm["days"], dtype=float) / 365.25
        c_op = np.asarray(ts_opm.get("cum_oil_sm3") or np.zeros_like(t_op), dtype=float) * c_mul
        ax2.plot(t_op, c_op, linewidth=2.0, color=EMERALD, label="OPM Verified Cum. Oil")

    ax2r = ax2.twinx()
    ax2r.plot(t_o, p_o, linewidth=1.5, color=RED, alpha=0.8, label=f"Avg. Pressure ({p_unit})")
    ax2r.set_ylabel(f"Pressure ({p_unit})", fontsize=8, color=RED)
    ax2r.tick_params(labelsize=7.5, colors=RED)
    ax2r.spines["top"].set_visible(False)

    h3, l3 = ax2.get_legend_handles_labels()
    h4, l4 = ax2r.get_legend_handles_labels()
    ax2.legend(h3 + h4, l3 + l4, loc="upper left", fontsize=7.2, frameon=True, facecolor="#FFFFFF", edgecolor=GRID_C)

    plt.tight_layout()
    return _fig_to_png(fig, dpi=160)


def render_history_match_and_sensitivity(
    hm: dict[str, Any] | None,
    sensitivity: dict[str, Any] | None,
    unit_system: str = "FIELD",
) -> bytes | None:
    """Render History Match P10-P50-P90 + Convergence + Sensitivity Screening Drivers."""
    hm = hm or {}
    sensitivity = sensitivity or {}
    has_hist = bool(hm.get("has_observed_history") and (hm.get("series") or {}).get("days"))
    ranking = sensitivity.get("ranking") or []
    if not has_hist and not ranking:
        return None

    is_field = str(unit_system).upper() == "FIELD"
    q_mul = SM3_TO_STB if is_field else 1.0
    q_unit = "stb/d" if is_field else "sm3/d"

    if has_hist:
        fig = plt.figure(figsize=(10.4, 4.3), facecolor="#FFFFFF")
        gs = fig.add_gridspec(2, 2, width_ratios=[1.45, 1.0], hspace=0.42, wspace=0.28)
        ax_hm = fig.add_subplot(gs[:, 0])
        ax_conv = fig.add_subplot(gs[0, 1])
        ax_sens = fig.add_subplot(gs[1, 1])

        ser = hm["series"]
        yrs = np.asarray(ser["days"], dtype=float) / 365.25
        obs = np.asarray(ser["obs_oil_sm3d"], dtype=float) * q_mul
        p90 = np.asarray(ser["post_p90_sm3d"], dtype=float) * q_mul
        p50 = np.asarray(ser["post_p50_sm3d"], dtype=float) * q_mul
        p10 = np.asarray(ser["post_p10_sm3d"], dtype=float) * q_mul

        _style_ax(ax_hm, f"ES-MDA Posterior Ensemble vs Observed History ({hm.get('status', '')})", "Time (Years)", f"Oil Rate ({q_unit})")
        ax_hm.fill_between(yrs, p90, p10, color=BLUE, alpha=0.18, label="Posterior P90–P10 Band")
        ax_hm.plot(yrs, p50, color=NAVY, linewidth=2.0, label="Posterior P50 Match")
        ax_hm.scatter(yrs, obs, color=AMBER, s=22, zorder=6, edgecolors="#FFFFFF", linewidths=0.4, label="Observed History")
        ho_day = ser.get("holdout_start_day")
        if ho_day is not None:
            ho_yr = float(ho_day) / 365.25
            ax_hm.axvline(ho_yr, color=RED, linestyle="--", linewidth=1.2)
            ax_hm.text(ho_yr, float(np.max(np.concatenate([obs, p10]))) * 0.94, " Blind Hold-Out ->", fontsize=7, color=RED, fontweight="bold")
        ax_hm.legend(loc="upper right", fontsize=7, frameon=True, facecolor="#FFFFFF", edgecolor=GRID_C)

        # Convergence plot
        conv = hm.get("convergence") or []
        _style_ax(ax_conv, "ES-MDA Misfit Convergence", "Assimilation Step", "NRMS (sigma)")
        if conv:
            cx = [str(c.get("label") or f"Iter {c.get('iteration', i)}") for i, c in enumerate(conv)]
            cy = [float(c.get("mean_misfit", c.get("misfit", 0.0))) for c in conv]
            ax_conv.plot(range(len(cx)), cy, marker="o", color=GOLD, linewidth=2.0, markersize=5)
            ax_conv.set_xticks(range(len(cx)))
            ax_conv.set_xticklabels(cx, fontsize=6.5)
            ax_conv.axhline(1.5, color=EMERALD, linestyle="--", linewidth=1.1, label="Gate <= 1.5 sigma")
            ax_conv.legend(loc="upper right", fontsize=6.5, frameon=False)

        # Sensitivity bars
        _style_ax(ax_sens, "Pre-HM Sensitivity Screening", "Importance (%)", "")
        if ranking:
            top = ranking[:6][::-1]
            labels = [str(r.get("label", r.get("key", "")))[:22] for r in top]
            vals = [float(r.get("importance_pct", r.get("variance_pct", 0.0))) for r in top]
            ax_sens.barh(labels, vals, color=TEAL, height=0.62)
            for i, v in enumerate(vals):
                ax_sens.text(v + 1.0, i, f"{v:.1f}%", va="center", fontsize=6.8, color=NAVY)
            ax_sens.set_xlim(0, max(vals + [10.0]) * 1.22)
        else:
            ax_sens.text(0.5, 0.5, "Sensitivity data unavailable", ha="center", va="center", fontsize=7.5, color=MUTED)
    else:
        fig, ax_sens = plt.subplots(1, 1, figsize=(10.2, 2.8), facecolor="#FFFFFF")
        _style_ax(ax_sens, "Pre-History-Match Sensitivity Screening (Latin Hypercube Standardized Regression)", "Relative Importance (%)", "")
        top = ranking[:6][::-1]
        labels = [str(r.get("label", r.get("key", "")))[:28] for r in top]
        vals = [float(r.get("importance_pct", r.get("variance_pct", 0.0))) for r in top]
        colors = [NAVY if i == len(vals) - 1 else TEAL for i in range(len(vals))]
        ax_sens.barh(labels, vals, color=colors, height=0.58)
        for i, v in enumerate(vals):
            ax_sens.text(v + 1.0, i, f"{v:.1f}%", va="center", fontsize=7.5, fontweight="bold", color=NAVY)
        ax_sens.set_xlim(0, max(vals + [10.0]) * 1.2)

    plt.tight_layout()
    return _fig_to_png(fig, dpi=160)


def render_subsurface_physics_panel(physics: dict[str, Any] | None, unit_system: str = "FIELD") -> bytes | None:
    """Render 2x2 Subsurface Physics Diagnostics: Buckley-Leverett, Nodal IPR/VLP, PVT, and Havlena-Odeh MBE."""
    physics = physics or {}
    bl = physics.get("buckley_leverett") or {}
    nodal = physics.get("nodal") or {}
    pvt = physics.get("pvt") or {}
    mbe = physics.get("mbe") or {}
    if not (bl.get("sw") or nodal.get("rates_sm3d") or pvt.get("pressure_bar")):
        return None

    is_field = str(unit_system).upper() == "FIELD"
    q_mul = SM3_TO_STB if is_field else 1.0
    q_unit = "stb/d" if is_field else "sm3/d"
    p_mul = BAR_TO_PSIA if is_field else 1.0
    p_unit = "psia" if is_field else "bar"

    fig, axes = plt.subplots(2, 2, figsize=(10.3, 5.2), facecolor="#FFFFFF")

    # 1. Buckley-Leverett Fractional Flow
    ax = axes[0, 0]
    _style_ax(ax, "Buckley-Leverett Fractional Flow (Welge Shock)", "Water Saturation (Sw)", "Fractional Flow (fw)")
    if bl.get("sw") and bl.get("fw"):
        ax.plot(bl["sw"], bl["fw"], color=NAVY, linewidth=2.0, label="fw(Sw)")
        tang = bl.get("tangent_line") or {}
        if tang.get("x") and tang.get("y"):
            ax.plot(tang["x"], tang["y"], color=AMBER, linestyle="--", linewidth=1.6, label=f"Welge Tangent (Swf={tang['x'][1]:.2f})")
            ax.scatter([tang["x"][1]], [tang["y"][1]], color=RED, s=30, zorder=6)
        ax.set_ylim(-0.02, 1.05)
        ax.legend(loc="lower right", fontsize=6.8, frameon=True, facecolor="#FFFFFF", edgecolor=GRID_C)

    # 2. Nodal Analysis (IPR vs VLP)
    ax = axes[0, 1]
    _style_ax(ax, "Wellbore Nodal Analysis (Vogel IPR vs Beggs-Brill VLP)", f"Liquid Rate ({q_unit})", f"Bottomhole Pressure ({p_unit})")
    if nodal.get("rates_sm3d") and nodal.get("ipr_pwf_bar"):
        r = np.asarray(nodal["rates_sm3d"], dtype=float) * q_mul
        ipr = np.asarray(nodal["ipr_pwf_bar"], dtype=float) * p_mul
        vlp = np.asarray(nodal.get("vlp_pwf_bar") or [], dtype=float) * p_mul
        ax.plot(r, ipr, color=EMERALD, linewidth=2.0, label="Vogel IPR")
        if len(vlp) == len(r):
            ax.plot(r, vlp, color=BLUE, linewidth=2.0, label="Beggs-Brill VLP")
        if nodal.get("operating_rate_sm3d") and nodal.get("operating_pwf_bar"):
            op_q = float(nodal["operating_rate_sm3d"]) * q_mul
            op_p = float(nodal["operating_pwf_bar"]) * p_mul
            ax.scatter([op_q], [op_p], color=RED, s=42, zorder=7, label=f"Op: {op_q:,.0f} {q_unit}")
        ax.legend(loc="upper right", fontsize=6.8, frameon=True, facecolor="#FFFFFF", edgecolor=GRID_C)

    # 3. Black-Oil PVT (Bo & Rs)
    ax = axes[1, 0]
    _style_ax(ax, "Black-Oil PVT Correlations (Standing Bo & Rs)", f"Pressure ({p_unit})", "Oil FVF Bo (rb/stb)")
    bo_series = pvt.get("bo_rb_stb") or pvt.get("bo") or []
    if pvt.get("pressure_bar") and bo_series:
        p_arr = np.asarray(pvt["pressure_psia"] if is_field else pvt["pressure_bar"], dtype=float)
        ax.plot(p_arr, bo_series, color=NAVY, linewidth=2.0, label="Bo")
        if pvt.get("rs_scf_stb"):
            axr = ax.twinx()
            axr.plot(p_arr, pvt["rs_scf_stb"], color=GOLD, linewidth=1.8, linestyle="--", label="Rs (scf/stb)")
            axr.set_ylabel("Solution GOR Rs (scf/stb)", fontsize=7.5, color=GOLD)
            axr.tick_params(labelsize=7, colors=GOLD)
            axr.spines["top"].set_visible(False)
        pb_val = pvt.get("pb_psia") if is_field else pvt.get("pb_bar")
        if pb_val:
            ax.axvline(float(pb_val), color=RED, linestyle=":", linewidth=1.1)
            ax.text(float(pb_val), float(max(bo_series)) * 0.97, f" Pb={pb_val:.0f}", fontsize=6.8, color=RED)

    # 4. Havlena-Odeh MBE Diagnostic
    ax = axes[1, 1]
    _style_ax(ax, "Havlena-Odeh Material Balance Diagnostic", "Total Expansion Et (rm3/sm3)", "Withdrawal F (MMrm3)")
    if mbe.get("available") and mbe.get("et_rm3_sm3") and mbe.get("f_mmrm3"):
        et = np.asarray(mbe["et_rm3_sm3"], dtype=float)
        fv = np.asarray(mbe["f_mmrm3"], dtype=float)
        ax.plot(et, fv, marker="o", markersize=3.5, color=TEAL, linewidth=1.8, label="Reservoir Trajectory")
        di = mbe.get("drive_indices") or {}
        ax.text(
            0.04, 0.86,
            f"Waterflood Support: {float(di.get('waterflood_support', 0))*100:.0f}%\nDepletion Expansion: {float(di.get('depletion_expansion', 0))*100:.0f}%",
            transform=ax.transAxes, fontsize=7, color=NAVY,
            bbox=dict(boxstyle="round,pad=0.3", facecolor=BG_LIGHT, edgecolor=GRID_C),
        )
    else:
        ax.text(0.5, 0.5, "MBE diagnostic unavailable", ha="center", va="center", fontsize=8, color=MUTED)

    plt.tight_layout()
    return _fig_to_png(fig, dpi=160)


def render_economics_and_risk_panel(opt: dict[str, Any] | None) -> bytes | None:
    """Render 2-panel Economics & Risk figure: FDP Scenario NPV Comparison + Tornado / SPE-PRMS P90-P50-P10."""
    opt = opt or {}
    comp = opt.get("comparison") or []
    tornado = opt.get("tornado") or []
    unc = opt.get("uncertainty") or {}
    if not comp and not tornado and not unc:
        return None

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.3, 3.6), facecolor="#FFFFFF")

    # Left: Scenario NPV Comparison
    _style_ax(ax1, "FDP Scenario Comparison — After-Tax NPV ($MM)", "", "After-Tax NPV ($MM)")
    if comp:
        names = [str(c.get("scenario", ""))[:18] for c in comp[:6]]
        npvs = [float(c.get("npv_mmusd", 0.0)) for c in comp[:6]]
        rfs = [float(c.get("recovery_factor", 0.0)) * 100.0 for c in comp[:6]]
        colors = [SLATE if i == 0 else (GOLD if npvs[i] == max(npvs) else NAVY) for i in range(len(npvs))]
        bars = ax1.bar(range(len(names)), npvs, color=colors, width=0.55)
        ax1.set_xticks(range(len(names)))
        ax1.set_xticklabels(names, fontsize=7, rotation=14, ha="right")
        ax1.axhline(0, color=SLATE, linewidth=0.8)
        for bar, val, rf in zip(bars, npvs, rfs):
            y_pos = val + (max(abs(x) for x in npvs) * 0.03 if val >= 0 else -max(abs(x) for x in npvs) * 0.08)
            ax1.text(bar.get_x() + bar.get_width() / 2.0, y_pos, f"${val:,.1f}M\n({rf:.1f}% RF)", ha="center", va="bottom", fontsize=6.6, fontweight="bold", color=NAVY)
        y_max = max(npvs + [10.0]) * 1.25
        y_min = min(npvs + [0.0]) * 1.15
        ax1.set_ylim(y_min, y_max)

    # Right: Tornado Sensitivity OR SPE-PRMS P90-P50-P10 Uncertainty
    if tornado:
        _style_ax(ax2, "Value Driver Sensitivity Tornado (Delta NPV $MM)", "NPV Impact ($MM)", "")
        items = tornado[:6][::-1]
        base_npv = float(unc.get("npv_p50_mmusd") or (opt.get("economics") or {}).get("npv_mmusd") or 0.0)
        labels = [str(t.get("driver", t.get("parameter", t.get("label", ""))))[:22] for t in items]
        lows = [
            float(t["low_delta_mmusd"]) if "low_delta_mmusd" in t else float(t.get("low_npv_mmusd", base_npv)) - base_npv
            for t in items
        ]
        highs = [
            float(t["high_delta_mmusd"]) if "high_delta_mmusd" in t else float(t.get("high_npv_mmusd", base_npv)) - base_npv
            for t in items
        ]
        y_idx = np.arange(len(labels))
        ax2.barh(y_idx, lows, color=RED, alpha=0.82, height=0.55, label="Downside")
        ax2.barh(y_idx, highs, color=EMERALD, alpha=0.85, height=0.55, label="Upside")
        ax2.axvline(0, color=NAVY, linewidth=1.0)
        ax2.set_yticks(y_idx)
        ax2.set_yticklabels(labels, fontsize=7.2)
        ax2.legend(loc="lower right", fontsize=6.8, frameon=True, facecolor="#FFFFFF", edgecolor=GRID_C)
    elif unc:
        _style_ax(ax2, "SPE-PRMS Re-Simulated NPV Uncertainty ($MM)", "", "NPV ($MM)")
        lbls = ["P90 (Conservative)", "P50 (Best Est.)", "P10 (Upside)"]
        vals = [float(unc.get("npv_p90_mmusd", 0.0)), float(unc.get("npv_p50_mmusd", 0.0)), float(unc.get("npv_p10_mmusd", 0.0))]
        bars = ax2.bar(lbls, vals, color=[RED, NAVY, EMERALD], width=0.5)
        for b, v in zip(bars, vals):
            ax2.text(b.get_x() + b.get_width() / 2.0, v, f"${v:,.1f}M", ha="center", va="bottom", fontsize=7.5, fontweight="bold", color=NAVY)

    plt.tight_layout()
    return _fig_to_png(fig, dpi=160)
