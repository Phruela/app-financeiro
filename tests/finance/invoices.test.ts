import { describe, expect, it } from "vitest";
import {
  buildInvoiceForReferenceMonth,
  calculateInvoicePeriod,
  calculateInvoiceTotalCents,
  getEffectiveInvoiceStatus,
} from "@/lib/finance/invoices";

describe("credit card invoice calculations", () => {
  it("assigns purchase before closing day to the same month invoice", () => {
    // Closes day 10, due day 17 (due_day > closing_day -> same month)
    expect(calculateInvoicePeriod("2026-03-09", 10, 17)).toEqual({
      referenceMonth: "2026-03",
      closingDate: "2026-03-10",
      dueDate: "2026-03-17",
    });
  });

  it("assigns purchase ON or AFTER closing day to the next month invoice", () => {
    expect(calculateInvoicePeriod("2026-03-10", 10, 17)).toEqual({
      referenceMonth: "2026-04",
      closingDate: "2026-04-10",
      dueDate: "2026-04-17",
    });

    expect(calculateInvoicePeriod("2026-03-22", 10, 17)).toEqual({
      referenceMonth: "2026-04",
      closingDate: "2026-04-10",
      dueDate: "2026-04-17",
    });
  });

  it("places due_date in the NEXT month when due_day <= closing_day", () => {
    // Classic Brazilian card: closes day 25, due day 5 of the following month
    expect(calculateInvoicePeriod("2026-03-10", 25, 5)).toEqual({
      referenceMonth: "2026-03",
      closingDate: "2026-03-25",
      dueDate: "2026-04-05",
    });

    // Edge case: due_day === closing_day -> due_date rolls to next month
    expect(buildInvoiceForReferenceMonth("2026-03", 15, 15)).toEqual({
      referenceMonth: "2026-03",
      closingDate: "2026-03-15",
      dueDate: "2026-04-15",
    });
  });

  it("handles Dec -> Jan year rollover for both closing_date and due_date", () => {
    // Purchase on Dec 25 (on closing day) -> invoice closes Jan 2027, due Feb 2027
    expect(calculateInvoicePeriod("2026-12-25", 25, 5)).toEqual({
      referenceMonth: "2027-01",
      closingDate: "2027-01-25",
      dueDate: "2027-02-05",
    });

    // Purchase on Dec 10 (before closing day 25) -> invoice closes Dec 2026, due Jan 2027
    expect(calculateInvoicePeriod("2026-12-10", 25, 5)).toEqual({
      referenceMonth: "2026-12",
      closingDate: "2026-12-25",
      dueDate: "2027-01-05",
    });

    // Purchase on Dec 20 (after closing day 10, due day 17) -> invoice closes & due Jan 2027
    expect(calculateInvoicePeriod("2026-12-20", 10, 17)).toEqual({
      referenceMonth: "2027-01",
      closingDate: "2027-01-10",
      dueDate: "2027-01-17",
    });
  });

  it("derives effective invoice status using todayBRT while preserving paid", () => {
    expect(
      getEffectiveInvoiceStatus(
        { status: "open", closing_date: "2026-03-25" },
        "2026-03-24"
      )
    ).toBe("open");

    expect(
      getEffectiveInvoiceStatus(
        { status: "open", closing_date: "2026-03-25" },
        "2026-03-25"
      )
    ).toBe("closed");

    expect(
      getEffectiveInvoiceStatus(
        { status: "paid", closing_date: "2026-03-25" },
        "2026-03-20"
      )
    ).toBe("paid");
  });

  it("sums only confirmed expenses for a given invoice", () => {
    const total = calculateInvoiceTotalCents("inv-1", [
      { type: "expense", amount: "100.00", status: "confirmed", invoice_id: "inv-1" },
      { type: "expense", amount: "49.90", status: "confirmed", invoice_id: "inv-1" },
      { type: "expense", amount: "200.00", status: "pending", invoice_id: "inv-1" },
      { type: "invoice_payment", amount: "149.90", status: "confirmed", invoice_id: "inv-1" },
      { type: "expense", amount: "50.00", status: "confirmed", invoice_id: "inv-2" },
    ]);
    expect(total).toBe(14990);
  });

  it("rejects billing days outside 1..28", () => {
    expect(() => calculateInvoicePeriod("2026-03-10", 0, 10)).toThrow();
    expect(() => calculateInvoicePeriod("2026-03-10", 29, 10)).toThrow();
    expect(() => calculateInvoicePeriod("2026-03-10", 10, 31)).toThrow();
  });
});
