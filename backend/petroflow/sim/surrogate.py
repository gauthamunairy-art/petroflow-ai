"""Phase 4.2–4.3: Lightweight Gaussian Process Surrogate with K-Fold Validation Gates.

Zero heavy ML dependencies (pure NumPy/SciPy so 512 MB Render containers stay lean).
Enforces explicit validation gates:
- K-fold R² and relative RMSE% reported honestly
- Bounding-hull extrapolation detection (`in_hull`)
- Rejects silently-bad surrogates by marking `gate_passed = False` so optimizer falls back to physics.
"""

from __future__ import annotations

from typing import Any

import numpy as np


class GaussianProcessSurrogate:
    """RBF Gaussian Process regressor with predictive mean, predictive std, and K-fold CV gates."""

    def __init__(self, length_scale: float = 1.2, noise: float = 1e-3) -> None:
        self.length_scale = float(length_scale)
        self.noise = float(noise)
        self.x_mean: np.ndarray | None = None
        self.x_std: np.ndarray | None = None
        self.y_mean: float = 0.0
        self.y_std: float = 1.0
        self.x_min: np.ndarray | None = None
        self.x_max: np.ndarray | None = None
        self.x_train_n: np.ndarray | None = None
        self.alpha: np.ndarray | None = None
        self.l_chol: np.ndarray | None = None

    def _kernel(self, xa: np.ndarray, xb: np.ndarray) -> np.ndarray:
        sq = np.sum((xa[:, None, :] - xb[None, :, :]) ** 2, axis=-1)
        return np.exp(-0.5 * sq / (self.length_scale**2))

    def fit(self, X: np.ndarray, y: np.ndarray) -> "GaussianProcessSurrogate":
        X = np.asarray(X, dtype=float)
        y = np.asarray(y, dtype=float).ravel()
        self.x_min = np.min(X, axis=0)
        self.x_max = np.max(X, axis=0)
        self.x_mean = np.mean(X, axis=0)
        self.x_std = np.where(np.std(X, axis=0) > 1e-9, np.std(X, axis=0), 1.0)
        self.y_mean = float(np.mean(y))
        self.y_std = float(np.std(y)) if float(np.std(y)) > 1e-9 else 1.0

        xn = (X - self.x_mean) / self.x_std
        yn = (y - self.y_mean) / self.y_std
        K = self._kernel(xn, xn) + (self.noise + 1e-6) * np.eye(len(xn))
        self.l_chol = np.linalg.cholesky(K)
        v = np.linalg.solve(self.l_chol, yn)
        self.alpha = np.linalg.solve(self.l_chol.T, v)
        self.x_train_n = xn
        return self

    def is_in_hull(self, X: np.ndarray) -> np.ndarray:
        if self.x_min is None or self.x_max is None:
            return np.zeros(len(X), dtype=bool)
        X = np.asarray(X, dtype=float)
        tol = 0.05 * np.maximum(self.x_max - self.x_min, 1e-6)
        return np.all((X >= self.x_min - tol) & (X <= self.x_max + tol), axis=1)

    def predict(self, X: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        if self.x_train_n is None or self.alpha is None or self.l_chol is None or self.x_mean is None or self.x_std is None:
            raise RuntimeError("Surrogate must be fitted before calling predict()")
        X = np.asarray(X, dtype=float)
        xn = (X - self.x_mean) / self.x_std
        k_s = self._kernel(xn, self.x_train_n)
        mu_n = k_s @ self.alpha
        v = np.linalg.solve(self.l_chol, k_s.T)
        var_n = np.maximum(1.0 - np.sum(v**2, axis=0), 1e-9)
        mu = mu_n * self.y_std + self.y_mean
        std = np.sqrt(var_n) * self.y_std
        return mu, std


def train_and_validate_surrogate(
    X: np.ndarray,
    y: np.ndarray,
    *,
    r2_gate: float = 0.75,
    rel_rmse_gate_pct: float = 15.0,
) -> tuple[GaussianProcessSurrogate | None, dict[str, Any]]:
    """Train GP surrogate and run Leave-One-Out / K-Fold CV validation gate (Phase 4.3)."""
    X = np.asarray(X, dtype=float)
    y = np.asarray(y, dtype=float).ravel()
    n = len(y)
    if n < 6 or float(np.std(y)) < 1e-6:
        return None, {
            "status": "SKIPPED_INSUFFICIENT_DATA",
            "gate_passed": False,
            "n_train": n,
            "cv_r2": None,
            "cv_rel_rmse_pct": None,
            "detail": f"Need >= 6 varied training runs for K-fold surrogate validation (got {n}).",
        }

    k_folds = min(5, n)
    preds = np.zeros(n, dtype=float)
    for f in range(k_folds):
        val_mask = (np.arange(n) % k_folds) == f
        tr_mask = ~val_mask
        gp_f = GaussianProcessSurrogate().fit(X[tr_mask], y[tr_mask])
        p_mu, _ = gp_f.predict(X[val_mask])
        preds[val_mask] = p_mu

    ss_res = float(np.sum((y - preds) ** 2))
    ss_tot = float(np.sum((y - float(np.mean(y))) ** 2))
    r2 = 1.0 - ss_res / max(ss_tot, 1e-12)
    rmse = float(np.sqrt(np.mean((y - preds) ** 2)))
    scale = max(float(np.max(np.abs(y))), float(np.ptp(y)), 1.0)
    rel_rmse_pct = (rmse / scale) * 100.0

    gate_ok = bool(r2 >= r2_gate and rel_rmse_pct <= rel_rmse_gate_pct)
    model = GaussianProcessSurrogate().fit(X, y)
    return model, {
        "status": "PASSED" if gate_ok else "BLOCKED_LOW_ACCURACY",
        "gate_passed": gate_ok,
        "method": f"{k_folds}-Fold CV RBF Gaussian Process",
        "n_train": n,
        "cv_r2": round(r2, 3),
        "cv_rel_rmse_pct": round(rel_rmse_pct, 2),
        "r2_threshold": r2_gate,
        "rel_rmse_threshold_pct": rel_rmse_gate_pct,
        "detail": (
            f"K-fold R²={r2:.3f}, Rel-RMSE={rel_rmse_pct:.1f}% "
            f"({'PASSED' if gate_ok else 'FAILED — falling back to direct physics'})"
        ),
    }
