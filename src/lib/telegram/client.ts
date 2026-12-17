const TELEGRAM_API_BASE = "https://api.telegram.org";
const TELEGRAM_REQUEST_TIMEOUT_MS = 8_000;
export const MAX_CALLBACK_DATA_BYTES = 64;

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export type TelegramReplyMarkup =
  | {
      inline_keyboard: TelegramInlineKeyboardButton[][];
    }
  | {
      force_reply: true;
      selective?: boolean;
      input_field_placeholder?: string;
    };

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Builds compact callback_data strictly validated against Telegram's 64-byte limit.
 */
export function buildCallbackData(prefix: string, id: string): string {
  const data = `${prefix}:${id}`;
  const bytes = Buffer.byteLength(data, "utf8");
  if (bytes > MAX_CALLBACK_DATA_BYTES) {
    throw new Error(
      `Telegram callback_data exceeds ${MAX_CALLBACK_DATA_BYTES} bytes (${bytes} bytes): "${data}"`
    );
  }
  return data;
}

async function callTelegramApi(
  method: string,
  payload: Record<string, unknown>
): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    throw new Error("Missing TELEGRAM_BOT_TOKEN.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TELEGRAM_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${TELEGRAM_API_BASE}/bot${token}/${method}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(payload),
      }
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      console.error(
        `[Telegram] ${method} failed (${response.status}):`,
        errorText
      );
      return false;
    }

    return true;
  } catch (err) {
    console.error(`[Telegram] ${method} request error:`, err);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function sendTelegramMessage(
  chatId: number,
  text: string,
  options?: { replyMarkup?: TelegramReplyMarkup }
): Promise<boolean> {
  return callTelegramApi("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    ...(options?.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
  });
}

export async function editTelegramMessageText(
  chatId: number,
  messageId: number,
  text: string,
  options?: { replyMarkup?: TelegramReplyMarkup }
): Promise<boolean> {
  return callTelegramApi("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "HTML",
    reply_markup: options?.replyMarkup ?? { inline_keyboard: [] },
  });
}

export async function answerTelegramCallbackQuery(
  callbackQueryId: string,
  text?: string
): Promise<boolean> {
  return callTelegramApi("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    ...(text ? { text } : {}),
  });
}
