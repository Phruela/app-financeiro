import { describe, expect, it } from "vitest";
import {
  centsToDecimalString,
  formatBRL,
  formatBRLFromAmount,
  fromCents,
  sumCents,
  toCents,
} from "@/lib/finance/money";

describe("money utilities (integer cents)", () => {
  it("converts numbers and Postgres numeric strings without floating-point drift", () => {
    expect(toCents(100.29)).toBe(10029);
    expect(toCents("100.29")).toBe(10029);
    expect(toCents(19.99)).toBe(1999);
    expect(toCents("0.1")).toBe(10);
    expect(toCents("1234")).toBe(123400);
    expect(toCents("-45.50")).toBe(-4550);
    expect(toCents("-0.00")).toBe(0);
    expect(Object.is(toCents(-0), 0)).toBe(true);
    expect(toCents("12.345")).toBe(1235);
    expect(toCents("12.344")).toBe(1234);
  });

  it("avoids classic 0.1 + 0.2 floating-point bugs", () => {
    expect(sumCents([toCents(0.1), toCents(0.2)])).toBe(30);
    expect(fromCents(sumCents([toCents("0.10"), toCents("0.20")]))).toBe(0.3);
  });

  it("serializes integer cents to canonical numeric(12,2) strings", () => {
    expect(centsToDecimalString(0)).toBe("0.00");
    expect(centsToDecimalString(5)).toBe("0.05");
    expect(centsToDecimalString(1050)).toBe("10.50");
    expect(centsToDecimalString(-3334)).toBe("-33.34");
  });

  it("formats values as PT-BR BRL currency", () => {
    // Normalize non-breaking spaces produced by Intl.NumberFormat
    const normalizeSpace = (s: string) => s.replace(/\u00a0/g, " ");
    expect(normalizeSpace(formatBRL(123456))).toBe("R$ 1.234,56");
    expect(normalizeSpace(formatBRL(0))).toBe("R$ 0,00");
    expect(normalizeSpace(formatBRLFromAmount("38.50"))).toBe("R$ 38,50");
  });

  it("rejects non-finite numbers, invalid strings, and non-integer cents", () => {
    expect(() => toCents(Number.NaN)).toThrow();
    expect(() => toCents(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => toCents("R$ 10,00")).toThrow();
    expect(() => fromCents(12.5)).toThrow();
    expect(() => centsToDecimalString(12.5)).toThrow();
    expect(() => sumCents([100, 1.5])).toThrow();
  });
});
