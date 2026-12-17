import {
  findBestEntityMatch,
  matchCategoryByKeywords,
  matchEntityFragment,
  normalizeText,
  parseBrazilianAmountToCents,
  parsedIntentSchema,
  type CatalogAccount,
  type CatalogCreditCard,
  type CatalogInvestmentBox,
  type ParsedIntent,
  type ParserCatalog,
} from "@/lib/parser/types";

const PAYMENT_NOISE_WORDS = new Set([
  "pix",
  "debito",
  "credito",
  "dinheiro",
  "cartao",
  "no",
  "na",
  "pelo",
  "pela",
  "via",
  "em",
  "com",
]);

function removeMatchedPhraseFromOriginal(
  original: string,
  normalizedPhrase: string
): string {
  const words = original.trim().split(/\s+/);
  const targetTokens = normalizedPhrase.split(" ").filter(Boolean);
  if (targetTokens.length === 0) return original.trim();

  // Search from right to left so trailing entity names are stripped first
  for (let i = words.length - targetTokens.length; i >= 0; i--) {
    const sliceNorm = words
      .slice(i, i + targetTokens.length)
      .map((w) => normalizeText(w))
      .join(" ");
    if (sliceNorm === normalizedPhrase) {
      return [...words.slice(0, i), ...words.slice(i + targetTokens.length)]
        .join(" ")
        .trim();
    }
  }

  return original.trim();
}

