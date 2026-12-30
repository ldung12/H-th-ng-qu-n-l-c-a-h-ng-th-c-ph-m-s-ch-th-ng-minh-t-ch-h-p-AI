"""[Email] Gửi email OTP đặt lại mật khẩu và thông báo đơn hàng qua Gmail SMTP."""

from __future__ import annotations

import html
import logging
import smtplib
import threading
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

from ..config import settings

logger = logging.getLogger(__name__)


def _send_html_email(
    to_email: str,
    subject: str,
    text_content: str,
    html_content: str,
    success_message: str = "Đã gửi email thành công.",
) -> dict:
    clean_user = (settings.smtp_user or "").strip()
    clean_password = (settings.smtp_password or "").replace(" ", "").strip()

    if not clean_user or not clean_password:
        logger.warning("Chưa cấu hình SMTP_USER và SMTP_PASSWORD trong api/.env")
        return {
            "sent": False,
            "error": "missing_credentials",
            "message": "Chưa cài đặt Gmail App Password trong file api/.env. Vui lòng điền SMTP_USER (địa chỉ Gmail) và SMTP_PASSWORD (Mật khẩu ứng dụng 16 ký tự) để hệ thống gửi email thật.",
        }

    from_email = settings.smtp_from_email.strip() if settings.smtp_from_email else clean_user
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"GreenMart Support <{from_email}>"
    msg["To"] = to_email
    msg.attach(MIMEText(text_content, "plain", "utf-8"))
    msg.attach(MIMEText(html_content, "html", "utf-8"))

    try:
        with smtplib.SMTP(settings.smtp_server, settings.smtp_port, timeout=15) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(clean_user, clean_password)
            refused_recipients = server.send_message(msg)
            if refused_recipients:
                raise smtplib.SMTPRecipientsRefused(refused_recipients)
        return {"sent": True, "message": success_message}
    except Exception as exc:  # noqa: BLE001
        logger.error("Gửi email qua Gmail SMTP thất bại: %s", exc)
        return {
            "sent": False,
            "error": "smtp_delivery_failed",
            "message": "Gmail không chấp nhận gửi email. Vui lòng kiểm tra SMTP_USER, SMTP_PASSWORD (Gmail App Password) và cấu hình SMTP trong api/.env.",
        }


def send_password_reset_email(to_email: str, reset_code: str, user_name: str = "Quý khách") -> dict:
    """Gửi email chứa mã xác thực đặt lại mật khẩu qua Gmail SMTP."""
    safe_name = html.escape(user_name or "Quý khách")
    safe_email = html.escape(to_email)

    html_content = f"""
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body {{ font-family: Arial, sans-serif; background-color: #f7faf5; margin: 0; padding: 20px; color: #203328; }}
        .container {{ max-width: 540px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e3e7df; overflow: hidden; }}
        .header {{ background: #2f6848; color: #ffffff; padding: 24px; text-align: center; }}
        .header h1 {{ margin: 0; font-size: 24px; font-weight: 800; }}
        .header p {{ margin: 6px 0 0; font-size: 13px; opacity: 0.9; }}
        .content {{ padding: 30px; }}
        .code-box {{ background: #edf4eb; border: 2px dashed #3a7d57; border-radius: 8px; text-align: center; padding: 18px; margin: 24px 0; }}
        .code {{ font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #205938; }}
        .footer {{ background: #f2f5ef; padding: 16px; text-align: center; font-size: 11px; color: #6d776f; border-top: 1px solid #e8ede4; }}
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1>🌱 GreenMart</h1>
          <p>Hệ thống Thực phẩm Sạch Thông Minh</p>
        </div>
        <div class="content">
          <p>Xin chào <strong>{safe_name}</strong>,</p>
          <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản liên kết với địa chỉ Gmail <strong>{safe_email}</strong>.</p>
          <p>Dưới đây là mã xác thực (OTP) của bạn:</p>
          <div class="code-box">
            <span class="code">{reset_code}</span>
          </div>
          <p style="font-size: 12px; color: #667268;">
            * Mã xác thực có hiệu lực trong vòng <strong>15 phút</strong>.<br>
            * Vui lòng không chia sẻ mã này cho bất kỳ ai để bảo vệ tài khoản của bạn.<br>
            * Nếu bạn không yêu cầu đặt lại mật khẩu, xin hãy bỏ qua email này.
          </p>
        </div>
        <div class="footer">
          © 2026 GreenMart Smart Food Store · Thực phẩm tươi sạch cho ngày thêm xanh.
        </div>
      </div>
    </body>
    </html>
    """
    return _send_html_email(
        to_email=to_email,
        subject=f"[{reset_code}] Mã xác nhận đặt lại mật khẩu GreenMart",
        text_content=f"Mã xác nhận đặt lại mật khẩu GreenMart của bạn là: {reset_code}. Mã có hiệu lực trong 15 phút.",
        html_content=html_content,
        success_message=f"Mã xác thực 6 số đã được gửi thành công tới hòm thư Gmail {to_email}. Vui lòng kiểm tra hộp thư đến (hoặc mục Spam).",
    )


