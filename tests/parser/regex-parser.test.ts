import { describe, expect, it } from "vitest";
import { parseWithRegex } from "@/lib/parser/regex-parser";
import {
  parseBrazilianAmountToCents,
  type ParserCatalog,
} from "@/lib/parser/types";

const TODAY = "2026-03-15";

const CATALOG: ParserCatalog = {
  accounts: [
    { id: "11111111-1111-4111-8111-111111111111", name: "Inter", type: "checking" },
    { id: "11111111-1111-4111-8111-222222222222", name: "Carteira", type: "cash" },
    { id: "11111111-1111-4111-8111-333333333333", name: "Banco do Brasil", type: "checking" },
  ],
  creditCards: [
    { id: "22222222-2222-4222-8222-111111111111", name: "Nubank" },
    { id: "22222222-2222-4222-8222-222222222222", name: "Nubank PJ" },
    { id: "22222222-2222-4222-8222-333333333333", name: "Inter Black" },
  ],
  categories: [
    {
      id: "33333333-3333-4333-8333-111111111111",
      name: "Alimentação",
      type: "expense",
      keywords: ["almoço", "almoco", "mercado", "café", "ifood"],
    },
    {
      id: "33333333-3333-4333-8333-222222222222",
      name: "Compras",
      type: "expense",
      keywords: ["tenis", "tênis", "notebook"],
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Salário",
      type: "income",
      keywords: ["salario", "salário", "pagamento"],
    },
  ],
  investmentBoxes: [
    {
      id: "44444444-4444-4444-8444-111111111111",
      name: "Reserva de Emergência",
      default_account_id: "11111111-1111-4111-8111-111111111111",
    },
    {
      id: "44444444-4444-4444-8444-222222222222",
      name: "Viagem Europa",
      default_account_id: null,
    },
  ],
};

describe("parseBrazilianAmountToCents", () => {
  it("handles commas, dots, thousands separators, and R$ prefix", () => {
    expect(parseBrazilianAmountToCents("38")).toBe(3800);
    expect(parseBrazilianAmountToCents("38,5")).toBe(3850);
    expect(parseBrazilianAmountToCents("38,50")).toBe(3850);
    expect(parseBrazilianAmountToCents("38.50")).toBe(3850);
    expect(parseBrazilianAmountToCents("1.234,56")).toBe(123456);
    expect(parseBrazilianAmountToCents("12.450")).toBe(1245000);
    expect(parseBrazilianAmountToCents("R$ 450,00")).toBe(45000);
    expect(parseBrazilianAmountToCents("R$1.200,90")).toBe(120090);
    expect(parseBrazilianAmountToCents("0")).toBe(0);
    expect(parseBrazilianAmountToCents("abc")).toBeNull();
  });
});

