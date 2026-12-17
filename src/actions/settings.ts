"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { centsToDecimalString, toCents } from "@/lib/finance/money";
import { createClient } from "@/lib/supabase/server";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

const uuidSchema = z.string().uuid("Identificador inválido.");

function parseMonetaryInput(raw: string): string | null {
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
    const cents = toCents(normalized);
    return centsToDecimalString(cents);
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

function revalidateSettingsViews() {
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/cards");
  revalidatePath("/investments");
}

// ============================================================================
// Accounts
// ============================================================================

const accountFormSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da conta.").max(60),
  type: z.enum(["checking", "cash"]),
  initialBalance: z.string().trim(),
});

export async function createAccountAction(
  formData: FormData
): Promise<ActionResult> {
  const parsed = accountFormSchema.safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    initialBalance: String(formData.get("initial_balance") ?? "0"),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const decimalBalance = parseMonetaryInput(parsed.data.initialBalance || "0");
  if (decimalBalance === null) {
    return { ok: false, error: "Saldo inicial inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase.from("accounts").insert({
      name: parsed.data.name,
      type: parsed.data.type,
      initial_balance: decimalBalance,
    });

    if (error) {
      return { ok: false, error: `Erro ao criar conta: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao criar conta.",
    };
  }
}

export async function updateAccountAction(
  formData: FormData
): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(formData.get("id"));
  const parsed = accountFormSchema.safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    initialBalance: String(formData.get("initial_balance") ?? "0"),
  });

  if (!idParsed.success) {
    return { ok: false, error: "ID de conta inválido." };
  }
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const decimalBalance = parseMonetaryInput(parsed.data.initialBalance || "0");
  if (decimalBalance === null) {
    return { ok: false, error: "Saldo inicial inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("accounts")
      .update({
        name: parsed.data.name,
        type: parsed.data.type,
        initial_balance: decimalBalance,
      })
      .eq("id", idParsed.data);

    if (error) {
      return { ok: false, error: `Erro ao atualizar conta: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao atualizar conta.",
    };
  }
}

