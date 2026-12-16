"""[AI XGBoost] Xử lý chuỗi thời gian 90 ngày (lag/rolling), dự báo 7 ngày và backtest tính MAE, RMSE, WAPE."""

from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from sqlalchemy import and_, func
from sqlalchemy.orm import Session
from xgboost import XGBRegressor

from ..models import Order, OrderItem, Product

_FORECAST_CACHE: dict[tuple[object, ...], list[dict]] = {}
BUSINESS_TIMEZONE = ZoneInfo("Asia/Ho_Chi_Minh")


def _daily_sales(db: Session) -> pd.DataFrame:
    rows = (
        db.query(
            Order.created_at,
            OrderItem.product_id,
            OrderItem.quantity,
        )
        .join(OrderItem, OrderItem.order_id == Order.id)
        .filter(
            Order.status != "cancelled",
            and_(Order.payment_method == "sepay", Order.payment_status == "paid"),
        )
        .all()
    )
    if not rows:
        return pd.DataFrame(columns=["date", "product_id", "qty"])

    frame = pd.DataFrame(rows, columns=["created_at", "product_id", "qty"])
    frame["date"] = (
        pd.to_datetime(frame["created_at"], utc=True)
        .dt.tz_convert(BUSINESS_TIMEZONE)
        .dt.tz_localize(None)
        .dt.floor("D")
    )
    daily = frame.groupby(["product_id", "date"], as_index=False)["qty"].sum()
    return daily


def _features(series: pd.Series) -> tuple[pd.DataFrame, pd.Series] | None:
    frame = series.rename("y").to_frame()
    frame["dow"] = frame.index.dayofweek
    frame["week"] = frame.index.isocalendar().week.astype(int)
    frame["lag_1"] = frame["y"].shift(1)
    frame["lag_7"] = frame["y"].shift(7)
    frame["roll_7"] = frame["y"].shift(1).rolling(7).mean()
    frame["roll_14"] = frame["y"].shift(1).rolling(14).mean()
    frame = frame.dropna()
    if len(frame) < 16:
        return None
    x = frame[["dow", "week", "lag_1", "lag_7", "roll_7", "roll_14"]]
    y = frame["y"]
    return x, y


def _predict_next_7(series: pd.Series) -> tuple[float, str]:
    featured = _features(series)
    history = series.iloc[-7:].sum() if len(series) else 0.0

    if featured is None:
        weekly = float(np.round(max(history, series.mean() * 7 if len(series) else 0), 1))
        return weekly, "moving-average"

    x, y = featured
    model = XGBRegressor(
        n_estimators=80,
        max_depth=3,
        learning_rate=0.12,
        subsample=0.9,
        colsample_bytree=0.9,
        objective="reg:squarederror",
        n_jobs=1,
        random_state=42,
    )
    model.fit(x, y)

    values = list(series.astype(float))
    start = series.index.max() + timedelta(days=1)
    preds: list[float] = []
    for i in range(7):
        day = start + timedelta(days=i)
        lag_1 = values[-1]
        lag_7 = values[-7] if len(values) >= 7 else lag_1
        roll_7 = float(np.mean(values[-7:]))
        roll_14 = float(np.mean(values[-14:])) if len(values) >= 14 else roll_7
        row = pd.DataFrame(
            [
                {
                    "dow": day.dayofweek,
                    "week": int(day.isocalendar().week),
                    "lag_1": lag_1,
                    "lag_7": lag_7,
                    "roll_7": roll_7,
                    "roll_14": roll_14,
                }
            ]
        )
        pred = float(max(0.0, model.predict(row)[0]))
        preds.append(pred)
        values.append(pred)
    return float(np.round(sum(preds), 1)), "xgboost"


def forecast_restock(db: Session) -> list[dict]:
    today = pd.Timestamp(datetime.now(BUSINESS_TIMEZONE).date())
    product_stats = (
        db.query(
            func.count(Product.id),
            func.coalesce(func.sum(Product.stock), 0),
            func.coalesce(func.sum(Product.min_stock), 0),
        )
        .filter(Product.is_active == 1)
        .one()
    )
    order_stats = (
        db.query(
            func.count(OrderItem.id),
            func.coalesce(func.sum(OrderItem.quantity), 0),
        )
        .join(Order, Order.id == OrderItem.order_id)
        .filter(
            Order.status != "cancelled",
            and_(Order.payment_method == "sepay", Order.payment_status == "paid"),
        )
        .one()
    )
    cache_key = (
        today.date().isoformat(),
        int(product_stats[0] or 0),
        int(product_stats[1] or 0),
        int(product_stats[2] or 0),
        int(order_stats[0] or 0),
        int(order_stats[1] or 0),
    )
    cached = _FORECAST_CACHE.get(cache_key)
    if cached is not None:
        return cached

    daily = _daily_sales(db)
    products = db.query(Product).filter(Product.is_active == 1).all()
    last_7_start = today - timedelta(days=7)

    results: list[dict] = []
    for product in products:
        series = pd.Series(dtype=float)
        if not daily.empty:
            subset = daily[daily["product_id"] == product.id].set_index("date")["qty"]
            if not subset.empty:
                full_idx = pd.date_range(subset.index.min(), today - timedelta(days=1), freq="D")
                series = subset.reindex(full_idx, fill_value=0)

        last_7 = float(series[series.index >= last_7_start].sum()) if len(series) else 0.0
        predicted, model_name = _predict_next_7(series) if len(series) else (float(product.min_stock), "baseline")
        suggested = int(max(0, np.ceil(predicted - product.stock)))
        if product.stock <= product.min_stock:
            suggested = max(suggested, product.min_stock)

        if suggested >= product.min_stock * 1.5 or product.stock <= product.min_stock * 0.5:
            urgency = "cao"
        elif suggested > 0 or product.stock <= product.min_stock:
            urgency = "trung bình"
        else:
            urgency = "thấp"

        results.append(
            {
                "product_id": product.id,
                "product_name": product.name,
                "emoji": product.emoji,
                "category": product.category,
                "unit": product.unit,
                "current_stock": product.stock,
                "min_stock": product.min_stock,
                "last_7_days_sold": round(last_7, 1),
                "predicted_next_7_days": predicted,
                "suggested_restock": suggested,
                "urgency": urgency,
                "model": model_name,
            }
        )

    urgency_rank = {"cao": 0, "trung bình": 1, "thấp": 2}
    results.sort(key=lambda row: (urgency_rank[row["urgency"]], -row["suggested_restock"]))
    _FORECAST_CACHE.clear()
    _FORECAST_CACHE[cache_key] = results
    return results


