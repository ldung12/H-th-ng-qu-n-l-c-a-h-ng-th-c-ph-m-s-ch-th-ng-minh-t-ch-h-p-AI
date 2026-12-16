# 🌱 GreenMart - Hệ Thống Quản Lý Cửa Hàng Thực Phẩm Sạch Thông Minh Tích Hợp AI

Dự án Web App quản lý cửa hàng thực phẩm sạch thông minh, tích hợp **AI Machine Learning (XGBoost)** dự báo nhu cầu nhập hàng tuần tới và **Generative AI (Google Gemini)** gợi ý thực đơn món ngon theo nguyên liệu khách mua.

---

## 📌 Các Tính Năng Chính

### 1. 🛒 Giao diện Khách hàng (Storefront)
- **Tài khoản & Đăng nhập thành viên:**
  - Đăng ký tài khoản khách hàng mới (Họ tên, Gmail, Số điện thoại, Mật khẩu).
  - Đăng nhập an toàn, lưu phiên làm việc bằng JWT Token.
  - Bắt buộc đăng nhập hoặc đăng ký trước khi xác nhận đơn hàng; tự động điền thông tin người nhận từ tài khoản.
  - **Quên mật khẩu qua Gmail:** Nhận mã xác thực (OTP 6 số) gửi trực tiếp về hộp thư Gmail để đặt lại mật khẩu mới. Mật khẩu mới cần ít nhất 8 ký tự.
  - **📦 Đơn hàng của tôi:** Xem lịch sử, tiến trình giao hàng từng trạng thái và thông báo đơn mới; đánh giá sản phẩm chỉ sau khi đơn hoàn thành.
  - **Địa chỉ giao hàng:** Lưu nhiều địa chỉ, chọn/sửa/xóa và đặt địa chỉ mặc định; đơn hàng lưu ảnh chụp địa chỉ tại thời điểm đặt.
  - **Tích điểm thành viên:** Tích 1 điểm cho mỗi 10.000đ sau khi đơn hoàn thành; 1 điểm giảm 100đ, đổi tối đa 20% giá trị hàng. Điểm được hoàn khi đơn chưa thanh toán bị hủy.
  - **Mua lại nhanh:** Đưa các mặt hàng còn bán từ đơn cũ vào giỏ, tự giới hạn số lượng theo tồn kho hiện tại.
  - **Hủy đơn chưa thanh toán & Xem lại mã QR:** Khách hàng có thể mở lại mã QR hoặc hủy đơn QR đang chờ thanh toán; tồn kho, voucher và điểm đã đổi được hoàn lại.
  - **Trang chi tiết sản phẩm (`/products/[id]`):** Hiển thị hình ảnh thực phẩm, xuất xứ, tồn kho, giá ưu đãi và đánh giá từ người đã mua.
  - **Nhắn tin hỗ trợ trực tuyến:** Khung chat nổi cho phép khách hàng trao đổi trực tiếp với nhân viên/admin theo thời gian thực.
  - **Gợi ý cá nhân hóa:** Ưu tiên sản phẩm theo danh mục đã mua, wishlist, mức độ phổ biến và đánh giá; chỉ đề xuất mặt hàng đang còn hàng.
- **Danh mục nông sản tươi sạch:** Xem danh sách rau củ hữu cơ, trái cây, thịt & hải sản, ngũ cốc, sữa & gia vị tự nhiên.
- **Tìm kiếm & Lọc nâng cao:** Tìm theo tên, danh mục, xuất xứ, mô tả; lọc khoảng giá, hàng còn kho và sắp xếp theo giá/tồn kho.
- **Yêu thích & đánh giá:** Khách hàng lưu wishlist theo tài khoản; người đã mua có thể đánh giá và xem nhận xét sản phẩm.
- **Giỏ hàng trực quan:** Điều chỉnh số lượng, kiểm tra giới hạn tồn kho, xóa món hoặc dọn sạch giỏ hàng trong 1 click.
- **Voucher:** Tạo mã giảm theo phần trăm hoặc số tiền cho toàn đơn hoặc một sản phẩm cụ thể; có giới hạn đơn tối thiểu, số lượt và mức giảm tối đa.
- **Giảm giá theo sản phẩm:** Admin/nhân viên đặt phần trăm ưu đãi riêng khi thêm hoặc sửa mặt hàng; giá ưu đãi tự hiển thị và được áp dụng trực tiếp khi khách đặt hàng.
- **Thanh toán:** Chỉ hỗ trợ mã QR SePay động. Thanh toán được xác nhận bằng webhook đã ký; đơn đang chờ tự hủy theo thời hạn cấu hình và hoàn tồn kho, voucher, điểm đã đổi.
- **✨ Đầu bếp AI Gemini:**
  - Tự động lấy nguyên liệu khách vừa chọn vào giỏ.
  - Tùy chỉnh số lượng khẩu phần và phong cách ẩm thực (*Bữa cơm gia đình, Ăn chay thanh đạm, Eat clean ít dầu mỡ, Nấu nhanh dưới 15 phút...*).
  - Trả về 3 công thức món ngon chi tiết (thời gian nấu, độ khó, nguyên liệu có sẵn vs gia vị cần thêm, từng bước thực hiện và ghi chú dinh dưỡng).
  - Có cơ chế **Dự phòng thông minh (Fallback)** tự động tạo thực đơn chuẩn vị Việt kể cả khi chưa có Gemini API Key hoặc mất kết nối.