export async function toggleAccountActiveAction(
  id: string,
  nextActive: boolean
): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(id);
  if (!idParsed.success) {
    return { ok: false, error: "ID de conta inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("accounts")
      .update({ is_active: nextActive })
      .eq("id", idParsed.data);

    if (error) {
      return { ok: false, error: `Erro ao atualizar status: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao atualizar status.",
    };
  }
}

// ============================================================================
// Credit Cards
// ============================================================================

const creditCardFormSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome do cartão.").max(60),
  limitAmount: z.string().trim().min(1, "Informe o limite do cartão."),
  closingDay: z.coerce
    .number()
    .int()
    .min(1, "Dia de fechamento deve ser entre 1 e 28.")
    .max(28, "Dia de fechamento deve ser entre 1 e 28."),
  dueDay: z.coerce
    .number()
    .int()
    .min(1, "Dia de vencimento deve ser entre 1 e 28.")
    .max(28, "Dia de vencimento deve ser entre 1 e 28."),
  defaultAccountId: z.string().trim().optional(),
});

export async function createCreditCardAction(
  formData: FormData
): Promise<ActionResult> {
  const parsed = creditCardFormSchema.safeParse({
    name: formData.get("name"),
    limitAmount: String(formData.get("limit_amount") ?? ""),
    closingDay: formData.get("closing_day"),
    dueDay: formData.get("due_day"),
    defaultAccountId: String(formData.get("default_account_id") ?? ""),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const decimalLimit = parseMonetaryInput(parsed.data.limitAmount);
  if (decimalLimit === null || toCents(decimalLimit) <= 0) {
    return { ok: false, error: "Limite do cartão deve ser maior que zero." };
  }

  const defaultAccountId = parsed.data.defaultAccountId || null;
  if (defaultAccountId && !uuidSchema.safeParse(defaultAccountId).success) {
    return { ok: false, error: "Conta padrão inválida." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase.from("credit_cards").insert({
      name: parsed.data.name,
      limit_amount: decimalLimit,
      closing_day: parsed.data.closingDay,
      due_day: parsed.data.dueDay,
      default_account_id: defaultAccountId,
    });

    if (error) {
      return { ok: false, error: `Erro ao criar cartão: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao criar cartão.",
    };
  }
}

export async function updateCreditCardAction(
  formData: FormData
): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(formData.get("id"));
  const parsed = creditCardFormSchema.safeParse({
    name: formData.get("name"),
    limitAmount: String(formData.get("limit_amount") ?? ""),
    closingDay: formData.get("closing_day"),
    dueDay: formData.get("due_day"),
    defaultAccountId: String(formData.get("default_account_id") ?? ""),
  });

  if (!idParsed.success) {
    return { ok: false, error: "ID de cartão inválido." };
  }
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const decimalLimit = parseMonetaryInput(parsed.data.limitAmount);
  if (decimalLimit === null || toCents(decimalLimit) <= 0) {
    return { ok: false, error: "Limite do cartão deve ser maior que zero." };
  }

  const defaultAccountId = parsed.data.defaultAccountId || null;
  if (defaultAccountId && !uuidSchema.safeParse(defaultAccountId).success) {
    return { ok: false, error: "Conta padrão inválida." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("credit_cards")
      .update({
        name: parsed.data.name,
        limit_amount: decimalLimit,
        closing_day: parsed.data.closingDay,
        due_day: parsed.data.dueDay,
        default_account_id: defaultAccountId,
      })
      .eq("id", idParsed.data);

    if (error) {
      return { ok: false, error: `Erro ao atualizar cartão: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao atualizar cartão.",
    };
  }
}

export async function toggleCreditCardActiveAction(
  id: string,
  nextActive: boolean
): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(id);
  if (!idParsed.success) {
    return { ok: false, error: "ID de cartão inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("credit_cards")
      .update({ is_active: nextActive })
      .eq("id", idParsed.data);

    if (error) {
      return { ok: false, error: `Erro ao atualizar status: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao atualizar status.",
    };
  }
}

// ============================================================================
// Categories
// ============================================================================

const categoryFormSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da categoria.").max(60),
  type: z.enum(["expense", "income"]),
  keywords: z.string().optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Cor deve estar no formato hexadecimal (#RRGGBB)."),
  icon: z.string().trim().max(40).optional(),
});

function parseKeywordsList(raw?: string): string[] {
  if (!raw) return [];
  const unique = new Set<string>();
  for (const part of raw.split(",")) {
    const normalized = part.trim().toLowerCase();
    if (normalized) {
      unique.add(normalized);
    }
  }
  return Array.from(unique);
}

export async function createCategoryAction(
  formData: FormData
): Promise<ActionResult> {
  const parsed = categoryFormSchema.safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    keywords: String(formData.get("keywords") ?? ""),
    color: String(formData.get("color") ?? "#64748b"),
    icon: String(formData.get("icon") ?? ""),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase.from("categories").insert({
      name: parsed.data.name,
      type: parsed.data.type,
      keywords: parseKeywordsList(parsed.data.keywords),
      color: parsed.data.color,
      icon: parsed.data.icon || null,
    });

    if (error) {
      return { ok: false, error: `Erro ao criar categoria: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao criar categoria.",
    };
  }
}

export async function updateCategoryAction(
  formData: FormData
): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(formData.get("id"));
  const parsed = categoryFormSchema.safeParse({
    name: formData.get("name"),
    type: formData.get("type"),
    keywords: String(formData.get("keywords") ?? ""),
    color: String(formData.get("color") ?? "#64748b"),
    icon: String(formData.get("icon") ?? ""),
  });

  if (!idParsed.success) {
    return { ok: false, error: "ID de categoria inválido." };
  }
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("categories")
      .update({
        name: parsed.data.name,
        type: parsed.data.type,
        keywords: parseKeywordsList(parsed.data.keywords),
        color: parsed.data.color,
        icon: parsed.data.icon || null,
      })
      .eq("id", idParsed.data);

    if (error) {
      return {
        ok: false,
        error: `Erro ao atualizar categoria: ${error.message}`,
      };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Erro ao atualizar categoria.",
    };
  }
}

export async function deleteCategoryAction(id: string): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(id);
  if (!idParsed.success) {
    return { ok: false, error: "ID de categoria inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("categories")
      .delete()
      .eq("id", idParsed.data);

    if (error) {
      if (error.code === "23503") {
        return {
          ok: false,
          error:
            "Esta categoria já está em uso em transações ou contas fixas e não pode ser excluída.",
        };
      }
      return { ok: false, error: `Erro ao excluir categoria: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao excluir categoria.",
    };
  }
}

// ============================================================================
// Investment Boxes
// ============================================================================

const investmentBoxFormSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome da caixinha.").max(80),
  targetAmount: z.string().trim().min(1, "Informe o valor da meta."),
  defaultAnnualRate: z.coerce
    .number()
    .min(0, "Taxa anual padrão não pode ser negativa.")
    .max(100, "Taxa anual padrão inválida."),
  defaultAccountId: z.string().trim().optional(),
});

