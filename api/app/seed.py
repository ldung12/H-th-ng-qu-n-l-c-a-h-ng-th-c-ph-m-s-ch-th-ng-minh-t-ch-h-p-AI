"""[Dữ liệu mẫu] Khởi tạo tài khoản demo, danh mục sản phẩm và 90 ngày lịch sử bán hàng cho AI."""

from __future__ import annotations

import math
import random
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from .config import settings
from .models import Order, OrderItem, Product

BUSINESS_TIMEZONE = ZoneInfo("Asia/Ho_Chi_Minh")

PRODUCTS = [
    ("Rau cải ngọt hữu cơ", "Rau củ", "bó", 12000, 42, 20, "Đà Lạt", "Rau cải ngọt trồng theo hướng hữu cơ, ít thuốc trừ sâu.", "🥬"),
    ("Cà chua bi", "Rau củ", "kg", 25000, 28, 15, "Lâm Đồng", "Cà chua bi ngọt, thích hợp salad và sốt.", "🍅"),
    ("Cà rốt baby", "Rau củ", "kg", 22000, 36, 12, "Đà Lạt", "Cà rốt nhỏ, giòn, giàu beta-carotene.", "🥕"),
    ("Bông cải xanh", "Rau củ", "kg", 32000, 18, 10, "Đà Lạt", "Súp lơ xanh tươi, giàu chất xơ.", "🥦"),
    ("Rau bina", "Rau củ", "bó", 15000, 24, 12, "Hà Nội", "Rau bina hữu cơ, phù hợp xào hoặc sinh tố.", "🥗"),
    ("Khoai tây vàng", "Rau củ", "kg", 20000, 55, 20, "Đức Trọng", "Khoai tây vàng, dễ nấu canh và chiên.", "🥔"),
    ("Hành tây", "Rau củ", "kg", 18000, 40, 15, "Phan Rang", "Hành tây tím ngọt nhẹ.", "🧅"),
    ("Tỏi Lý Sơn", "Gia vị", "kg", 75000, 16, 8, "Lý Sơn", "Tỏi Lý Sơn thơm, dùng nấu ăn hàng ngày.", "🧄"),
    ("Nấm hương tươi", "Rau củ", "kg", 60000, 12, 8, "Lâm Đồng", "Nấm hương tươi, umami đậm.", "🍄"),
    ("Chuối sứ", "Trái cây", "nải", 20000, 30, 12, "Đồng Nai", "Chuối sứ chín cây, ngọt tự nhiên.", "🍌"),
    ("Táo Envy", "Trái cây", "kg", 79000, 22, 10, "New Zealand", "Táo giòn, ngọt, ăn liền.", "🍎"),
    ("Cam sành", "Trái cây", "kg", 25000, 34, 15, "Vĩnh Long", "Cam sành mọng nước, giàu vitamin C.", "🍊"),
    ("Bơ booth", "Trái cây", "kg", 45000, 20, 10, "Đắk Lắk", "Bơ booth béo, làm salad hoặc sinh tố.", "🥑"),
    ("Dâu tây Đà Lạt", "Trái cây", "hộp", 65000, 8, 6, "Đà Lạt", "Dâu tây trái vụ, ngọt chua hài hòa.", "🍓"),
    ("Ức gà ta", "Thịt & hải sản", "kg", 75000, 14, 10, "Ba Vì", "Ức gà ta nuôi thả, ít mỡ.", "🍗"),
    ("Cá hồi fillet", "Thịt & hải sản", "kg", 235000, 9, 6, "Na Uy", "Fillet cá hồi tươi, omega-3 cao.", "🐟"),
    ("Đậu hũ organic", "Ngũ cốc", "hộp", 12000, 26, 12, "Hà Nội", "Đậu hũ làm từ đậu nành hữu cơ.", "🧈"),
    ("Gạo lứt huyết rồng", "Ngũ cốc", "kg", 32000, 48, 20, "An Giang", "Gạo lứt huyết rồng, ăn kiêng tốt.", "🌾"),
    ("Trứng gà đồi", "Sữa & trứng", "vỉ 10", 34000, 20, 10, "Ba Vì", "Trứng gà đồi, lòng đỏ đậm.", "🥚"),
    ("Sữa hạnh nhân", "Sữa & trứng", "hộp", 39000, 18, 8, "Việt Nam", "Sữa hạnh nhân không đường.", "🥛"),
    ("Dầu oliu extra virgin", "Gia vị", "chai", 125000, 11, 5, "Tây Ban Nha", "Dầu oliu ép lạnh, trộn salad.", "🫒"),
    ("Nước mắm nhĩ", "Gia vị", "chai", 52000, 15, 6, "Phú Quốc", "Nước mắm nhĩ truyền thống.", "🫗"),
]

