import { toCents } from "@/lib/finance/money";

export type TransactionType =
  | "expense"
  | "income"
  | "transfer"
  | "invoice_payment"
  | "box_deposit"
  | "box_withdrawal";

export type TransactionStatus = "pending" | "confirmed";
export type InvoiceStatus = "open" | "closed" | "paid";

export interface AccountRecord {
  id: string;
  initial_balance: number | string;
  is_active?: boolean;
}

export interface CreditCardRecord {
  id: string;
  limit_amount: number | string;
  is_active?: boolean;
}

export interface InvoiceStatusRecord {
  id: string;
  card_id: string;
  status: InvoiceStatus;
}

export interface LedgerTransaction {
  type: TransactionType;
  amount: number | string;
  status: TransactionStatus;
  account_id?: string | null;
  destination_account_id?: string | null;
  credit_card_id?: string | null;
  invoice_id?: string | null;
  investment_box_id?: string | null;
  recurring_rule_id?: string | null;
  date?: string;
}

export interface CreditCardLimitSummary {
  limitCents: number;
  usedCents: number;
  availableCents: number;
}

export interface CashflowSummary {
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}

/**
 * Computes current account balance in cents from confirmed transactions:
 * initial_balance
 *   + SUM(income)
 *   + SUM(transfer where destination_account_id = account)
 *   + SUM(box_withdrawal)
 *   - SUM(expense without credit_card_id)
 *   - SUM(transfer where account_id = account)
 *   - SUM(invoice_payment)
 *   - SUM(box_deposit)
 */
export function calculateAccountBalanceCents(
  account: AccountRecord,
  transactions: readonly LedgerTransaction[]
): number {
  let balanceCents = toCents(account.initial_balance);

  for (const tx of transactions) {
    if (tx.status !== "confirmed") {
      continue;
    }

    const amountCents = toCents(tx.amount);

    switch (tx.type) {
      case "income":
        if (tx.account_id === account.id) {
          balanceCents += amountCents;
        }
        break;

      case "expense":
        if (tx.account_id === account.id && !tx.credit_card_id) {
          balanceCents -= amountCents;
        }
        break;

      case "transfer":
        if (tx.account_id === account.id) {
          balanceCents -= amountCents;
        }
        if (tx.destination_account_id === account.id) {
          balanceCents += amountCents;
        }
        break;

      case "invoice_payment":
        if (tx.account_id === account.id) {
          balanceCents -= amountCents;
        }
        break;

      case "box_deposit":
        if (tx.account_id === account.id) {
          balanceCents -= amountCents;
        }
        break;

      case "box_withdrawal":
        if (tx.account_id === account.id) {
          balanceCents += amountCents;
        }
        break;
    }
  }

  return balanceCents;
}

export function calculateAllAccountBalancesCents(
  accounts: readonly AccountRecord[],
  transactions: readonly LedgerTransaction[]
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const account of accounts) {
    result[account.id] = calculateAccountBalanceCents(account, transactions);
  }
  return result;
}

/**
 * Computes credit card used and available limit in cents:
 * available = limit_amount - SUM(confirmed expenses linked to card in invoices where status != 'paid'),
 * including all future installments already recorded.
 */
export function calculateCreditCardLimitSummary(
  card: CreditCardRecord,
  invoices: readonly InvoiceStatusRecord[],
  transactions: readonly LedgerTransaction[]
): CreditCardLimitSummary {
  const limitCents = toCents(card.limit_amount);
  const invoiceStatusById = new Map<string, InvoiceStatus>();

  for (const invoice of invoices) {
    if (invoice.card_id === card.id) {
      invoiceStatusById.set(invoice.id, invoice.status);
    }
  }

  let usedCents = 0;

  for (const tx of transactions) {
    if (
      tx.status !== "confirmed" ||
      tx.type !== "expense" ||
      tx.credit_card_id !== card.id
    ) {
      continue;
    }

    const invoiceStatus = tx.invoice_id
      ? invoiceStatusById.get(tx.invoice_id)
      : undefined;

    if (invoiceStatus === "paid") {
      continue;
    }

    usedCents += toCents(tx.amount);
  }

  return {
    limitCents,
    usedCents,
    availableCents: limitCents - usedCents,
  };
}

export function calculateCreditCardAvailableLimitCents(
  card: CreditCardRecord,
  invoices: readonly InvoiceStatusRecord[],
  transactions: readonly LedgerTransaction[]
): number {
  return calculateCreditCardLimitSummary(card, invoices, transactions)
    .availableCents;
}

/**
 * Computes monthly income/expense cashflow strictly ignoring transfers,
 * invoice_payment, box_deposit, and box_withdrawal (zero double counting).
 */
export function calculateCashflowSummaryCents(
  transactions: readonly LedgerTransaction[]
): CashflowSummary {
  let incomeCents = 0;
  let expenseCents = 0;

  for (const tx of transactions) {
    if (tx.status !== "confirmed") {
      continue;
    }

    if (tx.type === "income") {
      incomeCents += toCents(tx.amount);
    } else if (tx.type === "expense") {
      expenseCents += toCents(tx.amount);
    }
  }

  return {
    incomeCents,
    expenseCents,
    netCents: incomeCents - expenseCents,
  };
}
