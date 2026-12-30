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


def _generate_fallback_recipes(
    ingredients: list[str],
    servings: int = 2,
    preference: str = "",
    max_time_minutes: int | None = None,
    variation: int = 0,
) -> dict:
    pref_clean = f" ({preference})" if preference else ""
    names = [re.sub(r"\s*\(.*?\)", "", item).strip() for item in ingredients]
    first_item = names[0] if names else "Rau củ tươi"
    second_item = names[1] if len(names) > 1 else "Gia vị thảo mộc"
    all_names = ", ".join(names)

    cap = lambda mins: min(mins, max_time_minutes) if max_time_minutes else mins  # noqa: E731

    sets = [
        [
            {
                "name": f"Món xào thanh đạm: {first_item} xào tỏi{pref_clean}",
                "time_minutes": cap(15),
                "difficulty": "dễ",
                "calories_per_serving": 290,
                "macros": "Đạm ~14g · Tinh bột ~26g · Béo ~12g",
                "used_ingredients": names[:3],
                "extra_ingredients": ["Tỏi Lý Sơn", "Dầu oliu extra virgin", "Nước mắm nhĩ"],
                "steps": [
                    f"Sơ chế rửa sạch {all_names}, để ráo nước và cắt vừa ăn cho {servings} người.",
                    "Làm nóng chảo với 1 thìa dầu oliu, phi thơm tỏi băm đến khi vàng dậy mùi.",
                    f"Cho {first_item} và các nguyên liệu vào đảo nhanh tay trên lửa lớn trong 3-5 phút.",
                    "Nêm nếm gia vị vừa khẩu vị, rắc tiêu và dọn ra đĩa thưởng thức nóng.",
                ],
                "nutrition_note": f"Giàu chất xơ và vitamin tự nhiên, cung cấp năng lượng thanh nhẹ cho bữa ăn {servings} người.",
            },
            {
                "name": f"Canh tươi ngọt thanh với {first_item}{pref_clean}",
                "time_minutes": cap(20),
                "difficulty": "dễ",
                "calories_per_serving": 210,
                "macros": "Đạm ~12g · Tinh bột ~22g · Béo ~6g",
                "used_ingredients": names[:2],
                "extra_ingredients": ["Hành tây", "Nước mắm nhĩ", "Hạt nêm"],
                "steps": [
                    "Đun sôi 800ml nước dùng trong nồi sạch.",
                    f"Thả {first_item} và {second_item} vào nấu chín vừa tới để giữ độ giòn và màu xanh tươi.",
                    "Nêm một thìa nhỏ nước mắm nhĩ cho vị ngọt thanh.",
                    "Tắt bếp, thêm hành và múc ra tô canh ấm nóng.",
                ],
                "nutrition_note": "Giúp thanh nhiệt, bù nước và khoáng chất cho cơ thể.",
            },
            {
                "name": f"Salad thực phẩm sạch trộn sốt dầu giấm{pref_clean}",
                "time_minutes": cap(10),
                "difficulty": "dễ",
                "calories_per_serving": 240,
                "macros": "Đạm ~8g · Tinh bột ~18g · Béo ~14g",
                "used_ingredients": names[:4],
                "extra_ingredients": ["Dầu oliu extra virgin", "Mật ong hoa cà phê", "Giấm táo"],
                "steps": [
                    f"Rửa sạch các nguyên liệu ({all_names}), ngâm nước muối loãng 5 phút rồi để thật ráo.",
                    "Pha nước sốt: 2 thìa dầu oliu, 1 thìa giấm táo, 1 thìa mật ong và một nhúm muối, khuấy đều.",
                    "Cho tất cả vào tô lớn, rưới sốt và trộn nhẹ tay.",
                    "Để ngấm 3 phút rồi bày ra đĩa ăn kèm.",
                ],
                "nutrition_note": "Giữ trọn vẹn enzyme sống và vitamin tự nhiên, rất tốt cho hệ tiêu hóa.",
            },
        ],
        [
            {
                "name": f"{first_item} hấp gừng thanh mát{pref_clean}",
                "time_minutes": cap(15),
                "difficulty": "dễ",
                "calories_per_serving": 230,
                "macros": "Đạm ~16g · Tinh bột ~20g · Béo ~7g",
                "used_ingredients": names[:3],
                "extra_ingredients": ["Tỏi Lý Sơn", "Nước mắm nhĩ", "Gừng tươi"],
                "steps": [
                    f"Rửa sạch {all_names}, thái miếng vừa ăn và xếp đều lên xửng hấp.",
                    "Rắc vài sợi gừng và tỏi băm lên bề mặt để tăng hương thơm.",
                    "Hấp cách thủy 6–8 phút trên lửa vừa để giữ trọn vị ngọt tự nhiên.",
                    "Chấm cùng nước mắm pha tỏi ớt khi dùng nóng.",
                ],
                "nutrition_note": "Hạn chế tối đa dầu mỡ, bảo toàn vitamin tan trong nước.",
            },
            {
                "name": f"Cơm trộn gạo lứt cùng {first_item} & {second_item}{pref_clean}",
                "time_minutes": cap(25),
                "difficulty": "vừa",
                "calories_per_serving": 410,
                "macros": "Đạm ~22g · Tinh bột ~48g · Béo ~11g",
                "used_ingredients": names[:4],
                "extra_ingredients": ["Gạo lứt huyết rồng", "Trứng gà đồi", "Dầu oliu extra virgin"],
                "steps": [
                    "Nấu sẵn cơm gạo lứt dẻo thơm.",
                    f"Áp chảo nhanh {first_item} và {second_item} với 1 thìa dầu oliu.",
                    "Chiên ốp la trứng gà đồi vừa chín tới.",
                    "Xếp tất cả lên bát cơm nóng, rưới nhẹ nước tương và trộn đều.",
                ],
                "nutrition_note": "Cân bằng tinh bột chậm, chất xơ và protein cho bữa ăn đủ chất.",
            },
            {
                "name": f"Nộm trộn chua ngọt từ {first_item}{pref_clean}",
                "time_minutes": cap(12),
                "difficulty": "dễ",
                "calories_per_serving": 195,
                "macros": "Đạm ~7g · Tinh bột ~24g · Béo ~6g",
                "used_ingredients": names[:3],
                "extra_ingredients": ["Hạt điều rang mộc", "Mật ong hoa cà phê", "Nước mắm nhĩ"],
                "steps": [
                    f"Sơ chế thái sợi hoặc cắt lát mỏng {all_names}.",
                    "Pha nước trộn: 1 thìa nước mắm nhĩ, 1 thìa mật ong, 1 thìa nước cốt chanh và tỏi ớt.",
                    "Trộn đều nguyên liệu với nước sốt trước khi ăn 5 phút.",
                    "Rắc thêm hạt điều rang giã dập lên trên để tăng độ bùi.",
                ],
                "nutrition_note": "Ít calo, giàu chất chống oxy hóa và chất béo tốt từ hạt.",
            },
        ],
    ]

    chosen = sets[variation % len(sets)]
    return {
        "recipes": chosen,
        "model": "Thực đơn thông minh (Thêm GEMINI_API_KEY trong api/.env để gọi Gemini 2.0)",
    }


