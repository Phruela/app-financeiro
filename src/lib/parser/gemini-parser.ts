import { z } from "zod";
import { toCents } from "@/lib/finance/money";
import {
  parsedIntentSchema,
  type ParsedIntent,
  type ParserCatalog,
} from "@/lib/parser/types";

const GEMINI_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";

const GEMINI_TIMEOUT_MS = 8_000;

const geminiRawResponseSchema = z.object({
  understood: z.boolean(),
  kind: z
    .enum([
      "expense",
      "income",
      "transfer",
      "box_deposit",
      "box_withdrawal",
      "checkpoint",
    ])
    .nullable(),
  amount: z.number().nonnegative().nullable(),
  description: z.string().nullable(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  account_id: z.string().nullable(),
  destination_account_id: z.string().nullable(),
  credit_card_id: z.string().nullable(),
  installments: z.number().int().min(1).max(48).nullable(),
  category_id: z.string().nullable(),
  investment_box_id: z.string().nullable(),
});

const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    understood: { type: "BOOLEAN" },
    kind: {
      type: "STRING",
      nullable: true,
      enum: [
        "expense",
        "income",
        "transfer",
        "box_deposit",
        "box_withdrawal",
        "checkpoint",
      ],
    },
    amount: { type: "NUMBER", nullable: true },
    description: { type: "STRING", nullable: true },
    date: { type: "STRING", nullable: true },
    account_id: { type: "STRING", nullable: true },
    destination_account_id: { type: "STRING", nullable: true },
    credit_card_id: { type: "STRING", nullable: true },
    installments: { type: "INTEGER", nullable: true },
    category_id: { type: "STRING", nullable: true },
    investment_box_id: { type: "STRING", nullable: true },
  },
  required: [
    "understood",
    "kind",
    "amount",
    "description",
    "date",
    "account_id",
    "destination_account_id",
    "credit_card_id",
    "installments",
    "category_id",
    "investment_box_id",
  ],
};

export interface GeminiParseOutcome {
  ok: boolean;
  intent?: ParsedIntent;
  reason?: string;
}

function buildGeminiPrompt(
  message: string,
  catalog: ParserCatalog,
  todayBRT: string
): string {
  const catalogJson = JSON.stringify(
    {
      accounts: catalog.accounts.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
      })),
      credit_cards: catalog.creditCards.map((c) => ({
        id: c.id,
        name: c.name,
      })),
      categories: catalog.categories.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        keywords: c.keywords,
      })),
      investment_boxes: catalog.investmentBoxes.map((b) => ({
        id: b.id,
        name: b.name,
        default_account_id: b.default_account_id ?? null,
      })),
    },
    null,
    2
  );

  return [
    "Você é um parser financeiro pessoal em português do Brasil.",
    `Data atual (America/Sao_Paulo): ${todayBRT}.`,
    "Interprete a mensagem do usuário usando EXCLUSIVAMENTE os IDs cadastrados no catálogo abaixo.",
    "Regras estritas:",
    "- Se a mensagem mencionar 'ontem', calcule a data correta relativa à data atual.",
    "- Se não houver data na mensagem, use a data atual.",
    "- Para 'expense' no cartão: preencha credit_card_id e deixe account_id = null.",
    "- Para 'expense' em conta/Pix/dinheiro: preencha account_id, deixe credit_card_id = null e installments = 1.",
    "- Para 'box_deposit' ou 'box_withdrawal': se a conta não for mencionada, use default_account_id da caixinha (ou null).",
    "- Para 'checkpoint': amount é o saldo total informado da caixinha (>= 0).",
    "- Nunca invente UUIDs que não estejam no catálogo. Se faltar conta/cartão/caixinha obrigatória ou a frase não for um lançamento financeiro, retorne understood = false.",
    "",
    "Catálogo atual:",
    catalogJson,
    "",
    `Mensagem do usuário: "${message}"`,
  ].join("\n");
}

