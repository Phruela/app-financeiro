import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getTodayBRT } from "@/lib/date";
import {
  parseBrazilianAmountToCents,
  parseMessage,
} from "@/lib/parser";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  handleTelegramCallback,
  launchRecurringRuleFromTelegram,
} from "@/lib/telegram/callbacks";
import { sendTelegramMessage } from "@/lib/telegram/client";
import { handleTelegramCommand } from "@/lib/telegram/commands";
import {
  createPendingFromIntent,
  loadParserCatalog,
} from "@/lib/telegram/persistence";

export const maxDuration = 30;

const RECURRING_REPLY_REF_REGEX =
  /ref:rr:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

const telegramUpdateSchema = z.object({
  update_id: z.number(),
  message: z
    .object({
      message_id: z.number(),
      from: z.object({ id: z.number() }).optional(),
      chat: z.object({ id: z.number() }),
      text: z.string().optional(),
      reply_to_message: z
        .object({
          text: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: z.object({ id: z.number() }),
      data: z.string().optional(),
      message: z
        .object({
          message_id: z.number(),
          chat: z.object({ id: z.number() }),
          text: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

function isValidWebhookSecret(headerToken: string | null): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expected || !headerToken) {
    return false;
  }

  const receivedBuf = Buffer.from(headerToken, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (receivedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
}

function isAllowedSender(senderId: number | undefined): boolean {
  const allowedRaw = process.env.ALLOWED_TELEGRAM_USER_ID?.trim();
  if (!allowedRaw || senderId === undefined) {
    return false;
  }
  const allowedId = Number(allowedRaw);
  return Number.isFinite(allowedId) && senderId === allowedId;
}

export async function POST(request: Request) {
  // Security Layer 1: Constant-time secret token validation
  const secretHeader = request.headers.get("x-telegram-bot-api-secret-token");
  if (!isValidWebhookSecret(secretHeader)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsedUpdate = telegramUpdateSchema.safeParse(body);
  if (!parsedUpdate.success) {
    return NextResponse.json({ ok: true });
  }

  const update = parsedUpdate.data;
  const senderId =
    update.callback_query?.from.id ?? update.message?.from?.id;

  // Security Layer 2: Silent 200 OK if sender is not the owner
  if (!isAllowedSender(senderId)) {
    return NextResponse.json({ ok: true });
  }

  const supabase = createAdminClient();

  try {
    // 1. Handle inline button callbacks
    if (update.callback_query) {
      await handleTelegramCallback(supabase, update.callback_query);
      return NextResponse.json({ ok: true });
    }

    // 2. Handle text messages & slash commands
    const text = update.message?.text?.trim();
    const chatId = update.message?.chat.id;
    const messageId = update.message?.message_id;

    if (!text || !chatId || !messageId) {
      return NextResponse.json({ ok: true });
    }

    // 2a. Handle ForceReply for variable recurring rule amount (`ref:rr:<uuid>`)
    const replyToText = update.message?.reply_to_message?.text;
    if (replyToText) {
      const refMatch = RECURRING_REPLY_REF_REGEX.exec(replyToText);
      if (refMatch) {
        const amountCents = parseBrazilianAmountToCents(text);
        if (amountCents === null || amountCents <= 0) {
          await sendTelegramMessage(
            chatId,
            "⚠️ Valor inválido. Responda novamente informando apenas o valor (ex: <code>185,40</code>)."
          );
          return NextResponse.json({ ok: true });
        }

        const result = await launchRecurringRuleFromTelegram(
          supabase,
          refMatch[1],
          amountCents
        );
        await sendTelegramMessage(
          chatId,
          result.ok ? result.summary : `⚠️ ${result.error}`
        );
        return NextResponse.json({ ok: true });
      }
    }

    if (text.startsWith("/")) {
      await handleTelegramCommand(supabase, chatId, text);
      return NextResponse.json({ ok: true });
    }

    const catalog = await loadParserCatalog(supabase);
    const todayBRT = getTodayBRT();
    const parseResult = await parseMessage(text, catalog, todayBRT);

    if (!parseResult.ok) {
      await sendTelegramMessage(chatId, parseResult.fallbackHint);
      return NextResponse.json({ ok: true });
    }

    const creation = await createPendingFromIntent(
      supabase,
      parseResult.intent,
      messageId,
      text,
      catalog,
      parseResult.source
    );

    if (creation.duplicate) {
      return NextResponse.json({ ok: true });
    }

    if (creation.errorMessage) {
      await sendTelegramMessage(chatId, creation.errorMessage);
      return NextResponse.json({ ok: true });
    }

    if (creation.messageText) {
      await sendTelegramMessage(chatId, creation.messageText, {
        replyMarkup: creation.replyMarkup,
      });
    }
  } catch (err) {
    console.error("[Telegram Webhook] Unhandled error:", err);
    const chatId =
      update.message?.chat.id ?? update.callback_query?.message?.chat.id;
    if (chatId) {
      await sendTelegramMessage(
        chatId,
        "❌ Ocorreu um erro interno ao processar sua mensagem. Tente novamente."
      );
    }
  }

  return NextResponse.json({ ok: true });
}
