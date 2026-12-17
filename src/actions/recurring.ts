"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  formatISODate,
  getCurrentReferenceMonthBRT,
  getTodayBRT,
  parseISODate,
  parseReferenceMonth,
} from "@/lib/date";
import {
  calculateInvoicePeriod,
  type InvoicePeriod,
} from "@/lib/finance/invoices";
import { centsToDecimalString, toCents } from "@/lib/finance/money";
import { createClient } from "@/lib/supabase/server";

export interface RecurringActionResult {
  ok: boolean;
  error?: string;
}

const uuidSchema = z.string().uuid("Identificador inválido.");

function parseMonetaryToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/^R\$\s*/i, "");
  if (!cleaned) return null;

  let normalized = cleaned;
  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");

  if (hasComma && hasDot) {
    normalized =
      cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : cleaned.replace(/,/g, "");
  } else if (hasComma) {
    normalized = cleaned.replace(",", ".");
  }

  try {
    return toCents(normalized);
  } catch {
    return null;
  }
}

async function requireAuthenticatedClient() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const ownerUserId = process.env.SUPABASE_OWNER_USER_ID?.trim();
  if (!user || (ownerUserId && user.id !== ownerUserId)) {
    throw new Error("Sessão não autorizada.");
  }

  return supabase;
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

function revalidateRecurringPages() {
  revalidatePath("/recurring");
  revalidatePath("/transactions");
  revalidatePath("/cards");
  revalidatePath("/");
}

const recurringRuleSchema = z.object({
  type: z.enum(["expense", "income"]),
  description: z.string().trim().min(1, "Informe a descrição.").max(120),
  amount: z.string().trim().min(1, "Informe o valor."),
  isEstimated: z.boolean(),
  dayOfMonth: z.coerce
    .number()
    .int()
    .min(1, "Dia do mês deve ser entre 1 e 28.")
    .max(28, "Dia do mês deve ser entre 1 e 28."),
  categoryId: z.string().trim().optional(),
  paymentTarget: z.string().trim().optional(), // "account:<uuid>" | "card:<uuid>" | ""
});

function parsePaymentTarget(
  target: string | undefined,
  type: "expense" | "income"
):
  | { ok: true; accountId: string | null; creditCardId: string | null }
  | { ok: false; error: string } {
  if (!target) {
    return { ok: true, accountId: null, creditCardId: null };
  }

  if (target.startsWith("account:")) {
    const id = target.slice("account:".length);
    if (!uuidSchema.safeParse(id).success) {
      return { ok: false, error: "Conta selecionada inválida." };
    }
    return { ok: true, accountId: id, creditCardId: null };
  }

  if (target.startsWith("card:")) {
    if (type === "income") {
      return {
        ok: false,
        error: "Receitas recorrentes só podem ser vinculadas a uma conta.",
      };
    }
    const id = target.slice("card:".length);
    if (!uuidSchema.safeParse(id).success) {
      return { ok: false, error: "Cartão selecionado inválido." };
    }
    return { ok: true, accountId: null, creditCardId: id };
  }

  return { ok: false, error: "Meio de pagamento inválido." };
}

