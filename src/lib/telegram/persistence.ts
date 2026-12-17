import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatDateBR } from "@/lib/date";
import {
  calculateCheckpointMetrics,
  type BoxTransaction,
} from "@/lib/finance/checkpoints";
import { generateInstallmentSchedule } from "@/lib/finance/installments";
import { type InvoicePeriod } from "@/lib/finance/invoices";
import { centsToDecimalString, formatBRL } from "@/lib/finance/money";
import { type ParsedIntent, type ParserCatalog } from "@/lib/parser/types";
import {
  buildCallbackData,
  escapeHtml,
  type TelegramInlineKeyboardButton,
  type TelegramReplyMarkup,
} from "@/lib/telegram/client";

export interface PendingCreationResult {
  duplicate?: boolean;
  errorMessage?: string;
  messageText?: string;
  replyMarkup?: TelegramReplyMarkup;
}

export async function loadParserCatalog(
  supabase: SupabaseClient
): Promise<ParserCatalog> {
  const [accountsRes, cardsRes, categoriesRes, boxesRes] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, type")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("credit_cards")
      .select("id, name")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("categories")
      .select("id, name, type, keywords")
      .order("name", { ascending: true }),
    supabase
      .from("investment_boxes")
      .select("id, name, default_account_id")
      .eq("is_active", true)
      .order("name", { ascending: true }),
  ]);

  return {
    accounts: (accountsRes.data ?? []) as ParserCatalog["accounts"],
    creditCards: (cardsRes.data ?? []) as ParserCatalog["creditCards"],
    categories: (categoriesRes.data ?? []) as ParserCatalog["categories"],
    investmentBoxes: (boxesRes.data ?? []) as ParserCatalog["investmentBoxes"],
  };
}

async function ensureInvoice(
  supabase: SupabaseClient,
  cardId: string,
  period: InvoicePeriod
): Promise<string> {
  const existing = await supabase
    .from("invoices")
    .select("id")
    .eq("card_id", cardId)
    .eq("reference_month", period.referenceMonth)
    .maybeSingle();

  if (existing.data?.id) {
    return existing.data.id as string;
  }

  const inserted = await supabase
    .from("invoices")
    .insert({
      card_id: cardId,
      reference_month: period.referenceMonth,
      closing_date: period.closingDate,
      due_date: period.dueDate,
      status: "open",
    })
    .select("id")
    .single();

  if (inserted.data?.id) {
    return inserted.data.id as string;
  }

  // Handle race condition on UNIQUE (card_id, reference_month)
  const retry = await supabase
    .from("invoices")
    .select("id")
    .eq("card_id", cardId)
    .eq("reference_month", period.referenceMonth)
    .single();

  if (!retry.data?.id) {
    throw new Error(
      `Falha ao garantir fatura ${period.referenceMonth}: ${inserted.error?.message ?? "desconhecido"}`
    );
  }

  return retry.data.id as string;
}

function buildConfirmationKeyboard(
  kind: "transaction" | "checkpoint",
  recordId: string
): TelegramReplyMarkup {
  const confirmPrefix = kind === "transaction" ? "c" : "kc";
  const editPrefix = kind === "transaction" ? "e" : "ke";
  const deletePrefix = kind === "transaction" ? "d" : "kd";

  const rows: TelegramInlineKeyboardButton[][] = [
    [
      { text: "✅ Confirmar", callback_data: buildCallbackData(confirmPrefix, recordId) },
      { text: "✏️ Corrigir", callback_data: buildCallbackData(editPrefix, recordId) },
      { text: "🗑️ Excluir", callback_data: buildCallbackData(deletePrefix, recordId) },
    ],
  ];

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (kind === "transaction" && appUrl && appUrl.startsWith("https://")) {
    rows.push([
      {
        text: "🌐 Editar no painel",
        url: `${appUrl.replace(/\/$/, "")}/transactions?edit=${encodeURIComponent(recordId)}`,
      },
    ]);
  }

  return { inline_keyboard: rows };
}

