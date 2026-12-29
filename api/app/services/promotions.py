"""[Nghiệp vụ Khuyến mãi] Tính % giảm giá hằng ngày theo chiến dịch và serialize giá ưu đãi sản phẩm."""

import calendar
import hashlib
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from ..models import Product, PromotionCampaign
from ..schemas import ProductOut

BUSINESS_TIMEZONE = ZoneInfo("Asia/Ho_Chi_Minh")


def business_today() -> date:
    return datetime.now(BUSINESS_TIMEZONE).date()


def add_months(value: date, months: int) -> date:
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def ensure_promotion_campaign(db: Session) -> PromotionCampaign:
    campaign = db.get(PromotionCampaign, 1)
    if campaign is None:
        start_date = business_today()
        campaign = PromotionCampaign(
            id=1,
            name="Ưu đãi mỗi ngày",
            starts_on=start_date,
            ends_on=add_months(start_date, 3),
            max_discount_percent=40,
            is_active=True,
        )
        db.add(campaign)
        db.commit()
        db.refresh(campaign)
    return campaign


def campaign_is_active(campaign: PromotionCampaign, today: date | None = None) -> bool:
    current_date = today or business_today()
    return campaign.is_active and campaign.starts_on <= current_date < campaign.ends_on


def daily_promotion_percent(
    product_id: int,
    campaign: PromotionCampaign,
    today: date | None = None,
) -> float:
    current_date = today or business_today()
    if not campaign_is_active(campaign, current_date):
        return 0
    if product_id in (campaign.excluded_product_ids or []):
        return 0

    maximum = max(0.0, min(100.0, float(campaign.max_discount_percent or 0)))
    if maximum == 0:
        return 0

    tiers = [float(percent) for percent in range(5, int(maximum) + 1, 5)]
    if not tiers or tiers[-1] != maximum:
        tiers.append(maximum)
    seed = f"{campaign.id}:{current_date.isoformat()}:{product_id}".encode("utf-8")
    random_index = int.from_bytes(hashlib.sha256(seed).digest()[:8], "big") % len(tiers)
    return tiers[random_index]


def effective_discount_percent(
    product: Product,
    campaign: PromotionCampaign,
    today: date | None = None,
) -> float:
    manual_discount = float(product.discount_percent or 0)
    daily_discount = daily_promotion_percent(product.id, campaign, today)
    if campaign_is_active(campaign, today) and daily_discount > 0:
        return daily_discount
    return manual_discount


def serialize_product(
    product: Product,
    campaign: PromotionCampaign,
    today: date | None = None,
    rating_info: tuple[float, int] | None = None,
) -> dict[str, object]:
    result = ProductOut.model_validate(product).model_dump()
    result["promotion_discount_percent"] = daily_promotion_percent(
        product.id, campaign, today
    )
    if rating_info:
        result["avg_rating"] = round(float(rating_info[0]), 1)
        result["review_count"] = int(rating_info[1])
    return result


def serialize_products(
    products: list[Product],
    campaign: PromotionCampaign,
    ratings_by_product: dict[int, tuple[float, int]] | None = None,
) -> list[dict[str, object]]:
    today = business_today()
    return [
        serialize_product(
            product,
            campaign,
            today,
            ratings_by_product.get(product.id) if ratings_by_product else None,
        )
        for product in products
    ]