- **Theo dõi & đánh giá đơn hàng:** Xem tiến trình từ chờ xác nhận, đóng gói, giao hàng đến hoàn thành; đơn hủy sẽ hoàn tồn kho. Khách đánh giá 1–5 sao và nhận xét từng đơn sau khi hoàn thành.

### 2. ⚙️ Giao diện Quản trị viên (Admin Portal)
- **Bảo mật & Phân quyền RBAC:**
  - **Admin:** toàn quyền quản lý sản phẩm, kho, đơn hàng, báo cáo, voucher và tài khoản/phân quyền.
  - **Nhân viên:** quản lý sản phẩm, nhập kho, xử lý đơn hàng, kiểm duyệt đánh giá, xem cảnh báo kho, báo cáo/dự báo và quản lý voucher; không quản lý hay tra cứu tài khoản người dùng.
  - **Khách hàng:** xem sản phẩm đang bán, đặt/xem đơn của mình, đánh giá sản phẩm/đơn đã mua và quản lý danh sách yêu thích; không truy cập trang quản trị.
  - Quyền được xác thực ở API backend; đổi vai trò tài khoản sẽ áp dụng ngay cho token đang đăng nhập.
- **Khôi phục mật khẩu Admin qua Gmail:** Hỗ trợ gửi mã OTP về Gmail để lấy lại mật khẩu quản trị viên.
- **Thống kê KPI thời gian thực:**
  - Tổng số mặt hàng đang kinh doanh.
  - Số mặt hàng rơi vào mức báo động khẩn cấp (sắp hết hàng).
  - Tổng nhu cầu hàng dự báo cần nhập trong 7 ngày tới.
  - Doanh thu thực tế tích lũy từ tất cả các đơn hàng.
- **🔮 Phân hệ Dự báo tồn kho AI (XGBoost Regressor):**
  - Khai thác dữ liệu lịch sử bán hàng theo chuỗi thời gian (time-series).
  - Tự động tính toán các đặc trưng kỹ thuật: Lag 1 ngày, Lag 7 ngày, Rolling Mean 7 ngày & 14 ngày, chu kỳ ngày trong tuần (`dow`, `week`).
  - Dự báo sản lượng tiêu thụ 7 ngày tiếp theo và so sánh với tồn kho thực tế cùng mức an toàn (`min_stock`).
  - **Đánh giá độ chính xác mô hình (Backtest 14 ngày):** Tự động tính chỉ số **MAE**, **RMSE**, **WAPE (%)** và vẽ biểu đồ cột đôi so sánh **Thực tế vs Dự báo**.
  - Phân loại mức độ khẩn cấp: 🔴 **Khẩn cấp (Cao)**, 🟡 **Cần nhập (Trung bình)**, 🟢 **An toàn (Thấp)**.
  - **Nhập hàng 1-click:**
    - Nút `⚡ Nhập kho` cho từng sản phẩm với số lượng AI gợi ý sẵn.
    - Nút `⚡ Nhập toàn bộ hàng khẩn cấp`: Tự động nhập kho đồng loạt cho tất cả mặt hàng báo động chỉ bằng 1 thao tác.
- **🏷️ Phân hệ Quản lý mặt hàng:**
  - Thêm mới sản phẩm (Tên, danh mục, đơn vị, giá, tồn kho, xuất xứ, mô tả, emoji).
  - Chỉnh sửa thông tin, đổi trạng thái (*Đang bán* / *Ngừng bán*).
  - Xóa hoặc ngừng bán an toàn (không làm mất lịch sử đơn hàng của thuật toán AI).
