"""Optional Meta WhatsApp Cloud API notification service.

Safely no-ops when WHATSAPP_CLOUD_TOKEN or WHATSAPP_PHONE_NUMBER_ID are unset,
allowing zero-cost Click-to-WhatsApp (`wa.me`) deep links to work out of the box
while seamlessly enabling automated broadcast alerts once Meta Cloud API keys
are provisioned.
"""

import logging
import os
import re

import httpx

logger = logging.getLogger("uvicorn")


def _normalize_whatsapp_digits(phone: str | None) -> str | None:
    if not phone:
        return None
    digits = re.sub(r"\D+", "", phone)
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10:
        # Default India country prefix when 10-digit local mobile number is stored
        digits = f"91{digits}"
    return digits if len(digits) >= 10 else None


def is_whatsapp_cloud_configured() -> bool:
    return bool(
        os.getenv("WHATSAPP_CLOUD_TOKEN", "").strip()
        and os.getenv("WHATSAPP_PHONE_NUMBER_ID", "").strip()
    )


async def send_whatsapp_text_message(to_phone: str, body_text: str) -> bool:
    """Send a free-form WhatsApp text notification via Meta Cloud API when configured."""
    token = os.getenv("WHATSAPP_CLOUD_TOKEN", "").strip()
    phone_number_id = os.getenv("WHATSAPP_PHONE_NUMBER_ID", "").strip()
    api_version = os.getenv("WHATSAPP_API_VERSION", "v21.0").strip()

    if not token or not phone_number_id:
        return False

    recipient = _normalize_whatsapp_digits(to_phone)
    if not recipient:
        return False

    url = f"https://graph.facebook.com/{api_version}/{phone_number_id}/messages"
    payload = {
        "messaging_product": "whatsapp",
        "to": recipient,
        "type": "text",
        "text": {"preview_url": True, "body": body_text},
    }
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            response = await client.post(url, json=payload, headers=headers)
            if response.status_code >= 400:
                logger.warning(
                    "WhatsApp Cloud API returned %s: %s",
                    response.status_code,
                    response.text[:250],
                )
                return False
            return True
    except Exception as exc:
        logger.warning("WhatsApp Cloud API notification failed: %s", exc)
        return False


async def notify_ngos_new_donation(
    ngo_phones: list[str | None],
    food_type: str,
    quantity: float,
    unit: str,
    lat: float,
    lng: float,
    dietary_type: str | None = None,
) -> int:
    """Notify NGO contacts with phones when WhatsApp Cloud API credentials exist."""
    if not is_whatsapp_cloud_configured():
        return 0

    app_url = os.getenv("NOURISHNET_PUBLIC_URL", "https://www.nourishnet.me").rstrip("/")
    maps_url = f"https://www.google.com/maps/dir/?api=1&destination={lat},{lng}"
    diet_suffix = f" ({dietary_type})" if dietary_type else ""
    message = (
        f"NourishNet Surplus Alert: {quantity:g} {unit} of {food_type}{diet_suffix} "
        f"available now.\nPickup pin: {maps_url}\nClaim now: {app_url}/ngo"
    )

    sent_count = 0
    for phone in ngo_phones:
        if phone and await send_whatsapp_text_message(phone, message):
            sent_count += 1
    return sent_count