def evaluate_forecast_models(db: Session, test_days: int = 14) -> dict:
    """Backtest XGBoost on the most recent ``test_days`` and report MAE, RMSE, and WAPE."""
    today = pd.Timestamp(datetime.now(BUSINESS_TIMEZONE).date())
    daily = _daily_sales(db)
    products = db.query(Product).filter(Product.is_active == 1).all()

    all_actual: list[float] = []
    all_pred: list[float] = []
    daily_totals: dict[str, list[float]] = {}
    product_metrics: list[dict] = []

    for product in products:
        if daily.empty:
            continue
        subset = daily[daily["product_id"] == product.id].set_index("date")["qty"]
        if subset.empty:
            continue
        full_idx = pd.date_range(subset.index.min(), today - timedelta(days=1), freq="D")
        series = subset.reindex(full_idx, fill_value=0).astype(float)
        featured = _features(series)
        if featured is None:
            continue
        x, y = featured
        if len(x) < test_days + 10:
            continue

        x_train, x_test = x.iloc[:-test_days], x.iloc[-test_days:]
        y_train, y_test = y.iloc[:-test_days], y.iloc[-test_days:]

        model = XGBRegressor(
            n_estimators=80,
            max_depth=3,
            learning_rate=0.12,
            subsample=0.9,
            colsample_bytree=0.9,
            objective="reg:squarederror",
            n_jobs=1,
            random_state=42,
        )
        model.fit(x_train, y_train)
        preds = np.maximum(0.0, model.predict(x_test))

        actual_vals = y_test.to_numpy(dtype=float)
        err = actual_vals - preds
        mae = float(np.mean(np.abs(err)))
        rmse = float(np.sqrt(np.mean(err ** 2)))
        total_actual = float(np.sum(actual_vals))
        wape = float(np.sum(np.abs(err)) / total_actual * 100) if total_actual > 0 else 0.0

        all_actual.extend(actual_vals.tolist())
        all_pred.extend(preds.tolist())
        for day_ts, act, prd in zip(y_test.index, actual_vals, preds):
            key = day_ts.strftime("%Y-%m-%d")
            bucket = daily_totals.setdefault(key, [0.0, 0.0])
            bucket[0] += float(act)
            bucket[1] += float(prd)

        product_metrics.append(
            {
                "product_id": product.id,
                "product_name": product.name,
                "emoji": product.emoji,
                "actual_total": round(total_actual, 1),
                "predicted_total": round(float(np.sum(preds)), 1),
                "mae": round(mae, 2),
                "rmse": round(rmse, 2),
                "wape": round(wape, 1),
            }
        )

    if not all_actual:
        return {
            "test_days": test_days,
            "evaluated_products": 0,
            "mae": 0.0,
            "rmse": 0.0,
            "wape": 0.0,
            "daily_comparison": [],
            "top_products": [],
        }

    act_arr = np.array(all_actual, dtype=float)
    pred_arr = np.array(all_pred, dtype=float)
    err_arr = act_arr - pred_arr
    overall_mae = float(np.mean(np.abs(err_arr)))
    overall_rmse = float(np.sqrt(np.mean(err_arr ** 2)))
    overall_sum = float(np.sum(act_arr))
    overall_wape = float(np.sum(np.abs(err_arr)) / overall_sum * 100) if overall_sum > 0 else 0.0

    daily_comparison = [
        {"date": day, "actual": round(vals[0], 1), "predicted": round(vals[1], 1)}
        for day, vals in sorted(daily_totals.items())
    ]
    product_metrics.sort(key=lambda item: item["actual_total"], reverse=True)

    return {
        "test_days": test_days,
        "evaluated_products": len(product_metrics),
        "mae": round(overall_mae, 2),
        "rmse": round(overall_rmse, 2),
        "wape": round(overall_wape, 1),
        "daily_comparison": daily_comparison,
        "top_products": product_metrics[:8],
    }
