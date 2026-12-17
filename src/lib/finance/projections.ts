import {
  addMonthsToReferenceMonth,
  getReferenceMonthFromDate,
  parseReferenceMonth,
} from "@/lib/date";
import {
  type InvoiceStatus,
  type LedgerTransaction,
} from "@/lib/finance/balances";
import {
  calculateCurrentBoxValueCents,
  calculateProjectionMonthlyRate,
  type BoxTransaction,
  type CheckpointRecord,
} from "@/lib/finance/checkpoints";
import { toCents } from "@/lib/finance/money";

export interface ProjectionInvoiceRecord {
  id: string;
  due_date: string;
  status: InvoiceStatus;
}

export interface RecurringRuleRecord {
  id: string;
  type: "expense" | "income";
  description: string;
  amount: number | string;
  is_active: boolean;
  is_estimated?: boolean;
  day_of_month?: number;
}

export interface MonthlyCashflowProjection {
  referenceMonth: string; // 'YYYY-MM'
  installmentsCents: number;
  recurringExpenseCents: number;
  recurringIncomeCents: number;
  projectedExpenseCents: number;
  projectedIncomeCents: number;
  projectedNetCents: number;
}

export interface ProjectFutureCashflowInput {
  startMonth: string; // 'YYYY-MM'
  months: number;
  invoices: readonly ProjectionInvoiceRecord[];
  transactions: readonly LedgerTransaction[];
  recurringRules: readonly RecurringRuleRecord[];
}

/**
 * Projects future monthly cashflow commitment and net balance for N months (3 to 6+):
 *   - Projected expenses = confirmed credit-card expenses whose unpaid invoice falls due
 *     in that month + active expense recurring_rules NOT yet confirmed in that month.
 *   - Projected income = active income recurring_rules NOT yet confirmed in that month.
 * Prevents double counting when a recurring rule already has a confirmed transaction
 * in the target month (whether via account date or credit card invoice due_date).
 */
export function projectFutureCashflow(
  input: ProjectFutureCashflowInput
): MonthlyCashflowProjection[] {
  const { startMonth, months, invoices, transactions, recurringRules } = input;

  parseReferenceMonth(startMonth);
  if (!Number.isInteger(months) || months < 1) {
    throw new Error(`months must be an integer >= 1, received: ${months}`);
  }

  const invoiceById = new Map<string, ProjectionInvoiceRecord>();
  for (const invoice of invoices) {
    invoiceById.set(invoice.id, invoice);
  }

  // Group confirmed unpaid card expenses by invoice due month
  const cardExpensesByDueMonth = new Map<string, number>();
  // Track recurring_rule_ids already confirmed in each month ('YYYY-MM')
  const confirmedRuleIdsByMonth = new Map<string, Set<string>>();

  const markRuleConfirmedInMonth = (month: string, ruleId: string) => {
    let set = confirmedRuleIdsByMonth.get(month);
    if (!set) {
      set = new Set<string>();
      confirmedRuleIdsByMonth.set(month, set);
    }
    set.add(ruleId);
  };

  for (const tx of transactions) {
    if (tx.status !== "confirmed") {
      continue;
    }

    const invoice = tx.invoice_id ? invoiceById.get(tx.invoice_id) : undefined;
    const invoiceDueMonth = invoice
      ? getReferenceMonthFromDate(invoice.due_date)
      : null;

    if (
      tx.type === "expense" &&
      tx.credit_card_id &&
      invoice &&
      invoice.status !== "paid" &&
      invoiceDueMonth
    ) {
      cardExpensesByDueMonth.set(
        invoiceDueMonth,
        (cardExpensesByDueMonth.get(invoiceDueMonth) ?? 0) + toCents(tx.amount)
      );
    }

    if (tx.recurring_rule_id) {
      if (tx.date) {
        markRuleConfirmedInMonth(
          getReferenceMonthFromDate(tx.date),
          tx.recurring_rule_id
        );
      }
      if (invoiceDueMonth) {
        markRuleConfirmedInMonth(invoiceDueMonth, tx.recurring_rule_id);
      }
    }
  }

  const activeRules = recurringRules.filter((rule) => rule.is_active);
  const projections: MonthlyCashflowProjection[] = [];

  for (let i = 0; i < months; i++) {
    const referenceMonth = addMonthsToReferenceMonth(startMonth, i);
    const installmentsCents = cardExpensesByDueMonth.get(referenceMonth) ?? 0;
    const confirmedRuleIds = confirmedRuleIdsByMonth.get(referenceMonth);

    let recurringExpenseCents = 0;
    let recurringIncomeCents = 0;

    for (const rule of activeRules) {
      if (confirmedRuleIds?.has(rule.id)) {
        continue;
      }

      const amountCents = toCents(rule.amount);
      if (rule.type === "expense") {
        recurringExpenseCents += amountCents;
      } else {
        recurringIncomeCents += amountCents;
      }
    }

    const projectedExpenseCents = installmentsCents + recurringExpenseCents;
    const projectedIncomeCents = recurringIncomeCents;
    const projectedNetCents = projectedIncomeCents - projectedExpenseCents;

    projections.push({
      referenceMonth,
      installmentsCents,
      recurringExpenseCents,
      recurringIncomeCents,
      projectedExpenseCents,
      projectedIncomeCents,
      projectedNetCents,
    });
  }

  return projections;
}

