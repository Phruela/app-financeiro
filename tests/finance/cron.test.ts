import { describe, expect, it } from "vitest";
import {
  findDueUnlaunchedRecurringRules,
  getUpcomingRecurringWindow,
  isValidBearerToken,
  type ConfirmedRuleLaunch,
  type CronRecurringRule,
} from "@/lib/cron/helpers";

describe("cron helpers", () => {
  it("validates CRON_SECRET Bearer tokens in constant time", () => {
    expect(isValidBearerToken("Bearer super-secret-123", "super-secret-123")).toBe(true);
    expect(isValidBearerToken("Bearer wrong-secret-123", "super-secret-123")).toBe(false);
    expect(isValidBearerToken("Bearer short", "super-secret-123")).toBe(false);
    expect(isValidBearerToken("super-secret-123", "super-secret-123")).toBe(false);
    expect(isValidBearerToken(null, "super-secret-123")).toBe(false);
    expect(isValidBearerToken("Bearer super-secret-123", "")).toBe(false);
  });

  it("builds a 0..2 day calendar window across month and year rollovers", () => {
    expect(getUpcomingRecurringWindow("2026-12-30", 2)).toEqual([
      { date: "2026-12-30", referenceMonth: "2026-12", dayOfMonth: 30, daysUntilDue: 0 },
      { date: "2026-12-31", referenceMonth: "2026-12", dayOfMonth: 31, daysUntilDue: 1 },
      { date: "2027-01-01", referenceMonth: "2027-01", dayOfMonth: 1, daysUntilDue: 2 },
    ]);

    expect(getUpcomingRecurringWindow("2026-02-27", 2)).toEqual([
      { date: "2026-02-27", referenceMonth: "2026-02", dayOfMonth: 27, daysUntilDue: 0 },
      { date: "2026-02-28", referenceMonth: "2026-02", dayOfMonth: 28, daysUntilDue: 1 },
      { date: "2026-03-01", referenceMonth: "2026-03", dayOfMonth: 1, daysUntilDue: 2 },
    ]);
  });

  it("selects only active due recurring rules not yet confirmed in that target month", () => {
    const rules: CronRecurringRule[] = [
      {
        id: "rule-rent",
        type: "expense",
        description: "Aluguel",
        amount: "1500.00",
        is_estimated: false,
        day_of_month: 1,
        is_active: true,
      },
      {
        id: "rule-light",
        type: "expense",
        description: "Energia",
        amount: "180.00",
        is_estimated: true,
        day_of_month: 28,
        is_active: true,
      },
      {
        id: "rule-salary",
        type: "income",
        description: "Salário",
        amount: "5000.00",
        is_estimated: false,
        day_of_month: 1,
        is_active: true,
      },
      {
        id: "rule-inactive",
        type: "expense",
        description: "Cancelado",
        amount: "50.00",
        is_estimated: false,
        day_of_month: 28,
        is_active: false,
      },
      {
        id: "rule-later",
        type: "expense",
        description: "Internet",
        amount: "100.00",
        is_estimated: false,
        day_of_month: 10,
        is_active: true,
      },
    ];

    const confirmedLaunches: ConfirmedRuleLaunch[] = [
      // Aluguel launched in Feb (previous month) -> MUST STILL remind for March 1st!
      { recurring_rule_id: "rule-rent", date: "2026-02-01" },
      // Energia ALREADY launched in Feb -> MUST NOT remind on 2026-02-27!
      { recurring_rule_id: "rule-light", date: "2026-02-25" },
      // Salário ALREADY launched in March -> MUST NOT remind!
      { recurring_rule_id: "rule-salary", date: "2026-03-01" },
    ];

    const due = findDueUnlaunchedRecurringRules(
      rules,
      confirmedLaunches,
      "2026-02-27",
      2
    );

    expect(due).toHaveLength(1);
    expect(due[0]).toEqual({
      rule: rules[0],
      dueDate: "2026-03-01",
      referenceMonth: "2026-03",
      daysUntilDue: 2,
    });
  });
});