- **💬 Phân hệ Hỗ trợ khách hàng:**
  - Hộp thư tập trung cho Nhân viên/Admin, ưu tiên hội thoại có tin chưa đọc lên đầu, hỗ trợ tìm kiếm, lọc trạng thái mở/đóng và câu trả lời nhanh.
  - Xem đơn, cập nhật trạng thái theo luồng hợp lệ, theo dõi lịch sử đổi trạng thái và hoàn tồn khi hủy đơn.
- **📊 Báo cáo & cảnh báo vận hành:**
  - Cảnh báo mặt hàng hết hàng/sắp hết theo ngưỡng tồn kho.
  - Báo cáo số đơn, doanh thu thuần và giảm giá theo khoảng ngày; xuất CSV doanh thu và tồn kho.
  - Quản lý lô/hạn sử dụng, cảnh báo hàng sắp/quá hạn và lịch sử nhập, bán, hủy/điều chỉnh kho.
  - Tạo/tắt voucher, đặt loại giảm, đơn tối thiểu, mức giảm tối đa và giới hạn lượt sử dụng.
- **👥 Phân hệ Phân quyền & Quản lý tài khoản:**
  - Xem danh sách toàn bộ tài khoản người dùng (Họ tên, Username, Gmail, SĐT, Phân quyền, Ngày tạo).
  - Lọc và tìm kiếm tài khoản theo từ khóa hoặc vai trò (*Khách hàng, Nhân viên, Quản trị viên*).
  - Cấp và chuyển đổi quyền tức thì:
    - 👑 **Quản trị viên (Admin):** Toàn quyền hệ thống, quản lý tài khoản, nhập kho, chỉnh sửa mặt hàng, xem dự báo AI.
    - 👔 **Nhân viên (Staff):** Quản lý mặt hàng, nhập kho, xử lý trạng thái đơn, xem báo cáo/dự báo AI và quản lý voucher (không được quản lý hay tra cứu tài khoản).
    - 🛒 **Khách hàng (Customer):** Mua hàng, xem gợi ý món ăn AI Gemini, theo dõi đơn hàng cá nhân.
  - Đặt lại mật khẩu cho tài khoản người dùng; mật khẩu mới được mã hóa trước khi lưu.
  - Xóa tài khoản khỏi hệ thống (có xác nhận an toàn, không làm mất lịch sử đơn hàng của AI, bảo vệ Admin hệ thống không bị xóa hay hạ cấp).
  - Đăng ký công khai từ trang chủ mặc định luôn tạo tài khoản **Khách hàng (Customer)**.

---

## 🛠️ Công Nghệ Sử Dụng

| Tầng | Công nghệ / Thư viện | Vai trò |
| :--- | :--- | :--- |
| **Frontend** | **Next.js 16 (App Router)**, **React 19**, **TypeScript** | Giao diện Single Page siêu tốc, chuẩn SEO và trải nghiệm mượt mà |
| **Styling** | **Tailwind CSS 4**, Custom Design System | Giao diện hiện đại, tông xanh thiên nhiên tươi sáng, responsive |
| **Backend API** | **FastAPI (Python)**, **Uvicorn** | REST API hiệu năng cao, CORS tự động, Pydantic validation |
| **Cơ sở dữ liệu** | **SQLite**, **SQLAlchemy ORM** | Lưu trữ danh mục sản phẩm, đơn hàng, hóa đơn và lịch sử bán lẻ |
| **Dự báo AI** | **XGBoost Regressor**, **Pandas**, **NumPy** | Mô hình học máy dự báo nhu cầu bán hàng chuỗi thời gian 7 ngày tới |
| **Generative AI** | **Google Gemini API** (`gemini-2.0-flash`) | Sáng tạo thực đơn và hướng dẫn nấu nướng chuẩn dinh dưỡng |
| **Bảo mật** | **Python-Jose (JWT)** | Xác thực phiên đăng nhập của Admin an toàn |

---

## 🚀 Hướng Dẫn Cài Đặt & Chạy Ứng Dụng

### 👉 Mở Frontend và Backend riêng trong VS Code

Mở file `GreenMart.code-workspace` ở thư mục gốc bằng VS Code. Workspace sẽ hiển thị hai cây riêng:

- `Frontend - Next.js` tương ứng thư mục `web/`
- `Backend - FastAPI` tương ứng thư mục `api/`

