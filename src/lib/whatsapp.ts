export const OFFICIAL_WHATSAPP_CONTACT = "44 97400 2857";
export const OFFICIAL_WHATSAPP_DIGITS = "44974002857";

const DIVERGENT_PLACEHOLDER_DIGITS = new Set([
  "5544999999999",
  "44999999999",
  "00000000000",
]);

export function normalizeWhatsappLinkDigits(
  rawPhone?: string | null,
  options: { fallbackToOfficial?: boolean } = {}
): string {
  const { fallbackToOfficial = true } = options;
  let digits = String(rawPhone || "").replace(/\D/g, "");

  if (!digits || DIVERGENT_PLACEHOLDER_DIGITS.has(digits)) {
    if (!fallbackToOfficial) return "";
    digits = OFFICIAL_WHATSAPP_DIGITS;
  }

  // Se o número tem 10 ou 11 dígitos (DDD + telefone sem código do país), aplica o 55 apenas na construção do link
  if (!digits.startsWith("55")) {
    digits = `55${digits}`;
  }

  return digits;
}

export function buildWhatsappUrl(
  rawPhone?: string | null,
  message?: string,
  options: { fallbackToOfficial?: boolean } = {}
): string {
  const waDigits = normalizeWhatsappLinkDigits(rawPhone, options);
  if (!waDigits) return "";
  if (message !== undefined && message !== "") {
    return `https://wa.me/${waDigits}?text=${encodeURIComponent(message)}`;
  }
  return `https://wa.me/${waDigits}`;
}
