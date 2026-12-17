import { describe, expect, it } from "vitest";
import { type LedgerTransaction } from "@/lib/finance/balances";
import { type BoxTransaction, type CheckpointRecord } from "@/lib/finance/checkpoints";
import {
  calculateAverageMonthlyContributionCents,
  calculateBoxIndicators,
  projectFutureCashflow,
  simulateBoxGoal,
  type ProjectionInvoiceRecord,
  type RecurringRuleRecord,
} from "@/lib/finance/projections";

describe("future cashflow projection (3-6 months, zero double counting)", () => {
  it("combines unpaid card installments with unlaunched recurring rules and prevents double counting", () => {
    const invoices: ProjectionInvoiceRecord[] = [
      { id: "inv-apr", due_date: "2026-04-05", status: "open" },
      { id: "inv-may", due_date: "2026-05-05", status: "open" },
      { id: "inv-jun", due_date: "2026-06-05", status: "open" },
      { id: "inv-paid", due_date: "2026-04-05", status: "paid" },
    ];

    const recurringRules: RecurringRuleRecord[] = [
      {
        id: "rule-rent",
        type: "expense",
        description: "Aluguel",
        amount: "1500.00",
        is_active: true,
      },
      {
        id: "rule-netflix",
        type: "expense",
        description: "Netflix",
        amount: "55.90",
        is_active: true,
      },
      {
        id: "rule-salary",
        type: "income",
        description: "Salário",
        amount: "5000.00",
        is_active: true,
      },
      {
        id: "rule-inactive",
        type: "expense",
        description: "Academia antiga",
        amount: "200.00",
        is_active: false,
      },
    ];

    const transactions: LedgerTransaction[] = [
      // 3x installment of R$ 150.00 due in Apr, May, Jun
      {
        type: "expense",
        amount: "150.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-apr",
        date: "2026-03-10",
      },
      {
        type: "expense",
        amount: "150.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-may",
        date: "2026-03-10",
      },
      {
        type: "expense",
        amount: "150.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-jun",
        date: "2026-03-10",
      },
      // Paid invoice expense -> excluded
      {
        type: "expense",
        amount: "300.00",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-paid",
        date: "2026-03-05",
      },
      // Aluguel ALREADY confirmed in April -> MUST NOT be double-counted in April
      {
        type: "expense",
        amount: "1500.00",
        status: "confirmed",
        account_id: "acc-inter",
        recurring_rule_id: "rule-rent",
        date: "2026-04-05",
      },
      // Netflix ALREADY launched on April credit card invoice -> counted in installments, NOT repeated in recurring
      {
        type: "expense",
        amount: "55.90",
        status: "confirmed",
        credit_card_id: "card-nu",
        invoice_id: "inv-apr",
        recurring_rule_id: "rule-netflix",
        date: "2026-03-20",
      },
      // Pending recurring transaction in May -> does NOT suppress May projection
      {
        type: "expense",
        amount: "1500.00",
        status: "pending",
        account_id: "acc-inter",
        recurring_rule_id: "rule-rent",
        date: "2026-05-05",
      },
      // Salary ALREADY confirmed in April -> NOT repeated in April recurring income
      {
        type: "income",
        amount: "5000.00",
        status: "confirmed",
        account_id: "acc-inter",
        recurring_rule_id: "rule-salary",
        date: "2026-04-01",
      },
    ];

    const result = projectFutureCashflow({
      startMonth: "2026-04",
      months: 3,
      invoices,
      transactions,
      recurringRules,
    });

    // April: installments = 150 + 55.90 = 205.90; rent & netflix & salary already confirmed -> recurring = 0
    expect(result[0]).toEqual({
      referenceMonth: "2026-04",
      installmentsCents: 20590,
      recurringExpenseCents: 0,
      recurringIncomeCents: 0,
      projectedExpenseCents: 20590,
      projectedIncomeCents: 0,
      projectedNetCents: -20590,
    });

    // May: installments = 150; recurringExpense = 1500 + 55.90 = 1555.90; recurringIncome = 5000
    expect(result[1]).toEqual({
      referenceMonth: "2026-05",
      installmentsCents: 15000,
      recurringExpenseCents: 155590,
      recurringIncomeCents: 500000,
      projectedExpenseCents: 170590,
      projectedIncomeCents: 500000,
      projectedNetCents: 329410,
    });

    // June: same as May
    expect(result[2]).toEqual({
      referenceMonth: "2026-06",
      installmentsCents: 15000,
      recurringExpenseCents: 155590,
      recurringIncomeCents: 500000,
      projectedExpenseCents: 170590,
      projectedIncomeCents: 500000,
      projectedNetCents: 329410,
    });
  });
});

