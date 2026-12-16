"""[Phân hệ Khuyến mãi] API cấu hình chiến dịch Ưu đãi mỗi ngày và sản phẩm loại trừ."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import require_permission
from ..models import Product, User
from ..schemas import PromotionCampaignUpdate
from ..services.promotions import (
    business_today,
    campaign_is_active,
    ensure_promotion_campaign,
)

router = APIRouter(prefix="/promotions", tags=["promotions"])


def _campaign_payload(campaign):
    return {
        "name": campaign.name,
        "starts_on": campaign.starts_on.isoformat(),
        "ends_on": campaign.ends_on.isoformat(),
        "last_day": (campaign.ends_on - timedelta(days=1)).isoformat(),
        "max_discount_percent": min(100, campaign.max_discount_percent),
        "is_active": campaign.is_active,
        "excluded_product_ids": campaign.excluded_product_ids or [],
        "active": campaign_is_active(campaign, business_today()),
    }


@router.get("/current")
def current_promotion(db: Session = Depends(get_db)):
    campaign = ensure_promotion_campaign(db)
    return _campaign_payload(campaign)


@router.put("/current")
def update_promotion(
    body: PromotionCampaignUpdate,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("promotions:manage")),
):
    if body.last_day < body.starts_on:
        raise HTTPException(status_code=400, detail="Ngày kết thúc không được trước ngày bắt đầu")
    excluded_ids = sorted(set(body.excluded_product_ids))
    if any(product_id <= 0 for product_id in excluded_ids):
        raise HTTPException(status_code=400, detail="Danh sách sản phẩm loại trừ không hợp lệ")
    existing_ids = {
        product_id
        for (product_id,) in db.query(Product.id).filter(Product.id.in_(excluded_ids)).all()
    } if excluded_ids else set()
    if existing_ids != set(excluded_ids):
        raise HTTPException(status_code=400, detail="Có sản phẩm loại trừ không tồn tại")
    campaign = ensure_promotion_campaign(db)
    campaign.starts_on = body.starts_on
    campaign.ends_on = body.last_day + timedelta(days=1)
    campaign.max_discount_percent = body.max_discount_percent
    campaign.is_active = body.is_active
    campaign.excluded_product_ids = excluded_ids
    db.commit()
    db.refresh(campaign)
    return _campaign_payload(campaign)
