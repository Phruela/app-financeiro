import { parseWithGemini } from "@/lib/parser/gemini-parser";
import { parseWithRegex } from "@/lib/parser/regex-parser";
import {
  REGEX_FALLBACK_HINT,
  type ParseResult,
  type ParserCatalog,
} from "@/lib/parser/types";

export { parseWithGemini } from "@/lib/parser/gemini-parser";
export { parseWithRegex } from "@/lib/parser/regex-parser";
export * from "@/lib/parser/types";

/**
 * Hybrid parser:
 * 1. Attempts zero-cost Regex parser first.
 * 2. Falls back to Gemini 2.5 Flash (thinkingBudget: 0 + Structured Outputs + Zod).
 * 3. Returns a friendly fallback hint if both layers fail.
 */
export async function parseMessage(
  message: string,
  catalog: ParserCatalog,
  todayBRT: string,
  options?: { apiKey?: string; fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<ParseResult> {
  const regexIntent = parseWithRegex(message, catalog, todayBRT);
  if (regexIntent) {
    return {
      ok: true,
      source: "regex",
      intent: regexIntent,
    };
  }

  const geminiOutcome = await parseWithGemini(
    message,
    catalog,
    todayBRT,
    options
  );
  if (geminiOutcome.ok && geminiOutcome.intent) {
    return {
      ok: true,
      source: "gemini",
      intent: geminiOutcome.intent,
    };
  }

  return {
    ok: false,
    error:
      geminiOutcome.reason ?? "Não foi possível interpretar esta mensagem.",
    fallbackHint: REGEX_FALLBACK_HINT,
  };
}
