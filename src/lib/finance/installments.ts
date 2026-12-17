import { addMonthsToReferenceMonth } from "@/lib/date";
import {
  buildInvoiceForReferenceMonth,
  calculateInvoicePeriod,
  type InvoicePeriod,
} from "@/lib/finance/invoices";

export interface InstallmentScheduleItem {
  installmentNumber: number;
  installmentTotal: number;
  amountCents: number;
  invoice: InvoicePeriod;
}

export interface GenerateInstallmentScheduleInput {
  totalCents: number;
  installmentCount: number;
  purchaseDate: string;
  closingDay: number;
  dueDay: number;
}

/**
 * Splits a positive integer cent amount across N installments.
 * Any remainder cents are added to installment 1 so the sum equals totalCents exactly
 * (e.g., 10000 / 3 -> [3334, 3333, 3333]).
 */
export function splitAmountIntoInstallmentsCents(
  totalCents: number,
  installmentCount: number
): number[] {
  if (!Number.isInteger(totalCents) || totalCents <= 0) {
    throw new Error(
      `totalCents must be a positive integer, received: ${totalCents}`
    );
  }

  if (!Number.isInteger(installmentCount) || installmentCount < 1) {
    throw new Error(
      `installmentCount must be an integer >= 1, received: ${installmentCount}`
    );
  }

  if (totalCents < installmentCount) {
    throw new Error(
      `totalCents (${totalCents}) must be >= installmentCount (${installmentCount}) so every installment is at least 1 cent.`
    );
  }

  const baseCents = Math.floor(totalCents / installmentCount);
  const remainderCents = totalCents - baseCents * installmentCount;

  const amounts: number[] = [];
  for (let i = 0; i < installmentCount; i++) {
    amounts.push(i === 0 ? baseCents + remainderCents : baseCents);
  }

  return amounts;
}

/**
 * Generates N consecutive monthly installment items starting from the invoice
 * that captures `purchaseDate`.
 */
export function generateInstallmentSchedule(
  input: GenerateInstallmentScheduleInput
): InstallmentScheduleItem[] {
  const { totalCents, installmentCount, purchaseDate, closingDay, dueDay } =
    input;

  const firstInvoice = calculateInvoicePeriod(purchaseDate, closingDay, dueDay);
  const installmentAmounts = splitAmountIntoInstallmentsCents(
    totalCents,
    installmentCount
  );

  return installmentAmounts.map((amountCents, index) => {
    const referenceMonth = addMonthsToReferenceMonth(
      firstInvoice.referenceMonth,
      index
    );

    return {
      installmentNumber: index + 1,
      installmentTotal: installmentCount,
      amountCents,
      invoice: buildInvoiceForReferenceMonth(referenceMonth, closingDay, dueDay),
    };
  });
}