export interface BoxSimulationPoint {
  monthIndex: number;
  referenceMonth: string;
  balanceCents: number;
  yieldCents: number;
  contributionCents: number;
}

export interface SimulateBoxGoalInput {
  currentValueCents: number;
  targetAmountCents: number;
  monthlyContributionCents: number;
  monthlyRate: number;
  startMonth: string; // 'YYYY-MM'
  maxMonths?: number;
}

export interface BoxGoalSimulationResult {
  reachable: boolean;
  monthsToGoal: number | null;
  estimatedGoalMonth: string | null;
  finalBalanceCents: number;
  totalContributedCents: number;
  totalYieldCents: number;
  timeline: BoxSimulationPoint[];
}

/**
 * Simulates compound monthly growth of an investment box in integer cents
 * until reaching `targetAmountCents` (capped at `maxMonths`, default 600 = 50 years).
 */
export function simulateBoxGoal(
  input: SimulateBoxGoalInput
): BoxGoalSimulationResult {
  const {
    currentValueCents,
    targetAmountCents,
    monthlyContributionCents,
    monthlyRate,
    startMonth,
    maxMonths = 600,
  } = input;

  parseReferenceMonth(startMonth);

  if (!Number.isInteger(currentValueCents) || currentValueCents < 0) {
    throw new Error(
      `currentValueCents must be an integer >= 0, received: ${currentValueCents}`
    );
  }
  if (!Number.isInteger(targetAmountCents) || targetAmountCents <= 0) {
    throw new Error(
      `targetAmountCents must be a positive integer, received: ${targetAmountCents}`
    );
  }
  if (!Number.isInteger(monthlyContributionCents)) {
    throw new Error(
      `monthlyContributionCents must be an integer, received: ${monthlyContributionCents}`
    );
  }
  if (!Number.isFinite(monthlyRate)) {
    throw new Error(`monthlyRate must be finite, received: ${monthlyRate}`);
  }
  if (!Number.isInteger(maxMonths) || maxMonths < 1) {
    throw new Error(`maxMonths must be an integer >= 1, received: ${maxMonths}`);
  }

  const timeline: BoxSimulationPoint[] = [
    {
      monthIndex: 0,
      referenceMonth: startMonth,
      balanceCents: currentValueCents,
      yieldCents: 0,
      contributionCents: 0,
    },
  ];

  if (currentValueCents >= targetAmountCents) {
    return {
      reachable: true,
      monthsToGoal: 0,
      estimatedGoalMonth: startMonth,
      finalBalanceCents: currentValueCents,
      totalContributedCents: 0,
      totalYieldCents: 0,
      timeline,
    };
  }

  if (
    monthlyContributionCents <= 0 &&
    (currentValueCents <= 0 || monthlyRate <= 0)
  ) {
    return {
      reachable: false,
      monthsToGoal: null,
      estimatedGoalMonth: null,
      finalBalanceCents: currentValueCents,
      totalContributedCents: 0,
      totalYieldCents: 0,
      timeline,
    };
  }

  let balanceCents = currentValueCents;
  let totalContributedCents = 0;
  let totalYieldCents = 0;

  for (let monthIndex = 1; monthIndex <= maxMonths; monthIndex++) {
    const yieldCents = Math.round(balanceCents * monthlyRate);
    const nextBalanceCents = Math.max(
      0,
      balanceCents + yieldCents + monthlyContributionCents
    );

    totalYieldCents += yieldCents;
    totalContributedCents += monthlyContributionCents;
    balanceCents = nextBalanceCents;

    const referenceMonth = addMonthsToReferenceMonth(startMonth, monthIndex);
    timeline.push({
      monthIndex,
      referenceMonth,
      balanceCents,
      yieldCents,
      contributionCents: monthlyContributionCents,
    });

    if (balanceCents >= targetAmountCents) {
      return {
        reachable: true,
        monthsToGoal: monthIndex,
        estimatedGoalMonth: referenceMonth,
        finalBalanceCents: balanceCents,
        totalContributedCents,
        totalYieldCents,
        timeline,
      };
    }

    // Abort early if balance stopped growing
    if (yieldCents + monthlyContributionCents <= 0 && balanceCents <= currentValueCents) {
      return {
        reachable: false,
        monthsToGoal: null,
        estimatedGoalMonth: null,
        finalBalanceCents: balanceCents,
        totalContributedCents,
        totalYieldCents,
        timeline,
      };
    }
  }

  return {
    reachable: false,
    monthsToGoal: null,
    estimatedGoalMonth: null,
    finalBalanceCents: balanceCents,
    totalContributedCents,
    totalYieldCents,
    timeline,
  };
}