export async function createRecurringRuleAction(
  formData: FormData
): Promise<RecurringActionResult> {
  const parsed = recurringRuleSchema.safeParse({
    type: formData.get("type"),
    description: String(formData.get("description") ?? ""),
    amount: String(formData.get("amount") ?? ""),
    isEstimated: formData.get("is_estimated") === "true",
    dayOfMonth: formData.get("day_of_month"),
    categoryId: String(formData.get("category_id") ?? ""),
    paymentTarget: String(formData.get("payment_target") ?? ""),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const amountCents = parseMonetaryToCents(parsed.data.amount);
  if (amountCents === null || amountCents <= 0) {
    return { ok: false, error: "Informe um valor maior que zero." };
  }

  const target = parsePaymentTarget(
    parsed.data.paymentTarget,
    parsed.data.type
  );
  if (!target.ok) {
    return { ok: false, error: target.error };
  }

  const categoryId = parsed.data.categoryId || null;
  if (categoryId && !uuidSchema.safeParse(categoryId).success) {
    return { ok: false, error: "Categoria inválida." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase.from("recurring_rules").insert({
      type: parsed.data.type,
      description: parsed.data.description,
      amount: centsToDecimalString(amountCents),
      is_estimated: parsed.data.isEstimated,
      day_of_month: parsed.data.dayOfMonth,
      category_id: categoryId,
      account_id: target.accountId,
      credit_card_id: target.creditCardId,
    });

    if (error) {
      return {
        ok: false,
        error: `Erro ao criar recorrência: ${error.message}`,
      };
    }

    revalidateRecurringPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Erro ao criar recorrência.",
    };
  }
}

export async function updateRecurringRuleAction(
  formData: FormData
): Promise<RecurringActionResult> {
  const idParsed = uuidSchema.safeParse(formData.get("id"));
  const parsed = recurringRuleSchema.safeParse({
    type: formData.get("type"),
    description: String(formData.get("description") ?? ""),
    amount: String(formData.get("amount") ?? ""),
    isEstimated: formData.get("is_estimated") === "true",
    dayOfMonth: formData.get("day_of_month"),
    categoryId: String(formData.get("category_id") ?? ""),
    paymentTarget: String(formData.get("payment_target") ?? ""),
  });

  if (!idParsed.success) {
    return { ok: false, error: "ID de recorrência inválido." };
  }
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const amountCents = parseMonetaryToCents(parsed.data.amount);
  if (amountCents === null || amountCents <= 0) {
    return { ok: false, error: "Informe um valor maior que zero." };
  }

  const target = parsePaymentTarget(
    parsed.data.paymentTarget,
    parsed.data.type
  );
  if (!target.ok) {
    return { ok: false, error: target.error };
  }

  const categoryId = parsed.data.categoryId || null;
  if (categoryId && !uuidSchema.safeParse(categoryId).success) {
    return { ok: false, error: "Categoria inválida." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("recurring_rules")
      .update({
        type: parsed.data.type,
        description: parsed.data.description,
        amount: centsToDecimalString(amountCents),
        is_estimated: parsed.data.isEstimated,
        day_of_month: parsed.data.dayOfMonth,
        category_id: categoryId,
        account_id: target.accountId,
        credit_card_id: target.creditCardId,
      })
      .eq("id", idParsed.data);

    if (error) {
      return {
        ok: false,
        error: `Erro ao atualizar recorrência: ${error.message}`,
      };
    }

    revalidateRecurringPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Erro ao atualizar recorrência.",
    };
  }
}

export async function toggleRecurringRuleActiveAction(
  id: string,
  nextActive: boolean
): Promise<RecurringActionResult> {
  const idParsed = uuidSchema.safeParse(id);
  if (!idParsed.success) {
    return { ok: false, error: "ID de recorrência inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("recurring_rules")
      .update({ is_active: nextActive })
      .eq("id", idParsed.data);

    if (error) {
      return {
        ok: false,
        error: `Erro ao atualizar status: ${error.message}`,
      };
    }

    revalidateRecurringPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao atualizar status.",
    };
  }
}

const launchRecurringSchema = z.object({
  ruleId: uuidSchema,
  amount: z.string().trim().min(1, "Informe o valor do lançamento."),
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida."),
  fallbackAccountId: z.string().trim().optional(),
});

/**
 * Launches a confirmed transaction for a recurring rule in the target month,
 * preventing duplicate launches for the same rule in the same month.
 */
export async function launchRecurringRuleForMonthAction(
  formData: FormData
): Promise<RecurringActionResult> {
  const currentMonth = getCurrentReferenceMonthBRT();
  const parsed = launchRecurringSchema.safeParse({
    ruleId: formData.get("rule_id"),
    amount: String(formData.get("amount") ?? ""),
    date: String(formData.get("date") ?? getTodayBRT()),
    fallbackAccountId: String(formData.get("fallback_account_id") ?? ""),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  try {
    parseISODate(parsed.data.date);
  } catch {
    return { ok: false, error: "Data inválida." };
  }

  const amountCents = parseMonetaryToCents(parsed.data.amount);
  if (amountCents === null || amountCents <= 0) {
    return { ok: false, error: "Informe um valor maior que zero." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const ruleRes = await supabase
      .from("recurring_rules")
      .select(
        "id, type, description, amount, day_of_month, category_id, account_id, credit_card_id"
      )
      .eq("id", parsed.data.ruleId)
      .single();

    if (ruleRes.error || !ruleRes.data) {
      return { ok: false, error: "Regra recorrente não encontrada." };
    }

    const rule = ruleRes.data as {
      id: string;
      type: "expense" | "income";
      description: string;
      amount: string | number;
      day_of_month: number;
      category_id: string | null;
      account_id: string | null;
      credit_card_id: string | null;
    };

    const targetMonth = parsed.data.date.slice(0, 7) || currentMonth;
    const { year, month } = parseReferenceMonth(targetMonth);
    const monthStart = formatISODate(year, month, 1);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthEnd = formatISODate(year, month, lastDay);

    const existingLaunch = await supabase
      .from("transactions")
      .select("id")
      .eq("recurring_rule_id", rule.id)
      .eq("status", "confirmed")
      .gte("date", monthStart)
      .lte("date", monthEnd)
      .limit(1);

    if (existingLaunch.data && existingLaunch.data.length > 0) {
      return {
        ok: false,
        error: `Esta recorrência já foi lançada em ${targetMonth}.`,
      };
    }

    if (rule.credit_card_id && rule.type === "expense") {
      const cardRes = await supabase
        .from("credit_cards")
        .select("id, closing_day, due_day")
        .eq("id", rule.credit_card_id)
        .single();

      if (cardRes.error || !cardRes.data) {
        return { ok: false, error: "Cartão vinculado não encontrado." };
      }

      const period = calculateInvoicePeriod(
        parsed.data.date,
        cardRes.data.closing_day as number,
        cardRes.data.due_day as number
      );
      const invoiceId = await ensureInvoice(
        supabase,
        rule.credit_card_id,
        period
      );

      const { error } = await supabase.from("transactions").insert({
        type: "expense",
        amount: centsToDecimalString(amountCents),
        description: rule.description,
        date: parsed.data.date,
        status: "confirmed",
        category_id: rule.category_id,
        account_id: null,
        credit_card_id: rule.credit_card_id,
        invoice_id: invoiceId,
        recurring_rule_id: rule.id,
      });

      if (error) {
        return { ok: false, error: `Erro ao lançar: ${error.message}` };
      }

      revalidateRecurringPages();
      return { ok: true };
    }

    const resolvedAccountId =
      rule.account_id ?? (parsed.data.fallbackAccountId || null);
    if (!resolvedAccountId || !uuidSchema.safeParse(resolvedAccountId).success) {
      return {
        ok: false,
        error:
          "Vincule uma conta a esta recorrência (ou selecione uma conta) antes de lançar.",
      };
    }

    const { error } = await supabase.from("transactions").insert({
      type: rule.type,
      amount: centsToDecimalString(amountCents),
      description: rule.description,
      date: parsed.data.date,
      status: "confirmed",
      category_id: rule.category_id,
      account_id: resolvedAccountId,
      recurring_rule_id: rule.id,
    });

    if (error) {
      return { ok: false, error: `Erro ao lançar: ${error.message}` };
    }

    revalidateRecurringPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao lançar recorrência.",
    };
  }
}
