"""[Phân hệ Đầu bếp AI] API gợi ý 3 món ăn và lập thực đơn tuần bằng Google Gemini."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Product
from ..schemas import MealPlanRequest, RecipeRequest
from ..services.gemini import generate_meal_plan, suggest_recipes
from ..services.promotions import ensure_promotion_campaign, serialize_products

router = APIRouter(prefix="/recipes", tags=["recipes"])


@router.post("/suggest")
async def suggest(body: RecipeRequest):
    if not body.ingredients:
        raise HTTPException(status_code=400, detail="Cần ít nhất một nguyên liệu")
    try:
        return await suggest_recipes(
            body.ingredients,
            body.servings,
            body.preference,
            body.max_time_minutes,
            body.variation,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/meal-plan")
async def meal_plan(body: MealPlanRequest, db: Session = Depends(get_db)):
    """Lập thực đơn 1-7 ngày theo mục tiêu dinh dưỡng và ngân sách, kèm danh sách đi chợ."""
    products = (
        db.query(Product)
        .filter(Product.is_active.is_(True), Product.stock > 0)
        .order_by(Product.id.asc())
        .all()
    )
    if not products:
        raise HTTPException(status_code=400, detail="Hiện chưa có sản phẩm khả dụng")

    catalog = [
        {
            "id": p.id,
            "name": p.name,
            "category": p.category,
            "price": p.price,
            "discount_percent": p.discount_percent,
            "unit": p.unit,
        }
        for p in products
    ]
    result = await generate_meal_plan(
        catalog,
        days=body.days,
        servings=body.servings,
        budget_vnd=body.budget_vnd,
        diet_goal=body.diet_goal,
    )
    campaign = ensure_promotion_campaign(db)
    serialized_by_id = {item["id"]: item for item in serialize_products(products, campaign)}
    enriched_shopping = [
        {
            "product": serialized_by_id[entry["product_id"]],
            "quantity": entry["quantity"],
        }
        for entry in result.get("shopping_list", [])
        if entry["product_id"] in serialized_by_id
    ]
    return {
        "summary": result.get("summary", ""),
        "estimated_cost": result.get("estimated_cost", 0),
        "days": result.get("days", []),
        "shopping_list": enriched_shopping,
        "model": result.get("model", "smart-meal-planner-fallback"),
    }