async def suggest_recipes(
    ingredients: list[str],
    servings: int = 2,
    preference: str = "",
    max_time_minutes: int | None = None,
    variation: int = 0,
) -> dict:
    if not settings.gemini_api_key or settings.gemini_api_key.strip() in ("", "your_api_key_here"):
        return _generate_fallback_recipes(ingredients, servings, preference, max_time_minutes, variation)

    time_constraint = f"Thời gian nấu tối đa: {max_time_minutes} phút/món." if max_time_minutes else ""
    variation_note = f"Hãy ưu tiên gợi ý các món khác biệt (lượt gợi ý #{variation + 1})." if variation > 0 else ""

    prompt = f"""Bạn là đầu bếp thực phẩm sạch Việt Nam.
Nguyên liệu khách vừa mua: {", ".join(ingredients)}.
Khẩu phần: {servings} người.
Sở thích / chế độ ăn: {preference or "không có"}.
{time_constraint}
{variation_note}

Hãy gợi ý 3 món ăn ngon, thực tế, ưu tiên món Việt hoặc fusion nhẹ.
Chỉ trả về JSON đúng schema:
{{
  "recipes": [
    {{
      "name": "tên món",
      "time_minutes": 20,
      "difficulty": "dễ|vừa|khó",
      "calories_per_serving": 320,
      "macros": "Đạm ~18g · Tinh bột ~30g · Béo ~10g",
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
                        "generationConfig": {"temperature": 0.85 if variation > 0 else 0.7},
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
    fallback = _generate_fallback_recipes(ingredients, servings, preference, max_time_minutes, variation)
    fallback["model"] = f"Dự phòng thông minh (Lỗi kết nối Gemini: {last_error[:60] if last_error else 'Timeout'})"
    return fallback


def _fallback_diet_filter(products: list[dict], diet_goal: str, limit: int = 8) -> dict:
    goal = diet_goal.lower().strip()

    is_vegan = any(k in goal for k in ("chay", "vegan", "vegetarian", "thực vật"))
    is_protein = any(k in goal for k in ("đạm", "protein", "tăng cơ", "gym", "thể hình"))
    is_low_sugar = any(k in goal for k in ("ít đường", "tiểu đường", "tim mạch", "huyết áp", "nhạt"))
    is_eat_clean = any(k in goal for k in ("eat clean", "giảm cân", "giữ dáng", "ít calo", "healthy", "thanh đạm"))

    scored: list[tuple[int, dict, str]] = []
    for prod in products:
        name_l = prod["name"].lower()
        cat_l = prod["category"].lower()
        desc_l = (prod.get("description") or "").lower()
        text = f"{name_l} {cat_l} {desc_l}"

        if is_vegan:
            if "thịt" in cat_l or "hải sản" in cat_l or any(x in name_l for x in ("gà", "bò", "vịt", "cá", "tôm", "trứng", "sữa tươi", "phô mai", "nước mắm")):
                continue
            score = 3 if ("rau" in cat_l or "ngũ cốc" in cat_l or "đậu" in name_l) else 2
            reason = "100% nguồn gốc thực vật, giàu chất xơ & đạm thực vật" if "đậu" in name_l or "quinoa" in name_l else "Thực phẩm thuần thực vật tươi sạch"
            scored.append((score, prod, reason))
        elif is_protein:
            if any(x in name_l for x in ("ức gà", "cá hồi", "thịt bò", "tôm", "cá basa", "trứng", "đậu hũ", "quinoa", "ức vịt")):
                scored.append((5, prod, "Giàu protein chất lượng cao hỗ trợ phục hồi & tăng cơ"))
            elif "rau" in cat_l or "yến mạch" in name_l or "hạt" in name_l:
                scored.append((2, prod, "Bổ sung chất xơ, vitamin và tinh bột chậm đi kèm bữa đạm"))
        elif is_low_sugar:
            if any(x in name_l for x in ("mật ong", "xoài", "nho", "dâu", "chuối", "dưa hấu")):
                continue
            if "rau" in cat_l or any(x in name_l for x in ("gạo lứt", "yến mạch", "quinoa", "cá hồi", "bơ", "đậu", "hạt điều", "dầu oliu")):
                scored.append((5, prod, "Chỉ số đường huyết (GI) thấp, giàu chất xơ & chất béo tốt"))
            elif "trứng" in name_l or "ức gà" in name_l or "cá" in name_l:
                scored.append((3, prod, "Không chứa đường, giàu đạm nạc an toàn cho đường huyết"))
        elif is_eat_clean:
            if any(x in name_l for x in ("phô mai", "mật ong")):
                continue
            if any(x in text for x in ("hữu cơ", "organic", "ức gà", "cá hồi", "gạo lứt", "yến mạch", "quinoa", "bơ", "bông cải", "bina", "cải ngọt", "dầu oliu")):
                scored.append((5, prod, "Ít calo, giàu vi chất & chất béo lành mạnh chuẩn Eat Clean"))
            elif "rau" in cat_l or "trái cây" in cat_l:
                scored.append((3, prod, "Tươi sạch tự nhiên, ít năng lượng và nhiều vitamin"))
        else:
            # Sàng lọc tổng quát theo từ khóa hoặc dinh dưỡng cân bằng
            hit = sum(1 for token in goal.split() if len(token) >= 2 and token in text)
            score = 4 + hit if hit else (3 if "rau" in cat_l or "trái cây" in cat_l or "cá" in name_l else 1)
            reason = "Phù hợp cho thực đơn cân bằng dinh dưỡng hằng ngày"
            scored.append((score, prod, reason))

    scored.sort(key=lambda item: item[0], reverse=True)
    picked = [
        {"product_id": prod["id"], "reason": reason}
        for _, prod, reason in scored[:limit]
    ]
    advice_map = {
        "vegan": "Ưu tiên kết hợp rau xanh, đậu hũ organic, hạt quinoa và trái cây để đủ đạm và vitamin.",
        "protein": "Kết hợp 150–200g đạm nạc (ức gà/cá hồi/thịt bò) cùng rau xanh và gạo lứt mỗi bữa.",
        "low_sugar": "Chọn thực phẩm chỉ số đường huyết thấp, hạn chế trái cây ngọt đậm và ưu tiên chất xơ.",
        "eat_clean": "Ưu tiên chế biến hấp, luộc hoặc áp chảo ít dầu oliu để giữ trọn dinh dưỡng.",
    }
    advice = (
        advice_map["vegan"] if is_vegan else
        advice_map["protein"] if is_protein else
        advice_map["low_sugar"] if is_low_sugar else
        advice_map["eat_clean"] if is_eat_clean else
        "Gợi ý các thực phẩm tươi sạch cân bằng giữa chất xơ, đạm và vitamin."
    )
    return {
        "advice": advice,
        "matches": picked,
        "model": "Bộ lọc dinh dưỡng thông minh (Thêm GEMINI_API_KEY để dùng Gemini AI)",
    }


async def filter_products_by_diet(products: list[dict], diet_goal: str, limit: int = 8) -> dict:
    if not products:
        return {"advice": "Hiện chưa có sản phẩm còn hàng.", "matches": [], "model": "fallback"}

    if not settings.gemini_api_key or settings.gemini_api_key.strip() in ("", "your_api_key_here"):
        return _fallback_diet_filter(products, diet_goal, limit)

    catalog_lines = [
        f"- ID {p['id']}: {p['name']} ({p['category']}, {p['price']:,.0f}đ/{p['unit']}) — {p.get('description', '')}"
        for p in products[:60]
    ]
    prompt = f"""Bạn là chuyên gia dinh dưỡng của cửa hàng thực phẩm sạch GreenMart.