describe("regex-parser (Layer 1)", () => {
  it("parses credit card expense with installments and category matching", () => {
    const result = parseWithRegex("450 tenis nubank 3x", CATALOG, TODAY);
    expect(result).toEqual({
      kind: "expense",
      amountCents: 45000,
      description: "tenis",
      date: TODAY,
      accountId: null,
      creditCardId: "22222222-2222-4222-8222-111111111111",
      installments: 3,
      categoryId: "33333333-3333-4333-8333-222222222222",
    });
  });

  it("matches longer multi-word card/account names over shorter prefixes", () => {
    const cardPJ = parseWithRegex("R$ 1.250,90 notebook nubank pj 10x", CATALOG, TODAY);
    expect(cardPJ).toMatchObject({
      kind: "expense",
      amountCents: 125090,
      description: "notebook",
      creditCardId: "22222222-2222-4222-8222-222222222222",
      installments: 10,
    });

    const cardInterBlack = parseWithRegex("89,90 almoço inter black", CATALOG, TODAY);
    expect(cardInterBlack).toMatchObject({
      kind: "expense",
      amountCents: 8990,
      creditCardId: "22222222-2222-4222-8222-333333333333",
      accountId: null,
      categoryId: "33333333-3333-4333-8333-111111111111",
    });
  });

  it("parses account/Pix/cash expense with accents and comma decimals", () => {
    const result = parseWithRegex("38,50 almoço pix inter", CATALOG, TODAY);
    expect(result).toEqual({
      kind: "expense",
      amountCents: 3850,
      description: "almoço",
      date: TODAY,
      accountId: "11111111-1111-4111-8111-111111111111",
      creditCardId: null,
      installments: 1,
      categoryId: "33333333-3333-4333-8333-111111111111",
    });

    const multiWordAcc = parseWithRegex("120 mercado banco do brasil", CATALOG, TODAY);
    expect(multiWordAcc).toMatchObject({
      kind: "expense",
      amountCents: 12000,
      description: "mercado",
      accountId: "11111111-1111-4111-8111-333333333333",
      creditCardId: null,
    });
  });

  it("parses income starting with +", () => {
    const result = parseWithRegex("+3500 salario inter", CATALOG, TODAY);
    expect(result).toEqual({
      kind: "income",
      amountCents: 350000,
      description: "salario",
      date: TODAY,
      accountId: "11111111-1111-4111-8111-111111111111",
      categoryId: "33333333-3333-4333-8333-333333333333",
    });
  });

  it("parses transfers between distinct accounts (including multi-word names)", () => {
    const result = parseWithRegex("transf 500 inter carteira", CATALOG, TODAY);
    expect(result).toEqual({
      kind: "transfer",
      amountCents: 50000,
      description: "Transferência Inter → Carteira",
      date: TODAY,
      accountId: "11111111-1111-4111-8111-111111111111",
      destinationAccountId: "11111111-1111-4111-8111-222222222222",
    });

    const withConnector = parseWithRegex(
      "transferência 1.200,00 banco do brasil para carteira",
      CATALOG,
      TODAY
    );
    expect(withConnector).toMatchObject({
      kind: "transfer",
      amountCents: 120000,
      accountId: "11111111-1111-4111-8111-333333333333",
      destinationAccountId: "11111111-1111-4111-8111-222222222222",
    });

    // Same origin & destination -> null
    expect(parseWithRegex("transf 100 inter inter", CATALOG, TODAY)).toBeNull();
  });

  it("parses box deposits and withdrawals with default_account_id fallback or explicit account", () => {
    const defaultAccDeposit = parseWithRegex("inv 500 reserva", CATALOG, TODAY);
    expect(defaultAccDeposit).toEqual({
      kind: "box_deposit",
      amountCents: 50000,
      description: "Aporte em Reserva de Emergência",
      date: TODAY,
      investmentBoxId: "44444444-4444-4444-8444-111111111111",
      accountId: "11111111-1111-4111-8111-111111111111",
    });

    const explicitAccDeposit = parseWithRegex("inv 500 reserva carteira", CATALOG, TODAY);
    expect(explicitAccDeposit).toMatchObject({
      kind: "box_deposit",
      investmentBoxId: "44444444-4444-4444-8444-111111111111",
      accountId: "11111111-1111-4111-8111-222222222222",
    });

    const withdrawal = parseWithRegex("resgate 200 viagem", CATALOG, TODAY);
    expect(withdrawal).toEqual({
      kind: "box_withdrawal",
      amountCents: 20000,
      description: "Resgate de Viagem Europa",
      date: TODAY,
      investmentBoxId: "44444444-4444-4444-8444-222222222222",
      accountId: null,
    });
  });

  it("parses monthly investment box checkpoints including thousands and zero balance", () => {
    const cp = parseWithRegex("saldo reserva 12.450,75", CATALOG, TODAY);
    expect(cp).toEqual({
      kind: "checkpoint",
      reportedBalanceCents: 1245075,
      referenceDate: TODAY,
      investmentBoxId: "44444444-4444-4444-8444-111111111111",
      description: "Checkpoint Reserva de Emergência",
    });

    const cpZero = parseWithRegex("saldo viagem 0", CATALOG, TODAY);
    expect(cpZero).toMatchObject({
      kind: "checkpoint",
      reportedBalanceCents: 0,
      investmentBoxId: "44444444-4444-4444-8444-222222222222",
    });
  });

  it("returns null for free-form natural language, slash commands, or installments on checking account", () => {
    expect(
      parseWithRegex("gastei 74 no mercado ontem no crédito", CATALOG, TODAY)
    ).toBeNull();
    expect(parseWithRegex("/saldo", CATALOG, TODAY)).toBeNull();
    expect(parseWithRegex("300 compra carteira 3x", CATALOG, TODAY)).toBeNull();
  });
});
