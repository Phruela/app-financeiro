import { describe, expect, it } from "vitest";
import {
  generateInstallmentSchedule,
  splitAmountIntoInstallmentsCents,
} from "@/lib/finance/installments";
import { sumCents } from "@/lib/finance/money";

describe("installment splitting and scheduling", () => {
  it("puts remainder cents on installment 1 for repeating decimals", () => {
    const split3 = splitAmountIntoInstallmentsCents(10000, 3);
    expect(split3).toEqual([3334, 3333, 3333]);
    expect(sumCents(split3)).toBe(10000);

    const split7 = splitAmountIntoInstallmentsCents(10000, 7);
    expect(split7).toEqual([1432, 1428, 1428, 1428, 1428, 1428, 1428]);
    expect(sumCents(split7)).toBe(10000);

    const splitExact = splitAmountIntoInstallmentsCents(45000, 3);
    expect(splitExact).toEqual([15000, 15000, 15000]);

    expect(splitAmountIntoInstallmentsCents(5000, 1)).toEqual([5000]);
  });

  it("distributes installments across consecutive monthly invoices crossing year rollover", () => {
    // Purchase on 2026-11-26 with closing_day=25, due_day=5:
    // Installment 1 enters 2026-12 (due 2027-01-05)
    // Installment 2 enters 2027-01 (due 2027-02-05)
    // Installment 3 enters 2027-02 (due 2027-03-05)
    const schedule = generateInstallmentSchedule({
      totalCents: 10000,
      installmentCount: 3,
      purchaseDate: "2026-11-26",
      closingDay: 25,
      dueDay: 5,
    });

    expect(schedule).toEqual([
      {
        installmentNumber: 1,
        installmentTotal: 3,
        amountCents: 3334,
        invoice: {
          referenceMonth: "2026-12",
          closingDate: "2026-12-25",
          dueDate: "2027-01-05",
        },
      },
      {
        installmentNumber: 2,
        installmentTotal: 3,
        amountCents: 3333,
        invoice: {
          referenceMonth: "2027-01",
          closingDate: "2027-01-25",
          dueDate: "2027-02-05",
        },
      },
      {
        installmentNumber: 3,
        installmentTotal: 3,
        amountCents: 3333,
        invoice: {
          referenceMonth: "2027-02",
          closingDate: "2027-02-25",
          dueDate: "2027-03-05",
        },
      },
    ]);
  });

  it("rejects invalid totals or installment counts", () => {
    expect(() => splitAmountIntoInstallmentsCents(0, 3)).toThrow();
    expect(() => splitAmountIntoInstallmentsCents(-100, 2)).toThrow();
    expect(() => splitAmountIntoInstallmentsCents(100, 0)).toThrow();
    expect(() => splitAmountIntoInstallmentsCents(2, 3)).toThrow();
  });
});
