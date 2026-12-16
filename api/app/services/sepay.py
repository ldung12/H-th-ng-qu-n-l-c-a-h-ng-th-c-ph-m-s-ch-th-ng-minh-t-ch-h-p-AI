"""[Thanh toán SePay] Xác thực chữ ký HMAC-SHA256 và timestamp (<= 5 phút) từ SePay Webhook."""

import hashlib
import hmac
import re
import time


def verify_webhook_signature(
    raw_body: bytes,
    signature: str,
    timestamp: str,
    secret: str,
    now: int | None = None,
) -> bool:
    if (
        not secret
        or not timestamp.isascii()
        or not re.fullmatch(r"\d{1,12}", timestamp)
        or not re.fullmatch(r"sha256=[0-9a-f]{64}", signature)
    ):
        return False
    try:
        signed_at = int(timestamp)
    except (TypeError, ValueError):
        return False
    if abs((int(time.time()) if now is None else now) - signed_at) > 300:
        return False

    message = timestamp.encode("ascii") + b"." + raw_body
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, f"sha256={digest}")
