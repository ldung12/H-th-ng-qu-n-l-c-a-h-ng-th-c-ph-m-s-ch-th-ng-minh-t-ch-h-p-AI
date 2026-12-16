"""[AI Gemini] Gọi Google Gemini API gợi ý thực đơn món Việt (kèm cơ chế fallback thông minh)."""

from __future__ import annotations

import json
import re

import httpx

from ..config import settings

MODELS = [
    settings.gemini_model,
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
]


def _extract_json(text: str) -> dict | list:
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE)
    match = re.search(r"(\{.*\}|\[.*\])", cleaned, flags=re.S)
    payload = match.group(1) if match else cleaned
    return json.loads(payload)


def _generate_fallback_recipes(ingredients: list[str], servings: int = 2, preference: str = "") -> dict:
    pref_clean = f" ({preference})" if preference else ""
    names = [re.sub(r"\s*\(.*?\)", "", item).strip() for item in ingredients]
    first_item = names[0] if names else "Rau củ tươi"
    second_item = names[1] if len(names) > 1 else "Gia vị thảo mộc"
    all_names = ", ".join(names)

    return {
        "recipes": [
            {
                "name": f"Món xào thanh đạm: {first_item} xào tỏi{pref_clean}",
                "time_minutes": 15,
                "difficulty": "dễ",
                "used_ingredients": names[:3],
                "extra_ingredients": ["Tỏi băm", "Dầu hào", "Hạt nêm", "Tiêu"],
                "steps": [
                    f"Sơ chế rửa sạch {all_names}, để ráo nước và cắt vừa ăn cho {servings} người.",
                    "Làm nóng chảo với 1 thìa dầu ăn, phi thơm tỏi băm đến khi vàng dậy mùi.",
                    f"Cho {first_item} và các nguyên liệu vào đảo nhanh tay trên lửa lớn trong 3-5 phút.",
                    "Nêm nếm gia vị vừa khẩu vị, rắc tiêu và dọn ra đĩa thưởng thức nóng.",
                ],
                "nutrition_note": f"Giàu chất xơ và vitamin tự nhiên, cung cấp năng lượng thanh nhẹ cho bữa ăn {servings} người.",
            },
            {
                "name": f"Canh tươi ngọt thanh với {first_item}{pref_clean}",
                "time_minutes": 20,
                "difficulty": "dễ",
                "used_ingredients": names[:2],
                "extra_ingredients": ["Hành lá", "Nước dùng", "Gia vị cơ bản"],
                "steps": [
                    "Đun sôi 800ml nước dùng trong nồi sạch.",
                    f"Thả {first_item} và các nguyên liệu kèm theo vào nấu chín vừa tới để giữ độ giòn và màu xanh tươi.",
                    "Nêm một thìa nhỏ nước mắm và hạt nêm cho vừa miệng.",
                    "Tắt bếp, thêm hành lá cắt khúc và múc ra tô canh ấm nóng.",
                ],
                "nutrition_note": "Giúp thanh nhiệt, bù nước và khoáng chất cho cơ thể sau ngày làm việc.",
            },
            {
                "name": f"Salad thực phẩm sạch trộn sốt dầu giấm{pref_clean}",
                "time_minutes": 10,
                "difficulty": "dễ",
                "used_ingredients": names[:4],
                "extra_ingredients": ["Dầu oliu", "Giấm táo", "Mật ong", "Muối hồng"],
                "steps": [
                    f"Rửa sạch các nguyên liệu ({all_names}), ngâm nước muối loãng 5 phút rồi để thật ráo.",
                    "Pha nước sốt: 2 thìa dầu oliu, 1 thìa giấm táo, 1 thìa mật ong và một nhúm muối, khuấy đều.",
                    "Cho tất cả rau quả vào tô lớn, rưới sốt và trộn nhẹ tay để không bị dập.",
                    "Để ngấm 3 phút rồi bày ra đĩa ăn kèm.",
                ],
                "nutrition_note": "Giữ trọn vẹn enzyme sống và vitamin tự nhiên, rất tốt cho hệ tiêu hóa và vóc dáng.",
            },
        ],
        "model": "Thực đơn thông minh (Thêm GEMINI_API_KEY trong api/.env để gọi Gemini 2.0)",
    }


async def suggest_recipes(ingredients: list[str], servings: int = 2, preference: str = "") -> dict:
    if not settings.gemini_api_key or settings.gemini_api_key.strip() in ("", "your_api_key_here"):
        return _generate_fallback_recipes(ingredients, servings, preference)

    prompt = f"""Bạn là đầu bếp thực phẩm sạch Việt Nam.
Nguyên liệu khách vừa mua: {", ".join(ingredients)}.
Khẩu phần: {servings} người.
Sở thích thêm: {preference or "không có"}.

Hãy gợi ý 3 món ăn ngon, thực tế, ưu tiên món Việt hoặc fusion nhẹ.
Chỉ trả về JSON đúng schema:
{{
  "recipes": [
    {{
      "name": "tên món",
      "time_minutes": 20,
      "difficulty": "dễ|vừa|khó",
      "used_ingredients": ["..."],
      "extra_ingredients": ["..."],
      "steps": ["bước 1", "bước 2"],
      "nutrition_note": "ghi chú dinh dưỡng ngắn"
    }}
  ]
}}
"""

    last_error = None
    async with httpx.AsyncClient(timeout=45) as client:
        for model in dict.fromkeys(MODELS):
            if not model:
                continue
            url = (
                "https://generativelanguage.googleapis.com/v1beta/models/"
                f"{model}:generateContent?key={settings.gemini_api_key}"
            )
            try:
                response = await client.post(
                    url,
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {"temperature": 0.7},
                    },
                )
                if response.status_code >= 400:
                    last_error = response.text
                    continue
                data = response.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                parsed = _extract_json(text)
                if isinstance(parsed, list):
                    parsed = {"recipes": parsed}
                parsed["model"] = model
                return parsed
            except Exception as exc:  # noqa: BLE001
                last_error = str(exc)
                continue

    # Nếu gọi Gemini bị lỗi (quota, kết nối mạng...), chuyển sang thực đơn thông minh dự phòng
    fallback = _generate_fallback_recipes(ingredients, servings, preference)
    fallback["model"] = f"Dự phòng thông minh (Lỗi kết nối Gemini: {last_error[:60] if last_error else 'Timeout'})"
    return fallback
