import { describe, expect, it } from "vitest";
import {
  addMonthsToReferenceMonth,
  daysBetweenISODates,
  formatDateBR,
  formatISODate,
  getCurrentReferenceMonthBRT,
  getReferenceMonthFromDate,
  getTodayBRT,
  parseISODate,
} from "@/lib/date";

describe("date utilities (America/Sao_Paulo)", () => {
  it("resolves BRT date correctly when UTC is already on the next day", () => {
    // 2026-03-10 01:30 UTC is 2026-03-09 22:30 in America/Sao_Paulo (UTC-3)
    const lateNightBRT = new Date("2026-03-10T01:30:00.000Z");
    expect(getTodayBRT(lateNightBRT)).toBe("2026-03-09");
    expect(getCurrentReferenceMonthBRT(lateNightBRT)).toBe("2026-03");
  });

  it("handles New Year's Eve late night in BRT vs UTC", () => {
    // 2027-01-01 02:59 UTC is 2026-12-31 23:59 in America/Sao_Paulo
    const nyeBRT = new Date("2027-01-01T02:59:00.000Z");
    expect(getTodayBRT(nyeBRT)).toBe("2026-12-31");
    expect(getCurrentReferenceMonthBRT(nyeBRT)).toBe("2026-12");

    // 2027-01-01 03:00 UTC is 2027-01-01 00:00 in America/Sao_Paulo
    const newYearBRT = new Date("2027-01-01T03:00:00.000Z");
    expect(getTodayBRT(newYearBRT)).toBe("2027-01-01");
  });

  it("validates calendar dates including leap years", () => {
    expect(parseISODate("2024-02-29")).toEqual({ year: 2024, month: 2, day: 29 });
    expect(() => parseISODate("2026-02-29")).toThrow();
    expect(() => parseISODate("2026-13-01")).toThrow();
    expect(() => parseISODate("2026-04-31")).toThrow();
    expect(() => parseISODate("10/03/2026")).toThrow();
  });

  it("adds and subtracts months across year boundaries", () => {
    expect(addMonthsToReferenceMonth("2026-12", 1)).toBe("2027-01");
    expect(addMonthsToReferenceMonth("2026-11", 3)).toBe("2027-02");
    expect(addMonthsToReferenceMonth("2026-01", -1)).toBe("2025-12");
    expect(addMonthsToReferenceMonth("2026-03", -15)).toBe("2024-12");
  });

  it("computes exact calendar day differences across year and leap year boundaries", () => {
    expect(daysBetweenISODates("2026-12-20", "2027-01-10")).toBe(21);
    expect(daysBetweenISODates("2024-02-28", "2024-03-01")).toBe(2);
    expect(daysBetweenISODates("2026-02-28", "2026-03-01")).toBe(1);
    expect(daysBetweenISODates("2026-03-10", "2026-03-10")).toBe(0);
  });

  it("formats ISO and BR dates cleanly", () => {
    expect(formatISODate(2026, 3, 5)).toBe("2026-03-05");
    expect(getReferenceMonthFromDate("2026-03-05")).toBe("2026-03");
    expect(formatDateBR("2026-03-05")).toBe("05/03/2026");
  });
});