describe("investment box goal simulator and indicators", () => {
  it("returns 0 months when goal is already reached", () => {
    const sim = simulateBoxGoal({
      currentValueCents: 1000000,
      targetAmountCents: 1000000,
      monthlyContributionCents: 50000,
      monthlyRate: 0.01,
      startMonth: "2026-03",
    });
    expect(sim.reachable).toBe(true);
    expect(sim.monthsToGoal).toBe(0);
    expect(sim.estimatedGoalMonth).toBe("2026-03");
  });

  it("returns unreachable when balance is zero and contribution is zero", () => {
    const sim = simulateBoxGoal({
      currentValueCents: 0,
      targetAmountCents: 500000,
      monthlyContributionCents: 0,
      monthlyRate: 0.01,
      startMonth: "2026-03",
    });
    expect(sim.reachable).toBe(false);
    expect(sim.monthsToGoal).toBeNull();
    expect(sim.estimatedGoalMonth).toBeNull();
  });

  it("compounds monthly rate + contributions accurately until reaching target", () => {
    // R$ 1.000,00 start, R$ 500,00/month, 1%/month, target R$ 2.100,00
    // Month 1: 1000 + 10 + 500 = 1510
    // Month 2: 1510 + 15.10 + 500 = 2025.10
    // Month 3: 2025.10 + 20.25 + 500 = 2545.35 >= 2100
    const sim = simulateBoxGoal({
      currentValueCents: 100000,
      targetAmountCents: 210000,
      monthlyContributionCents: 50000,
      monthlyRate: 0.01,
      startMonth: "2026-11",
    });

    expect(sim.reachable).toBe(true);
    expect(sim.monthsToGoal).toBe(3);
    expect(sim.estimatedGoalMonth).toBe("2027-02");
    expect(sim.finalBalanceCents).toBe(254535);
    expect(sim.totalContributedCents).toBe(150000);
    expect(sim.totalYieldCents).toBe(4535);
    expect(sim.timeline).toHaveLength(4);
  });

  it("computes average monthly contribution and full mandatory box indicators", () => {
    const checkpoints: CheckpointRecord[] = [
      {
        reference_date: "2026-01-01",
        reported_balance: "5000.00",
        yield_amount: "0",
        yield_rate: "0",
        status: "confirmed",
      },
      {
        reference_date: "2026-02-01",
        reported_balance: "5550.00",
        net_contributions: "500.00",
        yield_amount: "50.00",
        yield_rate: "0.009500",
        status: "confirmed",
      },
    ];

    const transactions: BoxTransaction[] = [
      { type: "box_deposit", amount: "500.00", date: "2026-01-15", status: "confirmed" },
      { type: "box_deposit", amount: "700.00", date: "2026-02-15", status: "confirmed" },
      { type: "box_withdrawal", amount: "200.00", date: "2026-02-20", status: "confirmed" },
    ];

    // Active months: Jan (+500), Feb (+500 net) -> avg = +500.00
    expect(
      calculateAverageMonthlyContributionCents(transactions, "2026-03", 6)
    ).toBe(50000);

    const indicators = calculateBoxIndicators({
      targetAmount: "10000.00",
      defaultAnnualRatePercent: 10.0,
      checkpoints,
      transactions,
      currentReferenceMonth: "2026-03",
    });

    // Current value: 5550 (checkpoint 2026-02-01) + 700 - 200 = 6050.00
    expect(indicators.currentValueCents).toBe(605000);
    expect(indicators.targetAmountCents).toBe(1000000);
    expect(indicators.remainingCents).toBe(395000);
    expect(indicators.progressPercent).toBe(60.5);
    expect(indicators.lastMonthYieldCents).toBe(5000);
    expect(indicators.rateSource).toBe("fallback");
    expect(indicators.averageMonthlyContributionCents).toBe(50000);
    expect(indicators.estimatedMonthlyYieldCents).toBeGreaterThan(4500);
    expect(indicators.monthsToGoal).toBeGreaterThan(0);
    expect(indicators.estimatedGoalMonth).not.toBeNull();
  });
});
