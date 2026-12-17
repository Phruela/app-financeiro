import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatDateBR,
  getCurrentReferenceMonthBRT,
  getTodayBRT,
} from "@/lib/date";
import {
  calculateAccountBalanceCents,
  calculateCreditCardLimitSummary,
  type AccountRecord,
  type CreditCardRecord,
  type InvoiceStatus,
  type InvoiceStatusRecord,
  type LedgerTransaction,
} from "@/lib/finance/balances";
import {
  type BoxTransaction,
  type CheckpointRecord,
} from "@/lib/finance/checkpoints";
import {
  calculateInvoiceTotalCents,
  getEffectiveInvoiceStatus,
} from "@/lib/finance/invoices";
import { formatBRL, sumCents, toCents } from "@/lib/finance/money";
import { calculateBoxIndicators } from "@/lib/finance/projections";
import { escapeHtml, sendTelegramMessage } from "@/lib/telegram/client";

const HELP_TEXT = [
  "<b>Finanças Pessoais — Guia Rápido</b>",
  "",
  "<b>Lançamentos rápidos:</b>",
  "• Cartão: <code>450 tenis nubank 3x</code>",
  "• Conta/Pix: <code>38 almoço pix inter</code>",
  "• Receita: <code>+3500 salario inter</code>",
  "• Transferência: <code>transf 500 inter carteira</code>",
  "• Aporte: <code>inv 500 reserva [inter]</code>",
  "• Resgate: <code>resgate 200 reserva [inter]</code>",
  "• Checkpoint: <code>saldo reserva 12450</code>",
  "",
  "<b>Consultas:</b>",
  "• /saldo — Saldo atual das contas",
  "• /faturas — Faturas abertas/fechadas e limite",
  "• /hoje — Lançamentos confirmados de hoje",
  "• /caixinhas — Progresso das metas e rendimento",
].join("\n");

async function handleSaldoCommand(
  supabase: SupabaseClient,
  chatId: number
): Promise<void> {
  const [accountsRes, txRes] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, type, initial_balance")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("transactions")
      .select(
        "type, amount, status, account_id, destination_account_id, credit_card_id"
      )
      .eq("status", "confirmed"),
  ]);

  const accounts = (accountsRes.data ?? []) as Array<
    AccountRecord & { name: string; type: string }
  >;
  const transactions = (txRes.data ?? []) as LedgerTransaction[];

  if (accounts.length === 0) {
    await sendTelegramMessage(
      chatId,
      "Nenhuma conta ativa cadastrada. Cadastre suas contas em /settings."
    );
    return;
  }

  const balances: number[] = [];
  const lines = ["💰 <b>Saldo das Contas</b>", ""];

  for (const acc of accounts) {
    const balanceCents = calculateAccountBalanceCents(acc, transactions);
    balances.push(balanceCents);
    lines.push(`• ${escapeHtml(acc.name)}: <b>${formatBRL(balanceCents)}</b>`);
  }

  lines.push("", `<b>Total:</b> ${formatBRL(sumCents(balances))}`);
  await sendTelegramMessage(chatId, lines.join("\n"));
}

async function handleFaturasCommand(
  supabase: SupabaseClient,
  chatId: number
): Promise<void> {
  const todayBRT = getTodayBRT();

  const [cardsRes, invoicesRes, txRes] = await Promise.all([
    supabase
      .from("credit_cards")
      .select("id, name, limit_amount")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("invoices")
      .select("id, card_id, reference_month, closing_date, due_date, status")
      .order("reference_month", { ascending: true }),
    supabase
      .from("transactions")
      .select("type, amount, status, credit_card_id, invoice_id")
      .eq("status", "confirmed")
      .eq("type", "expense")
      .not("credit_card_id", "is", null),
  ]);

  const cards = (cardsRes.data ?? []) as Array<
    CreditCardRecord & { name: string }
  >;
  const invoices = (invoicesRes.data ?? []) as Array<
    InvoiceStatusRecord & {
      reference_month: string;
      closing_date: string;
      due_date: string;
    }
  >;
  const transactions = (txRes.data ?? []) as LedgerTransaction[];

  if (cards.length === 0) {
    await sendTelegramMessage(
      chatId,
      "Nenhum cartão ativo cadastrado. Cadastre seus cartões em /settings."
    );
    return;
  }

  const lines = ["💳 <b>Cartões e Faturas</b>"];

  for (const card of cards) {
    const limitSummary = calculateCreditCardLimitSummary(
      card,
      invoices,
      transactions
    );
    const unpaidInvoices = invoices.filter(
      (inv) => inv.card_id === card.id && inv.status !== "paid"
    );

    lines.push(
      "",
      `<b>${escapeHtml(card.name)}</b>`,
      `Limite disponível: <b>${formatBRL(limitSummary.availableCents)}</b> de ${formatBRL(limitSummary.limitCents)}`
    );

    if (unpaidInvoices.length === 0) {
      lines.push("• Sem faturas em aberto.");
    } else {
      for (const inv of unpaidInvoices.slice(0, 3)) {
        const totalCents = calculateInvoiceTotalCents(inv.id, transactions);
        if (totalCents === 0) continue;
        const effectiveStatus: InvoiceStatus = getEffectiveInvoiceStatus(
          { status: inv.status, closing_date: inv.closing_date },
          todayBRT
        );
        const statusLabel = effectiveStatus === "closed" ? "Fechada" : "Aberta";
        lines.push(
          `• ${inv.reference_month} (${statusLabel}, vence ${formatDateBR(inv.due_date)}): <b>${formatBRL(totalCents)}</b>`
        );
      }
    }
  }

  await sendTelegramMessage(chatId, lines.join("\n"));
}

