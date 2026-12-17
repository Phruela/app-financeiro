const DECIMAL_STRING_REGEX = /^([+-])?(\d+)(?:\.(\d+))?$/;

const BRL_FORMATTER = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * Converts a monetary amount (number or Postgres numeric string) to integer cents
 * without floating-point precision loss.
 */
export function toCents(amount: number | string): number {
  if (typeof amount === "number") {
    if (!Number.isFinite(amount)) {
      throw new Error(`Monetary amount must be finite, received: ${amount}`);
    }
    return normalizeZero(Math.round((amount + Math.sign(amount) * Number.EPSILON) * 100));
  }

  const trimmed = amount.trim();
  const match = DECIMAL_STRING_REGEX.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid decimal monetary string: "${amount}"`);
  }

  const sign = match[1] === "-" ? -1 : 1;
  const wholePart = Number(match[2]);
  const rawFraction = match[3] ?? "";

  let centsFraction: number;
  if (rawFraction.length === 0) {
    centsFraction = 0;
  } else if (rawFraction.length === 1) {
    centsFraction = Number(rawFraction) * 10;
  } else if (rawFraction.length === 2) {
    centsFraction = Number(rawFraction);
  } else {
    const firstTwo = Number(rawFraction.slice(0, 2));
    const thirdDigit = Number(rawFraction[2]);
    centsFraction = thirdDigit >= 5 ? firstTwo + 1 : firstTwo;
  }

  const result = sign * (wholePart * 100 + centsFraction);
  if (!Number.isSafeInteger(result)) {
    throw new Error(`Monetary amount exceeds safe integer cents: "${amount}"`);
  }

  return normalizeZero(result);
}

/**
 * Converts integer cents to a decimal number with 2 fractional digits.
 */
export function fromCents(cents: number): number {
  if (!Number.isInteger(cents)) {
    throw new Error(`Cents must be an integer, received: ${cents}`);
  }
  return normalizeZero(cents / 100);
}

/**
 * Formats integer cents as a canonical Postgres numeric(12,2) decimal string (e.g. "1234.56").
 */
export function centsToDecimalString(cents: number): string {
  if (!Number.isInteger(cents)) {
    throw new Error(`Cents must be an integer, received: ${cents}`);
  }
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, "0");
  return `${sign}${whole}.${fraction}`;
}

/**
 * Formats integer cents as Brazilian Real (PT-BR currency string).
 */
export function formatBRL(cents: number): string {
  if (!Number.isInteger(cents)) {
    throw new Error(`Cents must be an integer, received: ${cents}`);
  }
  return BRL_FORMATTER.format(normalizeZero(cents / 100));
}

export function formatBRLFromAmount(amount: number | string): string {
  return formatBRL(toCents(amount));
}

export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    if (!Number.isInteger(value)) {
      throw new Error(`All values in sumCents must be integers, received: ${value}`);
    }
    total += value;
  }
  return normalizeZero(total);
}