function validateAgainstCatalog(
  raw: z.infer<typeof geminiRawResponseSchema>,
  catalog: ParserCatalog,
  todayBRT: string
): ParsedIntent | null {
  if (!raw.understood || !raw.kind || raw.amount === null) {
    return null;
  }

  const validAccountIds = new Set(catalog.accounts.map((a) => a.id));
  const validCardIds = new Set(catalog.creditCards.map((c) => c.id));
  const validCategoryIds = new Set(catalog.categories.map((c) => c.id));
  const validBoxIds = new Set(catalog.investmentBoxes.map((b) => b.id));

  const accountId =
    raw.account_id && validAccountIds.has(raw.account_id)
      ? raw.account_id
      : null;
  const destinationAccountId =
    raw.destination_account_id &&
    validAccountIds.has(raw.destination_account_id)
      ? raw.destination_account_id
      : null;
  const creditCardId =
    raw.credit_card_id && validCardIds.has(raw.credit_card_id)
      ? raw.credit_card_id
      : null;
  const categoryId =
    raw.category_id && validCategoryIds.has(raw.category_id)
      ? raw.category_id
      : null;
  const investmentBoxId =
    raw.investment_box_id && validBoxIds.has(raw.investment_box_id)
      ? raw.investment_box_id
      : null;

  const date = raw.date ?? todayBRT;
  const amountCents = toCents(raw.amount);
  const description = raw.description?.trim() || "Lançamento";

  let candidate: unknown;

  switch (raw.kind) {
    case "expense":
      candidate = {
        kind: "expense",
        amountCents,
        description,
        date,
        accountId: creditCardId ? null : accountId,
        creditCardId,
        installments: creditCardId ? (raw.installments ?? 1) : 1,
        categoryId,
      };
      break;

    case "income":
      if (!accountId) return null;
      candidate = {
        kind: "income",
        amountCents,
        description,
        date,
        accountId,
        categoryId,
      };
      break;

    case "transfer":
      if (!accountId || !destinationAccountId) return null;
      candidate = {
        kind: "transfer",
        amountCents,
        description,
        date,
        accountId,
        destinationAccountId,
      };
      break;

    case "box_deposit":
    case "box_withdrawal": {
      if (!investmentBoxId) return null;
      const box = catalog.investmentBoxes.find((b) => b.id === investmentBoxId);
      const resolvedAccountId = accountId ?? box?.default_account_id ?? null;
      candidate = {
        kind: raw.kind,
        amountCents,
        description,
        date,
        investmentBoxId,
        accountId: resolvedAccountId,
      };
      break;
    }

    case "checkpoint":
      if (!investmentBoxId) return null;
      candidate = {
        kind: "checkpoint",
        reportedBalanceCents: amountCents,
        referenceDate: date,
        investmentBoxId,
        description,
      };
      break;
  }

  const parsed = parsedIntentSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/**
 * Layer 2 (Gemini 2.5 Flash) natural language fallback with thinkingBudget: 0,
 * Structured Outputs, strict timeout, and Zod + catalog validation.
 */
export async function parseWithGemini(
  message: string,
  catalog: ParserCatalog,
  todayBRT: string,
  options?: { apiKey?: string; fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<GeminiParseOutcome> {
  const apiKey = options?.apiKey ?? process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, reason: "GEMINI_API_KEY não configurada." };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(
      `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: buildGeminiPrompt(message, catalog, todayBRT) }],
            },
          ],
          generationConfig: {
            temperature: 0,
            thinkingConfig: { thinkingBudget: 0 },
            responseMimeType: "application/json",
            responseSchema: GEMINI_RESPONSE_SCHEMA,
          },
        }),
      }
    );

    if (!response.ok) {
      return {
        ok: false,
        reason: `Gemini API retornou status ${response.status}.`,
      };
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return { ok: false, reason: "Resposta vazia do Gemini." };
    }

    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      return { ok: false, reason: "JSON inválido retornado pelo Gemini." };
    }

    const parsedRaw = geminiRawResponseSchema.safeParse(json);
    if (!parsedRaw.success) {
      return { ok: false, reason: "Schema inválido retornado pelo Gemini." };
    }

    const intent = validateAgainstCatalog(parsedRaw.data, catalog, todayBRT);
    if (!intent) {
      return {
        ok: false,
        reason: "Não foi possível mapear a mensagem para um lançamento válido.",
      };
    }

    return { ok: true, intent };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return { ok: false, reason: "Tempo limite excedido ao consultar IA." };
    }
    return {
      ok: false,
      reason:
        err instanceof Error ? err.message : "Erro ao consultar Gemini API.",
    };
  } finally {
    clearTimeout(timer);
  }
}
