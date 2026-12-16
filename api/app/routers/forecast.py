"""[Phân hệ AI Dự báo] API dự báo nhu cầu nhập hàng 7 ngày tới và đánh giá sai số MAE/RMSE/WAPE."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import require_permission
from ..models import User
from ..schemas import ForecastRow
from ..services.forecast import evaluate_forecast_models, forecast_restock

router = APIRouter(prefix="/forecast", tags=["forecast"])


@router.get("", response_model=list[ForecastRow])
def get_forecast(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("forecast:read")),
):
    return forecast_restock(db)


@router.get("/evaluation")
def get_forecast_evaluation(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("forecast:read")),
):
    return evaluate_forecast_models(db)