function cleanDescription(raw: string, fallback: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .filter((token) => {
      const norm = normalizeText(token);
      return norm.length > 0 && !PAYMENT_NOISE_WORDS.has(norm);
    });

  const cleaned = tokens.join(" ").trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

function splitBoxAndOptionalAccount(
  rest: string,
  boxes: readonly CatalogInvestmentBox[],
  accounts: readonly CatalogAccount[]
): { box: CatalogInvestmentBox; account: CatalogAccount | null } | null {
  const trimmed = rest.trim();
  if (!trimmed) return null;

  // 1. Try matching entire fragment as box name (no account specified)
  const fullBox = matchEntityFragment(trimmed, boxes);
  if (fullBox) {
    const defaultAccount = fullBox.default_account_id
      ? accounts.find((a) => a.id === fullBox.default_account_id) ?? null
      : null;
    return { box: fullBox, account: defaultAccount };
  }

  // 2. Try splitting trailing account name (longest multi-word account first)
  const words = trimmed.split(/\s+/);
  for (let splitIdx = words.length - 1; splitIdx >= 1; splitIdx--) {
    const boxPart = words.slice(0, splitIdx).join(" ");
    const accountPart = words.slice(splitIdx).join(" ");
    const matchedAccount = matchEntityFragment(accountPart, accounts);
    if (!matchedAccount) continue;
    const matchedBox = matchEntityFragment(boxPart, boxes);
    if (matchedBox) {
      return { box: matchedBox, account: matchedAccount };
    }
  }

  return null;
}

function splitTwoAccounts(
  rest: string,
  accounts: readonly CatalogAccount[]
): { origin: CatalogAccount; destination: CatalogAccount } | null {
  // Remove optional connectors ("de", "para", "->")
  const tokens = rest
    .trim()
    .split(/\s+/)
    .filter((token) => {
      const norm = normalizeText(token);
      return norm !== "de" && norm !== "para" && norm !== "->";
    });

  if (tokens.length < 2) return null;

  for (let splitIdx = 1; splitIdx < tokens.length; splitIdx++) {
    const originPart = tokens.slice(0, splitIdx).join(" ");
    const destPart = tokens.slice(splitIdx).join(" ");
    const origin = matchEntityFragment(originPart, accounts);
    const destination = matchEntityFragment(destPart, accounts);
    if (origin && destination && origin.id !== destination.id) {
      return { origin, destination };
    }
  }

  return null;
}

function parseCheckpointCommand(
  raw: string,
  catalog: ParserCatalog,
  todayBRT: string
): ParsedIntent | null {
  // Pattern: saldo <caixinha> <valor>
  const match = /^saldo\s+(.+?)\s+(?:r\$\s*)?([\d.,]+)$/i.exec(raw);
  if (!match) return null;

  const boxFragment = match[1].trim();
  const amountCents = parseBrazilianAmountToCents(match[2]);
  if (amountCents === null || amountCents < 0) return null;

  const box = matchEntityFragment(boxFragment, catalog.investmentBoxes);
  if (!box) return null;

  const candidate: ParsedIntent = {
    kind: "checkpoint",
    reportedBalanceCents: amountCents,
    referenceDate: todayBRT,
    investmentBoxId: box.id,
    description: `Checkpoint ${box.name}`,
  };

  return parsedIntentSchema.parse(candidate);
}

function parseTransferCommand(
  raw: string,
  catalog: ParserCatalog,
  todayBRT: string
): ParsedIntent | null {
  const match =
    /^(?:transf|transferencia|transferência)\s+(?:r\$\s*)?([\d.,]+)\s+(.+)$/i.exec(
      raw
    );
  if (!match) return null;

  const amountCents = parseBrazilianAmountToCents(match[1]);
  if (amountCents === null || amountCents <= 0) return null;

  const pair = splitTwoAccounts(match[2], catalog.accounts);
  if (!pair) return null;

  const candidate: ParsedIntent = {
    kind: "transfer",
    amountCents,
    description: `Transferência ${pair.origin.name} → ${pair.destination.name}`,
    date: todayBRT,
    accountId: pair.origin.id,
    destinationAccountId: pair.destination.id,
  };

  return parsedIntentSchema.parse(candidate);
}

function parseBoxFlowCommand(
  raw: string,
  catalog: ParserCatalog,
  todayBRT: string
): ParsedIntent | null {
  const match =
    /^(inv|aporte|resgate|resgatar)\s+(?:r\$\s*)?([\d.,]+)\s+(.+)$/i.exec(raw);
  if (!match) return null;

  const verb = normalizeText(match[1]);
  const amountCents = parseBrazilianAmountToCents(match[2]);
  if (amountCents === null || amountCents <= 0) return null;

  const resolved = splitBoxAndOptionalAccount(
    match[3],
    catalog.investmentBoxes,
    catalog.accounts
  );
  if (!resolved) return null;

  const isDeposit = verb === "inv" || verb === "aporte";
  const candidate: ParsedIntent = {
    kind: isDeposit ? "box_deposit" : "box_withdrawal",
    amountCents,
    description: isDeposit
      ? `Aporte em ${resolved.box.name}`
      : `Resgate de ${resolved.box.name}`,
    date: todayBRT,
    investmentBoxId: resolved.box.id,
    accountId: resolved.account?.id ?? null,
  };

  return parsedIntentSchema.parse(candidate);
}

function parseIncomeCommand(
  raw: string,
  catalog: ParserCatalog,
  todayBRT: string
): ParsedIntent | null {
  const match = /^\+\s*(?:r\$\s*)?([\d.,]+)\s+(.+)$/i.exec(raw);
  if (!match) return null;

  const amountCents = parseBrazilianAmountToCents(match[1]);
  if (amountCents === null || amountCents <= 0) return null;

  const body = match[2].trim();
  const accountMatch = findBestEntityMatch(body, catalog.accounts);
  if (!accountMatch) return null;

  const withoutAccount = removeMatchedPhraseFromOriginal(
    body,
    accountMatch.matchedText
  );
  const description = cleanDescription(withoutAccount, "Receita");
  const categoryId = matchCategoryByKeywords(
    description,
    "income",
    catalog.categories
  );

  const candidate: ParsedIntent = {
    kind: "income",
    amountCents,
    description,
    date: todayBRT,
    accountId: accountMatch.entity.id,
    categoryId,
  };

  return parsedIntentSchema.parse(candidate);
}

function parseExpenseCommand(
  raw: string,
  catalog: ParserCatalog,
  todayBRT: string
): ParsedIntent | null {
  const match = /^(?:r\$\s*)?([\d.,]+)\s+(.+)$/i.exec(raw);
  if (!match) return null;

  const amountCents = parseBrazilianAmountToCents(match[1]);
  if (amountCents === null || amountCents <= 0) return null;

  let body = match[2].trim();
  let installments = 1;

  // Extract optional installment marker like "3x" or "12x"
  const installmentMatch = /(?:^|\s)(\d{1,2})x(?=$|\s)/i.exec(body);
  if (installmentMatch) {
    const parsedInstallments = Number(installmentMatch[1]);
    if (parsedInstallments < 1 || parsedInstallments > 48) {
      return null;
    }
    installments = parsedInstallments;
    body = body.replace(installmentMatch[0], " ").replace(/\s+/g, " ").trim();
  }

  const cardMatch = findBestEntityMatch<CatalogCreditCard>(
    body,
    catalog.creditCards
  );
  const accountMatch = findBestEntityMatch<CatalogAccount>(
    body,
    catalog.accounts
  );

  // If both match (rare, e.g., "Inter" account and "Inter Black" card), prefer the longer match,
  // or credit card when installments > 1 or "credito" was explicitly mentioned.
  const normRaw = normalizeText(raw);
  const explicitlyCredit =
    installments > 1 || /(?:^|\s)credito(?:$|\s)/.test(normRaw);
  const explicitlyAccount = /(?:^|\s)(pix|debito|dinheiro)(?:$|\s)/.test(
    normRaw
  );

  let chosenCard: { entity: CatalogCreditCard; matchedText: string } | null =
    null;
  let chosenAccount: { entity: CatalogAccount; matchedText: string } | null =
    null;

  if (cardMatch && accountMatch) {
    if (explicitlyCredit && !explicitlyAccount) {
      chosenCard = cardMatch;
    } else if (explicitlyAccount && !explicitlyCredit) {
      chosenAccount = accountMatch;
    } else if (cardMatch.matchedText.length > accountMatch.matchedText.length) {
      chosenCard = cardMatch;
    } else {
      chosenAccount = accountMatch;
    }
  } else if (cardMatch) {
    chosenCard = cardMatch;
  } else if (accountMatch) {
    if (installments > 1) {
      // Installments require a credit card
      return null;
    }
    chosenAccount = accountMatch;
  } else {
    return null;
  }

  const matchedPhrase = chosenCard
    ? chosenCard.matchedText
    : chosenAccount!.matchedText;
  const withoutTarget = removeMatchedPhraseFromOriginal(body, matchedPhrase);
  const description = cleanDescription(
    withoutTarget,
    chosenCard ? `Compra ${chosenCard.entity.name}` : `Gasto ${chosenAccount!.entity.name}`
  );

  const categoryId = matchCategoryByKeywords(
    description,
    "expense",
    catalog.categories
  );

  const candidate: ParsedIntent = {
    kind: "expense",
    amountCents,
    description,
    date: todayBRT,
    accountId: chosenAccount ? chosenAccount.entity.id : null,
    creditCardId: chosenCard ? chosenCard.entity.id : null,
    installments: chosenCard ? installments : 1,
    categoryId,
  };

  return parsedIntentSchema.parse(candidate);
}

/**
 * Layer 1 (Zero-cost) deterministic parser for official Telegram shorthand grammar.
 * Returns null if the message does not match a known pattern or catalog entity,
 * allowing Layer 2 (Gemini) to handle natural language.
 */
export function parseWithRegex(
  message: string,
  catalog: ParserCatalog,
  todayBRT: string
): ParsedIntent | null {
  const trimmed = message.trim().replace(/\s+/g, " ");
  if (!trimmed || trimmed.startsWith("/")) {
    return null;
  }

  return (
    parseCheckpointCommand(trimmed, catalog, todayBRT) ??
    parseTransferCommand(trimmed, catalog, todayBRT) ??
    parseBoxFlowCommand(trimmed, catalog, todayBRT) ??
    parseIncomeCommand(trimmed, catalog, todayBRT) ??
    parseExpenseCommand(trimmed, catalog, todayBRT)
  );
}