export async function createInvestmentBoxAction(
  formData: FormData
): Promise<ActionResult> {
  const parsed = investmentBoxFormSchema.safeParse({
    name: formData.get("name"),
    targetAmount: String(formData.get("target_amount") ?? ""),
    defaultAnnualRate: String(
      formData.get("default_annual_rate") ?? "10"
    ).replace(",", "."),
    defaultAccountId: String(formData.get("default_account_id") ?? ""),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const decimalTarget = parseMonetaryInput(parsed.data.targetAmount);
  if (decimalTarget === null || toCents(decimalTarget) <= 0) {
    return { ok: false, error: "A meta da caixinha deve ser maior que zero." };
  }

  const defaultAccountId = parsed.data.defaultAccountId || null;
  if (defaultAccountId && !uuidSchema.safeParse(defaultAccountId).success) {
    return { ok: false, error: "Conta padrão inválida." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase.from("investment_boxes").insert({
      name: parsed.data.name,
      target_amount: decimalTarget,
      default_annual_rate: parsed.data.defaultAnnualRate.toFixed(2),
      default_account_id: defaultAccountId,
    });

    if (error) {
      return { ok: false, error: `Erro ao criar caixinha: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao criar caixinha.",
    };
  }
}

export async function updateInvestmentBoxAction(
  formData: FormData
): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(formData.get("id"));
  const parsed = investmentBoxFormSchema.safeParse({
    name: formData.get("name"),
    targetAmount: String(formData.get("target_amount") ?? ""),
    defaultAnnualRate: String(
      formData.get("default_annual_rate") ?? "10"
    ).replace(",", "."),
    defaultAccountId: String(formData.get("default_account_id") ?? ""),
  });

  if (!idParsed.success) {
    return { ok: false, error: "ID de caixinha inválido." };
  }
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  const decimalTarget = parseMonetaryInput(parsed.data.targetAmount);
  if (decimalTarget === null || toCents(decimalTarget) <= 0) {
    return { ok: false, error: "A meta da caixinha deve ser maior que zero." };
  }

  const defaultAccountId = parsed.data.defaultAccountId || null;
  if (defaultAccountId && !uuidSchema.safeParse(defaultAccountId).success) {
    return { ok: false, error: "Conta padrão inválida." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("investment_boxes")
      .update({
        name: parsed.data.name,
        target_amount: decimalTarget,
        default_annual_rate: parsed.data.defaultAnnualRate.toFixed(2),
        default_account_id: defaultAccountId,
      })
      .eq("id", idParsed.data);

    if (error) {
      return {
        ok: false,
        error: `Erro ao atualizar caixinha: ${error.message}`,
      };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao atualizar caixinha.",
    };
  }
}

export async function toggleInvestmentBoxActiveAction(
  id: string,
  nextActive: boolean
): Promise<ActionResult> {
  const idParsed = uuidSchema.safeParse(id);
  if (!idParsed.success) {
    return { ok: false, error: "ID de caixinha inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("investment_boxes")
      .update({ is_active: nextActive })
      .eq("id", idParsed.data);

    if (error) {
      return { ok: false, error: `Erro ao atualizar status: ${error.message}` };
    }

    revalidateSettingsViews();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao atualizar status.",
    };
  }
}
