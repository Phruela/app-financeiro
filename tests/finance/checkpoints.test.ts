import { describe, expect, it } from "vitest";
import {
  annualRatePercentToMonthlyRate,
  calculateCheckpointMetrics,
  calculateCurrentBoxValueCents,
  calculateProjectionMonthlyRate,
  type BoxTransaction,
  type CheckpointRecord,
} from "@/lib/finance/checkpoints";

describe("investment box checkpoints (Modified Dietz & normalization)", () => {
  it("returns zero yield and invalid-for-projection on the first checkpoint without history", () => {
    const metrics = calculateCheckpointMetrics({
      reportedBalanceCents: 1000000,
      referenceDate: "2026-01-01",
      previousCheckpoint: null,
      transactions: [],
    });

    expect(metrics).toEqual({
      netContributionsCents: 0,
      yieldAmountCents: 0,
      weightedBaseCents: 0,
      periodDays: 0,
      periodReturnRate: 0,
      yieldRate: 0,
      isValidForProjection: false,
    });
  });

  it("does NOT dilute yield rate when a large deposit happens on the checkpoint day (Modified Dietz)", () => {
    // Previous balance: R$ 1.000,00 on 2026-01-01
    // Deposit of R$ 10.000,00 on 2026-01-31 (same day as checkpoint -> weight = 0)
    // Reported balance: R$ 11.010,00 -> yield = R$ 10,00 on R$ 1.000,00 base = 1% in 30 days
    const txs: BoxTransaction[] = [
      {
        type: "box_deposit",
        amount: "10000.00",
        date: "2026-01-31",
        status: "confirmed",
      },
      // Pending deposit must be ignored
      {
        type: "box_deposit",
        amount: "5000.00",
        date: "2026-01-15",
        status: "pending",
      },
    ];

    const metrics = calculateCheckpointMetrics({
      reportedBalanceCents: 1101000,
      referenceDate: "2026-01-31",
      previousCheckpoint: {
        reference_date: "2026-01-01",
        reported_balance: "1000.00",
      },
      transactions: txs,
    });

    expect(metrics.periodDays).toBe(30);
    expect(metrics.netContributionsCents).toBe(1000000);
    expect(metrics.yieldAmountCents).toBe(1000);
    expect(metrics.weightedBaseCents).toBe(100000);
    expect(metrics.yieldRate).toBeCloseTo(0.01, 6);
    expect(metrics.isValidForProjection).toBe(true);
  });

  it("weights mid-period deposits and normalizes irregular intervals (45 days -> 30-day rate)", () => {
    // 2026-01-01 to 2026-02-15 = 45 days
    // Previous: R$ 10.000,00. No flows. Yield = R$ 150,375 (~1.50375% in 45 days -> ~1.00% per 30 days)
    const metrics = calculateCheckpointMetrics({
      reportedBalanceCents: 1015038,
      referenceDate: "2026-02-15",
      previousCheckpoint: {
        reference_date: "2026-01-01",
        reported_balance: "10000.00",
      },
      transactions: [],
    });

    expect(metrics.periodDays).toBe(45);
    expect(metrics.yieldAmountCents).toBe(15038);
    expect(metrics.yieldRate).toBeCloseTo(0.01, 4);
    expect(metrics.isValidForProjection).toBe(true);
  });

  it("marks short intervals (< 15 days) and zero/negative base as invalid for projection", () => {
    const shortInterval = calculateCheckpointMetrics({
      reportedBalanceCents: 100500,
      referenceDate: "2026-01-11",
      previousCheckpoint: {
        reference_date: "2026-01-01",
        reported_balance: "1000.00",
      },
      transactions: [],
    });
    expect(shortInterval.periodDays).toBe(10);
    expect(shortInterval.isValidForProjection).toBe(false);

    const zeroBase = calculateCheckpointMetrics({
      reportedBalanceCents: 0,
      referenceDate: "2026-01-31",
      previousCheckpoint: {
        reference_date: "2026-01-01",
        reported_balance: "0.00",
      },
      transactions: [],
    });
    expect(zeroBase.weightedBaseCents).toBe(0);
    expect(zeroBase.yieldRate).toBe(0);
    expect(zeroBase.isValidForProjection).toBe(false);
  });

  it("handles negative yield (market loss) accurately", () => {
    const loss = calculateCheckpointMetrics({
      reportedBalanceCents: 98000,
      referenceDate: "2026-01-31",
      previousCheckpoint: {
        reference_date: "2026-01-01",
        reported_balance: "1000.00",
      },
      transactions: [],
    });
    expect(loss.yieldAmountCents).toBe(-2000);
    expect(loss.yieldRate).toBeCloseTo(-0.02, 6);
    expect(loss.isValidForProjection).toBe(true);
  });

  it("supports aggregate 0.5 mid-period fallback when granular transactions are omitted", () => {
    const metrics = calculateCheckpointMetrics({
      reportedBalanceCents: 162000,
      referenceDate: "2026-01-31",
      previousCheckpoint: {
        reference_date: "2026-01-01",
        reported_balance: "1000.00",
      },
      aggregateNetContributionsCents: 60000,
    });
    // base = 1000 + 0.5 * 600 = 1300; yield = 1620 - 1600 = 20; rate = 20 / 1300
    expect(metrics.weightedBaseCents).toBe(130000);
    expect(metrics.yieldAmountCents).toBe(2000);
    expect(metrics.yieldRate).toBeCloseTo(20 / 1300, 6);
  });

  it("computes current box value from latest confirmed checkpoint + post-checkpoint confirmed flows", () => {
    const checkpoints: CheckpointRecord[] = [
      {
        reference_date: "2026-01-01",
        reported_balance: "1000.00",
        yield_rate: "0",
        status: "confirmed",
      },
      {
        reference_date: "2026-02-01",
        reported_balance: "1500.00",
        yield_rate: "0.010000",
        status: "confirmed",
      },
      // Pending checkpoint must be ignored
      {
        reference_date: "2026-03-01",
        reported_balance: "9999.00",
        yield_rate: "0.500000",
        status: "pending",
      },
    ];

    const transactions: BoxTransaction[] = [
      // Before latest confirmed checkpoint -> already reflected in 1500.00
      { type: "box_deposit", amount: "400.00", date: "2026-01-15", status: "confirmed" },
      // On exact checkpoint date -> already reflected in 1500.00
      { type: "box_deposit", amount: "100.00", date: "2026-02-01", status: "confirmed" },
      // After latest confirmed checkpoint -> added
      { type: "box_deposit", amount: "300.00", date: "2026-02-10", status: "confirmed" },
      { type: "box_withdrawal", amount: "50.00", date: "2026-02-20", status: "confirmed" },
      // Pending flow -> ignored
      { type: "box_deposit", amount: "500.00", date: "2026-02-25", status: "pending" },
    ];

    // 1500 + 300 - 50 = 1750.00
    expect(calculateCurrentBoxValueCents(checkpoints, transactions)).toBe(175000);
  });

  it("falls back to default_annual_rate when fewer than 3 valid checkpoints exist and averages last 3..6 when available", () => {
    const twoValid: CheckpointRecord[] = [
      { reference_date: "2026-01-01", reported_balance: "1000.00", yield_rate: "0", status: "confirmed" },
      { reference_date: "2026-02-01", reported_balance: "1010.00", yield_rate: "0.010000", status: "confirmed" },
      { reference_date: "2026-03-01", reported_balance: "1020.00", yield_rate: "0.010000", status: "confirmed" },
    ];

    const fallbackResult = calculateProjectionMonthlyRate({
      checkpoints: twoValid,
      defaultAnnualRatePercent: 12.6825, // ~1% per month
    });
    expect(fallbackResult.source).toBe("fallback");
    expect(fallbackResult.validCheckpointsUsed).toBe(2);
    expect(fallbackResult.monthlyRate).toBeCloseTo(
      annualRatePercentToMonthlyRate(12.6825),
      6
    );

    // 7 valid checkpoints -> should average ONLY the 6 most recent
    const sevenValid: CheckpointRecord[] = [
      { reference_date: "2025-07-01", reported_balance: "1000.00", yield_rate: "0", status: "confirmed" },
      { reference_date: "2025-08-01", reported_balance: "1050.00", yield_rate: "0.050000", status: "confirmed" }, // oldest (excluded by max 6)
      { reference_date: "2025-09-01", reported_balance: "1060.00", yield_rate: "0.010000", status: "confirmed" },
      { reference_date: "2025-10-01", reported_balance: "1070.00", yield_rate: "0.010000", status: "confirmed" },
      { reference_date: "2025-11-01", reported_balance: "1080.00", yield_rate: "0.010000", status: "confirmed" },
      { reference_date: "2025-12-01", reported_balance: "1090.00", yield_rate: "0.012000", status: "confirmed" },
      { reference_date: "2026-01-01", reported_balance: "1100.00", yield_rate: "0.012000", status: "confirmed" },
      { reference_date: "2026-02-01", reported_balance: "1110.00", yield_rate: "0.012000", status: "confirmed" },
    ];

    const historicalResult = calculateProjectionMonthlyRate({
      checkpoints: sevenValid,
      defaultAnnualRatePercent: 10,
    });
    expect(historicalResult.source).toBe("historical");
    expect(historicalResult.validCheckpointsUsed).toBe(6);
    expect(historicalResult.monthlyRate).toBeCloseTo(0.011, 6);
  });
});
