export interface WhatsAppHandoffParams {
  phone?: string | null;
  foodType: string;
  quantity: number | string;
  unit: string;
  lat: number;
  lng: number;
  address?: string | null;
  handoffPin?: string | null;
  dietaryType?: string | null;
  foodCategory?: string | null;
  partnerName?: string | null;
}

export function buildGoogleMapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

export function normalizeWhatsAppDigits(phone?: string | null): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D+/g, "");
  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  if (digits.length === 10) {
    return `91${digits}`;
  }
  return digits.length >= 10 ? digits : null;
}

export function buildWhatsAppHandoffUrl(params: WhatsAppHandoffParams): string {
  const digits = normalizeWhatsAppDigits(params.phone);
  const mapsUrl = buildGoogleMapsDirectionsUrl(params.lat, params.lng);
  const tags = [params.foodCategory, params.dietaryType].filter(Boolean).join(" / ");
  const tagLine = tags ? ` (${tags})` : "";
  const locationText = params.address?.trim()
    ? `${params.address.trim()} — ${mapsUrl}`
    : mapsUrl;

  const lines = [
    "NourishNet Food Rescue Handoff",
    `Food: ${params.quantity} ${params.unit} of ${params.foodType}${tagLine}`,
    `Pickup Location: ${locationText}`,
  ];

  if (params.handoffPin) {
    lines.push(`4-Digit Handoff PIN: ${params.handoffPin}`);
  }
  if (params.partnerName) {
    lines.push(`Coordinating with: ${params.partnerName}`);
  }

  const encoded = encodeURIComponent(lines.join("\n"));
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export interface ExpiryCountdown {
  label: string;
  urgent: boolean;
  expired: boolean;
  minutesLeft: number;
}

export function formatExpiryCountdown(expiryIso: string, nowMs = Date.now()): ExpiryCountdown {
  const normalized =
    expiryIso.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(expiryIso)
      ? expiryIso
      : `${expiryIso}Z`;
  const targetMs = new Date(normalized).getTime();
  if (Number.isNaN(targetMs)) {
    return { label: "--", urgent: false, expired: false, minutesLeft: 999 };
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { label: "Expired", urgent: true, expired: true, minutesLeft: 0 };
  }
  if (diffMs < 60000) {
    return { label: "< 1m left", urgent: true, expired: false, minutesLeft: 1 };
  }

  const minutesLeft = Math.floor(diffMs / 60000);
  if (minutesLeft < 60) {
    return {
      label: `${minutesLeft}m left`,
      urgent: true,
      expired: false,
      minutesLeft,
    };
  }

  const hours = Math.floor(minutesLeft / 60);
  const mins = minutesLeft % 60;
  return {
    label: mins > 0 ? `${hours}h ${mins}m left` : `${hours}h left`,
    urgent: minutesLeft <= 120,
    expired: false,
    minutesLeft,
  };
}
