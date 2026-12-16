"""[Phân hệ Đầu bếp AI] API gợi ý 3 món ăn từ nguyên liệu trong giỏ hàng bằng Google Gemini."""

from fastapi import APIRouter, HTTPException

from ..schemas import RecipeRequest
from ..services.gemini import suggest_recipes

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