Khách hàng có nhu cầu / chế độ dinh dưỡng: "{diet_goal}".

Danh sách sản phẩm đang còn hàng:
{chr(10).join(catalog_lines)}

Hãy sàng lọc tối đa {limit} sản phẩm PHÙ HỢP NHẤT với chế độ dinh dưỡng trên (tuyệt đối không chọn món vi phạm chế độ ăn, ví dụ ăn chay không chọn thịt/cá/trứng).
Chỉ trả về JSON đúng schema:
{{
  "advice": "1 câu lời khuyên dinh dưỡng ngắn gọn cho khách",
  "matches": [
    {{
      "product_id": 1,
      "reason": "lý do ngắn dưới 15 từ vì sao món này hợp chế độ ăn"
    }}
  ]
}}
"""
    async with httpx.AsyncClient(timeout=30) as client:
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
                        "generationConfig": {"temperature": 0.3},
                    },
                )
                if response.status_code >= 400:
                    continue
                data = response.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                parsed = _extract_json(text)
                if isinstance(parsed, dict) and isinstance(parsed.get("matches"), list):
                    valid_ids = {p["id"] for p in products}
                    cleaned = [
                        {"product_id": int(m["product_id"]), "reason": str(m.get("reason", "")).strip()[:120]}
                        for m in parsed["matches"]
                        if isinstance(m, dict) and str(m.get("product_id", "")).isdigit() and int(m["product_id"]) in valid_ids
                    ][:limit]
                    return {
                        "advice": str(parsed.get("advice", "")).strip(),
                        "matches": cleaned,
                        "model": model,
                    }
            except Exception:  # noqa: BLE001
                continue

    return _fallback_diet_filter(products, diet_goal, limit)


def _fallback_support_reply(
    question: str,
    customer_name: str,
    products: list[dict],
    orders: list[dict],
    coupons: list[dict],
) -> dict:
    q = question.lower().strip()
    greeting = f"Chào {customer_name or 'bạn'}! "

    if any(k in q for k in ("nhân viên", "admin", "người thật", "tư vấn viên", "khiếu nại", "hoàn tiền")):
        return {
            "reply": (
                f"{greeting}Mình đã chuyển yêu cầu của bạn đến hộp thư của nhân viên/quản trị viên GreenMart. "
                "Nhân viên sẽ kiểm tra và phản hồi trực tiếp cho bạn ngay tại khung chat này trong ít phút nhé!"
            ),
            "model": "smart-support-fallback",
        }

    # Check if customer asks about orders / delivery
    if any(k in q for k in ("đơn", "giao hàng", "ship", "vận chuyển", "trạng thái", "tới đâu")):
        if orders:
            latest = orders[0]
            status_map = {
                "pending": "Chờ xác nhận",
                "confirmed": "Đã xác nhận",
                "preparing": "Đang chuẩn bị hàng",
                "delivering": "Đang giao hàng",
                "completed": "Đã hoàn thành",
                "cancelled": "Đã hủy",
            }
            pay_map = {
                "pending": "Chờ thanh toán QR",
                "paid": "Đã thanh toán",
                "failed": "Quá hạn / Chưa thanh toán",
                "refunded": "Đã hoàn tiền",
            }
            st = status_map.get(latest.get("status", ""), latest.get("status", ""))
            ps = pay_map.get(latest.get("payment_status", ""), latest.get("payment_status", ""))
            total = int(round(latest.get("total", 0)))
            return {
                "reply": (
                    f"{greeting}Đơn hàng gần nhất của bạn là **#{latest['id']}** "
                    f"(Tổng {total:,}đ · Trạng thái: **{st}** · Thanh toán: **{ps}**). "
                    "Bạn có thể xem chi tiết ở mục 📦 Đơn của tôi hoặc nhắn thêm mã đơn nếu cần kiểm tra đơn khác ạ."
                ).replace(",", "."),
                "model": "smart-support-fallback",
            }
        return {
            "reply": (
                f"{greeting}Hiện tài khoản của bạn chưa có đơn hàng nào. "
                "Bạn có thể chọn sản phẩm tươi sạch trên trang chủ, thêm vào giỏ và thanh toán qua QR SePay rất nhanh ạ!"
            ),
            "model": "smart-support-fallback",
        }

    # Check if customer asks about payment / QR
    if any(k in q for k in ("thanh toán", "qr", "sepay", "chuyển khoản", "vietqr", "hết hạn")):
        return {
            "reply": (
                f"{greeting}GreenMart hỗ trợ thanh toán **VietQR SePay tự động**:\n"
                "• Sau khi tạo đơn, bạn quét mã QR (hoặc sao chép đúng nội dung `SEVQR ...`) trong **15 phút**.\n"
                "• Hệ thống tự động xác nhận sau vài giây khi ngân hàng báo có tiền.\n"
                "• Nếu mã QR hết hạn, bạn có thể bấm nút **Đặt lại đơn & tạo QR mới** ngay trong trang Giỏ hàng ạ."
            ),
            "model": "smart-support-fallback",
        }

    # Check if customer asks about vouchers / coupons / loyalty points
    if any(k in q for k in ("mã", "voucher", "giảm giá", "coupon", "khuyến mãi", "ưu đãi", "điểm")):
        lines = []
        for c in coupons[:3]:
            val = f"{int(c['value'])}%" if c.get("discount_type") == "percent" else f"{int(c['value']):,}đ".replace(",", ".")
            min_ord = f" (đơn từ {int(c['min_order']):,}đ)".replace(",", ".") if c.get("min_order", 0) > 0 else ""
            lines.append(f"🎟️ **{c['code']}**: giảm {val}{min_ord}")
        coupon_text = "\n".join(lines) if lines else "Hiện chưa có mã giảm giá công khai mới, nhưng bạn vẫn được tích điểm thành viên."
        return {
            "reply": (
                f"{greeting}Thông tin ưu đãi tại GreenMart:\n{coupon_text}\n"
                "• Ngoài ra mỗi đơn hoàn thành đều được tích **điểm thành viên** (1 điểm = 100đ trừ trực tiếp khi thanh toán)."
            ),
            "model": "smart-support-fallback",
        }

    # Match products mentioned in the question
    matched_products = []
    for p in products:
        p_name = str(p.get("name", "")).lower()
        p_cat = str(p.get("category", "")).lower()
        words = [w for w in re.split(r"\s+", p_name) if len(w) >= 2]
        if p_name in q or (words and sum(1 for w in words if w in q) >= min(2, len(words))) or (p_cat and p_cat in q):
            matched_products.append(p)

    if matched_products:
        lines = []
        for p in matched_products[:4]:
            price = int(round(p.get("price", 0) * (100 - p.get("discount_percent", 0)) / 100))
            stock_note = f"còn {p['stock']} {p['unit']}" if p.get("stock", 0) > 0 else "tạm hết hàng"
            lines.append(f"• **{p['name']}**: {price:,}đ/{p['unit']} ({stock_note} · {p.get('origin', 'Việt Nam')})".replace(",", "."))
        return {
            "reply": (
                f"{greeting}Mình tìm thấy các sản phẩm phù hợp tại GreenMart:\n"
                + "\n".join(lines)
                + "\nBạn có thể nhấn vào tên sản phẩm để xem mô tả chi tiết và thêm vào giỏ nhé!"
            ),
            "model": "smart-support-fallback",
        }

    return {
        "reply": (
            f"{greeting}Mình là **Trợ lý AI GreenMart** 🌿. Mình có thể hỗ trợ bạn ngay về:\n"
            "• 📦 Kiểm tra trạng thái đơn hàng của bạn\n"
            "• 🥬 Tra cứu giá, tồn kho & nguồn gốc sản phẩm\n"
            "• 🎟️ Xem mã giảm giá & điểm thành viên\n"
            "• 💳 Hướng dẫn thanh toán QR SePay\n"
            "Nếu cần gặp nhân viên trực tiếp, bạn chỉ cần nhắn **\"gặp nhân viên\"** nhé!"
        ),
        "model": "smart-support-fallback",
    }


async def generate_support_reply(
    question: str,
    customer_name: str,
    products: list[dict],
    orders: list[dict],
    coupons: list[dict],
    history: list[dict] | None = None,
) -> dict:
    """Tạo câu trả lời tự động cho khách hàng bằng Gemini (fallback thông minh nếu chưa có API key)."""
    if not settings.gemini_api_key:
        return _fallback_support_reply(question, customer_name, products, orders, coupons)


def _fallback_meal_plan(
    products: list[dict],
    days: int = 3,
    servings: int = 2,
    budget_vnd: int | None = None,
    diet_goal: str = "",
) -> dict:
    goal_lower = diet_goal.lower().strip()
    is_vegan = any(k in goal_lower for k in ("chay", "vegan", "thuần thực vật"))
    is_fit = any(k in goal_lower for k in ("giảm cân", "eat clean", "ít calo", "healthy", "tăng cơ"))

    veggies = [p for p in products if "rau" in p["category"].lower()]
    fruits = [p for p in products if "trái" in p["category"].lower()]
    proteins = [
        p for p in products
        if not is_vegan and any(k in p["category"].lower() for k in ("thịt", "hải", "trứng", "sữa"))
    ]
    grains = [p for p in products if any(k in p["category"].lower() for k in ("hạt", "ngũ", "gia"))]

    pool = veggies + fruits + grains + (proteins if not is_vegan else [])
    if not pool:
        pool = products

    def pick(lst: list[dict], idx: int, default_name: str) -> dict | None:
        if not lst:
            return None
        return lst[idx % len(lst)]

    day_plans = []
    chosen_map: dict[int, int] = {}
    running_cost = 0

    for d in range(1, days + 1):
        f_item = pick(fruits or grains or pool, d - 1, "Trái cây tươi")
        v_item = pick(veggies or pool, d - 1, "Rau xanh")
        p_item = pick(proteins or grains or pool, d - 1, "Đạm thực vật" if is_vegan else "Thịt/Cá tươi")
        v_item2 = pick(veggies or pool, d, "Rau củ luộc")

        breakfast = (
            f"Yến mạch / Ngũ cốc kèm {f_item['name']}" if f_item else "Ngũ cốc nguyên hạt & trái cây"
        )
        lunch = (
            f"{p_item['name']} áp chảo + {v_item['name']} xào tỏi"
            if p_item and v_item
            else "Cơm gạo lứt + rau củ hấp"
        )
        dinner = (
            f"Canh / Salad {v_item2['name']} thanh nhẹ"
            if is_fit or is_vegan
            else f"Món kho/nướng nhẹ với {v_item2['name'] if v_item2 else 'rau xanh'}"
        )

        day_items = [x for x in (f_item, v_item, p_item, v_item2) if x is not None]
        for item in day_items:
            unit_price = int(round(item["price"] * (100 - item.get("discount_percent", 0)) / 100))
            if budget_vnd is None or running_cost + unit_price <= budget_vnd or not chosen_map:
                if item["id"] not in chosen_map:
                    chosen_map[item["id"]] = 1
                    running_cost += unit_price

        day_plans.append({
            "day": d,
            "breakfast": breakfast,
            "lunch": lunch,
            "dinner": dinner,
            "calories_total": 1450 if is_fit else 1850,
        })

    shopping_list = [
        {"product_id": pid, "quantity": qty}
        for pid, qty in list(chosen_map.items())[:10]
    ]
    goal_note = f" theo mục tiêu '{diet_goal}'" if diet_goal else ""
    return {
        "summary": f"Thực đơn {days} ngày cho {servings} người{goal_note}, cân bằng rau xanh, vitamin và năng lượng.",
        "estimated_cost": running_cost,
        "days": day_plans,
        "shopping_list": shopping_list,
        "model": "smart-meal-planner-fallback",
    }


async def generate_meal_plan(
    products: list[dict],
    days: int = 3,
    servings: int = 2,
    budget_vnd: int | None = None,
    diet_goal: str = "",
) -> dict:
    """Lập thực đơn 1-7 ngày kèm danh sách đi chợ bằng Gemini (kèm fallback thông minh)."""
    if not products:
        return {"summary": "Chưa có sản phẩm khả dụng.", "estimated_cost": 0, "days": [], "shopping_list": [], "model": "none"}

    if not settings.gemini_api_key:
        return _fallback_meal_plan(products, days, servings, budget_vnd, diet_goal)

    catalog_lines = [
        f"- ID {p['id']}: {p['name']} ({p['category']}, {int(round(p['price'] * (100 - p.get('discount_percent', 0)) / 100))}đ/{p['unit']})"
        for p in products[:55]
    ]
    budget_line = f"Ngân sách tối đa: {budget_vnd:,}đ." if budget_vnd else "Ngân sách linh hoạt."
    goal_line = f"Chế độ / mục tiêu: {diet_goal}." if diet_goal else "Bữa cơm gia đình cân bằng."

    prompt = f"""Bạn là chuyên gia dinh dưỡng của cửa hàng thực phẩm sạch GreenMart.
