const FILE_ID_PATTERN = /^pf_[a-f0-9]{32}$/;

export function extractPersonalizationFileId(rawValue: string): string | null {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("pers:")) {
    const candidate = trimmed.slice(5).trim();
    return FILE_ID_PATTERN.test(candidate) ? candidate : null;
  }

  const match = trimmed.match(/\/api\/personalization\/files\/(pf_[a-f0-9]{32})(?:[?#]|$)/);
  if (match?.[1] && FILE_ID_PATTERN.test(match[1])) {
    return match[1];
  }

  return null;
}

export function isPrivatePersonalizationRef(rawValue: string): boolean {
  return extractPersonalizationFileId(rawValue) !== null;
}

export function isPersonalizationImageRef(rawValue: string): boolean {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return false;
  if (isPrivatePersonalizationRef(trimmed)) return true;
  if (
    /^https?:\/\//i.test(trimmed) &&
    (trimmed.includes("sales_personalization") ||
      trimmed.includes("firebasestorage.googleapis.com") ||
      /\.(png|jpe?g|webp)(\?|$)/i.test(trimmed))
  ) {
    return true;
  }
  return false;
}

export function formatPersonalizationSummaryValue(
  rawValue: string,
  fieldType?: string
): string {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return "";

  const parts = trimmed.split(",").map((p) => p.trim()).filter(Boolean);
  const containsImage =
    fieldType === "image" || parts.some((p) => isPrivatePersonalizationRef(p));

  if (containsImage) {
    const count = parts.length;
    return count === 1
      ? "1 imagem de referência anexada"
      : `${count} imagens de referência anexadas`;
  }

  return trimmed;
}
