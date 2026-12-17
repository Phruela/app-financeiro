import { describe, expect, it, vi } from "vitest";
import { parseMessage, parseWithGemini } from "@/lib/parser";
import { type ParserCatalog } from "@/lib/parser/types";

const TODAY = "2026-03-15";

const CATALOG: ParserCatalog = {
  accounts: [
    { id: "11111111-1111-4111-8111-111111111111", name: "Inter", type: "checking" },
  ],
  creditCards: [
    { id: "22222222-2222-4222-8222-111111111111", name: "Nubank" },
  ],
  categories: [
    {
      id: "33333333-3333-4333-8333-111111111111",
      name: "Alimentação",
      type: "expense",
      keywords: ["mercado", "almoço"],
    },
  ],
  investmentBoxes: [
    {
      id: "44444444-4444-4444-8444-111111111111",
      name: "Reserva de Emergência",
      default_account_id: "11111111-1111-4111-8111-111111111111",
    },
  ],
};

function makeGeminiMockResponse(body: object, status = 200): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ text: JSON.stringify(body) }],
          },
        },
      ],
    }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    }
  );
}

describe("gemini-parser and hybrid parseMessage", () => {
  it("skips Gemini completely when Regex matches", async () => {
    const fetchMock = vi.fn();
    const result = await parseMessage("38 almoço pix inter", CATALOG, TODAY, {
      apiKey: "test-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.source).toBe("regex");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls Gemini with thinkingBudget: 0 + Structured Outputs and validates with Zod", async () => {
    const fetchMock = vi.fn(async () =>
      makeGeminiMockResponse({
        understood: true,
        kind: "expense",
        amount: 74,
        description: "Mercado",
        date: "2026-03-14",
        account_id: null,
        destination_account_id: null,
        credit_card_id: "22222222-2222-4222-8222-111111111111",
        installments: 1,
        category_id: "33333333-3333-4333-8333-111111111111",
        investment_box_id: null,
      })
    );

    const result = await parseMessage(
      "gastei 74 no mercado ontem no crédito",
      CATALOG,
      TODAY,
      {
        apiKey: "test-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const sentPayload = JSON.parse(String(init.body));
    expect(sentPayload.generationConfig.thinkingConfig).toEqual({
      thinkingBudget: 0,
    });
    expect(sentPayload.generationConfig.responseMimeType).toBe(
      "application/json"
    );
    expect(sentPayload.generationConfig.responseSchema).toBeDefined();

    expect(result).toEqual({
      ok: true,
      source: "gemini",
      intent: {
        kind: "expense",
        amountCents: 7400,
        description: "Mercado",
        date: "2026-03-14",
        accountId: null,
        creditCardId: "22222222-2222-4222-8222-111111111111",
        installments: 1,
        categoryId: "33333333-3333-4333-8333-111111111111",
      },
    });
  });

  it("rejects hallucinated UUIDs not present in the catalog", async () => {
    const fetchMock = vi.fn(async () =>
      makeGeminiMockResponse({
        understood: true,
        kind: "expense",
        amount: 50,
        description: "Lanche",
        date: TODAY,
        account_id: "99999999-9999-4999-8999-999999999999",
        destination_account_id: null,
        credit_card_id: null,
        installments: 1,
        category_id: null,
        investment_box_id: null,
      })
    );

    const outcome = await parseWithGemini(
      "paguei 50 no lanche",
      CATALOG,
      TODAY,
      {
        apiKey: "test-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }
    );

    expect(outcome.ok).toBe(false);
  });

  it("returns friendly fallback hint when Gemini fails or hits quota", async () => {
    const fetchMock = vi.fn(
      async () => new Response("Too Many Requests", { status: 429 })
    );

    const result = await parseMessage(
      "frase que não casa no regex",
      CATALOG,
      TODAY,
      {
        apiKey: "test-key",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fallbackHint).toContain("450 tenis nubank 3x");
      expect(result.fallbackHint).toContain("saldo reserva 12450");
    }
  });
});