Hãy lập thực đơn {days} ngày cho {servings} người ăn. {goal_line} {budget_line}
Chỉ chọn nguyên liệu chính từ danh sách sản phẩm sau:
{chr(10).join(catalog_lines)}

Trả về JSON đúng schema (không kèm markdown):
{{
  "summary": "1 câu tóm tắt thực đơn",
  "days": [
    {{
      "day": 1,
      "breakfast": "tên bữa sáng",
      "lunch": "tên bữa trưa",
      "dinner": "tên bữa tối",
      "calories_total": 1700
    }}
  ],
  "shopping_list": [
    {{ "product_id": 1, "quantity": 1 }}
  ]
}}
"""
    async with httpx.AsyncClient(timeout=30) as client:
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
                        "generationConfig": {"temperature": 0.4},
                    },
                )
                if response.status_code >= 400:
                    continue
                data = response.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                parsed = _extract_json(text)
                if isinstance(parsed, dict) and isinstance(parsed.get("days"), list):
                    by_id = {p["id"]: p for p in products}
                    shopping = []
                    est_cost = 0
                    for item in parsed.get("shopping_list", [])[:12]:
                        if not isinstance(item, dict) or not str(item.get("product_id", "")).isdigit():
                            continue
                        pid = int(item["product_id"])
                        if pid not in by_id:
                            continue
                        qty = max(1, min(5, int(item.get("quantity", 1) or 1)))
                        p = by_id[pid]
                        unit_price = int(round(p["price"] * (100 - p.get("discount_percent", 0)) / 100))
                        est_cost += unit_price * qty
                        shopping.append({"product_id": pid, "quantity": qty})
                    return {
                        "summary": str(parsed.get("summary", "")).strip(),
                        "estimated_cost": est_cost,
                        "days": parsed["days"][:days],
                        "shopping_list": shopping,
                        "model": model,
                    }
            except Exception:  # noqa: BLE001
                continue

    return _fallback_meal_plan(products, days, servings, budget_vnd, diet_goal)


def _strip_accents(text: str) -> str:
    import unicodedata

    normalized = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn").replace("đ", "d")


def _fallback_image_search(products: list[dict], filename: str = "", limit: int = 8) -> dict:
    clean_name = _strip_accents(re.sub(r"\.[a-z0-9]+$", "", filename or ""))
    tokens = [t for t in re.split(r"[^a-z0-9]+", clean_name) if len(t) >= 2]

    scored = []
    for p in products:
        haystack = _strip_accents(f"{p.get('name', '')} {p.get('category', '')}")
        hits = sum(1 for t in tokens if t in haystack)
        if hits > 0:
            scored.append((hits, p["id"]))

    if scored:
        scored.sort(key=lambda x: (-x[0], x[1]))
        matched_ids = [pid for _, pid in scored[:limit]]
        return {
            "detected_label": f"Nhận diện từ ảnh ({filename or 'tải lên'})",
            "matched_ids": matched_ids,
            "model": "smart-vision-fallback",
        }

    return {
        "detected_label": "Gợi ý nông sản tươi phổ biến (chưa cấu hình GEMINI_API_KEY để phân tích ảnh sâu)",
        "matched_ids": [p["id"] for p in products[: min(4, limit)]],
        "model": "smart-vision-fallback",
    }


async def search_products_by_image(
    products: list[dict],
    image_base64: str,
    filename: str = "",
    limit: int = 8,
) -> dict:
    """Nhận diện thực phẩm từ ảnh bằng Gemini Vision (kèm fallback thông minh)."""
    if not products:
        return {"detected_label": "Không có sản phẩm khả dụng", "matched_ids": [], "model": "none"}

    mime_type = "image/jpeg"
    raw_b64 = image_base64.strip()
    if raw_b64.startswith("data:") and "," in raw_b64:
        header, raw_b64 = raw_b64.split(",", 1)
        m = re.match(r"data:(image/[a-zA-Z0-9.+-]+);base64", header)
        if m:
            mime_type = m.group(1)

    if not settings.gemini_api_key:
        return _fallback_image_search(products, filename, limit)

    catalog_lines = [
        f"- ID {p['id']}: {p['name']} ({p['category']})"
        for p in products[:60]
    ]
    prompt = f"""Bạn là hệ thống nhận diện thực phẩm thông minh của cửa hàng GreenMart.
