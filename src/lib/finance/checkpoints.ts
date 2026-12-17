import { daysBetweenISODates, parseISODate } from "@/lib/date";
import { type TransactionStatus } from "@/lib/finance/balances";
import { toCents } from "@/lib/finance/money";

export const MIN_VALID_CHECKPOINT_DAYS = 15;
export const DEFAULT_MIN_HISTORICAL_CHECKPOINTS = 3;
export const DEFAULT_MAX_HISTORICAL_CHECKPOINTS = 6;

export interface BoxTransaction {
  type: "box_deposit" | "box_withdrawal";
  amount: number | string;
  date: string;
  status: TransactionStatus;
}

export interface CheckpointRecord {
  reference_date: string;
  reported_balance: number | string;
  net_contributions?: number | string;
  yield_amount?: number | string;
  yield_rate: number | string;
  status: TransactionStatus;
}

export interface PreviousCheckpointInput {
  reference_date: string;
  reported_balance: number | string;
}

export interface CalculateCheckpointMetricsInput {
  reportedBalanceCents: number;
  referenceDate: string;
  previousCheckpoint: PreviousCheckpointInput | null;
  /**
   * Granular box transactions (preferred for Modified Dietz weighting).
   * When omitted, `aggregateNetContributionsCents` is used with 0.5 mid-period weighting.
   */
  transactions?: readonly BoxTransaction[];
  aggregateNetContributionsCents?: number;
}

export interface CheckpointMetrics {
  netContributionsCents: number;
  yieldAmountCents: number;
  weightedBaseCents: number;
  periodDays: number;
  periodReturnRate: number;
  /** Normalized 30-day equivalent monthly decimal rate, rounded to 6 decimal places. */
  yieldRate: number;
  isValidForProjection: boolean;
}

export interface ProjectionRateResult {
  monthlyRate: number;
  source: "historical" | "fallback";
  validCheckpointsUsed: number;
}

