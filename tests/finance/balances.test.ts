import { describe, expect, it } from "vitest";
import {
  calculateAccountBalanceCents,
  calculateAllAccountBalancesCents,
  calculateCashflowSummaryCents,
  calculateCreditCardAvailableLimitCents,
  calculateCreditCardLimitSummary,
  type AccountRecord,
  type CreditCardRecord,
  type InvoiceStatusRecord,
  type LedgerTransaction,
} from "@/lib/finance/balances";

describe("account balances, credit card limits, and cashflow isolation", () => {
  const inter: AccountRecord = { id: "acc-inter", initial_balance: "1000.00" };
  const wallet: AccountRecord = { id: "acc-wallet", initial_balance: "50.00" };

  const transactions: LedgerTransaction[] = [
    // Salary into Inter (+3500)
    {
      type: "income",
      amount: "3500.00",
      status: "confirmed",
      account_id: "acc-inter",
    },
    // Debit expense from Inter (-120.50)
    {
      type: "expense",
      amount: "120.50",
      status: "confirmed",
      account_id: "acc-inter",
    },
    // Credit card expense (MUST NOT affect account balance directly, MUST count in cashflow)
    {
      type: "expense",
      amount: "450.00",
      status: "confirmed",
      credit_card_id: "card-nu",
      invoice_id: "inv-open",
    },
    // Transfer from Inter to Wallet (Inter -200, Wallet +200)
    {
      type: "transfer",
      amount: "200.00",
      status: "confirmed",
      account_id: "acc-inter",
      destination_account_id: "acc-wallet",
    },
    // Invoice payment from Inter (-600; MUST NOT count in expense cashflow)
    {
      type: "invoice_payment",
      amount: "600.00",
      status: "confirmed",
      account_id: "acc-inter",
      invoice_id: "inv-paid",
    },
    // Box deposit from Inter (-500; MUST NOT count in expense cashflow)
    {
      type: "box_deposit",
      amount: "500.00",
      status: "confirmed",
      account_id: "acc-inter",
      investment_box_id: "box-reserva",
    },
    // Box withdrawal into Inter (+150; MUST NOT count in income cashflow)
    {
      type: "box_withdrawal",
      amount: "150.00",
      status: "confirmed",
      account_id: "acc-inter",
      investment_box_id: "box-reserva",
    },
    // Pending transactions MUST be completely ignored
    {
      type: "expense",
      amount: "999.00",
      status: "pending",
      account_id: "acc-inter",
    },
    {
      type: "income",
      amount: "5000.00",
      status: "pending",
      account_id: "acc-wallet",
    },
  ];

  it("calculates exact account balances ignoring pending and credit card purchases", () => {
    // Inter: 1000 + 3500 - 120.50 - 200 - 600 - 500 + 150 = 3229.50
    expect(calculateAccountBalanceCents(inter, transactions)).toBe(322950);
    // Wallet: 50 + 200 = 250.00
    expect(calculateAccountBalanceCents(wallet, transactions)).toBe(25000);

    expect(
      calculateAllAccountBalancesCents([inter, wallet], transactions)
    ).toEqual({
      "acc-inter": 322950,
      "acc-wallet": 25000,
    });
  });

  it("enforces zero double counting and isolates transfers/boxes in monthly cashflow", () => {
    const cashflow = calculateCashflowSummaryCents(transactions);
    // Income: only 3500.00 (ignores box_withdrawal and pending income)
    expect(cashflow.incomeCents).toBe(350000);
    // Expense: 120.50 (debit) + 450.00 (credit) = 570.50 (ignores invoice_payment, transfer, box_deposit, pending)
    expect(cashflow.expenseCents).toBe(57050);
    expect(cashflow.netCents).toBe(292950);
  });

  it("computes credit card available limit including future unpaid installments and excluding paid invoices", () => {
    const card: CreditCardRecord = { id: "card-nu", limit_amount: "2000.00" };
    const invoices: InvoiceStatusRecord[] = [
      { id: "inv-paid", card_id: "card-nu", status: "paid" },
      { id: "inv-closed", card_id: "card-nu", status: "closed" },
      { id: "inv-open", card_id: "card-nu", status: "open" },
      { id: "inv-future", card_id: "card-nu", status: "open" },
    ];

    const cardTransactions: LedgerTransaction[] = [
      // Paid invoice -> does not consume available limit
      {
        type: "expense",
        amount: "600.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-paid",
      },
      // Closed unpaid invoice -> consumes limit
      {
        type: "expense",
        amount: "300.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-closed",
      },
      // Open invoice installment 1/2 -> consumes limit
      {
        type: "expense",
        amount: "250.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-open",
      },
      // Future invoice installment 2/2 -> ALSO consumes limit
      {
        type: "expense",
        amount: "250.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-future",
      },
      // Pending expense -> ignored
      {
        type: "expense",
        amount: "400.00",
        status: "pending",
        credit_card_id: "card-nu",
        invoice_id: "inv-open",
      },
      // Another card -> ignored
      {
        type: "expense",
        amount: "900.00",
        status: "confirmed",
        credit_card_id: "card-other",
        invoice_id: "inv-other",
      },
    ];

    const summary = calculateCreditCardLimitSummary(
      card,
      invoices,
      cardTransactions
    );
    expect(summary).toEqual({
      limitCents: 200000,
      usedCents: 80000,
      availableCents: 120000,
    });
    expect(
      calculateCreditCardAvailableLimitCents(card, invoices, cardTransactions)
    ).toBe(120000);
  });
});