Hãy nhìn ảnh này, xác định loại rau củ / trái cây / thịt cá / thực phẩm hoặc món ăn trong ảnh, rồi chọn tối đa {limit} sản phẩm PHÙ HỢP NHẤT từ danh sách đang bán sau:
{chr(10).join(catalog_lines)}

Chỉ trả về JSON đúng schema:
{{
  "detected_label": "Tên ngắn gọn món/nguyên liệu nhận diện được bằng tiếng Việt",
  "matched_ids": [1, 2]
}}
"""
    async with httpx.AsyncClient(timeout=25) as client:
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
                        "contents": [
                            {
                                "parts": [
                                    {"text": prompt},
                                    {"inline_data": {"mime_type": mime_type, "data": raw_b64}},
                                ]
                            }
                        ],
                        "generationConfig": {"temperature": 0.2},
                    },
                )
                if response.status_code >= 400:
                    continue
                data = response.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                parsed = _extract_json(text)
                if isinstance(parsed, dict):
                    valid_ids = {p["id"] for p in products}
                    matched = [
                        int(pid)
                        for pid in parsed.get("matched_ids", [])
                        if str(pid).isdigit() and int(pid) in valid_ids
                    ][:limit]
                    return {
                        "detected_label": str(parsed.get("detected_label", "Sản phẩm tương đồng")).strip()[:140],
                        "matched_ids": matched,
                        "model": model,
                    }
            except Exception:  # noqa: BLE001
                continue

    return _fallback_image_search(products, filename, limit)

    product_lines = [
        f"- {p['name']} ({p['category']}): {int(round(p['price'] * (100 - p.get('discount_percent', 0)) / 100))}đ/{p['unit']}, tồn {p['stock']}, nguồn {p.get('origin', '')}"
        for p in products[:45]
    ]
    order_lines = [
        f"- Đơn #{o['id']}: tổng {int(round(o['total']))}đ, trạng thái {o['status']}, thanh toán {o['payment_status']}"
        for o in orders[:3]
    ] or ["Chưa có đơn hàng"]
    coupon_lines = [
        f"- Mã {c['code']}: giảm {c['value']}{'%' if c['discount_type'] == 'percent' else 'đ'}, đơn tối thiểu {int(c.get('min_order', 0))}đ"
        for c in coupons[:6]
    ] or ["Không có mã giảm giá"]
    history_lines = [
        f"{m['sender_role']}: {m['body']}"
        for m in (history or [])[-6:]
    ]

    prompt = f"""Bạn là Trợ lý AI chăm sóc khách hàng của cửa hàng thực phẩm sạch GreenMart.
