import type { Order, OrderDeliveryRescheduleEntry } from "@lapallyra/contracts";

export const RESCHEDULE_REASON_MIN_LENGTH = 3;
export const RESCHEDULE_REASON_MAX_LENGTH = 600;

const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Strictly validates that a string is a real calendar date in YYYY-MM-DD format.
 * Rejects impossible dates like 2026-02-30 or malformed strings.
 */
export function isValidIsoCalendarDate(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const match = trimmed.match(ISO_DATE_ONLY_REGEX);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (!Number.isInteger(year) || year < 2000 || year > 2100) return false;
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(day) || day < 1 || day > 31) return false;

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

/**
 * Normalizes a date-like value into YYYY-MM-DD without timezone drift.
 */
export function normalizeOrderDateKey(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (isValidIsoCalendarDate(trimmed)) return trimmed;

    const brMatch = trimmed.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
    if (brMatch) {
      const candidate = `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
      if (isValidIsoCalendarDate(candidate)) return candidate;
    }

    const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
    if (isoPrefix && isValidIsoCalendarDate(isoPrefix[1])) {
      return isoPrefix[1];
    }

    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      const y = parsed.getUTCFullYear();
      const m = String(parsed.getUTCMonth() + 1).padStart(2, "0");
      const d = String(parsed.getUTCDate()).padStart(2, "0");
      const key = `${y}-${m}-${d}`;
      return isValidIsoCalendarDate(key) ? key : "";
    }
    return "";
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    const key = `${y}-${m}-${d}`;
    return isValidIsoCalendarDate(key) ? key : "";
  }

  if (typeof value === "object") {
    const obj = value as Record<string, any>;
    if (typeof obj.toDate === "function") {
      try {
        return normalizeOrderDateKey(obj.toDate());
      } catch {
        return "";
      }
    }
    if (typeof obj.seconds === "number" && Number.isFinite(obj.seconds)) {
      return normalizeOrderDateKey(new Date(obj.seconds * 1000));
    }
    if (typeof obj._seconds === "number" && Number.isFinite(obj._seconds)) {
      return normalizeOrderDateKey(new Date(obj._seconds * 1000));
    }
  }

  return "";
}

/**
 * Formats a YYYY-MM-DD key as DD/MM/YYYY without timezone shifting.
 */
export function formatDateKeyBR(value: unknown): string {
  const key = normalizeOrderDateKey(value);
  if (!key) return "";
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Calculates +15 calendar days from a given order creation date.
 */
export function calculate15CalendarDaysFrom(value: unknown): string {
  const key = normalizeOrderDateKey(value);
  if (!key) return "";
  const [y, m, d] = key.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  utc.setUTCDate(utc.getUTCDate() + 15);
  const ny = utc.getUTCFullYear();
  const nm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const nd = String(utc.getUTCDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

/**
 * Safely normalizes the delivery reschedule history array.
 */
export function getOrderRescheduleHistory(
  order: Partial<Order> | Record<string, any> | null | undefined
): OrderDeliveryRescheduleEntry[] {
  if (!order || !Array.isArray(order.deliveryRescheduleHistory)) return [];
  return order.deliveryRescheduleHistory
    .filter((entry): entry is Record<string, any> => Boolean(entry && typeof entry === "object"))
    .map((entry, idx) => ({
      id: typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `resched-${idx + 1}`,
      previousDate: normalizeOrderDateKey(entry.previousDate),
      newDate: normalizeOrderDateKey(entry.newDate),
      reason: typeof entry.reason === "string" ? entry.reason.trim() : "",
      changedAt: typeof entry.changedAt === "string" ? entry.changedAt : "",
      changedBy: typeof entry.changedBy === "string" && entry.changedBy.trim() ? entry.changedBy.trim() : "Administrador",
      ...(typeof entry.changedByEmail === "string" && entry.changedByEmail.trim()
        ? { changedByEmail: entry.changedByEmail.trim() }
        : {}),
    }))
    .filter((entry) => Boolean(entry.newDate));
}

export function hasOrderDeliveryReschedule(
  order: Partial<Order> | Record<string, any> | null | undefined
): boolean {
  if (!order) return false;
  if (order.isDeliveryRescheduled === true) return true;
  return getOrderRescheduleHistory(order).length > 0;
}

/**
 * Resolves the active delivery forecast date (prioritizes rescheduled deliveryDate).
 */
export function resolveOrderActiveDeliveryDate(
  order: Partial<Order> | Record<string, any> | null | undefined
): string {
  if (!order) return "";
  const isRescheduled = hasOrderDeliveryReschedule(order);
  const deliveryType = String(order.deliveryType || "").trim().toLowerCase();
  const isPickup = deliveryType === "retirada" || deliveryType === "pickup";

  if (isRescheduled) {
    return (
      normalizeOrderDateKey(order.deliveryDate) ||
      normalizeOrderDateKey(order.retiradaDate) ||
      normalizeOrderDateKey(order.estimatedDelivery)
    );
  }

  if (isPickup) {
    return (
      normalizeOrderDateKey(order.retiradaDate) ||
      normalizeOrderDateKey(order.deliveryDate) ||
      normalizeOrderDateKey(order.estimatedDelivery)
    );
  }

  return (
    normalizeOrderDateKey(order.deliveryDate) ||
    normalizeOrderDateKey(order.estimatedDelivery) ||
    normalizeOrderDateKey(order.retiradaDate)
  );
}

/**
 * Resolves the immutable original delivery forecast date (preserving the 15-calendar-day rule).
 */
export function resolveOrderOriginalDeliveryDate(
  order: Partial<Order> | Record<string, any> | null | undefined
): string {
  if (!order) return "";
  const directOriginal = normalizeOrderDateKey(order.originalDeliveryDate);
  if (directOriginal) return directOriginal;

  const history = getOrderRescheduleHistory(order);
  if (history.length > 0 && history[0].previousDate) {
    return history[0].previousDate;
  }

  const estimated = normalizeOrderDateKey(order.estimatedDelivery);
  if (estimated) return estimated;

  const active = resolveOrderActiveDeliveryDate(order);
  if (active) return active;

  return calculate15CalendarDaysFrom(order.createdAt);
}

export type RescheduleValidationResult =
  | {
      ok: true;
      normalizedDate: string;
      normalizedReason: string;
    }
  | {
      ok: false;
      field: "newDate" | "reason";
      error: string;
    };

/**
 * Validates reschedule inputs consistently on both frontend and backend.
 */
export function validateDeliveryRescheduleInput(params: {
  newDate: unknown;
  reason: unknown;
  currentDate?: unknown;
}): RescheduleValidationResult {
  if (typeof params.newDate !== "string" || !params.newDate.trim()) {
    return {
      ok: false,
      field: "newDate",
      error: "Informe a nova data de entrega.",
    };
  }

  const normalizedDate = params.newDate.trim();
  if (!isValidIsoCalendarDate(normalizedDate)) {
    return {
      ok: false,
      field: "newDate",
      error: "A nova data de entrega é inválida. Utilize o formato AAAA-MM-DD com uma data real.",
    };
  }

  const normalizedCurrent = normalizeOrderDateKey(params.currentDate);
  if (normalizedCurrent && normalizedDate === normalizedCurrent) {
    return {
      ok: false,
      field: "newDate",
      error: "A nova data de entrega deve ser diferente da data prevista atual.",
    };
  }

  if (typeof params.reason !== "string") {
    return {
      ok: false,
      field: "reason",
      error: "Informe a justificativa obrigatória para o reagendamento.",
    };
  }

  const normalizedReason = params.reason.replace(/\s+/g, " ").trim();
  if (!normalizedReason) {
    return {
      ok: false,
      field: "reason",
      error: "Informe a justificativa obrigatória para o reagendamento.",
    };
  }

  if (normalizedReason.length < RESCHEDULE_REASON_MIN_LENGTH) {
    return {
      ok: false,
      field: "reason",
      error: `A justificativa deve ter pelo menos ${RESCHEDULE_REASON_MIN_LENGTH} caracteres.`,
    };
  }

  if (normalizedReason.length > RESCHEDULE_REASON_MAX_LENGTH) {
    return {
      ok: false,
      field: "reason",
      error: `A justificativa deve ter no máximo ${RESCHEDULE_REASON_MAX_LENGTH} caracteres.`,
    };
  }

  return {
    ok: true,
    normalizedDate,
    normalizedReason,
  };
}
