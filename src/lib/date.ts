export const TIMEZONE_BRT = "America/Sao_Paulo";

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const REFERENCE_MONTH_REGEX = /^(\d{4})-(\d{2})$/;

export interface CalendarDateParts {
  year: number;
  month: number;
  day: number;
}

export interface ReferenceMonthParts {
  year: number;
  month: number;
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in America/Sao_Paulo timezone.
 * Never use `new Date().toISOString().slice(0, 10)` for calendar dates.
 */
export function getTodayBRT(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: TIMEZONE_BRT,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const parts = formatter.formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error("Failed to format current date in America/Sao_Paulo.");
  }

  return `${year}-${month}-${day}`;
}

export function getCurrentReferenceMonthBRT(now: Date = new Date()): string {
  return getTodayBRT(now).slice(0, 7);
}

export function parseISODate(dateStr: string): CalendarDateParts {
  const match = ISO_DATE_REGEX.exec(dateStr);
  if (!match) {
    throw new Error(`Invalid ISO date format (expected YYYY-MM-DD): "${dateStr}"`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`Invalid calendar date: "${dateStr}"`);
  }

  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date: "${dateStr}"`);
  }

  return { year, month, day };
}

export function formatISODate(year: number, month: number, day: number): string {
  const formatted = `${String(year).padStart(4, "0")}-${String(month).padStart(
    2,
    "0"
  )}-${String(day).padStart(2, "0")}`;
  // Validate that the produced date exists on the calendar.
  parseISODate(formatted);
  return formatted;
}

export function parseReferenceMonth(referenceMonth: string): ReferenceMonthParts {
  const match = REFERENCE_MONTH_REGEX.exec(referenceMonth);
  if (!match) {
    throw new Error(
      `Invalid reference month format (expected YYYY-MM): "${referenceMonth}"`
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);

  if (month < 1 || month > 12) {
    throw new Error(`Invalid reference month: "${referenceMonth}"`);
  }

  return { year, month };
}

export function formatReferenceMonth(year: number, month: number): string {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid reference month parts: year=${year}, month=${month}`);
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

export function getReferenceMonthFromDate(dateStr: string): string {
  const { year, month } = parseISODate(dateStr);
  return formatReferenceMonth(year, month);
}

export function addMonthsToReferenceMonth(
  referenceMonth: string,
  offsetMonths: number
): string {
  if (!Number.isInteger(offsetMonths)) {
    throw new Error(`offsetMonths must be an integer, received ${offsetMonths}`);
  }

  const { year, month } = parseReferenceMonth(referenceMonth);
  const totalMonths = year * 12 + (month - 1) + offsetMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;

  return formatReferenceMonth(targetYear, targetMonth);
}

/**
 * Exact calendar-day difference (endDate - startDate), immune to DST transitions.
 */
export function daysBetweenISODates(startDate: string, endDate: string): number {
  const start = parseISODate(startDate);
  const end = parseISODate(endDate);

  const startUtcMs = Date.UTC(start.year, start.month - 1, start.day);
  const endUtcMs = Date.UTC(end.year, end.month - 1, end.day);

  return Math.round((endUtcMs - startUtcMs) / 86_400_000);
}

export function formatDateBR(dateStr: string): string {
  const { year, month, day } = parseISODate(dateStr);
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
}
