import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  formatISODate,
  getTodayBRT,
  parseReferenceMonth,
} from "@/lib/date";
import {
  calculateInvoicePeriod,
  type InvoicePeriod,
} from "@/lib/finance/invoices";
import { centsToDecimalString, formatBRL, toCents } from "@/lib/finance/money";
import {
  answerTelegramCallbackQuery,
  editTelegramMessageText,
  escapeHtml,
  sendTelegramMessage,
} from "@/lib/telegram/client";

const uuidSchema = z.string().uuid();

export interface TelegramCallbackQueryInput {
  id: string;
  data?: string;
  message?: {
    message_id: number;
    chat: { id: number };
    text?: string;
  };
}

async function ensureInvoiceForRecurring(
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

  const retry = await supabase
    .from("invoices")
    .select("id")
    .eq("card_id", cardId)
    .eq("reference_month", period.referenceMonth)
    .single();

  if (!retry.data?.id) {
    throw new Error(`Falha ao garantir fatura ${period.referenceMonth}.`);
  }

  return retry.data.id as string;
}

export async function launchRecurringRuleFromTelegram(
  supabase: SupabaseClient,
  ruleId: string,
  overrideAmountCents?: number
): Promise<{ ok: true; summary: string } | { ok: false; error: string }> {
  const ruleRes = await supabase
    .from("recurring_rules")
    .select(
      "id, type, description, amount, category_id, account_id, credit_card_id"
    )
    .eq("id", ruleId)
    .maybeSingle();

  if (ruleRes.error || !ruleRes.data) {
    return { ok: false, error: "Regra recorrente não encontrada." };
  }

  const rule = ruleRes.data as {
    id: string;
    type: "expense" | "income";
    description: string;
    amount: string | number;
    category_id: string | null;
    account_id: string | null;
    credit_card_id: string | null;
  };

  const todayBRT = getTodayBRT();
  const currentMonth = todayBRT.slice(0, 7);
  const { year, month } = parseReferenceMonth(currentMonth);
  const monthStart = formatISODate(year, month, 1);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = formatISODate(year, month, lastDay);

  const alreadyLaunched = await supabase
    .from("transactions")
    .select("id")
    .eq("recurring_rule_id", rule.id)
    .eq("status", "confirmed")
    .gte("date", monthStart)
    .lte("date", monthEnd)
    .limit(1);

  if (alreadyLaunched.data && alreadyLaunched.data.length > 0) {
    return {
      ok: false,
      error: `<b>${escapeHtml(rule.description)}</b> já foi lançado em ${currentMonth}.`,
    };
  }

  const amountCents = overrideAmountCents ?? toCents(rule.amount);
  if (amountCents <= 0) {
    return { ok: false, error: "O valor informado deve ser maior que zero." };
  }

  if (rule.credit_card_id && rule.type === "expense") {
    const cardRes = await supabase
      .from("credit_cards")
      .select("id, closing_day, due_day")
      .eq("id", rule.credit_card_id)
      .maybeSingle();

    if (!cardRes.data) {
      return { ok: false, error: "Cartão vinculado à recorrência não encontrado." };
    }

    const period = calculateInvoicePeriod(
      todayBRT,
      cardRes.data.closing_day as number,
      cardRes.data.due_day as number
    );
    const invoiceId = await ensureInvoiceForRecurring(
      supabase,
      rule.credit_card_id,
      period
    );

    const { error } = await supabase.from("transactions").insert({
      type: "expense",
      amount: centsToDecimalString(amountCents),
      description: rule.description,
      date: todayBRT,
      status: "confirmed",
      category_id: rule.category_id,
      account_id: null,
      credit_card_id: rule.credit_card_id,
      invoice_id: invoiceId,
      recurring_rule_id: rule.id,
    });

    if (error) {
      return { ok: false, error: `Erro ao lançar: ${escapeHtml(error.message)}` };
    }

    return {
      ok: true,
      summary: `✅ <b>${escapeHtml(rule.description)}</b> lançado no cartão (${formatBRL(amountCents)} — fatura ${period.referenceMonth}).`,
    };
  }

  let accountId = rule.account_id;
  if (!accountId) {
    const firstAccRes = await supabase
      .from("accounts")
      .select("id")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    accountId = (firstAccRes.data?.id as string | undefined) ?? null;
  }

  if (!accountId) {
    return {
      ok: false,
      error:
        "Nenhuma conta vinculada a esta recorrência. Configure uma conta em /recurring.",
    };
  }

  const { error } = await supabase.from("transactions").insert({
    type: rule.type,
    amount: centsToDecimalString(amountCents),
    description: rule.description,
    date: todayBRT,
    status: "confirmed",
    category_id: rule.category_id,
    account_id: accountId,
    recurring_rule_id: rule.id,
  });

  if (error) {
    return { ok: false, error: `Erro ao lançar: ${escapeHtml(error.message)}` };
  }

  return {
    ok: true,
    summary: `✅ <b>${escapeHtml(rule.description)}</b> lançado (${formatBRL(amountCents)}).`,
  };
}