Dùng **Terminal > Run Task** và chọn:

- `GreenMart: Run Backend` để chạy API tại port `8000`
- `GreenMart: Run Frontend` để chạy Next.js tại port `3000`
- `GreenMart: Run Both` để chạy cả hai

### 👉 Cách nhanh nhất: Chạy 1-Click (Khuyến nghị trên Windows)
Chỉ cần nhấp đúp chuột vào file:
👉 **`start-all.bat`** *(ở thư mục gốc `C:\gaming\SMART_FOOD_STORE`)*

Hệ thống sẽ tự động:
1. Kích hoạt môi trường Python và khởi chạy FastAPI backend tại port `8000`.
2. Khởi chạy Next.js frontend tại port `3000`.
3. Tự động mở trình duyệt web vào thẳng gian hàng [http://localhost:3000](http://localhost:3000)!

---

### 👉 Cách thủ công (Chạy 2 terminal riêng):

#### 1. Chạy Backend (FastAPI)

Mở PowerShell hoặc Terminal tại thư mục gốc dự án:

```powershell
cd api

# Kích hoạt môi trường ảo (Virtualenv)
.\.venv\Scripts\Activate.ps1

# (Nếu chưa cài thư viện, chạy: pip install -r requirements.txt)

# Khởi chạy server FastAPI
uvicorn app.main:app --reload --port 8000
```

> **API Server** sẽ chạy tại: `http://127.0.0.1:8000`
> Tài liệu Swagger UI tương tác: `http://127.0.0.1:8000/docs`

#### Cấu hình Gemini API Key (Tùy chọn):
Mở file `api/.env`:
```dotenv
GEMINI_API_KEY=your_gemini_api_key
ADMIN_USERNAME=admin
ADMIN_PASSWORD=replace-with-a-unique-local-password
SECRET_KEY=replace-with-a-random-secret-of-at-least-32-characters
GEMINI_MODEL=gemini-2.0-flash
```
*(Các giá trị mẫu chỉ dành cho phát triển cục bộ; production cần thay mật khẩu quản trị và SECRET_KEY bằng giá trị ngẫu nhiên riêng.)*

---

### 2. Chạy Frontend (Next.js)

Mở một cửa sổ Terminal mới:

```powershell
cd web

# Cài đặt dependencies (nếu cần)
npm install

# Chạy giao diện nhà phát triển
npm run dev
```

> Mở trình duyệt và truy cập:
> - **Gian hàng khách hàng:** [http://localhost:3000](http://localhost:3000)
> - **Cổng Quản trị viên:** [http://localhost:3000/admin](http://localhost:3000/admin) *(hoặc bấm nút "⚙️ Quản trị viên" ở góc trên thanh điều hướng)*

### Kiểm thử Backend

```powershell
cd api
.\.venv\Scripts\pip install -r requirements-dev.txt
.\.venv\Scripts\python -m pytest -q
```

### Triển khai VPS Ubuntu với HTTPS để nhận SePay Webhook

Repo có sẵn Docker Compose cho một VPS. Web và API chạy nội bộ; Caddy cấp HTTPS tự động và chuyển callback SePay vào API. SQLite được lưu trong Docker volume để dữ liệu còn sau khi container khởi động lại.

1. Tạo VPS Ubuntu, cài Docker Engine và Docker Compose plugin.
2. Trỏ bản ghi DNS `A` của domain về IP VPS; mở cổng TCP `80`, `443` và UDP `443` trên firewall.
3. Sao chép project lên VPS, rồi tạo file môi trường:
   ```bash
   cp .env.production.example .env.production
   nano .env.production
   ```
4. Trong `.env.production`, nhập domain thật, mật khẩu admin riêng (ít nhất 12 ký tự), `SECRET_KEY` ngẫu nhiên (ít nhất 32 ký tự), số tài khoản ngân hàng và cùng secret HMAC đã đặt trong SePay. Không commit file này. Khi kiểm thử SePay Test Mode, dùng đúng số tài khoản thử nghiệm đã chọn cho webhook; khi nhận tiền thật, dùng tài khoản thật.
5. Khởi chạy:
   ```bash
   docker compose --env-file .env.production up -d --build
   docker compose --env-file .env.production ps
   ```
6. Trong SePay, tạo/bật webhook **tiền vào**, chọn đúng tài khoản, xác thực **HMAC-SHA256**, rồi đặt URL:
   `https://<domain-cua-ban>/payments/sepay/webhook`
7. Với Test Mode, tạo webhook và tài khoản trong chính Test Mode, sau đó dùng **Gửi thử** hoặc **Mô phỏng giao dịch**. Nội dung và số tiền mô phỏng phải khớp mã tham chiếu và tổng tiền của đơn. Xem log gửi webhook trong SePay nếu kết quả chưa thành công.

Mở `https://<domain-cua-ban>` để dùng ứng dụng. API không mở trực tiếp ra Internet; SePay chỉ được chuyển tiếp tới endpoint thanh toán qua HTTPS. URL ảnh QR tĩnh không dùng làm webhook và không hỗ trợ tự đối soát theo từng đơn. Triển khai mới tạo database trống; nếu cần giữ dữ liệu cửa hàng local, hãy sao lưu và chuyển database trước khi dùng production.

---

## 🔑 Tài Khoản Thử Nghiệm Có Sẵn

### 1. Tài khoản Khách hàng:
- **Tài khoản / Gmail:** `khachhang@gmail.com`
- **Mật khẩu:** `123456`
- **Họ tên:** Nguyễn Minh Anh

### 2. Tài khoản Quản trị viên (Admin):
- **Tài khoản:** `admin` (hoặc `admin@gmail.com`)
- **Mật khẩu:** `admin123`

---

## 📧 Hướng Dẫn Cấu Hình Gửi Mã Quên Mật Khẩu Về Gmail

Để hệ thống gửi email thật chứa mã OTP 6 số về hòm thư Gmail của khách hàng:
1. Truy cập [Google App Passwords](https://myaccount.google.com/apppasswords) để tạo Mật khẩu ứng dụng 16 ký tự.
2. Mở file `api/.env` và điền:
   ```dotenv
   SMTP_SERVER=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=email_cua_ban@gmail.com
   SMTP_PASSWORD=mat_khau_ung_dung_16_ky_tu
   ```
3. Nếu chưa cấu hình `SMTP_USER` và `SMTP_PASSWORD`, API trả lỗi cấu hình SMTP và không gửi mã OTP. Không có chế độ hiển thị OTP trên giao diện; hãy cấu hình SMTP để kiểm thử quy trình khôi phục mật khẩu.

---

## 🏦 Thanh toán VietQR ngân hàng qua SePay Webhook

VietQR tạo mã QR cục bộ từ số tài khoản, số tiền và nội dung chuyển khoản; không sử dụng dịch vụ QR ảnh bên ngoài. Tự động xác nhận yêu cầu tài khoản SePay và webhook HMAC đang hoạt động. Điền thông tin riêng của cửa hàng vào `api/.env` (không đưa thông tin tài khoản hoặc khóa webhook lên Git):

```dotenv
VIETQR_BANK_BIN=970415
VIETQR_ACCOUNT_NUMBER=
SEPAY_WEBHOOK_SECRET=
VIETQR_PAYMENT_TIMEOUT_MINUTES=15
```

Trong trang quản trị SePay, tạo webhook POST trỏ đến `https://<public-api-host>/payments/sepay/webhook`, chọn xác thực HMAC-SHA256 và cấu hình cùng một secret như `SEPAY_WEBHOOK_SECRET`. API chỉ chấp nhận chữ ký trên raw request body kèm timestamp trong vòng 5 phút; chỉ giao dịch tiền vào đúng tài khoản, đúng nội dung tham chiếu và đúng số tiền mới đánh dấu đơn đã thanh toán. QR động của GreenMart chứa nội dung `SEVQR GM...` và số tiền theo đơn; không dùng QR tĩnh với nội dung cố định nếu muốn tự đối soát theo đơn. URL webhook phải công khai qua HTTPS; localhost không thể nhận callback từ SePay. Có thể dùng Test mode / webhook test của SePay trước khi bật nhận tiền thật.

Với VietinBank, BIN VietQR là `970415`; hãy xác minh BIN và thông tin thụ hưởng với ngân hàng trước khi nhận thanh toán thật. Điền số tài khoản của cửa hàng vào `.env` cục bộ, không gửi thông tin tài khoản hoặc secret qua chat. Đơn chưa thanh toán tự hết hạn theo `VIETQR_PAYMENT_TIMEOUT_MINUTES`; chuyển khoản đến sau khi đơn đã hủy sẽ được ghi nhận là thanh toán muộn và cần cửa hàng xử lý. Hệ thống chỉ sử dụng phương thức thanh toán **VietQR động đối soát qua SePay Webhook**.

---

## 📊 Mô Hình AI Dự Báo Tồn Kho Hoạt Động Như Thế Nào?

```mermaid
flowchart LR
    A[Lịch sử đơn hàng 90 ngày] --> B[Nhóm theo sản phẩm & ngày]
    B --> C[Tạo Features: Lag_1, Lag_7, Roll_7, Roll_14, DayOfWeek]
    C --> D[Huấn luyện XGBoost Regressor]
    D --> E[Dự báo nhu cầu 7 ngày kế tiếp]
    E --> F[So sánh Tồn hiện tại & Min Stock]
    F --> G[Đề xuất lượng nhập & Mức độ khẩn cấp]
```

1. **Chuẩn bị dữ liệu:** Cơ sở dữ liệu đã có sẵn 90 ngày lịch sử đơn hàng với tính chất mùa vụ và độ tăng trưởng cuối tuần thực tế.
2. **Khai thác đặc trưng (Feature Engineering):**
   - `lag_1`: Doanh số ngày liền trước.
   - `lag_7`: Doanh số cùng ngày tuần trước.
   - `roll_7`, `roll_14`: Trung bình trượt 7 và 14 ngày.
   - `dow`: Thứ trong tuần (cuối tuần sức mua tăng).
3. **Mô hình XGBoost:** Dự báo cuộn (autoregressive) liên tiếp 7 ngày tới và đánh giá sai số bằng **MAE**, **RMSE**, **WAPE (%)** trên 14 ngày gần nhất.
4. **Quyết định nhập hàng:** Nếu `predicted_next_7_days > current_stock` hoặc tồn dưới ngưỡng an toàn, hệ thống đề xuất số lượng cần nhập bù để đảm bảo cửa hàng luôn có thực phẩm tươi mới, tránh đứt hàng hay dư thừa hỏng hóc.

---

## 📐 Sơ Đồ Kiến Trúc & Dữ Liệu (Phục Vụ Báo Cáo Đồ Án)

### 1. Sơ đồ quan hệ thực thể (ERD)
```mermaid
erDiagram
    USERS ||--o{ ORDERS : places
    USERS ||--o{ CUSTOMER_ADDRESSES : saves
    USERS ||--o{ WISHLIST_ITEMS : likes
    USERS ||--o{ PRODUCT_REVIEWS : writes
    USERS ||--o{ LOYALTY_TRANSACTIONS : earns
    USERS ||--o| SUPPORT_CONVERSATIONS : opens
    SUPPORT_CONVERSATIONS ||--o{ SUPPORT_MESSAGES : contains
    ORDERS ||--|{ ORDER_ITEMS : includes
    ORDERS ||--o| BANK_TRANSFER_PAYMENTS : pays_via
    ORDERS ||--o{ ORDER_STATUS_HISTORY : tracks
    ORDERS ||--o| ORDER_REVIEWS : receives
    PRODUCTS ||--o{ ORDER_ITEMS : ordered_in
    PRODUCTS ||--o{ INVENTORY_LOTS : stocked_in
    INVENTORY_LOTS ||--o{ ORDER_ITEM_LOT_ALLOCATIONS : allocated_to
    ORDER_ITEMS ||--o{ ORDER_ITEM_LOT_ALLOCATIONS : consumes
```

### 2. Luồng đặt hàng, trừ kho FEFO & xác nhận thanh toán SePay
```mermaid
sequenceDiagram
    actor K as Khách hàng
    participant FE as Next.js Storefront
    participant API as FastAPI Backend
    participant DB as SQLite (WAL)
    participant SP as SePay Webhook

    K->>FE: Đặt hàng (Giỏ hàng + Địa chỉ + Voucher)
    FE->>API: POST /orders
    API->>DB: Khóa dòng Product & trừ kho theo lô hết hạn trước (FEFO)
    API->>DB: Tạo Order (pending) + BankTransferPayment (mã SEVQR GM...)
    API-->>FE: Trả về ảnh VietQR động
    K->>SP: Quét QR chuyển khoản đúng số tiền & nội dung
    SP->>API: POST /payments/sepay/webhook (HMAC-SHA256 + Timestamp)
    API->>DB: Xác thực chữ ký -> cập nhật payment_status = paid
    FE->>API: Polling GET /payments/orders/{id}
    API-->>FE: Xác nhận thanh toán thành công
```
