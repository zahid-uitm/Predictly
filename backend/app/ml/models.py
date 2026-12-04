"""Candidate forecasting models (Predictly.md §11.4, §11.6).

Both implement the ``Forecaster`` interface from ``app.ml.baselines``.

XGBoostForecaster
    Recursive multi-step forecaster: predicts day t+1, appends the prediction to
    the history, recomputes lag features, predicts t+2, ... It never accesses
    future actual sales. Exogenous features for future dates must be supplied
    (calendar is always known; weather/promotions are assumptions — see features.py).

    ``normalize=True`` divides the target and all target-derived features by the
    past-only 28-day rolling mean ("level"). Trees cannot extrapolate a trend;
    learning *relative* demand lets the level carry the trend.

SarimaForecaster
    Seasonal ARIMA (weekly season) on log sales via statsmodels SARIMAX, with
    optional exogenous calendar regressors. Missing (closed) days are handled by
    the Kalman filter.
"""

from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
import xgboost as xgb

from app.ml.baselines import Forecaster
from app.ml.features import make_features, target_features

_TARGET_COLS = list(target_features(pd.Series([0.0], index=pd.date_range("2024-01-01", periods=1))).columns)
_TAIL_DAYS = 400  # history needed to compute every lag (max lag 364 + rolling windows)

DEFAULT_XGB_PARAMS = dict(
    n_estimators=400, learning_rate=0.03, max_depth=4, subsample=0.8,
    colsample_bytree=0.8, min_child_weight=3, reg_lambda=1.0,
    objective="reg:squarederror", tree_method="hist", n_jobs=4,
)


class XGBoostForecaster(Forecaster):
    def __init__(self, feature_set: str = "B", params: dict | None = None, normalize: bool = True, seed: int = 0):
        self.feature_set = feature_set
        self.params = {**DEFAULT_XGB_PARAMS, **(params or {}), "random_state": seed}
        self.normalize = normalize
        self.name = f"xgboost_{feature_set}"

    # ---- design matrix
    def _design(self, y: pd.Series, exog: pd.DataFrame) -> tuple[pd.DataFrame, pd.Series]:
        X = make_features(y, exog, self.feature_set)
        level = X["roll_mean_28"].copy()
        if self.normalize:
            safe = level.where(level > 0)
            for c in _TARGET_COLS:
                if c != "roll_mean_28":
                    X[c] = X[c] / safe
            X = X.drop(columns=["roll_mean_28"])
        return X, level

    def fit(self, y: pd.Series, exog: pd.DataFrame | None = None):
        if exog is None:
            raise ValueError("XGBoostForecaster requires exogenous features (use features.build_exog).")
        X, level = self._design(y, exog.reindex(y.index))
        target = y / level if self.normalize else y
        mask = target.notna() & np.isfinite(target) & level.notna()
        self.model_ = xgb.XGBRegressor(**self.params)
        self.model_.fit(X[mask], target[mask])
        self.feature_names_ = list(X.columns)
        self.history_ = y.copy()
        self.train_range_ = (str(y.index.min().date()), str(y.index.max().date()))
        return self

    def predict(self, future_index: pd.DatetimeIndex, exog: pd.DataFrame | None = None) -> pd.Series:
        if exog is None:
            raise ValueError("Future exogenous features are required.")
        last = self.history_.index.max()
        if future_index.min() <= last:
            raise ValueError("Forecast dates must be after the training history.")
        full_idx = pd.date_range(self.history_.index.min(), future_index.max(), freq="D")
        y_ext = self.history_.reindex(full_idx)
        preds = {}
        for d in pd.date_range(last + pd.Timedelta(days=1), future_index.max(), freq="D"):
            tail = y_ext.loc[d - pd.Timedelta(days=_TAIL_DAYS): d]
            X, level = self._design(tail, exog.reindex(tail.index))
            p = float(self.model_.predict(X.loc[[d], self.feature_names_])[0])
            yhat = max(p * float(level.loc[d]) if self.normalize else p, 0.0)
            y_ext.loc[d] = yhat
            preds[d] = yhat
        return pd.Series(preds, name=self.name).reindex(future_index)

    def design_matrix(self, y: pd.Series, exog: pd.DataFrame) -> pd.DataFrame:
        """Feature matrix as seen by the model (for explanations)."""
        X, _ = self._design(y, exog.reindex(y.index))
        return X[self.feature_names_]


class SarimaForecaster(Forecaster):
    def __init__(
        self,
        order: tuple = (1, 0, 1),
        seasonal_order: tuple = (1, 1, 1, 7),
        exog_cols: list[str] | None = None,
        train_days: int = 730,
        name: str | None = None,
    ):
        self.order = order
        self.seasonal_order = seasonal_order
        self.exog_cols = exog_cols or []
        self.train_days = train_days
        self.name = name or ("sarimax" if self.exog_cols else "sarima")

    def fit(self, y: pd.Series, exog: pd.DataFrame | None = None):
        from statsmodels.tsa.statespace.sarimax import SARIMAX

        y = y.iloc[-self.train_days:].asfreq("D")
        endog = np.log1p(y)
        ex = None
        if self.exog_cols:
            if exog is None:
                raise ValueError("SARIMAX exog columns requested but no exog given.")
            ex = exog.reindex(y.index)[self.exog_cols].astype(float)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            self.res_ = SARIMAX(endog, exog=ex, order=self.order, seasonal_order=self.seasonal_order,
                                enforce_stationarity=False, enforce_invertibility=False).fit(disp=False, maxiter=50)
        self.last_ = y.index.max()
        return self

    def predict(self, future_index: pd.DatetimeIndex, exog: pd.DataFrame | None = None) -> pd.Series:
        steps_idx = pd.date_range(self.last_ + pd.Timedelta(days=1), future_index.max(), freq="D")
        ex = exog.reindex(steps_idx)[self.exog_cols].astype(float) if self.exog_cols else None
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            fc = self.res_.get_forecast(len(steps_idx), exog=ex).predicted_mean
        vals = np.clip(np.expm1(np.asarray(fc)), 0, None)
        return pd.Series(vals, index=steps_idx, name=self.name).reindex(future_index)