export async function handleTelegramCallback(
  supabase: SupabaseClient,
  callbackQuery: TelegramCallbackQueryInput
): Promise<void> {
  const data = callbackQuery.data?.trim();
  const chatId = callbackQuery.message?.chat.id;
  const messageId = callbackQuery.message?.message_id;

  if (!data || !chatId || !messageId) {
    await answerTelegramCallbackQuery(callbackQuery.id, "Ação inválida.");
    return;
  }

  const colonIdx = data.indexOf(":");
  if (colonIdx <= 0) {
    await answerTelegramCallbackQuery(callbackQuery.id, "Ação desconhecida.");
    return;
  }

  const action = data.slice(0, colonIdx);
  const recordId = data.slice(colonIdx + 1);

  if (!uuidSchema.safeParse(recordId).success) {
    await answerTelegramCallbackQuery(callbackQuery.id, "ID inválido.");
    return;
  }

  const originalBody = callbackQuery.message?.text
    ? escapeHtml(callbackQuery.message.text)
    : "Registro";

  // --------------------------------------------------------------------------
  // Cron recurring rule reminders: rr (1-tap launch), re (prompt actual amount)
  // --------------------------------------------------------------------------
  if (action === "rr") {
    const result = await launchRecurringRuleFromTelegram(supabase, recordId);
    if (!result.ok) {
      await answerTelegramCallbackQuery(callbackQuery.id, "Não foi possível lançar.");
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n⚠️ ${result.error}`
      );
      return;
    }

    await answerTelegramCallbackQuery(callbackQuery.id, "Lançado!");
    await editTelegramMessageText(
      chatId,
      messageId,
      `${originalBody}\n\n${result.summary}`
    );
    return;
  }

  if (action === "re") {
    const ruleRes = await supabase
      .from("recurring_rules")
      .select("id, description, amount")
      .eq("id", recordId)
      .maybeSingle();

    if (!ruleRes.data) {
      await answerTelegramCallbackQuery(
        callbackQuery.id,
        "Recorrência não encontrada."
      );
      return;
    }

    const desc = ruleRes.data.description as string;
    const estAmount = formatBRL(toCents(ruleRes.data.amount as string | number));

    await answerTelegramCallbackQuery(callbackQuery.id, "Informe o valor.");
    await editTelegramMessageText(
      chatId,
      messageId,
      `${originalBody}\n\n✏️ <i>Aguardando valor real...</i>`
    );
    await sendTelegramMessage(
      chatId,
      `✏️ Responda a esta mensagem apenas com o valor real de <b>${escapeHtml(desc)}</b> neste mês (estimado: ${estAmount}):\n<i>ref:rr:${recordId}</i>`,
      {
        replyMarkup: {
          force_reply: true,
          selective: true,
          input_field_placeholder: "Ex: 185,40",
        },
      }
    );
    return;
  }

  // --------------------------------------------------------------------------
  // Transaction callbacks: c (confirm), d (delete), e (edit/corrigir)
  // --------------------------------------------------------------------------
  if (action === "c" || action === "d" || action === "e") {
    const txRes = await supabase
      .from("transactions")
      .select("id, status, installment_group_id, raw_message")
      .eq("id", recordId)
      .maybeSingle();

    if (!txRes.data) {
      await answerTelegramCallbackQuery(
        callbackQuery.id,
        "Lançamento já foi processado ou removido."
      );
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n<i>ℹ️ Este rascunho não está mais pendente.</i>`
      );
      return;
    }

    const tx = txRes.data as {
      id: string;
      status: "pending" | "confirmed";
      installment_group_id: string | null;
      raw_message: string | null;
    };

    if (tx.status === "confirmed") {
      await answerTelegramCallbackQuery(callbackQuery.id, "Já confirmado!");
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n✅ <b>Confirmado!</b>`
      );
      return;
    }

    if (action === "c") {
      const updateQuery = tx.installment_group_id
        ? supabase
            .from("transactions")
            .update({ status: "confirmed" })
            .eq("installment_group_id", tx.installment_group_id)
        : supabase
            .from("transactions")
            .update({ status: "confirmed" })
            .eq("id", tx.id);

      const { error } = await updateQuery;
      if (error) {
        await answerTelegramCallbackQuery(
          callbackQuery.id,
          "Erro ao confirmar lançamento."
        );
        return;
      }

      await answerTelegramCallbackQuery(callbackQuery.id, "Confirmado!");
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n✅ <b>Confirmado!</b>`
      );
      return;
    }

    const deleteQuery = tx.installment_group_id
      ? supabase
          .from("transactions")
          .delete()
          .eq("installment_group_id", tx.installment_group_id)
          .eq("status", "pending")
      : supabase
          .from("transactions")
          .delete()
          .eq("id", tx.id)
          .eq("status", "pending");

    const { error } = await deleteQuery;
    if (error) {
      await answerTelegramCallbackQuery(
        callbackQuery.id,
        "Erro ao remover rascunho."
      );
      return;
    }

    if (action === "d") {
      await answerTelegramCallbackQuery(callbackQuery.id, "Excluído!");
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n🗑️ <b>Lançamento excluído.</b>`
      );
      return;
    }

    await answerTelegramCallbackQuery(
      callbackQuery.id,
      "Reenvie a mensagem corrigida."
    );
    await editTelegramMessageText(
      chatId,
      messageId,
      `${originalBody}\n\n✏️ <b>Rascunho descartado para correção.</b>`
    );

    const originalTextHint = tx.raw_message
      ? `\n\nMensagem original:\n<code>${escapeHtml(tx.raw_message)}</code>`
      : "";

    await sendTelegramMessage(
      chatId,
      `✏️ Envie novamente o lançamento corrigido:${originalTextHint}`,
      {
        replyMarkup: {
          force_reply: true,
          selective: true,
          input_field_placeholder: tx.raw_message ?? "Digite o lançamento corrigido",
        },
      }
    );
    return;
  }

  // --------------------------------------------------------------------------
  // Investment checkpoint callbacks: kc (confirm), kd (delete), ke (edit)
  // --------------------------------------------------------------------------
  if (action === "kc" || action === "kd" || action === "ke") {
    const cpRes = await supabase
      .from("investment_checkpoints")
      .select("id, status, box_id, reported_balance")
      .eq("id", recordId)
      .maybeSingle();

    if (!cpRes.data) {
      await answerTelegramCallbackQuery(
        callbackQuery.id,
        "Checkpoint já foi processado ou removido."
      );
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n<i>ℹ️ Este checkpoint não está mais pendente.</i>`
      );
      return;
    }

    const cp = cpRes.data as {
      id: string;
      status: "pending" | "confirmed";
      box_id: string;
      reported_balance: string | number;
    };

    if (cp.status === "confirmed") {
      await answerTelegramCallbackQuery(callbackQuery.id, "Já confirmado!");
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n✅ <b>Checkpoint confirmado!</b>`
      );
      return;
    }

    if (action === "kc") {
      const { error } = await supabase
        .from("investment_checkpoints")
        .update({ status: "confirmed" })
        .eq("id", cp.id);

      if (error) {
        await answerTelegramCallbackQuery(
          callbackQuery.id,
          "Erro ao confirmar checkpoint."
        );
        return;
      }

      await answerTelegramCallbackQuery(
        callbackQuery.id,
        "Checkpoint confirmado!"
      );
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n✅ <b>Checkpoint confirmado!</b>`
      );
      return;
    }

    const { error } = await supabase
      .from("investment_checkpoints")
      .delete()
      .eq("id", cp.id)
      .eq("status", "pending");

    if (error) {
      await answerTelegramCallbackQuery(
        callbackQuery.id,
        "Erro ao remover checkpoint."
      );
      return;
    }

    if (action === "kd") {
      await answerTelegramCallbackQuery(callbackQuery.id, "Excluído!");
      await editTelegramMessageText(
        chatId,
        messageId,
        `${originalBody}\n\n🗑️ <b>Checkpoint excluído.</b>`
      );
      return;
    }

    const boxRes = await supabase
      .from("investment_boxes")
      .select("name")
      .eq("id", cp.box_id)
      .maybeSingle();
    const boxName = (boxRes.data?.name as string | undefined) ?? "caixinha";

    await answerTelegramCallbackQuery(
      callbackQuery.id,
      "Reenvie o saldo corrigido."
    );
    await editTelegramMessageText(
      chatId,
      messageId,
      `${originalBody}\n\n✏️ <b>Checkpoint descartado para correção.</b>`
    );
    await sendTelegramMessage(
      chatId,
      `✏️ Envie novamente o checkpoint corrigido:\n<code>saldo ${escapeHtml(boxName.toLowerCase())} ${escapeHtml(String(cp.reported_balance))}</code>`,
      {
        replyMarkup: {
          force_reply: true,
          selective: true,
          input_field_placeholder: `saldo ${boxName} ...`,
        },
      }
    );
    return;
  }

  await answerTelegramCallbackQuery(callbackQuery.id, "Ação não suportada.");
}
