"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getTodayBRT, parseISODate } from "@/lib/date";
import {
  calculateCheckpointMetrics,
  type BoxTransaction,
} from "@/lib/finance/checkpoints";
import { centsToDecimalString, toCents } from "@/lib/finance/money";
import { createClient } from "@/lib/supabase/server";

export interface InvestmentActionResult {
  ok: boolean;
  error?: string;
}

const uuidSchema = z.string().uuid("Identificador inválido.");
const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.");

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

function revalidateInvestmentPages() {
  revalidatePath("/investments");
  revalidatePath("/transactions");
  revalidatePath("/");
}

const boxFlowSchema = z.object({
  boxId: uuidSchema,
  type: z.enum(["box_deposit", "box_withdrawal"]),
  amount: z.string().trim().min(1, "Informe o valor."),
  date: isoDateSchema,
  accountId: z.string().trim().optional(),
  description: z.string().trim().max(160).optional(),
});

export async function createBoxFlowAction(
  formData: FormData
): Promise<InvestmentActionResult> {
  const parsed = boxFlowSchema.safeParse({
    boxId: formData.get("box_id"),
    type: formData.get("type"),
    amount: String(formData.get("amount") ?? ""),
    date: String(formData.get("date") ?? getTodayBRT()),
    accountId: String(formData.get("account_id") ?? ""),
    description: String(formData.get("description") ?? ""),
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
    const boxRes = await supabase
      .from("investment_boxes")
      .select("id, name, default_account_id")
      .eq("id", parsed.data.boxId)
      .single();

    if (boxRes.error || !boxRes.data) {
      return { ok: false, error: "Caixinha não encontrada." };
    }

    const explicitAccountId = parsed.data.accountId || null;
    if (explicitAccountId && !uuidSchema.safeParse(explicitAccountId).success) {
      return { ok: false, error: "Conta selecionada inválida." };
    }

    const resolvedAccountId =
      explicitAccountId ??
      (boxRes.data.default_account_id as string | null) ??
      null;

    const defaultDesc =
      parsed.data.type === "box_deposit"
        ? `Aporte em ${boxRes.data.name as string}`
        : `Resgate de ${boxRes.data.name as string}`;

    const { error } = await supabase.from("transactions").insert({
      type: parsed.data.type,
      amount: centsToDecimalString(amountCents),
      description: parsed.data.description || defaultDesc,
      date: parsed.data.date,
      status: "confirmed",
      account_id: resolvedAccountId,
      investment_box_id: parsed.data.boxId,
    });

    if (error) {
      return {
        ok: false,
        error: `Erro ao registrar movimentação: ${error.message}`,
      };
    }

    revalidateInvestmentPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Erro ao registrar movimentação.",
    };
  }
}

const checkpointSchema = z.object({
  boxId: uuidSchema,
  reportedBalance: z.string().trim().min(1, "Informe o saldo atual."),
  referenceDate: isoDateSchema,
});

export async function createCheckpointAction(
  formData: FormData
): Promise<InvestmentActionResult> {
  const parsed = checkpointSchema.safeParse({
    boxId: formData.get("box_id"),
    reportedBalance: String(formData.get("reported_balance") ?? ""),
    referenceDate: String(formData.get("reference_date") ?? getTodayBRT()),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  try {
    parseISODate(parsed.data.referenceDate);
  } catch {
    return { ok: false, error: "Data de referência inválida." };
  }

  const reportedBalanceCents = parseMonetaryToCents(parsed.data.reportedBalance);
  if (reportedBalanceCents === null || reportedBalanceCents < 0) {
    return {
      ok: false,
      error: "Informe um saldo válido (maior ou igual a zero).",
    };
  }

  try {
    const supabase = await requireAuthenticatedClient();

    const prevRes = await supabase
      .from("investment_checkpoints")
      .select("reference_date, reported_balance")
      .eq("box_id", parsed.data.boxId)
      .eq("status", "confirmed")
      .lt("reference_date", parsed.data.referenceDate)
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
        .eq("investment_box_id", parsed.data.boxId)
        .eq("status", "confirmed")
        .in("type", ["box_deposit", "box_withdrawal"])
        .gt("date", prevCheckpoint.reference_date)
        .lte("date", parsed.data.referenceDate);
      boxTransactions = (txRes.data ?? []) as BoxTransaction[];
    }

    const metrics = calculateCheckpointMetrics({
      reportedBalanceCents,
      referenceDate: parsed.data.referenceDate,
      previousCheckpoint: prevCheckpoint,
      transactions: boxTransactions,
    });

    const { error } = await supabase.from("investment_checkpoints").insert({
      box_id: parsed.data.boxId,
      reference_date: parsed.data.referenceDate,
      reported_balance: centsToDecimalString(reportedBalanceCents),
      net_contributions: centsToDecimalString(metrics.netContributionsCents),
      yield_amount: centsToDecimalString(metrics.yieldAmountCents),
      yield_rate: metrics.yieldRate.toFixed(6),
      status: "confirmed",
    });

    if (error) {
      if (error.code === "23505") {
        return {
          ok: false,
          error:
            "Já existe um checkpoint registrado para esta caixinha nesta data.",
        };
      }
      return {
        ok: false,
        error: `Erro ao salvar checkpoint: ${error.message}`,
      };
    }

    revalidateInvestmentPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao salvar checkpoint.",
    };
  }
}

export async function confirmCheckpointAction(
  id: string
): Promise<InvestmentActionResult> {
  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) {
    return { ok: false, error: "ID de checkpoint inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("investment_checkpoints")
      .update({ status: "confirmed" })
      .eq("id", parsed.data);

    if (error) {
      return {
        ok: false,
        error: `Erro ao confirmar checkpoint: ${error.message}`,
      };
    }

    revalidateInvestmentPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Erro ao confirmar checkpoint.",
    };
  }
}

export async function deleteCheckpointAction(
  id: string
): Promise<InvestmentActionResult> {
  const parsed = uuidSchema.safeParse(id);
  if (!parsed.success) {
    return { ok: false, error: "ID de checkpoint inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const { error } = await supabase
      .from("investment_checkpoints")
      .delete()
      .eq("id", parsed.data);

    if (error) {
      return {
        ok: false,
        error: `Erro ao excluir checkpoint: ${error.message}`,
      };
    }

    revalidateInvestmentPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao excluir checkpoint.",
    };
  }
}
