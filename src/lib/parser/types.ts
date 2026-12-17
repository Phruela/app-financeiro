import { z } from "zod";
import { toCents } from "@/lib/finance/money";

export interface CatalogAccount {
  id: string;
  name: string;
  type: "checking" | "cash";
}

export interface CatalogCreditCard {
  id: string;
  name: string;
}

export interface CatalogCategory {
  id: string;
  name: string;
  type: "expense" | "income";
  keywords: string[];
}

export interface CatalogInvestmentBox {
  id: string;
  name: string;
  default_account_id?: string | null;
}

export interface ParserCatalog {
  accounts: readonly CatalogAccount[];
  creditCards: readonly CatalogCreditCard[];
  categories: readonly CatalogCategory[];
  investmentBoxes: readonly CatalogInvestmentBox[];
}

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");

export const expenseIntentSchema = z
  .object({
    kind: z.literal("expense"),
    amountCents: z.number().int().positive(),
    description: z.string().trim().min(1).max(160),
    date: isoDateSchema,
    accountId: z.string().uuid().nullable(),
    creditCardId: z.string().uuid().nullable(),
    installments: z.number().int().min(1).max(48),
    categoryId: z.string().uuid().nullable(),
  })
  .refine(
    (data) =>
      (data.creditCardId !== null && data.accountId === null) ||
      (data.creditCardId === null &&
        data.accountId !== null &&
        data.installments === 1),
    {
      message:
        "Despesa deve apontar para conta (à vista) ou cartão de crédito.",
    }
  );

export const incomeIntentSchema = z.object({
  kind: z.literal("income"),
  amountCents: z.number().int().positive(),
  description: z.string().trim().min(1).max(160),
  date: isoDateSchema,
  accountId: z.string().uuid(),
  categoryId: z.string().uuid().nullable(),
});

export const transferIntentSchema = z
  .object({
    kind: z.literal("transfer"),
    amountCents: z.number().int().positive(),
    description: z.string().trim().min(1).max(160),
    date: isoDateSchema,
    accountId: z.string().uuid(),
    destinationAccountId: z.string().uuid(),
  })
  .refine((data) => data.accountId !== data.destinationAccountId, {
    message: "Conta de origem e destino devem ser diferentes.",
  });

export const boxDepositIntentSchema = z.object({
  kind: z.literal("box_deposit"),
  amountCents: z.number().int().positive(),
  description: z.string().trim().min(1).max(160),
  date: isoDateSchema,
  investmentBoxId: z.string().uuid(),
  accountId: z.string().uuid().nullable(),
});

export const boxWithdrawalIntentSchema = z.object({
  kind: z.literal("box_withdrawal"),
  amountCents: z.number().int().positive(),
  description: z.string().trim().min(1).max(160),
  date: isoDateSchema,
  investmentBoxId: z.string().uuid(),
  accountId: z.string().uuid().nullable(),
});

export const checkpointIntentSchema = z.object({
  kind: z.literal("checkpoint"),
  reportedBalanceCents: z.number().int().nonnegative(),
  referenceDate: isoDateSchema,
  investmentBoxId: z.string().uuid(),
  description: z.string().trim().min(1).max(160),
});

export const parsedIntentSchema = z.union([
  expenseIntentSchema,
  incomeIntentSchema,
  transferIntentSchema,
  boxDepositIntentSchema,
  boxWithdrawalIntentSchema,
  checkpointIntentSchema,
]);

export type ParsedIntent = z.infer<typeof parsedIntentSchema>;

export type ParseResult =
  | {
      ok: true;
      source: "regex" | "gemini";
      intent: ParsedIntent;
    }
  | {
      ok: false;
      error: string;
      fallbackHint: string;
    };

/**
 * Strips accents/diacritics, lowercases, and normalizes whitespace.
 */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses Brazilian or standard decimal amounts (e.g. "38", "38,50", "38.50",
 * "1.234,56", "12.450", "R$ 450,00") into integer cents.
 */
