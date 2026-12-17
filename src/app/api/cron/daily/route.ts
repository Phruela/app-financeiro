import { NextResponse } from "next/server";
import {
  findDueUnlaunchedRecurringRules,
  isValidBearerToken,
  type ConfirmedRuleLaunch,
  type CronRecurringRule,
} from "@/lib/cron/helpers";
import { formatDateBR, getTodayBRT, parseISODate } from "@/lib/date";
import { formatBRLFromAmount } from "@/lib/finance/money";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  buildCallbackData,
  escapeHtml,
  sendTelegramMessage,
} from "@/lib/telegram/client";

export const maxDuration = 30;

const PENDING_ORPHAN_RETENTION_DAYS = 7;

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!isValidBearerToken(authHeader, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAdminClient();
  const todayBRT = getTodayBRT();
  const { day: todayDay } = parseISODate(todayBRT);
  const telegramChatIdRaw = process.env.ALLOWED_TELEGRAM_USER_ID?.trim();
  const telegramChatId =
    telegramChatIdRaw && Number.isFinite(Number(telegramChatIdRaw))
      ? Number(telegramChatIdRaw)
      : null;
  const canNotifyTelegram = Boolean(
    telegramChatId && process.env.TELEGRAM_BOT_TOKEN?.trim()
  );

  try {
    // 1. Keep-alive query (prevents Supabase Free Tier 7-day auto-pause)
    await supabase.from("accounts").select("id").limit(1);

    // 2. Close credit card invoices whose closing_date <= todayBRT
    const closedInvoicesRes = await supabase
      .from("invoices")
      .update({ status: "closed" })
      .eq("status", "open")
      .lte("closing_date", todayBRT)
      .select("id");
    const closedInvoicesCount = closedInvoicesRes.data?.length ?? 0;

    // 3. Clean up orphaned pending transactions & checkpoints older than 7 days
    const cutoffIso = new Date(
      Date.now() - PENDING_ORPHAN_RETENTION_DAYS * 86_400_000
    ).toISOString();

    const [cleanedTxRes, cleanedCpRes] = await Promise.all([
      supabase
        .from("transactions")
        .delete()
        .eq("status", "pending")
        .lt("created_at", cutoffIso)
        .select("id"),
      supabase
        .from("investment_checkpoints")
        .delete()
        .eq("status", "pending")
        .lt("created_at", cutoffIso)
        .select("id"),
    ]);

    const cleanedPendingTransactions = cleanedTxRes.data?.length ?? 0;
    const cleanedPendingCheckpoints = cleanedCpRes.data?.length ?? 0;

    // 4. Recurring rules reminders (due today or within 2 days, NOT yet launched)
    let remindersSentCount = 0;

    if (canNotifyTelegram && telegramChatId) {
      const [rulesRes, launchesRes] = await Promise.all([
        supabase
          .from("recurring_rules")
          .select(
            "id, type, description, amount, is_estimated, day_of_month, is_active"
          )
          .eq("is_active", true),
        supabase
          .from("transactions")
          .select("recurring_rule_id, date")
          .eq("status", "confirmed")
          .not("recurring_rule_id", "is", null),
      ]);

      const dueReminders = findDueUnlaunchedRecurringRules(
        (rulesRes.data ?? []) as CronRecurringRule[],
        (launchesRes.data ?? []) as ConfirmedRuleLaunch[],
        todayBRT,
        2
      );

      for (const item of dueReminders) {
        const dueLabel =
          item.daysUntilDue === 0
            ? "vence hoje"
            : item.daysUntilDue === 1
              ? "vence amanhã"
              : `vence em ${item.daysUntilDue} dias (${formatDateBR(item.dueDate)})`;

        const typeIcon = item.rule.type === "income" ? "💰" : "🔔";
        const amountLabel = item.rule.is_estimated
          ? `${formatBRLFromAmount(item.rule.amount)} <i>(estimado)</i>`
          : formatBRLFromAmount(item.rule.amount);

        const message = [
          `${typeIcon} <b>Lembrete de recorrência</b>`,
          `• <b>${escapeHtml(item.rule.description)}</b> (${dueLabel})`,
          `• Valor: ${amountLabel}`,
        ].join("\n");

        const button = item.rule.is_estimated
          ? {
              text: "✏️ Informar valor",
              callback_data: buildCallbackData("re", item.rule.id),
            }
          : {
              text: "✅ Lançar",
              callback_data: buildCallbackData("rr", item.rule.id),
            };

        const sent = await sendTelegramMessage(telegramChatId, message, {
          replyMarkup: { inline_keyboard: [[button]] },
        });
        if (sent) {
          remindersSentCount += 1;
        }
      }
    }

    // 5. Monthly investment checkpoint reminder on the 1st of every month (BRT)
    let monthlyCheckpointReminderSent = false;

    if (todayDay === 1 && canNotifyTelegram && telegramChatId) {
      const boxesRes = await supabase
        .from("investment_boxes")
        .select("id, name")
        .eq("is_active", true)
        .order("name", { ascending: true });

      const activeBoxes = (boxesRes.data ?? []) as Array<{
        id: string;
        name: string;
      }>;

      if (activeBoxes.length > 0) {
        const boxLines = activeBoxes.map(
          (box) =>
            `• <b>${escapeHtml(box.name)}</b> → <code>saldo ${escapeHtml(box.name.toLowerCase())} VALOR</code>`
        );

        const text = [
          "📊 <b>Dia 1º — Hora do checkpoint mensal das caixinhas!</b>",
          "",
          "Envie o saldo atual de cada caixinha para calcular o rendimento real do mês:",
          ...boxLines,
        ].join("\n");

        monthlyCheckpointReminderSent = await sendTelegramMessage(
          telegramChatId,
          text
        );
      }
    }

    return NextResponse.json({
      ok: true,
      todayBRT,
      closedInvoicesCount,
      remindersSentCount,
      cleanedPendingTransactions,
      cleanedPendingCheckpoints,
      monthlyCheckpointReminderSent,
    });
  } catch (err) {
    console.error("[Cron Daily] Unhandled error:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Internal cron error",
      },
      { status: 500 }
    );
  }
}