export async function createPendingFromIntent(
  supabase: SupabaseClient,
  intent: ParsedIntent,
  telegramMessageId: number,
  rawMessage: string,
  catalog: ParserCatalog,
  source: "regex" | "gemini"
): Promise<PendingCreationResult> {
  const accountById = new Map(catalog.accounts.map((a) => [a.id, a.name]));
  const cardById = new Map(catalog.creditCards.map((c) => [c.id, c.name]));
  const categoryById = new Map(catalog.categories.map((c) => [c.id, c.name]));
  const boxById = new Map(catalog.investmentBoxes.map((b) => [b.id, b.name]));

  // Idempotency check against webhook retries
  if (intent.kind === "checkpoint") {
    const existingCp = await supabase
      .from("investment_checkpoints")
      .select("id")
      .eq("telegram_message_id", telegramMessageId)
      .maybeSingle();
    if (existingCp.data) {
      return { duplicate: true };
    }
  } else {
    const existingTx = await supabase
      .from("transactions")
      .select("id")
      .eq("telegram_message_id", telegramMessageId)
      .limit(1);
    if (existingTx.data && existingTx.data.length > 0) {
      return { duplicate: true };
    }
  }

  const sourceTag = source === "regex" ? "Regex" : "IA";

  // 1. Investment checkpoint
  if (intent.kind === "checkpoint") {
    const boxName = boxById.get(intent.investmentBoxId) ?? "Caixinha";

    // Prevent duplicate checkpoint on the exact same date
    const sameDateCp = await supabase
      .from("investment_checkpoints")
      .select("id, status")
      .eq("box_id", intent.investmentBoxId)
      .eq("reference_date", intent.referenceDate)
      .maybeSingle();

    if (sameDateCp.data) {
      return {
        errorMessage: `⚠️ Já existe um checkpoint para <b>${escapeHtml(boxName)}</b> na data ${formatDateBR(intent.referenceDate)}.`,
      };
    }

    const prevRes = await supabase
      .from("investment_checkpoints")
      .select("reference_date, reported_balance")
      .eq("box_id", intent.investmentBoxId)
      .eq("status", "confirmed")
      .lt("reference_date", intent.referenceDate)
      .order("reference_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    const prevCheckpoint = prevRes.data
      ? {
          reference_date: prevRes.data.reference_date as string,
          reported_balance: prevRes.data.reported_balance as string | number,
        }
      : null;

    let boxTransactions: BoxTransaction[] = [];
    if (prevCheckpoint) {
      const txRes = await supabase
        .from("transactions")
        .select("type, amount, date, status")
        .eq("investment_box_id", intent.investmentBoxId)
        .eq("status", "confirmed")
        .in("type", ["box_deposit", "box_withdrawal"])
        .gt("date", prevCheckpoint.reference_date)
        .lte("date", intent.referenceDate);
      boxTransactions = (txRes.data ?? []) as BoxTransaction[];
    }

    const metrics = calculateCheckpointMetrics({
      reportedBalanceCents: intent.reportedBalanceCents,
      referenceDate: intent.referenceDate,
      previousCheckpoint: prevCheckpoint,
      transactions: boxTransactions,
    });

    const inserted = await supabase
      .from("investment_checkpoints")
      .insert({
        box_id: intent.investmentBoxId,
        reference_date: intent.referenceDate,
        reported_balance: centsToDecimalString(intent.reportedBalanceCents),
        net_contributions: centsToDecimalString(metrics.netContributionsCents),
        yield_amount: centsToDecimalString(metrics.yieldAmountCents),
        yield_rate: metrics.yieldRate.toFixed(6),
        status: "pending",
        telegram_message_id: telegramMessageId,
      })
      .select("id")
      .single();

    if (inserted.error || !inserted.data?.id) {
      return {
        errorMessage: `❌ Erro ao salvar checkpoint: ${escapeHtml(inserted.error?.message ?? "erro desconhecido")}`,
      };
    }

    const ratePct = (metrics.yieldRate * 100).toFixed(2).replace(".", ",");
    const lines = [
      `📊 <b>Checkpoint pendente</b> <i>(${sourceTag})</i>`,
      `• Caixinha: <b>${escapeHtml(boxName)}</b>`,
      `• Saldo informado: <b>${formatBRL(intent.reportedBalanceCents)}</b>`,
      `• Data: ${formatDateBR(intent.referenceDate)}`,
      prevCheckpoint
        ? `• Aportes líquidos: ${formatBRL(metrics.netContributionsCents)}\n• Rendimento real: <b>${formatBRL(metrics.yieldAmountCents)}</b> (${ratePct}%/mês)`
        : "• Primeiro checkpoint (sem histórico anterior para rendimento)",
    ];

    return {
      messageText: lines.join("\n"),
      replyMarkup: buildConfirmationKeyboard(
        "checkpoint",
        inserted.data.id as string
      ),
    };
  }

  // 2. Credit card expense (single or installments)
  if (intent.kind === "expense" && intent.creditCardId) {
    const cardRes = await supabase
      .from("credit_cards")
      .select("id, name, closing_day, due_day")
      .eq("id", intent.creditCardId)
      .single();

    if (cardRes.error || !cardRes.data) {
      return { errorMessage: "❌ Cartão de crédito não encontrado." };
    }

    const schedule = generateInstallmentSchedule({
      totalCents: intent.amountCents,
      installmentCount: intent.installments,
      purchaseDate: intent.date,
      closingDay: cardRes.data.closing_day as number,
      dueDay: cardRes.data.due_day as number,
    });

    const isInstallment = intent.installments > 1;
    const installmentGroupId = isInstallment ? crypto.randomUUID() : null;

    const rowsToInsert = [];
    for (const item of schedule) {
      const invoiceId = await ensureInvoice(
        supabase,
        intent.creditCardId,
        item.invoice
      );

      rowsToInsert.push({
        type: "expense",
        amount: centsToDecimalString(item.amountCents),
        description: intent.description,
        date: intent.date,
        status: "pending",
        category_id: intent.categoryId,
        account_id: null,
        credit_card_id: intent.creditCardId,
        invoice_id: invoiceId,
        installment_group_id: installmentGroupId,
        installment_number: isInstallment ? item.installmentNumber : null,
        installment_total: isInstallment ? item.installmentTotal : null,
        telegram_message_id: telegramMessageId,
        raw_message: rawMessage,
      });
    }

    const inserted = await supabase
      .from("transactions")
      .insert(rowsToInsert)
      .select("id, installment_number");

    if (inserted.error || !inserted.data || inserted.data.length === 0) {
      return {
        errorMessage: `❌ Erro ao salvar compra no cartão: ${escapeHtml(inserted.error?.message ?? "erro desconhecido")}`,
      };
    }

    const firstRow =
      inserted.data.find((r) => r.installment_number === 1) ?? inserted.data[0];
    const cardName = cardById.get(intent.creditCardId) ?? (cardRes.data.name as string);
    const categoryName = intent.categoryId
      ? categoryById.get(intent.categoryId) ?? "Sem categoria"
      : "Sem categoria";

    const firstInvoice = schedule[0].invoice;
    const installmentSummary = isInstallment
      ? `${intent.installments}x (1ª parcela ${formatBRL(schedule[0].amountCents)})`
      : "À vista";

    const lines = [
      `💳 <b>Gasto no cartão (pendente)</b> <i>(${sourceTag})</i>`,
      `• Valor: <b>${formatBRL(intent.amountCents)}</b> — ${installmentSummary}`,
      `• Descrição: ${escapeHtml(intent.description)}`,
      `• Cartão: ${escapeHtml(cardName)} (fatura ${firstInvoice.referenceMonth}, vence ${formatDateBR(firstInvoice.dueDate)})`,
      `• Categoria: ${escapeHtml(categoryName)}`,
      `• Data: ${formatDateBR(intent.date)}`,
    ];

    return {
      messageText: lines.join("\n"),
      replyMarkup: buildConfirmationKeyboard(
        "transaction",
        firstRow.id as string
      ),
    };
  }

  // 3. Single-row non-card transactions (expense, income, transfer, box_deposit, box_withdrawal)
  let insertPayload: Record<string, unknown>;
  let title: string;
  let detailLines: string[];

  if (intent.kind === "expense") {
    const accountName = intent.accountId
      ? accountById.get(intent.accountId) ?? "Conta"
      : "Conta";
    const categoryName = intent.categoryId
      ? categoryById.get(intent.categoryId) ?? "Sem categoria"
      : "Sem categoria";

    insertPayload = {
      type: "expense",
      amount: centsToDecimalString(intent.amountCents),
      description: intent.description,
      date: intent.date,
      status: "pending",
      category_id: intent.categoryId,
      account_id: intent.accountId,
      telegram_message_id: telegramMessageId,
      raw_message: rawMessage,
    };
    title = `💸 <b>Despesa pendente</b> <i>(${sourceTag})</i>`;
    detailLines = [
      `• Valor: <b>${formatBRL(intent.amountCents)}</b>`,
      `• Descrição: ${escapeHtml(intent.description)}`,
      `• Conta: ${escapeHtml(accountName)}`,
      `• Categoria: ${escapeHtml(categoryName)}`,
      `• Data: ${formatDateBR(intent.date)}`,
    ];
  } else if (intent.kind === "income") {
    const accountName = accountById.get(intent.accountId) ?? "Conta";
    const categoryName = intent.categoryId
      ? categoryById.get(intent.categoryId) ?? "Sem categoria"
      : "Sem categoria";

    insertPayload = {
      type: "income",
      amount: centsToDecimalString(intent.amountCents),
      description: intent.description,
      date: intent.date,
      status: "pending",
      category_id: intent.categoryId,
      account_id: intent.accountId,
      telegram_message_id: telegramMessageId,
      raw_message: rawMessage,
    };
    title = `💰 <b>Receita pendente</b> <i>(${sourceTag})</i>`;
    detailLines = [
      `• Valor: <b>${formatBRL(intent.amountCents)}</b>`,
      `• Descrição: ${escapeHtml(intent.description)}`,
      `• Conta: ${escapeHtml(accountName)}`,
      `• Categoria: ${escapeHtml(categoryName)}`,
      `• Data: ${formatDateBR(intent.date)}`,
    ];
  } else if (intent.kind === "transfer") {
    const originName = accountById.get(intent.accountId) ?? "Origem";
    const destName = accountById.get(intent.destinationAccountId) ?? "Destino";

    insertPayload = {
      type: "transfer",
      amount: centsToDecimalString(intent.amountCents),
      description: intent.description,
      date: intent.date,
      status: "pending",
      account_id: intent.accountId,
      destination_account_id: intent.destinationAccountId,
      telegram_message_id: telegramMessageId,
      raw_message: rawMessage,
    };
    title = `🔁 <b>Transferência pendente</b> <i>(${sourceTag})</i>`;
    detailLines = [
      `• Valor: <b>${formatBRL(intent.amountCents)}</b>`,
      `• De: ${escapeHtml(originName)} → Para: ${escapeHtml(destName)}`,
      `• Data: ${formatDateBR(intent.date)}`,
    ];
  } else {
    // box_deposit or box_withdrawal
    const isDeposit = intent.kind === "box_deposit";
    const boxName = boxById.get(intent.investmentBoxId) ?? "Caixinha";
    const accountName = intent.accountId
      ? accountById.get(intent.accountId) ?? "Conta"
      : "Não vinculada a conta";

    insertPayload = {
      type: intent.kind,
      amount: centsToDecimalString(intent.amountCents),
      description: intent.description,
      date: intent.date,
      status: "pending",
      account_id: intent.accountId,
      investment_box_id: intent.investmentBoxId,
      telegram_message_id: telegramMessageId,
      raw_message: rawMessage,
    };
    title = isDeposit
      ? `📈 <b>Aporte em caixinha (pendente)</b> <i>(${sourceTag})</i>`
      : `📉 <b>Resgate de caixinha (pendente)</b> <i>(${sourceTag})</i>`;
    detailLines = [
      `• Valor: <b>${formatBRL(intent.amountCents)}</b>`,
      `• Caixinha: ${escapeHtml(boxName)}`,
      `• Conta: ${escapeHtml(accountName)}`,
      `• Data: ${formatDateBR(intent.date)}`,
    ];
  }

  const inserted = await supabase
    .from("transactions")
    .insert(insertPayload)
    .select("id")
    .single();

  if (inserted.error || !inserted.data?.id) {
    return {
      errorMessage: `❌ Erro ao salvar rascunho: ${escapeHtml(inserted.error?.message ?? "erro desconhecido")}`,
    };
  }

  return {
    messageText: [title, ...detailLines].join("\n"),
    replyMarkup: buildConfirmationKeyboard(
      "transaction",
      inserted.data.id as string
    ),
  };
}