ADDITIONAL_PRODUCTS = [
    ("Dưa leo hữu cơ", "Rau củ", "kg", 20000, 32, 10, "Đà Lạt", "Dưa leo giòn mát, phù hợp ăn sống, làm salad và muối chua.", "🥒"),
    ("Bí đỏ hồ lô", "Rau củ", "kg", 18000, 24, 8, "Long An", "Bí đỏ dẻo bùi, thích hợp nấu canh, cháo và súp.", "🎃"),
    ("Bắp cải tím", "Rau củ", "kg", 26000, 18, 6, "Đà Lạt", "Bắp cải tím giòn ngọt, nhiều màu sắc cho món salad.", "🥬"),
    ("Khoai lang mật", "Rau củ", "kg", 24000, 30, 10, "Đắk Lắk", "Khoai lang mật ruột vàng, ngon khi hấp hoặc nướng.", "🍠"),
    ("Đậu que tươi", "Rau củ", "kg", 25000, 20, 8, "Lâm Đồng", "Đậu que non giòn, tiện chế biến món xào và luộc.", "🫛"),
    ("Xoài cát Hòa Lộc", "Trái cây", "kg", 55000, 22, 8, "Tiền Giang", "Xoài chín thơm, vị ngọt đậm và ít xơ.", "🥭"),
    ("Thanh long ruột đỏ", "Trái cây", "kg", 28000, 26, 10, "Bình Thuận", "Thanh long ruột đỏ mọng nước, vị ngọt thanh.", "🐉"),
    ("Nho xanh không hạt", "Trái cây", "hộp", 75000, 14, 5, "Ninh Thuận", "Nho xanh giòn ngọt, đã đóng hộp tiện bảo quản.", "🍇"),
    ("Bưởi da xanh", "Trái cây", "quả", 45000, 18, 6, "Bến Tre", "Bưởi da xanh tép hồng, mọng nước và dễ tách múi.", "🍈"),
    ("Dưa hấu ruột đỏ", "Trái cây", "kg", 16000, 35, 12, "Long An", "Dưa hấu đỏ giòn ngọt, giải nhiệt cho cả gia đình.", "🍉"),
    ("Tôm sú tươi", "Thịt & hải sản", "kg", 195000, 10, 4, "Cà Mau", "Tôm sú thịt chắc, phù hợp hấp, nướng hoặc nấu lẩu.", "🦐"),
    ("Cá basa phi lê", "Thịt & hải sản", "kg", 69000, 16, 6, "An Giang", "Cá basa phi lê ít xương, tiện nấu canh và áp chảo.", "🐟"),
    ("Thịt bò thăn", "Thịt & hải sản", "kg", 225000, 8, 3, "Việt Nam", "Thịt bò thăn mềm, phù hợp xào nhanh hoặc nướng.", "🥩"),
    ("Ức vịt phi lê", "Thịt & hải sản", "kg", 115000, 9, 3, "Đồng Nai", "Ức vịt lọc xương, đóng gói mát và dễ chế biến.", "🍗"),
    ("Yến mạch cán dẹt", "Ngũ cốc", "gói", 49000, 25, 8, "Úc", "Yến mạch nguyên hạt, dùng nấu cháo hoặc ăn cùng sữa chua.", "🌾"),
    ("Hạt quinoa hữu cơ", "Ngũ cốc", "gói", 89000, 14, 5, "Peru", "Quinoa giàu chất xơ, phù hợp salad và thực đơn cân bằng.", "🥣"),
    ("Đậu xanh cà vỏ", "Ngũ cốc", "kg", 42000, 20, 7, "Đắk Lắk", "Đậu xanh sạch, tiện nấu chè, cháo và làm bánh.", "🫘"),
    ("Sữa tươi thanh trùng", "Sữa & trứng", "chai", 32000, 24, 8, "Việt Nam", "Sữa tươi thanh trùng bảo quản lạnh, vị thơm béo tự nhiên.", "🥛"),
    ("Phô mai mozzarella", "Sữa & trứng", "gói", 62000, 12, 4, "Việt Nam", "Phô mai mozzarella kéo sợi, dùng cho pizza và món nướng.", "🧀"),
    ("Mật ong hoa cà phê", "Gia vị", "chai", 85000, 15, 5, "Đắk Lắk", "Mật ong nguyên chất có hương hoa cà phê dịu nhẹ.", "🍯"),
    ("Hạt điều rang mộc", "Ngũ cốc", "hộp", 75000, 18, 6, "Bình Phước", "Hạt điều rang mộc giòn bùi, không thêm gia vị.", "🥜"),
    ("Trà xanh Thái Nguyên", "Gia vị", "gói", 55000, 16, 5, "Thái Nguyên", "Trà xanh hương cốm, vị chát nhẹ và hậu ngọt.", "🍵"),
    ("Rau muống sạch", "Rau củ", "bó", 10000, 45, 15, "Hà Nội", "Rau muống cọng non giòn, trồng thủy canh an toàn.", "🥬"),
    ("Cải thìa hữu cơ", "Rau củ", "bó", 14000, 35, 12, "Đà Lạt", "Cải thìa tươi xanh, thích hợp luộc, xào nấm hoặc nấu mì.", "🥬"),
    ("Cà tím tròn", "Rau củ", "kg", 22000, 25, 8, "Lâm Đồng", "Cà tím bóng mẩy, thịt mềm ngọt cho món nướng hoặc om.", "🍆"),
    ("Ớt chuông đỏ vàng", "Rau củ", "kg", 48000, 20, 8, "Đà Lạt", "Ớt chuông giòn ngọt, giàu vitamin C và chất chống oxy hóa.", "🫑"),
    ("Nấm đùi gà", "Rau củ", "gói", 28000, 24, 8, "Lâm Đồng", "Nấm đùi gà dai ngọt tự nhiên, hợp xào, nướng hoặc kho chay.", "🍄"),
    ("Măng tây xanh", "Rau củ", "bó", 45000, 18, 6, "Ninh Thuận", "Măng tây non giòn, giàu folate và chất xơ chuẩn Eat Clean.", "🥦"),
    ("Bơ sáp 034", "Trái cây", "kg", 55000, 22, 8, "Bảo Lộc", "Bơ sáp dẻo béo, ít xơ, rất ngon khi làm sinh tố hoặc salad.", "🥑"),
    ("Kiwi vàng New Zealand", "Trái cây", "hộp", 85000, 15, 5, "New Zealand", "Kiwi vàng vị ngọt thanh, giàu vitamin C tăng đề kháng.", "🥝"),
    ("Lê Hàn Quốc", "Trái cây", "kg", 69000, 20, 8, "Hàn Quốc", "Lê giòn mọng nước, giải nhiệt tự nhiên.", "🍐"),
    ("Ổi nữ hoàng", "Trái cây", "kg", 25000, 32, 10, "Tiền Giang", "Ổi giòn thơm, ít hạt, giàu vitamin C và chất xơ.", "🍏"),
    ("Chanh dây Đà Lạt", "Trái cây", "kg", 24000, 28, 10, "Đà Lạt", "Chanh dây thơm nồng, dùng pha nước uống hoặc làm sốt.", "🍋"),
    ("Thịt nạc thăn heo sạch", "Thịt & hải sản", "kg", 135000, 18, 6, "Đồng Nai", "Thịt heo nuôi chuẩn VietGAP, mềm ngọt và ít mỡ.", "🥩"),
    ("Sườn non heo", "Thịt & hải sản", "kg", 155000, 14, 5, "Đồng Nai", "Sườn non nhiều thịt, thích hợp kho, nướng hoặc nấu canh.", "🍖"),
    ("Mực ống tươi", "Thịt & hải sản", "kg", 210000, 12, 4, "Phan Thiết", "Mực ống dày mình, giòn ngọt, cấp đông giữ tươi chuẩn.", "🦑"),
    ("Cá thu cắt khúc", "Thịt & hải sản", "kg", 185000, 12, 4, "Nghệ An", "Cá thu biển giàu omega-3, tiện kho cà chua hoặc áp chảo.", "🐟"),
    ("Đậu đen xanh lòng", "Ngũ cốc", "kg", 48000, 22, 8, "Đắk Lắk", "Đậu đen xanh lòng bùi thơm, hợp nấu chè hoặc rang hãm nước.", "🫘"),
    ("Hạt chia hữu cơ", "Ngũ cốc", "gói", 79000, 20, 6, "Úc", "Hạt chia giàu omega-3 và chất xơ, tốt cho tiêu hóa.", "🌱"),
    ("Granola siêu hạt", "Ngũ cốc", "hộp", 115000, 16, 5, "Việt Nam", "Yến mạch nướng mật ong cùng hạnh nhân, óc chó, hạt bí.", "🥣"),
    ("Sữa chua Hy Lạp ít đường", "Sữa & trứng", "lốc 4", 46000, 24, 8, "Việt Nam", "Sữa chua đặc sánh giàu đạm, chuẩn thực đơn giảm cân.", "🥛"),
    ("Trứng vịt đồng", "Sữa & trứng", "vỉ 10", 36000, 22, 8, "Long An", "Trứng vịt sạch lòng đỏ lớn, phù hợp kho tàu hoặc chiên.", "🥚"),
    ("Sữa đậu nành không đường", "Sữa & trứng", "lốc 4", 28000, 30, 10, "Việt Nam", "Sữa đậu nành nguyên chất, không chất bảo quản.", "🥛"),
    ("Tương ớt lên men tự nhiên", "Gia vị", "chai", 32000, 25, 8, "Việt Nam", "Tương ớt ủ chum truyền thống, vị cay thơm dịu.", "🌶️"),
    ("Tiêu đen Phú Quốc", "Gia vị", "hũ", 49000, 20, 6, "Phú Quốc", "Tiêu đen nguyên hạt thơm nồng, xay dùng hằng ngày.", "🫙"),
]