Hãy trả lời ngắn gọn, thân thiện, chính xác bằng tiếng Việt (dưới 120 từ), chỉ dựa vào dữ liệu thật dưới đây, không bịa thông tin.
Nếu khách cần xử lý hoàn tiền, khiếu nại hoặc gặp nhân viên thật, hãy báo đã ghi nhận chuyển nhân viên hỗ trợ trực tiếp.

Khách hàng: {customer_name}
Đơn hàng gần đây của khách:
{chr(10).join(order_lines)}

Mã giảm giá đang mở:
{chr(10).join(coupon_lines)}

Một số sản phẩm tại cửa hàng:
{chr(10).join(product_lines)}

Lịch sử hội thoại gần đây:
{chr(10).join(history_lines)}

Tin nhắn mới của khách: "{question}"
"""
    async with httpx.AsyncClient(timeout=20) as client:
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
                        "generationConfig": {"temperature": 0.4},
                    },
                )
                if response.status_code >= 400:
                    continue
                data = response.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
                if text:
                    return {"reply": text[:1800], "model": model}
            except Exception:  # noqa: BLE001
                continue

    return _fallback_support_reply(question, customer_name, products, orders, coupons)


def _fallback_meal_plan(
    products: list[dict],
    days: int = 3,
    servings: int = 2,
    budget_vnd: int | None = None,
    diet_goal: str = "",
) -> dict:
    goal_lower = diet_goal.lower().strip()
    is_vegan = any(k in goal_lower for k in ("chay", "vegan", "thuần thực vật"))
    is_fit = any(k in goal_lower for k in ("giảm cân", "eat clean", "ít calo", "healthy", "tăng cơ"))

    veggies = [p for p in products if "rau" in p["category"].lower()]
    fruits = [p for p in products if "trái" in p["category"].lower()]
    proteins = [
        p for p in products
        if not is_vegan and any(k in p["category"].lower() for k in ("thịt", "hải", "trứng", "sữa"))
    ]
    grains = [p for p in products if any(k in p["category"].lower() for k in ("hạt", "ngũ", "gia"))]

    pool = veggies + fruits + grains + (proteins if not is_vegan else [])
    if not pool:
        pool = products

    def pick(lst: list[dict], idx: int, default_name: str) -> dict | None:
        if not lst:
            return None
        return lst[idx % len(lst)]

    day_plans = []
    chosen_map: dict[int, int] = {}
    running_cost = 0

    for d in range(1, days + 1):
        f_item = pick(fruits or grains or pool, d - 1, "Trái cây tươi")
        v_item = pick(veggies or pool, d - 1, "Rau xanh")
        p_item = pick(proteins or grains or pool, d - 1, "Đạm thực vật" if is_vegan else "Thịt/Cá tươi")
        v_item2 = pick(veggies or pool, d, "Rau củ luộc")

        breakfast = (
            f"Yến mạch / Ngũ cốc kèm {f_item['name']}" if f_item else "Ngũ cốc nguyên hạt & trái cây"
        )
        lunch = (
            f"{p_item['name']} áp chảo + {v_item['name']} xào tỏi"
            if p_item and v_item
            else "Cơm gạo lứt + rau củ hấp"
        )
        dinner = (
            f"Canh / Salad {v_item2['name']} thanh nhẹ"
            if is_fit or is_vegan
            else f"Món kho/nướng nhẹ với {v_item2['name'] if v_item2 else 'rau xanh'}"
        )

        day_items = [x for x in (f_item, v_item, p_item, v_item2) if x is not None]
        for item in day_items:
            unit_price = int(round(item["price"] * (100 - item.get("discount_percent", 0)) / 100))
            if budget_vnd is None or running_cost + unit_price <= budget_vnd or not chosen_map:
                if item["id"] not in chosen_map:
                    chosen_map[item["id"]] = 1
                    running_cost += unit_price

        day_plans.append({
            "day": d,
            "breakfast": breakfast,
            "lunch": lunch,
            "dinner": dinner,
            "calories_total": 1450 if is_fit else 1850,
        })

    shopping_list = [
        {"product_id": pid, "quantity": qty}
        for pid, qty in list(chosen_map.items())[:10]
    ]
    goal_note = f" theo mục tiêu '{diet_goal}'" if diet_goal else ""
    return {
        "summary": f"Thực đơn {days} ngày cho {servings} người{goal_note}, cân bằng rau xanh, vitamin và năng lượng.",
        "estimated_cost": running_cost,
        "days": day_plans,
        "shopping_list": shopping_list,
        "model": "smart-meal-planner-fallback",
    }


async def generate_meal_plan(
    products: list[dict],
    days: int = 3,
    servings: int = 2,
    budget_vnd: int | None = None,
    diet_goal: str = "",
) -> dict:
    """Lập thực đơn 1-7 ngày kèm danh sách đi chợ bằng Gemini (kèm fallback thông minh)."""
    if not products:
        return {"summary": "Chưa có sản phẩm khả dụng.", "estimated_cost": 0, "days": [], "shopping_list": [], "model": "none"}

    if not settings.gemini_api_key:
        return _fallback_meal_plan(products, days, servings, budget_vnd, diet_goal)

    catalog_lines = [
        f"- ID {p['id']}: {p['name']} ({p['category']}, {int(round(p['price'] * (100 - p.get('discount_percent', 0)) / 100))}đ/{p['unit']})"
        for p in products[:55]
    ]
    budget_line = f"Ngân sách tối đa: {budget_vnd:,}đ." if budget_vnd else "Ngân sách linh hoạt."
    goal_line = f"Chế độ / mục tiêu: {diet_goal}." if diet_goal else "Bữa cơm gia đình cân bằng."

    prompt = f"""Bạn là chuyên gia dinh dưỡng của cửa hàng thực phẩm sạch GreenMart.
