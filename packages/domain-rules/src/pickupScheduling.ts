/**
 * Shared Atelier Pickup Scheduling, Holiday Calendar, and Fee Calculation Rules.
 * Used identically on the public Checkout, Admin manual orders, and Backend API.
 *
 * Rules:
 * - Allowed time window: strictly 18:00 to 21:00.
 * - Past dates are not allowed.
 * - Monday to Friday (non-holiday): free (R$ 0,00).
 * - Saturday, Sunday, or Holiday (National BR, State PR, Municipal Querência do Norte - PR):
 *   single additional fee of R$ 10,00 (never doubled if a holiday falls on a weekend).
 */

export const PICKUP_EXTRA_FEE = 10;
export const PICKUP_EXTRA_FEE_NOTICE =
  "Retirada em fins de semana e feriados possui uma taxa adicional de R$ 10,00.";

export const PICKUP_MIN_TIME = "18:00";
export const PICKUP_MAX_TIME = "21:00";
export const PICKUP_TIME_SLOTS: string[] = [
  "18:00",
  "18:30",
  "19:00",
  "19:30",
  "20:00",
  "20:30",
  "21:00",
];
export const PICKUP_ALL_WEEKDAYS: number[] = [0, 1, 2, 3, 4, 5, 6];

export interface HolidayDefinition {
  date: string; // YYYY-MM-DD
  name: string;
  scope: "nacional" | "estadual" | "municipal";
}

export interface PickupDateEvaluation {
  valid: boolean;
  isValidDate: boolean;
  date: string;
  isPast: boolean;
  isWeekend: boolean;
  isHoliday: boolean;
  holidayName: string | null;
  holidayScope: HolidayDefinition["scope"] | null;
  hasExtraFee: boolean;
  fee: number;
  notice: string | null;
  dayOfWeek: number | null;
}

