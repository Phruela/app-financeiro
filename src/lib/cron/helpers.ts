import crypto from "crypto";
import {
  formatISODate,
  formatReferenceMonth,
  getReferenceMonthFromDate,
  parseISODate,
} from "@/lib/date";

export interface UpcomingDayEntry {
  date: string; // 'YYYY-MM-DD'
  referenceMonth: string; // 'YYYY-MM'
  dayOfMonth: number;
  daysUntilDue: number;
}

export interface CronRecurringRule {
  id: string;
  type: "expense" | "income";
  description: string;
  amount: string | number;
  is_estimated: boolean;
  day_of_month: number;
  is_active: boolean;
}

export interface ConfirmedRuleLaunch {
  recurring_rule_id: string | null;
  date: string;
}

export interface DueRecurringReminder {
  rule: CronRecurringRule;
  dueDate: string;
  referenceMonth: string;
  daysUntilDue: number;
}

/**
 * Constant-time Bearer token check for GET /api/cron/daily.
 */
export function isValidBearerToken(
  authorizationHeader: string | null,
  expectedSecret: string | undefined
): boolean {
  const secret = expectedSecret?.trim();
  if (!secret || !authorizationHeader) {
    return false;
  }

  const expectedHeader = `Bearer ${secret}`;
  const receivedBuf = Buffer.from(authorizationHeader, "utf8");
  const expectedBuf = Buffer.from(expectedHeader, "utf8");

  if (receivedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

/**
 * Returns the calendar dates from todayBRT through todayBRT + horizonDays (inclusive),
 * handling month lengths, leap years, and year rollovers accurately.
 */
export function getUpcomingRecurringWindow(
  todayBRT: string,
  horizonDays = 2
): UpcomingDayEntry[] {
  const { year, month, day } = parseISODate(todayBRT);
  const entries: UpcomingDayEntry[] = [];

  for (let offset = 0; offset <= horizonDays; offset++) {
    const probe = new Date(Date.UTC(year, month - 1, day + offset));
    const y = probe.getUTCFullYear();
    const m = probe.getUTCMonth() + 1;
    const d = probe.getUTCDate();
    entries.push({
      date: formatISODate(y, m, d),
      referenceMonth: formatReferenceMonth(y, m),
      dayOfMonth: d,
      daysUntilDue: offset,
    });
  }

  return entries;
}

/**
 * Selects active recurring rules due today or within the next `horizonDays` (default 2)
 * that do NOT already have a confirmed transaction in the corresponding target month.
 */
export function findDueUnlaunchedRecurringRules(
  rules: readonly CronRecurringRule[],
  confirmedLaunches: readonly ConfirmedRuleLaunch[],
  todayBRT: string,
  horizonDays = 2
): DueRecurringReminder[] {
  const windowEntries = getUpcomingRecurringWindow(todayBRT, horizonDays);

  const launchedKeys = new Set<string>();
  for (const launch of confirmedLaunches) {
    if (!launch.recurring_rule_id) continue;
    const month = getReferenceMonthFromDate(launch.date);
    launchedKeys.add(`${launch.recurring_rule_id}:${month}`);
  }

  const reminders: DueRecurringReminder[] = [];

  for (const rule of rules) {
    if (!rule.is_active) continue;

    const match = windowEntries.find(
      (entry) => entry.dayOfMonth === rule.day_of_month
    );
    if (!match) continue;

    const key = `${rule.id}:${match.referenceMonth}`;
    if (launchedKeys.has(key)) continue;

    reminders.push({
      rule,
      dueDate: match.date,
      referenceMonth: match.referenceMonth,
      daysUntilDue: match.daysUntilDue,
    });
  }

  return reminders;
}