function roundRate(rate: number, decimals: number = 6): number {
  const factor = Math.pow(10, decimals);
  const rounded = Math.round((rate + Math.sign(rate) * Number.EPSILON) * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function signedBoxFlowCents(tx: BoxTransaction): number {
  const cents = toCents(tx.amount);
  return tx.type === "box_deposit" ? cents : -cents;
}

/**
 * Converts an annual percentage rate (e.g. 10.00 for 10% a.a.) into its
 * equivalent compound monthly decimal rate: (1 + r_annual)^(1/12) - 1.
 */
export function annualRatePercentToMonthlyRate(annualRatePercent: number): number {
  if (!Number.isFinite(annualRatePercent) || annualRatePercent <= -100) {
    throw new Error(
      `Invalid annualRatePercent (must be > -100): ${annualRatePercent}`
    );
  }
  return Math.pow(1 + annualRatePercent / 100, 1 / 12) - 1;
}

/**
 * Calculates yield amount, Modified Dietz weighted base, and 30-day normalized
 * monthly yield rate for an investment box checkpoint.
 */
export function calculateCheckpointMetrics(
  input: CalculateCheckpointMetricsInput
): CheckpointMetrics {
  const {
    reportedBalanceCents,
    referenceDate,
    previousCheckpoint,
    transactions,
    aggregateNetContributionsCents,
  } = input;

  if (!Number.isInteger(reportedBalanceCents) || reportedBalanceCents < 0) {
    throw new Error(
      `reportedBalanceCents must be an integer >= 0, received: ${reportedBalanceCents}`
    );
  }

  parseISODate(referenceDate);

  // First checkpoint without historical reference
  if (!previousCheckpoint) {
    return {
      netContributionsCents: 0,
      yieldAmountCents: 0,
      weightedBaseCents: 0,
      periodDays: 0,
      periodReturnRate: 0,
      yieldRate: 0,
      isValidForProjection: false,
    };
  }

  const periodDays = daysBetweenISODates(
    previousCheckpoint.reference_date,
    referenceDate
  );

  if (periodDays <= 0) {
    throw new Error(
      `Checkpoint referenceDate (${referenceDate}) must be strictly after previousCheckpoint.reference_date (${previousCheckpoint.reference_date}).`
    );
  }

  const previousBalanceCents = toCents(previousCheckpoint.reported_balance);

  let netContributionsCents = 0;
  let weightedBaseCents = previousBalanceCents;

  if (transactions !== undefined) {
    let weightedFlows = 0;

    for (const tx of transactions) {
      if (tx.status !== "confirmed") {
        continue;
      }
      if (
        tx.date <= previousCheckpoint.reference_date ||
        tx.date > referenceDate
      ) {
        continue;
      }

      const flowCents = signedBoxFlowCents(tx);
      const remainingDays = daysBetweenISODates(tx.date, referenceDate);
      const weight = remainingDays / periodDays;

      netContributionsCents += flowCents;
      weightedFlows += flowCents * weight;
    }

    weightedBaseCents = previousBalanceCents + weightedFlows;
  } else {
    netContributionsCents = aggregateNetContributionsCents ?? 0;
    if (!Number.isInteger(netContributionsCents)) {
      throw new Error(
        `aggregateNetContributionsCents must be an integer, received: ${netContributionsCents}`
      );
    }
    weightedBaseCents = previousBalanceCents + 0.5 * netContributionsCents;
  }

  const yieldAmountCents =
    reportedBalanceCents - (previousBalanceCents + netContributionsCents);

  if (weightedBaseCents <= 0) {
    return {
      netContributionsCents,
      yieldAmountCents,
      weightedBaseCents,
      periodDays,
      periodReturnRate: 0,
      yieldRate: 0,
      isValidForProjection: false,
    };
  }

  const periodReturnRate = yieldAmountCents / weightedBaseCents;

  let normalizedRate: number;
  if (1 + periodReturnRate <= 0) {
    normalizedRate = -1;
  } else {
    normalizedRate = Math.pow(1 + periodReturnRate, 30 / periodDays) - 1;
  }

  const yieldRate = roundRate(normalizedRate, 6);
  const isValidForProjection =
    periodDays >= MIN_VALID_CHECKPOINT_DAYS && weightedBaseCents > 0;

  return {
    netContributionsCents,
    yieldAmountCents,
    weightedBaseCents,
    periodDays,
    periodReturnRate,
    yieldRate,
    isValidForProjection,
  };
}

/**
 * Computes current displayed value of an investment box in cents:
 * latest confirmed reported_balance + confirmed net_contributions strictly after that date.
 * If no confirmed checkpoint exists, sums all confirmed box deposits - withdrawals.
 */
export function calculateCurrentBoxValueCents(
  checkpoints: readonly CheckpointRecord[],
  transactions: readonly BoxTransaction[]
): number {
  const confirmedCheckpoints = checkpoints
    .filter((cp) => cp.status === "confirmed")
    .sort((a, b) => a.reference_date.localeCompare(b.reference_date));

  const latestCheckpoint =
    confirmedCheckpoints.length > 0
      ? confirmedCheckpoints[confirmedCheckpoints.length - 1]
      : null;

  let valueCents = latestCheckpoint
    ? toCents(latestCheckpoint.reported_balance)
    : 0;

  for (const tx of transactions) {
    if (tx.status !== "confirmed") {
      continue;
    }
    if (latestCheckpoint && tx.date <= latestCheckpoint.reference_date) {
      continue;
    }
    valueCents += signedBoxFlowCents(tx);
  }

  return valueCents;
}

/**
 * Computes the monthly projection rate from the last 3 to 6 valid confirmed checkpoints
 * (has previous confirmed checkpoint, T >= 15 days, base > 0).
 * Falls back to `defaultAnnualRatePercent` converted to monthly equivalent when
 * historical valid checkpoints are fewer than `minValidCheckpoints`.
 */
export function calculateProjectionMonthlyRate(params: {
  checkpoints: readonly CheckpointRecord[];
  defaultAnnualRatePercent: number;
  transactions?: readonly BoxTransaction[];
  minValidCheckpoints?: number;
  maxValidCheckpoints?: number;
}): ProjectionRateResult {
  const {
    checkpoints,
    defaultAnnualRatePercent,
    transactions,
    minValidCheckpoints = DEFAULT_MIN_HISTORICAL_CHECKPOINTS,
    maxValidCheckpoints = DEFAULT_MAX_HISTORICAL_CHECKPOINTS,
  } = params;

  const confirmedSorted = checkpoints
    .filter((cp) => cp.status === "confirmed")
    .sort((a, b) => a.reference_date.localeCompare(b.reference_date));

  const validRates: number[] = [];

  for (let i = 1; i < confirmedSorted.length; i++) {
    const previous = confirmedSorted[i - 1];
    const current = confirmedSorted[i];

    const periodDays = daysBetweenISODates(
      previous.reference_date,
      current.reference_date
    );
    if (periodDays < MIN_VALID_CHECKPOINT_DAYS) {
      continue;
    }

    const metrics = calculateCheckpointMetrics({
      reportedBalanceCents: toCents(current.reported_balance),
      referenceDate: current.reference_date,
      previousCheckpoint: {
        reference_date: previous.reference_date,
        reported_balance: previous.reported_balance,
      },
      transactions,
      aggregateNetContributionsCents:
        transactions === undefined
          ? toCents(current.net_contributions ?? 0)
          : undefined,
    });

    if (!metrics.isValidForProjection) {
      continue;
    }

    const storedRate = Number(current.yield_rate);
    if (Number.isFinite(storedRate)) {
      validRates.push(storedRate);
    }
  }

  const recentValidRates = validRates.slice(-maxValidCheckpoints);

  if (recentValidRates.length >= minValidCheckpoints) {
    const sum = recentValidRates.reduce((acc, rate) => acc + rate, 0);
    return {
      monthlyRate: sum / recentValidRates.length,
      source: "historical",
      validCheckpointsUsed: recentValidRates.length,
    };
  }

  return {
    monthlyRate: annualRatePercentToMonthlyRate(defaultAnnualRatePercent),
    source: "fallback",
    validCheckpointsUsed: recentValidRates.length,
  };
}