export interface PickupValidationResult {
  valid: boolean;
  error?: string;
  date: string;
  time: string;
  pickupFee: number;
  hasExtraFee: boolean;
  isWeekend: boolean;
  isHoliday: boolean;
  holidayName: string | null;
  notice: string | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatUTCDate(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function addDaysUTC(year: number, month: number, day: number, offsetDays: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return formatUTCDate(d);
}

/**
 * Anonymous Gregorian algorithm (Meeus/Jones/Butcher) for Easter Sunday.
 */
export function getEasterSunday(year: number): { year: number; month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { year, month, day };
}

/**
 * Returns Brazil National, Paraná State (PR), and Querência do Norte Municipal (PR) holidays for a year.
 */
export function getHolidaysForYear(year: number): HolidayDefinition[] {
  const easter = getEasterSunday(year);

  const list: HolidayDefinition[] = [
    // Feriados Nacionais Fixos (Brasil)
    { date: `${year}-01-01`, name: "Confraternização Universal", scope: "nacional" },
    { date: `${year}-04-21`, name: "Tiradentes", scope: "nacional" },
    { date: `${year}-05-01`, name: "Dia do Trabalho", scope: "nacional" },
    { date: `${year}-09-07`, name: "Independência do Brasil", scope: "nacional" },
    { date: `${year}-10-12`, name: "Nossa Senhora Aparecida", scope: "nacional" },
    { date: `${year}-11-02`, name: "Finados", scope: "nacional" },
    { date: `${year}-11-15`, name: "Proclamação da República", scope: "nacional" },
    { date: `${year}-11-20`, name: "Dia Nacional de Zumbi e da Consciência Negra", scope: "nacional" },
    { date: `${year}-12-25`, name: "Natal", scope: "nacional" },

    // Feriados Nacionais / Pontos Móveis (baseados na Páscoa)
    { date: addDaysUTC(easter.year, easter.month, easter.day, -48), name: "Carnaval (Segunda-feira)", scope: "nacional" },
    { date: addDaysUTC(easter.year, easter.month, easter.day, -47), name: "Carnaval (Terça-feira)", scope: "nacional" },
    { date: addDaysUTC(easter.year, easter.month, easter.day, -2), name: "Sexta-Feira Santa", scope: "nacional" },
    { date: addDaysUTC(easter.year, easter.month, easter.day, 60), name: "Corpus Christi", scope: "nacional" },

    // Feriado Estadual — Paraná (PR)
    { date: `${year}-12-19`, name: "Emancipação Política do Paraná", scope: "estadual" },

    // Feriados Municipais — Querência do Norte (PR)
    { date: `${year}-06-29`, name: "Dia de São Pedro (Padroeiro de Querência do Norte)", scope: "municipal" },
    { date: `${year}-12-05`, name: "Emancipação Política de Querência do Norte", scope: "municipal" },
  ];

  return list;
}

const holidayCache = new Map<number, Map<string, HolidayDefinition>>();

export function findHolidayByISODate(isoDate: string): HolidayDefinition | null {
  const match = String(isoDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  if (!Number.isInteger(year) || year < 2000 || year > 2150) return null;

  let yearMap = holidayCache.get(year);
  if (!yearMap) {
    yearMap = new Map<string, HolidayDefinition>();
    for (const h of getHolidaysForYear(year)) {
      if (!yearMap.has(h.date)) {
        yearMap.set(h.date, h);
      }
    }
    holidayCache.set(year, yearMap);
  }

  return yearMap.get(match[0]) || null;
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in America/Sao_Paulo timezone.
 */
export function getTodayBrazilISODate(referenceDate: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(referenceDate);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback to local calendar date
  }
  return `${referenceDate.getFullYear()}-${pad2(referenceDate.getMonth() + 1)}-${pad2(referenceDate.getDate())}`;
}

export function isValidISOCalendarDate(isoDate: string): boolean {
  const match = String(isoDate || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Evaluates a pickup date (YYYY-MM-DD) against past-date, weekend, and holiday rules.
 */
export function evaluatePickupDate(
  isoDate: string,
  referenceDate: Date = new Date()
): PickupDateEvaluation {
  const cleanDate = String(isoDate || "").trim();
  if (!isValidISOCalendarDate(cleanDate)) {
    return {
      valid: false,
      isValidDate: false,
      date: cleanDate,
      isPast: false,
      isWeekend: false,
      isHoliday: false,
      holidayName: null,
      holidayScope: null,
      hasExtraFee: false,
      fee: 0,
      notice: null,
      dayOfWeek: null,
    };
  }

  const todayIso = getTodayBrazilISODate(referenceDate);
  const isPast = cleanDate < todayIso;

  const [y, m, d] = cleanDate.split("-").map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utcDate.getUTCDay(); // 0 = Sun, 6 = Sat
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

  const holiday = findHolidayByISODate(cleanDate);
  const isHoliday = Boolean(holiday);

  // Charged ONCE even when a holiday falls on Saturday or Sunday
  const hasExtraFee = isWeekend || isHoliday;
  const fee = hasExtraFee ? PICKUP_EXTRA_FEE : 0;

  return {
    valid: !isPast,
    isValidDate: true,
    date: cleanDate,
    isPast,
    isWeekend,
    isHoliday,
    holidayName: holiday?.name || null,
    holidayScope: holiday?.scope || null,
    hasExtraFee,
    fee,
    notice: hasExtraFee ? PICKUP_EXTRA_FEE_NOTICE : null,
    dayOfWeek,
  };
}

/**
 * Validates that a pickup time string (HH:mm) is strictly between 18:00 and 21:00.
 */
export function isValidPickupTime(time: string): boolean {
  const clean = String(time || "").trim();
  const match = clean.match(/^(\d{2}):(\d{2})$/);
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return false;
  const totalMinutes = hours * 60 + minutes;
  return totalMinutes >= 18 * 60 && totalMinutes <= 21 * 60;
}

/**
 * Full validation for an atelier pickup selection (date + time) used by both frontend and backend.
 */
export function validatePickupSelection(
  isoDate?: string | null,
  time?: string | null,
  options?: { referenceDate?: Date; allowPastDate?: boolean; minPickupDate?: string }
): PickupValidationResult {
  const cleanDate = String(isoDate || "").trim();
  const cleanTime = String(time || "").trim();

  if (!cleanDate) {
    return {
      valid: false,
      error: "Selecione a data de retirada no ateliê.",
      date: cleanDate,
      time: cleanTime,
      pickupFee: 0,
      hasExtraFee: false,
      isWeekend: false,
      isHoliday: false,
      holidayName: null,
      notice: null,
    };
  }

  if (!isValidISOCalendarDate(cleanDate)) {
    return {
      valid: false,
      error: "Informe uma data válida para a retirada no ateliê.",
      date: cleanDate,
      time: cleanTime,
      pickupFee: 0,
      hasExtraFee: false,
      isWeekend: false,
      isHoliday: false,
      holidayName: null,
      notice: null,
    };
  }

  const dateEval = evaluatePickupDate(cleanDate, options?.referenceDate);

  if (dateEval.isPast && !options?.allowPastDate) {
    return {
      valid: false,
      error: "Não é possível agendar retirada em uma data passada.",
      date: cleanDate,
      time: cleanTime,
      pickupFee: dateEval.fee,
      hasExtraFee: dateEval.hasExtraFee,
      isWeekend: dateEval.isWeekend,
      isHoliday: dateEval.isHoliday,
      holidayName: dateEval.holidayName,
      notice: dateEval.notice,
    };
  }

  const minPickupDate = String(options?.minPickupDate || "").trim();
  if (minPickupDate && isValidISOCalendarDate(minPickupDate) && cleanDate < minPickupDate && !options?.allowPastDate) {
    return {
      valid: false,
      error: `A retirada não pode ser agendada antes de ${formatPickupDateBR(minPickupDate)} (previsão de conclusão da produção).`,
      date: cleanDate,
      time: cleanTime,
      pickupFee: dateEval.fee,
      hasExtraFee: dateEval.hasExtraFee,
      isWeekend: dateEval.isWeekend,
      isHoliday: dateEval.isHoliday,
      holidayName: dateEval.holidayName,
      notice: dateEval.notice,
    };
  }

  if (!cleanTime) {
    return {
      valid: false,
      error: "Selecione o horário de retirada entre 18:00 e 21:00.",
      date: cleanDate,
      time: cleanTime,
      pickupFee: dateEval.fee,
      hasExtraFee: dateEval.hasExtraFee,
      isWeekend: dateEval.isWeekend,
      isHoliday: dateEval.isHoliday,
      holidayName: dateEval.holidayName,
      notice: dateEval.notice,
    };
  }

  if (!isValidPickupTime(cleanTime)) {
    return {
      valid: false,
      error: "O horário de retirada no ateliê deve estar entre 18:00 e 21:00.",
      date: cleanDate,
      time: cleanTime,
      pickupFee: dateEval.fee,
      hasExtraFee: dateEval.hasExtraFee,
      isWeekend: dateEval.isWeekend,
      isHoliday: dateEval.isHoliday,
      holidayName: dateEval.holidayName,
      notice: dateEval.notice,
    };
  }

  return {
    valid: true,
    date: cleanDate,
    time: cleanTime,
    pickupFee: dateEval.fee,
    hasExtraFee: dateEval.hasExtraFee,
    isWeekend: dateEval.isWeekend,
    isHoliday: dateEval.isHoliday,
    holidayName: dateEval.holidayName,
    notice: dateEval.notice,
  };
}

export function formatPickupDateBR(isoDate?: string | null): string {
  const clean = String(isoDate || "").trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return clean;
  return `${match[3]}/${match[2]}/${match[1]}`;
}