async function handleHojeCommand(
  supabase: SupabaseClient,
  chatId: number
): Promise<void> {
  const todayBRT = getTodayBRT();

  const txRes = await supabase
    .from("transactions")
    .select("type, amount, description, installment_number, installment_total")
    .eq("status", "confirmed")
    .eq("date", todayBRT)
    .order("created_at", { ascending: true });

  const items = (txRes.data ?? []) as Array<{
    type: string;
    amount: string | number;
    description: string;
    installment_number: number | null;
    installment_total: number | null;
  }>;

  if (items.length === 0) {
    await sendTelegramMessage(
      chatId,
      `📅 <b>Hoje (${formatDateBR(todayBRT)})</b>\nNenhum lançamento confirmado hoje.`
    );
    return;
  }

  let expensesCents = 0;
  let incomeCents = 0;
  const lines = [`📅 <b>Lançamentos de hoje (${formatDateBR(todayBRT)})</b>`, ""];

  for (const item of items) {
    const cents = toCents(item.amount);
    const installmentSuffix =
      item.installment_number && item.installment_total
        ? ` (${item.installment_number}/${item.installment_total})`
        : "";

    let icon = "•";
    if (item.type === "expense") {
      icon = "🔴";
      expensesCents += cents;
    } else if (item.type === "income") {
      icon = "🟢";
      incomeCents += cents;
    } else if (item.type === "transfer") {
      icon = "🔁";
    } else if (item.type === "box_deposit" || item.type === "box_withdrawal") {
      icon = "📈";
    }

    lines.push(
      `${icon} ${escapeHtml(item.description)}${installmentSuffix}: <b>${formatBRL(cents)}</b>`
    );
  }

  lines.push("");
  if (expensesCents > 0) {
    lines.push(`<b>Total gastos:</b> ${formatBRL(expensesCents)}`);
  }
  if (incomeCents > 0) {
    lines.push(`<b>Total receitas:</b> ${formatBRL(incomeCents)}`);
  }

  await sendTelegramMessage(chatId, lines.join("\n"));
}

async function handleCaixinhasCommand(
  supabase: SupabaseClient,
  chatId: number
): Promise<void> {
  const currentMonth = getCurrentReferenceMonthBRT();

  const [boxesRes, checkpointsRes, txRes] = await Promise.all([
    supabase
      .from("investment_boxes")
      .select("id, name, target_amount, default_annual_rate")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("investment_checkpoints")
      .select(
        "box_id, reference_date, reported_balance, net_contributions, yield_amount, yield_rate, status"
      )
      .eq("status", "confirmed"),
    supabase
      .from("transactions")
      .select("investment_box_id, type, amount, date, status")
      .eq("status", "confirmed")
      .in("type", ["box_deposit", "box_withdrawal"])
      .not("investment_box_id", "is", null),
  ]);

  const boxes = (boxesRes.data ?? []) as Array<{
    id: string;
    name: string;
    target_amount: string | number;
    default_annual_rate: string | number;
  }>;

  if (boxes.length === 0) {
    await sendTelegramMessage(
      chatId,
      "Nenhuma caixinha ativa cadastrada. Cadastre suas metas em /settings."
    );
    return;
  }

  const allCheckpoints = (checkpointsRes.data ?? []) as Array<
    CheckpointRecord & { box_id: string }
  >;
  const allBoxTxs = (txRes.data ?? []) as Array<
    BoxTransaction & { investment_box_id: string }
  >;

  const lines = ["🐷 <b>Caixinhas e Metas</b>"];
  let totalCurrentCents = 0;

  for (const box of boxes) {
    const boxCheckpoints = allCheckpoints.filter((cp) => cp.box_id === box.id);
    const boxTxs = allBoxTxs.filter((tx) => tx.investment_box_id === box.id);

    const indicators = calculateBoxIndicators({
      targetAmount: box.target_amount,
      defaultAnnualRatePercent: Number(box.default_annual_rate),
      checkpoints: boxCheckpoints,
      transactions: boxTxs,
      currentReferenceMonth: currentMonth,
    });

    totalCurrentCents += indicators.currentValueCents;

    lines.push(
      "",
      `<b>${escapeHtml(box.name)}</b>`,
      `• Atual: <b>${formatBRL(indicators.currentValueCents)}</b> (${indicators.progressPercent.toFixed(1).replace(".", ",")}% de ${formatBRL(indicators.targetAmountCents)})`,
      `• Falta: ${formatBRL(indicators.remainingCents)}`,
      `• Rendimento estimado/mês: ${formatBRL(indicators.estimatedMonthlyYieldCents)}`
    );
  }

  lines.push("", `<b>Patrimônio em caixinhas:</b> ${formatBRL(totalCurrentCents)}`);
  await sendTelegramMessage(chatId, lines.join("\n"));
}

export async function handleTelegramCommand(
  supabase: SupabaseClient,
  chatId: number,
  rawText: string
): Promise<void> {
  const command = rawText.trim().split(/\s+/)[0].toLowerCase().split("@")[0];

  switch (command) {
    case "/start":
    case "/help":
    case "/ajuda":
      await sendTelegramMessage(chatId, HELP_TEXT);
      return;
    case "/saldo":
      await handleSaldoCommand(supabase, chatId);
      return;
    case "/faturas":
      await handleFaturasCommand(supabase, chatId);
      return;
    case "/hoje":
      await handleHojeCommand(supabase, chatId);
      return;
    case "/caixinhas":
      await handleCaixinhasCommand(supabase, chatId);
      return;
    default:
      await sendTelegramMessage(
        chatId,
        "Comando não reconhecido. Use /ajuda para ver os comandos disponíveis."
      );
  }
}