Hãy lập thực đơn {days} ngày cho {servings} người ăn. {goal_line} {budget_line}
Chỉ chọn nguyên liệu chính từ danh sách sản phẩm sau:
{chr(10).join(catalog_lines)}

Trả về JSON đúng schema (không kèm markdown):
{{
  "summary": "1 câu tóm tắt thực đơn",
  "days": [
    {{
      "day": 1,
      "breakfast": "tên bữa sáng",
      "lunch": "tên bữa trưa",
      "dinner": "tên bữa tối",
      "calories_total": 1700
    }}
  ],
  "shopping_list": [
    {{ "product_id": 1, "quantity": 1 }}
  ]
}}
"""
    async with httpx.AsyncClient(timeout=30) as client:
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
                        "generationConfig": {"temperature": 0.4},
                    },
                )
                if response.status_code >= 400:
                    continue
                data = response.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                parsed = _extract_json(text)
                if isinstance(parsed, dict) and isinstance(parsed.get("days"), list):
                    by_id = {p["id"]: p for p in products}
                    shopping = []
                    est_cost = 0
                    for item in parsed.get("shopping_list", [])[:12]:
                        if not isinstance(item, dict) or not str(item.get("product_id", "")).isdigit():
                            continue
                        pid = int(item["product_id"])
                        if pid not in by_id:
                            continue
                        qty = max(1, min(5, int(item.get("quantity", 1) or 1)))
                        p = by_id[pid]
                        unit_price = int(round(p["price"] * (100 - p.get("discount_percent", 0)) / 100))
                        est_cost += unit_price * qty
                        shopping.append({"product_id": pid, "quantity": qty})
                    return {
                        "summary": str(parsed.get("summary", "")).strip(),
                        "estimated_cost": est_cost,
                        "days": parsed["days"][:days],
                        "shopping_list": shopping,
                        "model": model,
                    }
            except Exception:  # noqa: BLE001
                continue

    return _fallback_meal_plan(products, days, servings, budget_vnd, diet_goal)


def _strip_accents(text: str) -> str:
    import unicodedata

    normalized = unicodedata.normalize("NFD", text.lower())
    return "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn").replace("đ", "d")


def _fallback_image_search(products: list[dict], filename: str = "", limit: int = 8) -> dict:
    clean_name = _strip_accents(re.sub(r"\.[a-z0-9]+$", "", filename or ""))
    tokens = [t for t in re.split(r"[^a-z0-9]+", clean_name) if len(t) >= 2]

    scored = []
    for p in products:
        haystack = _strip_accents(f"{p.get('name', '')} {p.get('category', '')}")
        hits = sum(1 for t in tokens if t in haystack)
        if hits > 0:
            scored.append((hits, p["id"]))

    if scored:
        scored.sort(key=lambda x: (-x[0], x[1]))
        matched_ids = [pid for _, pid in scored[:limit]]
        return {
            "detected_label": f"Nhận diện từ ảnh ({filename or 'tải lên'})",
            "matched_ids": matched_ids,
            "model": "smart-vision-fallback",
        }

    return {
        "detected_label": "Gợi ý nông sản tươi phổ biến (chưa cấu hình GEMINI_API_KEY để phân tích ảnh sâu)",
        "matched_ids": [p["id"] for p in products[: min(4, limit)]],
        "model": "smart-vision-fallback",
    }


async def search_products_by_image(
    products: list[dict],
    image_base64: str,
    filename: str = "",
    limit: int = 8,
) -> dict:
    """Nhận diện thực phẩm từ ảnh bằng Gemini Vision (kèm fallback thông minh)."""
    if not products:
        return {"detected_label": "Không có sản phẩm khả dụng", "matched_ids": [], "model": "none"}

    mime_type = "image/jpeg"
    raw_b64 = image_base64.strip()
    if raw_b64.startswith("data:") and "," in raw_b64:
        header, raw_b64 = raw_b64.split(",", 1)
        m = re.match(r"data:(image/[a-zA-Z0-9.+-]+);base64", header)
        if m:
            mime_type = m.group(1)

    if not settings.gemini_api_key:
        return _fallback_image_search(products, filename, limit)

    catalog_lines = [
        f"- ID {p['id']}: {p['name']} ({p['category']})"
        for p in products[:60]
    ]
    prompt = f"""Bạn là hệ thống nhận diện thực phẩm thông minh của cửa hàng GreenMart.
