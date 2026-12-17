import {
  addMonthsToReferenceMonth,
  formatISODate,
  formatReferenceMonth,
  parseISODate,
  parseReferenceMonth,
} from "@/lib/date";
import {
  type InvoiceStatus,
  type LedgerTransaction,
} from "@/lib/finance/balances";
import { toCents } from "@/lib/finance/money";

export interface InvoicePeriod {
  referenceMonth: string; // 'YYYY-MM'
  closingDate: string; // 'YYYY-MM-DD'
  dueDate: string; // 'YYYY-MM-DD'
}

function assertValidBillingDay(day: number, label: string): void {
  if (!Number.isInteger(day) || day < 1 || day > 28) {
    throw new Error(`${label} must be an integer between 1 and 28, received: ${day}`);
  }
}

/**
 * Builds closingDate and dueDate for a given invoice referenceMonth ('YYYY-MM').
 * Rule:
 *   - closingDate falls in `referenceMonth` on `closingDay`.
 *   - If `dueDay <= closingDay`, `dueDate` falls in the NEXT month after `closingDate`
 *     (handling Dec -> Jan year rollover).
 *   - If `dueDay > closingDay`, `dueDate` falls in the SAME month as `closingDate`.
 */
export function buildInvoiceForReferenceMonth(
  referenceMonth: string,
  closingDay: number,
  dueDay: number
): InvoicePeriod {
  assertValidBillingDay(closingDay, "closingDay");
  assertValidBillingDay(dueDay, "dueDay");

  const { year, month } = parseReferenceMonth(referenceMonth);
  const closingDate = formatISODate(year, month, closingDay);

  const dueMonthStr =
    dueDay <= closingDay
      ? addMonthsToReferenceMonth(referenceMonth, 1)
      : referenceMonth;
  const dueMonthParts = parseReferenceMonth(dueMonthStr);
  const dueDate = formatISODate(dueMonthParts.year, dueMonthParts.month, dueDay);

  return {
    referenceMonth,
    closingDate,
    dueDate,
  };
}

/**
 * Determines which credit card invoice a purchase belongs to.
 * Rule:
 *   - If purchase day < closingDay -> invoice in the SAME month ('YYYY-MM').
 *   - If purchase day >= closingDay -> invoice in the NEXT month (handling Dec -> Jan).
 */
export function calculateInvoicePeriod(
  purchaseDate: string,
  closingDay: number,
  dueDay: number
): InvoicePeriod {
  assertValidBillingDay(closingDay, "closingDay");
  assertValidBillingDay(dueDay, "dueDay");

  const { year, month, day } = parseISODate(purchaseDate);
  const purchaseMonth = formatReferenceMonth(year, month);
  const referenceMonth =
    day < closingDay
      ? purchaseMonth
      : addMonthsToReferenceMonth(purchaseMonth, 1);

  return buildInvoiceForReferenceMonth(referenceMonth, closingDay, dueDay);
}

/**
 * Derives effective invoice status using today's date in BRT.
 *   - 'paid' always stays 'paid'
 *   - otherwise 'closed' when todayBRT >= closing_date, else 'open'
 */
export function getEffectiveInvoiceStatus(
  invoice: { status: InvoiceStatus; closing_date: string },
  todayBRT: string
): InvoiceStatus {
  parseISODate(invoice.closing_date);
  parseISODate(todayBRT);

  if (invoice.status === "paid") {
    return "paid";
  }

  return todayBRT >= invoice.closing_date ? "closed" : "open";
}

/**
 * Sums all confirmed credit-card expenses assigned to a specific invoice.
 */
export function calculateInvoiceTotalCents(
  invoiceId: string,
  transactions: readonly LedgerTransaction[]
): number {
  let totalCents = 0;

  for (const tx of transactions) {
    if (
      tx.status === "confirmed" &&
      tx.type === "expense" &&
      tx.invoice_id === invoiceId
    ) {
      totalCents += toCents(tx.amount);
    }
  }

  return totalCents;
}