def send_order_status_email(
    to_email: str,
    customer_name: str,
    order_id: int,
    status_label: str,
    total: float,
    note: str = "",
) -> dict:
    """Gửi email thông báo trạng thái / xác nhận thanh toán đơn hàng qua Gmail SMTP."""
    if not to_email or "@" not in to_email:
        return {"sent": False, "error": "invalid_email"}

    safe_name = html.escape(customer_name or "Quý khách")
    safe_status = html.escape(status_label)
    safe_note = html.escape(note) if note else ""
    total_text = f"{int(round(total)):,}đ".replace(",", ".")

    html_content = f"""
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"></head>
    <body style="font-family: Arial, sans-serif; background:#f7faf5; margin:0; padding:20px; color:#203328;">
      <div style="max-width:540px; margin:0 auto; background:#fff; border-radius:14px; border:1px solid #e3e7df; overflow:hidden;">
        <div style="background:#187342; color:#fff; padding:22px; text-align:center;">
          <h1 style="margin:0; font-size:22px;">🌱 GreenMart</h1>
          <p style="margin:6px 0 0; font-size:13px; opacity:0.9;">Cập nhật đơn hàng #{order_id}</p>
        </div>
        <div style="padding:24px;">
          <p>Xin chào <strong>{safe_name}</strong>,</p>
          <p>Đơn hàng <strong>#{order_id}</strong> của bạn vừa được cập nhật:</p>
          <div style="background:#edf7ef; border-left:4px solid #187342; padding:12px 16px; border-radius:8px; margin:16px 0;">
            <div style="font-size:15px; font-weight:700; color:#136137;">{safe_status}</div>
            <div style="font-size:13px; color:#37453b; margin-top:4px;">Tổng thanh toán: <strong>{total_text}</strong></div>
          </div>
          {f'<p style="font-size:13px; color:#4b5b4e;">{safe_note}</p>' if safe_note else ''}
          <p style="font-size:12px; color:#667268; margin-top:18px;">Cảm ơn bạn đã tin tưởng mua sắm thực phẩm sạch tại GreenMart!</p>
        </div>
      </div>
    </body>
    </html>
    """
    return _send_html_email(
        to_email=to_email,
        subject=f"[GreenMart] Đơn hàng #{order_id} {status_label}",
        text_content=f"Xin chào {customer_name}, đơn hàng #{order_id} (Tổng {total_text}) {status_label}. {note}".strip(),
        html_content=html_content,
        success_message=f"Đã gửi email cập nhật đơn #{order_id} tới {to_email}.",
    )


def send_order_status_email_async(
    to_email: str,
    customer_name: str,
    order_id: int,
    status_label: str,
    total: float,
    note: str = "",
) -> None:
    """Gửi email đơn hàng bất đồng bộ ở luồng nền để không làm chậm API."""
    if not to_email or "@" not in to_email:
        return
    threading.Thread(
        target=send_order_status_email,
        args=(to_email, customer_name, order_id, status_label, total, note),
        daemon=True,
    ).start()
