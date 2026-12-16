# GreenMart web

Giao diện cửa hàng GreenMart dùng Next.js, kết nối với API FastAPI tại
`http://127.0.0.1:8000`.

Ảnh trong danh mục sản phẩm là ảnh minh họa Unsplash được lưu cục bộ tại
`public/products`; emoji được dùng khi ảnh không tải được hoặc chưa có ảnh phù hợp.

## Chạy giao diện

Đảm bảo API đang chạy ở terminal riêng, sau đó mở terminal tại thư mục `web`:

```powershell
cd C:\gaming\SMART_FOOD_STORE\web
npm ci
npm run dev
```

Mở [http://localhost:3000](http://localhost:3000).

Nếu API chạy ở địa chỉ khác, tạo `web\.env.local` và đặt:

```dotenv
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
```

## Gợi ý món ăn bằng Gemini

Để gọi Gemini, thêm API key vào `api\.env` (không đưa key lên Git):

```dotenv
GEMINI_API_KEY=your_api_key_here
```

Khởi động lại backend, thêm nguyên liệu vào giỏ hàng rồi chọn **Gợi ý món ăn**.
Khi chưa có key hoặc Gemini tạm thời không khả dụng, backend sẽ trả công thức
dự phòng thông minh thay vì hiển thị lỗi cấu hình.

## Kiểm tra

```powershell
npm run lint
npm run build
```