export function parseBrazilianAmountToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/^r\$\s*/i, "").trim();
  if (!cleaned || !/^[\d.,]+$/.test(cleaned)) {
    return null;
  }

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");
  let canonical: string;

  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      // BR format: 1.234,56
      canonical = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      // US format: 1,234.56
      canonical = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    const parts = cleaned.split(",");
    if (parts.length === 2 && parts[1].length <= 2) {
      canonical = `${parts[0]}.${parts[1]}`;
    } else if (parts.every((p, idx) => idx === 0 || p.length === 3)) {
      canonical = parts.join("");
    } else {
      return null;
    }
  } else if (hasDot) {
    const parts = cleaned.split(".");
    if (parts.length === 2 && parts[1].length <= 2) {
      canonical = `${parts[0]}.${parts[1]}`;
    } else if (parts.every((p, idx) => idx === 0 || p.length === 3)) {
      // BR thousands without decimals: e.g. 12.450 -> 12450
      canonical = parts.join("");
    } else {
      return null;
    }
  } else {
    canonical = cleaned;
  }

  try {
    return toCents(canonical);
  } catch {
    return null;
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface EntityMatch<T extends { id: string; name: string }> {
  entity: T;
  matchedText: string;
}

/**
 * Matches an entity name inside a text phrase (longest normalized name first),
 * supporting multi-word names ("Nubank PJ"), accents ("Carteira"), and prefix
 * matching for short aliases ("reserva" -> "Reserva de Emergência").
 */
export function findBestEntityMatch<T extends { id: string; name: string }>(
  text: string,
  entities: readonly T[],
  options?: { allowWordPrefix?: boolean }
): EntityMatch<T> | null {
  const normalizedText = normalizeText(text);
  if (!normalizedText || entities.length === 0) {
    return null;
  }

  const sorted = [...entities].sort(
    (a, b) => normalizeText(b.name).length - normalizeText(a.name).length
  );

  // 1. Exact full entity name match on word boundaries
  for (const entity of sorted) {
    const normName = normalizeText(entity.name);
    if (!normName) continue;
    const regex = new RegExp(`(?:^|\\s)(${escapeRegExp(normName)})(?:$|\\s)`);
    if (regex.test(normalizedText)) {
      return { entity, matchedText: normName };
    }
  }

  // 2. First-word / significant token alias (e.g. "reserva" -> "Reserva de Emergência")
  if (options?.allowWordPrefix) {
    const textTokens = normalizedText.split(" ").filter(Boolean);
    for (const entity of sorted) {
      const entityTokens = normalizeText(entity.name)
        .split(" ")
        .filter((token) => token.length >= 3);
      for (const token of textTokens) {
        if (token.length < 3) continue;
        if (entityTokens.some((et) => et === token || et.startsWith(token))) {
          return { entity, matchedText: token };
        }
      }
    }
  }

  return null;
}

/**
 * Matches an exact or prefix entity from a standalone target fragment (e.g. "inter", "reserva").
 */
export function matchEntityFragment<T extends { id: string; name: string }>(
  fragment: string,
  entities: readonly T[]
): T | null {
  const norm = normalizeText(fragment);
  if (!norm) return null;

  // 1. Exact normalized match
  const exact = entities.find((e) => normalizeText(e.name) === norm);
  if (exact) return exact;

  // 2. Starts-with match (e.g., "reserva" -> "Reserva de Emergência")
  const startsWith = entities.find((e) =>
    normalizeText(e.name).startsWith(norm)
  );
  if (startsWith) return startsWith;

  // 3. Token match
  const tokenMatch = entities.find((e) =>
    normalizeText(e.name)
      .split(" ")
      .some((part) => part === norm)
  );
  return tokenMatch ?? null;
}

export function matchCategoryByKeywords(
  description: string,
  type: "expense" | "income",
  categories: readonly CatalogCategory[]
): string | null {
  const normDesc = normalizeText(description);
  if (!normDesc) return null;

  const candidates = categories.filter((c) => c.type === type);

  // Score longer keyword matches higher so "plano de saude" beats generic words
  let bestId: string | null = null;
  let bestScore = 0;

  for (const category of candidates) {
    const terms = [category.name, ...category.keywords];
    for (const rawTerm of terms) {
      const term = normalizeText(rawTerm);
      if (term.length < 2) continue;

      const boundaryRegex = new RegExp(
        `(?:^|\\s)${escapeRegExp(term)}(?:$|\\s)`
      );
      if (boundaryRegex.test(normDesc) && term.length > bestScore) {
        bestScore = term.length;
        bestId = category.id;
      }
    }
  }

  return bestId;
}

export const REGEX_FALLBACK_HINT = [
  "Não consegui interpretar a mensagem. Use um dos formatos rápidos:",
  "• Gasto cartão: <code>450 tenis nubank 3x</code>",
  "• Gasto conta/Pix: <code>38 almoço pix inter</code>",
  "• Receita: <code>+3500 salario inter</code>",
  "• Transferência: <code>transf 500 inter carteira</code>",
  "• Aporte: <code>inv 500 reserva [inter]</code>",
  "• Resgate: <code>resgate 200 reserva [inter]</code>",
  "• Checkpoint: <code>saldo reserva 12450</code>",
].join("\n");