Hãy nhìn ảnh này, xác định loại rau củ / trái cây / thịt cá / thực phẩm hoặc món ăn trong ảnh, rồi chọn tối đa {limit} sản phẩm PHÙ HỢP NHẤT từ danh sách đang bán sau:
{chr(10).join(catalog_lines)}

Chỉ trả về JSON đúng schema:
{{
  "detected_label": "Tên ngắn gọn món/nguyên liệu nhận diện được bằng tiếng Việt",
  "matched_ids": [1, 2]
}}
"""
    async with httpx.AsyncClient(timeout=25) as client:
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
                        "contents": [
                            {
                                "parts": [
                                    {"text": prompt},
                                    {"inline_data": {"mime_type": mime_type, "data": raw_b64}},
                                ]
                            }
                        ],
                        "generationConfig": {"temperature": 0.2},
                    },
                )
                if response.status_code >= 400:
                    continue
                data = response.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                parsed = _extract_json(text)
                if isinstance(parsed, dict):
                    valid_ids = {p["id"] for p in products}
                    matched = [
                        int(pid)
                        for pid in parsed.get("matched_ids", [])
                        if str(pid).isdigit() and int(pid) in valid_ids
                    ][:limit]
                    return {
                        "detected_label": str(parsed.get("detected_label", "Sản phẩm tương đồng")).strip()[:140],
                        "matched_ids": matched,
                        "model": model,
                    }
            except Exception:  # noqa: BLE001
                continue

    return _fallback_image_search(products, filename, limit)
