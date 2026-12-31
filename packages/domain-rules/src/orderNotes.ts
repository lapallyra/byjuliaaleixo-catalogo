const PRODUCTION_DATE_LINE_RE = /^\s*\[?\s*previs[aã]o(?:\s+de)?\s+produ[cç][aã]o\s*\]?\s*:\s*(.+?)\s*$/i;
const INTERNAL_NOTE_LINE_RE = /^\s*\[(?:obs\.?\s*interna|nota\s+interna|interno|produ[cç][aã]o|admin)\]\s*:\s*(.*)$/i;

const toIsoDateIfPossible = (raw?: string | null): string => {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const brMatch = val.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
  if (brMatch) {
    const [, day, month, year] = brMatch;
    return `${year}-${month}-${day}`;
  }
  return "";
};

export const extractEmbeddedProductionDate = (raw?: string | null): string => {
  const text = String(raw || "");
  if (!text) return "";
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(PRODUCTION_DATE_LINE_RE);
    if (match && match[1]) {
      const iso = toIsoDateIfPossible(match[1]);
      if (iso) return iso;
    }
  }
  return "";
};

export const stripInternalNotesFromPublicText = (raw?: string | null): string => {
  const text = String(raw || "");
  if (!text.trim()) return "";
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      if (PRODUCTION_DATE_LINE_RE.test(trimmed)) return false;
      if (INTERNAL_NOTE_LINE_RE.test(trimmed)) return false;
      return true;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

export const extractEmbeddedInternalNotes = (raw?: string | null): string => {
  const text = String(raw || "");
  if (!text.trim()) return "";
  const lines: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(INTERNAL_NOTE_LINE_RE);
    if (match && match[1] && match[1].trim()) {
      lines.push(match[1].trim());
    }
  }
  return lines.join("\n").trim();
};

export const resolvePublicOrderObservations = (
  order?: {
    observations?: string | null;
    customerObservations?: string | null;
  } | null
): string => {
  if (!order) return "";
  if (typeof order.customerObservations === "string" && order.customerObservations.trim()) {
    return stripInternalNotesFromPublicText(order.customerObservations);
  }
  return stripInternalNotesFromPublicText(order.observations);
};

export const resolveInternalOrderObservations = (
  order?: {
    observations?: string | null;
    internalObservations?: string | null;
  } | null
): string => {
  if (!order) return "";
  const explicit = String(order.internalObservations || "").trim();
  if (explicit) return explicit;
  return extractEmbeddedInternalNotes(order.observations);
};