/**
 * Calculates average net monthly contribution in cents over the last `lookbackMonths`
 * calendar months ending at `currentReferenceMonth` (inclusive).
 */
export function calculateAverageMonthlyContributionCents(
  transactions: readonly BoxTransaction[],
  currentReferenceMonth: string,
  lookbackMonths: number = 6
): number {
  parseReferenceMonth(currentReferenceMonth);
  if (!Number.isInteger(lookbackMonths) || lookbackMonths < 1) {
    throw new Error(
      `lookbackMonths must be an integer >= 1, received: ${lookbackMonths}`
    );
  }

  const startMonth = addMonthsToReferenceMonth(
    currentReferenceMonth,
    -(lookbackMonths - 1)
  );

  const activeMonths = new Set<string>();
  let totalNetCents = 0;

  for (const tx of transactions) {
    if (tx.status !== "confirmed") {
      continue;
    }
    const txMonth = getReferenceMonthFromDate(tx.date);
    if (txMonth < startMonth || txMonth > currentReferenceMonth) {
      continue;
    }
    activeMonths.add(txMonth);
    const cents = toCents(tx.amount);
    totalNetCents += tx.type === "box_deposit" ? cents : -cents;
  }

  if (activeMonths.size === 0) {
    return 0;
  }

  return Math.round(totalNetCents / activeMonths.size);
}

export interface BoxIndicatorsInput {
  targetAmount: number | string;
  defaultAnnualRatePercent: number;
  checkpoints: readonly CheckpointRecord[];
  transactions: readonly BoxTransaction[];
  currentReferenceMonth: string;
  overrideMonthlyContributionCents?: number;
}

export interface BoxIndicators {
  currentValueCents: number;
  targetAmountCents: number;
  progressPercent: number;
  remainingCents: number;
  lastMonthYieldCents: number;
  estimatedMonthlyYieldCents: number;
  monthlyProjectionRate: number;
  rateSource: "historical" | "fallback";
  averageMonthlyContributionCents: number;
  monthsToGoal: number | null;
  estimatedGoalMonth: string | null;
}

/**
 * Computes all mandatory indicators for an investment box (GEMINI.md Rule 6):
 * current value, % of goal, remaining amount, last month real yield,
 * estimated current monthly yield, and predicted goal date based on average contribution.
 */
export function calculateBoxIndicators(
  input: BoxIndicatorsInput
): BoxIndicators {
  const {
    targetAmount,
    defaultAnnualRatePercent,
    checkpoints,
    transactions,
    currentReferenceMonth,
    overrideMonthlyContributionCents,
  } = input;

  const targetAmountCents = toCents(targetAmount);
  if (targetAmountCents <= 0) {
    throw new Error(
      `targetAmount must be > 0, received: ${targetAmount}`
    );
  }

  const currentValueCents = Math.max(
    0,
    calculateCurrentBoxValueCents(checkpoints, transactions)
  );
  const remainingCents = Math.max(0, targetAmountCents - currentValueCents);
  const progressPercent =
    Math.round(((currentValueCents / targetAmountCents) * 100) * 100) / 100;

  const confirmedCheckpoints = checkpoints
    .filter((cp) => cp.status === "confirmed")
    .sort((a, b) => a.reference_date.localeCompare(b.reference_date));

  const latestCheckpoint =
    confirmedCheckpoints.length > 0
      ? confirmedCheckpoints[confirmedCheckpoints.length - 1]
      : null;

  const lastMonthYieldCents = latestCheckpoint
    ? toCents(latestCheckpoint.yield_amount ?? 0)
    : 0;

  const rateResult = calculateProjectionMonthlyRate({
    checkpoints,
    defaultAnnualRatePercent,
    transactions,
  });

  const estimatedMonthlyYieldCents = Math.round(
    currentValueCents * rateResult.monthlyRate
  );

  const averageMonthlyContributionCents =
    overrideMonthlyContributionCents !== undefined
      ? overrideMonthlyContributionCents
      : Math.max(
          0,
          calculateAverageMonthlyContributionCents(
            transactions,
            currentReferenceMonth
          )
        );

  const simulation = simulateBoxGoal({
    currentValueCents,
    targetAmountCents,
    monthlyContributionCents: averageMonthlyContributionCents,
    monthlyRate: rateResult.monthlyRate,
    startMonth: currentReferenceMonth,
  });

  return {
    currentValueCents,
    targetAmountCents,
    progressPercent,
    remainingCents,
    lastMonthYieldCents,
    estimatedMonthlyYieldCents,
    monthlyProjectionRate: rateResult.monthlyRate,
    rateSource: rateResult.source,
    averageMonthlyContributionCents,
    monthsToGoal: simulation.monthsToGoal,
    estimatedGoalMonth: simulation.estimatedGoalMonth,
  };
}