def seed_if_empty(db: Session) -> None:
    from .deps import hash_password
    from .models import User

    if db.query(User).count() == 0:
        demo_admin = User(
            username=settings.admin_username,
            email="admin@gmail.com",
            full_name="Quản trị viên GreenMart",
            phone="0912345678",
            hashed_password=hash_password(settings.admin_password),
            role="admin",
        )
        users = [demo_admin]
        if settings.app_env.strip().lower() not in {"production", "prod"}:
            users.append(
                User(
                    username="khachhang",
                    email="khachhang@gmail.com",
                    full_name="Nguyễn Minh Anh",
                    phone="0987654321",
                    hashed_password=hash_password("123456"),
                    role="customer",
                )
            )
        db.add_all(users)
        db.commit()

    if db.query(Product).count() > 0:
        if settings.app_env.strip().lower() in {"production", "prod"}:
            return
        existing_names = {name for (name,) in db.query(Product.name).all()}
        additions = [
            Product(
                name=row[0],
                category=row[1],
                unit=row[2],
                price=row[3],
                stock=row[4],
                min_stock=row[5],
                origin=row[6],
                description=row[7],
                emoji=row[8],
            )
            for row in ADDITIONAL_PRODUCTS
            if row[0] not in existing_names
        ]
        if additions:
            db.add_all(additions)
            db.commit()
        return

    if settings.app_env.strip().lower() in {"production", "prod"}:
        db.add_all(
            Product(
                name=row[0],
                category=row[1],
                unit=row[2],
                price=row[3],
                stock=row[4],
                min_stock=row[5],
                origin=row[6],
                description=row[7],
                emoji=row[8],
            )
            for row in PRODUCTS
        )
        db.commit()
        return

    products: list[Product] = []
    for row in PRODUCTS + ADDITIONAL_PRODUCTS:
        products.append(
            Product(
                name=row[0],
                category=row[1],
                unit=row[2],
                price=row[3],
                stock=row[4],
                min_stock=row[5],
                origin=row[6],
                description=row[7],
                emoji=row[8],
            )
        )
    db.add_all(products)
    db.flush()

    rng = random.Random(42)
    local_today = datetime.now(BUSINESS_TIMEZONE).date()
    today = datetime.combine(local_today, time(hour=10), tzinfo=BUSINESS_TIMEZONE)
    today = today.astimezone(timezone.utc).replace(tzinfo=None)

    for day_offset in range(90, 0, -1):
        day = today - timedelta(days=day_offset)
        weekday = day.weekday()
        weekend_boost = 1.35 if weekday >= 5 else 1.0
        n_orders = max(2, int(rng.randint(3, 7) * weekend_boost))
        for _ in range(n_orders):
            order = Order(
                customer_name=rng.choice(
                    ["Minh Anh", "Thu Hà", "Quốc Bảo", "Lan Chi", "Khách lẻ", "Gia đình Hùng"]
                ),
                customer_phone="",
                status="completed",
                payment_method="sepay",
                payment_status="paid",
                created_at=day + timedelta(minutes=rng.randint(0, 480)),
                total=0,
            )
            chosen = rng.sample(products, k=rng.randint(2, 5))
            total = 0.0
            items_list: list[OrderItem] = []
            for product in chosen:
                base = 1 + (hash(product.name) % 3)
                seasonal = 1 + 0.25 * math.sin((90 - day_offset) / 14)
                qty = max(1, int(rng.randint(1, 3) * base * weekend_boost * seasonal / 2))
                items_list.append(
                    OrderItem(
                        product=product,
                        quantity=qty,
                        unit_price=product.price,
                    )
                )
                total += qty * product.price
            order.total = round(total, 0)
            order.items = items_list
            db.add(order)

    db.commit()
