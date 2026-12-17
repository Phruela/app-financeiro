"use server";

import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getTodayBRT, parseISODate } from "@/lib/date";
import { generateInstallmentSchedule } from "@/lib/finance/installments";
import {
  getEffectiveInvoiceStatus,
  type InvoicePeriod,
} from "@/lib/finance/invoices";
import { centsToDecimalString, toCents } from "@/lib/finance/money";
import { createClient } from "@/lib/supabase/server";

export interface TransactionActionResult {
  ok: boolean;
  error?: string;
}

const uuidSchema = z.string().uuid("Identificador inválido.");
const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (use AAAA-MM-DD).");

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
    throw new Error(
      `Não foi possível criar a fatura ${period.referenceMonth}.`
    );
  }

  return retry.data.id as string;
}

function revalidateFinancePages() {
  revalidatePath("/transactions");
  revalidatePath("/cards");
  revalidatePath("/recurring");
  revalidatePath("/investments");
  revalidatePath("/");
}

const createTransactionSchema = z.object({
  type: z.enum([
    "expense",
    "income",
    "transfer",
    "box_deposit",
    "box_withdrawal",
  ]),
  amount: z.string().trim().min(1, "Informe o valor."),
  description: z.string().trim().min(1, "Informe a descrição.").max(160),
  date: isoDateSchema,
  categoryId: z.string().trim().optional(),
  accountId: z.string().trim().optional(),
  destinationAccountId: z.string().trim().optional(),
  creditCardId: z.string().trim().optional(),
  installments: z.coerce.number().int().min(1).max(48).default(1),
  investmentBoxId: z.string().trim().optional(),
});

export async function createTransactionAction(
  formData: FormData
): Promise<TransactionActionResult> {
  const parsed = createTransactionSchema.safeParse({
    type: formData.get("type"),
    amount: String(formData.get("amount") ?? ""),
    description: String(formData.get("description") ?? ""),
    date: String(formData.get("date") ?? getTodayBRT()),
    categoryId: String(formData.get("category_id") ?? ""),
    accountId: String(formData.get("account_id") ?? ""),
    destinationAccountId: String(formData.get("destination_account_id") ?? ""),
    creditCardId: String(formData.get("credit_card_id") ?? ""),
    installments: formData.get("installments") || 1,
    investmentBoxId: String(formData.get("investment_box_id") ?? ""),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  try {
    parseISODate(parsed.data.date);
  } catch {
    return { ok: false, error: "Data de calendário inválida." };
  }

  const amountCents = parseMonetaryToCents(parsed.data.amount);
  if (amountCents === null || amountCents <= 0) {
    return { ok: false, error: "Informe um valor maior que zero." };
  }

  const categoryId = parsed.data.categoryId || null;
  const accountId = parsed.data.accountId || null;
  const destinationAccountId = parsed.data.destinationAccountId || null;
  const creditCardId = parsed.data.creditCardId || null;
  const investmentBoxId = parsed.data.investmentBoxId || null;

  try {
    const supabase = await requireAuthenticatedClient();

    // Credit card expense (1..N installments)
    if (parsed.data.type === "expense" && creditCardId) {
      if (!uuidSchema.safeParse(creditCardId).success) {
        return { ok: false, error: "Cartão inválido." };
      }

      const cardRes = await supabase
        .from("credit_cards")
        .select("id, closing_day, due_day")
        .eq("id", creditCardId)
        .single();

      if (cardRes.error || !cardRes.data) {
        return { ok: false, error: "Cartão de crédito não encontrado." };
      }

      const schedule = generateInstallmentSchedule({
        totalCents: amountCents,
        installmentCount: parsed.data.installments,
        purchaseDate: parsed.data.date,
        closingDay: cardRes.data.closing_day as number,
        dueDay: cardRes.data.due_day as number,
      });

      const isInstallment = parsed.data.installments > 1;
      const installmentGroupId = isInstallment ? crypto.randomUUID() : null;

      const rows = [];
      for (const item of schedule) {
        const invoiceId = await ensureInvoice(
          supabase,
          creditCardId,
          item.invoice
        );
        rows.push({
          type: "expense",
          amount: centsToDecimalString(item.amountCents),
          description: parsed.data.description,
          date: parsed.data.date,
          status: "confirmed",
          category_id: categoryId,
          account_id: null,
          credit_card_id: creditCardId,
          invoice_id: invoiceId,
          installment_group_id: installmentGroupId,
          installment_number: isInstallment ? item.installmentNumber : null,
          installment_total: isInstallment ? item.installmentTotal : null,
        });
      }

      const { error } = await supabase.from("transactions").insert(rows);
      if (error) {
        return { ok: false, error: `Erro ao criar gasto: ${error.message}` };
      }

      revalidateFinancePages();
      return { ok: true };
    }

    // Account expense
    if (parsed.data.type === "expense") {
      if (!accountId || !uuidSchema.safeParse(accountId).success) {
        return {
          ok: false,
          error: "Selecione uma conta ou um cartão de crédito.",
        };
      }

      const { error } = await supabase.from("transactions").insert({
        type: "expense",
        amount: centsToDecimalString(amountCents),
        description: parsed.data.description,
        date: parsed.data.date,
        status: "confirmed",
        category_id: categoryId,
        account_id: accountId,
      });

      if (error) {
        return { ok: false, error: `Erro ao criar despesa: ${error.message}` };
      }

      revalidateFinancePages();
      return { ok: true };
    }

    // Income
    if (parsed.data.type === "income") {
      if (!accountId || !uuidSchema.safeParse(accountId).success) {
        return { ok: false, error: "Selecione a conta de destino da receita." };
      }

      const { error } = await supabase.from("transactions").insert({
        type: "income",
        amount: centsToDecimalString(amountCents),
        description: parsed.data.description,
        date: parsed.data.date,
        status: "confirmed",
        category_id: categoryId,
        account_id: accountId,
      });

      if (error) {
        return { ok: false, error: `Erro ao criar receita: ${error.message}` };
      }

      revalidateFinancePages();
      return { ok: true };
    }

    // Transfer
    if (parsed.data.type === "transfer") {
      if (
        !accountId ||
        !destinationAccountId ||
        accountId === destinationAccountId
      ) {
        return {
          ok: false,
          error: "Selecione contas de origem e destino diferentes.",
        };
      }

      const { error } = await supabase.from("transactions").insert({
        type: "transfer",
        amount: centsToDecimalString(amountCents),
        description: parsed.data.description,
        date: parsed.data.date,
        status: "confirmed",
        account_id: accountId,
        destination_account_id: destinationAccountId,
      });

      if (error) {
        return {
          ok: false,
          error: `Erro ao criar transferência: ${error.message}`,
        };
      }

      revalidateFinancePages();
      return { ok: true };
    }

    // Box deposit / withdrawal
    if (!investmentBoxId || !uuidSchema.safeParse(investmentBoxId).success) {
      return { ok: false, error: "Selecione a caixinha de investimento." };
    }

    const { error } = await supabase.from("transactions").insert({
      type: parsed.data.type,
      amount: centsToDecimalString(amountCents),
      description: parsed.data.description,
      date: parsed.data.date,
      status: "confirmed",
      account_id: accountId,
      investment_box_id: investmentBoxId,
    });

    if (error) {
      return {
        ok: false,
        error: `Erro ao registrar movimentação da caixinha: ${error.message}`,
      };
    }

    revalidateFinancePages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao salvar transação.",
    };
  }
}

const updateTransactionSchema = z.object({
  id: uuidSchema,
  description: z.string().trim().min(1, "Informe a descrição.").max(160),
  amount: z.string().trim().min(1, "Informe o valor."),
  date: isoDateSchema,
  categoryId: z.string().trim().optional(),
  accountId: z.string().trim().optional(),
  confirmAfterEdit: z.boolean().optional(),
  applyToGroup: z.boolean().optional(),
});

export async function updateTransactionAction(
  formData: FormData
): Promise<TransactionActionResult> {
  const parsed = updateTransactionSchema.safeParse({
    id: formData.get("id"),
    description: String(formData.get("description") ?? ""),
    amount: String(formData.get("amount") ?? ""),
    date: String(formData.get("date") ?? ""),
    categoryId: String(formData.get("category_id") ?? ""),
    accountId: String(formData.get("account_id") ?? ""),
    confirmAfterEdit: formData.get("confirm_after_edit") === "true",
    applyToGroup: formData.get("apply_to_group") === "true",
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
    const existingRes = await supabase
      .from("transactions")
      .select(
        "id, type, status, credit_card_id, account_id, installment_group_id"
      )
      .eq("id", parsed.data.id)
      .single();

    if (existingRes.error || !existingRes.data) {
      return { ok: false, error: "Transação não encontrada." };
    }

    const existing = existingRes.data as {
      id: string;
      type: string;
      status: "pending" | "confirmed";
      credit_card_id: string | null;
      account_id: string | null;
      installment_group_id: string | null;
    };

    const categoryId = parsed.data.categoryId || null;
    const updatePayload: Record<string, unknown> = {
      description: parsed.data.description,
      amount: centsToDecimalString(amountCents),
      date: parsed.data.date,
    };

    if (existing.type === "expense" || existing.type === "income") {
      updatePayload.category_id = categoryId;
    }

    if (
      !existing.credit_card_id &&
      parsed.data.accountId &&
      existing.type !== "transfer"
    ) {
      if (uuidSchema.safeParse(parsed.data.accountId).success) {
        updatePayload.account_id = parsed.data.accountId;
      }
    }

    if (parsed.data.confirmAfterEdit && existing.status === "pending") {
      updatePayload.status = "confirmed";
    }

    const { error } = await supabase
      .from("transactions")
      .update(updatePayload)
      .eq("id", existing.id);

    if (error) {
      return { ok: false, error: `Erro ao atualizar: ${error.message}` };
    }

    if (existing.installment_group_id) {
      if (parsed.data.applyToGroup) {
        await supabase
          .from("transactions")
          .update({
            description: parsed.data.description,
            category_id: categoryId,
          })
          .eq("installment_group_id", existing.installment_group_id);
      }

      if (parsed.data.confirmAfterEdit && existing.status === "pending") {
        await supabase
          .from("transactions")
          .update({ status: "confirmed" })
          .eq("installment_group_id", existing.installment_group_id);
      }
    }

    revalidateFinancePages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error ? err.message : "Erro ao atualizar transação.",
    };
  }
}

export async function confirmTransactionAction(
  id: string
): Promise<TransactionActionResult> {
  const idParsed = uuidSchema.safeParse(id);
  if (!idParsed.success) {
    return { ok: false, error: "ID de transação inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const txRes = await supabase
      .from("transactions")
      .select("id, installment_group_id")
      .eq("id", idParsed.data)
      .single();

    if (txRes.error || !txRes.data) {
      return { ok: false, error: "Transação não encontrada." };
    }

    const groupId = txRes.data.installment_group_id as string | null;
    const query = groupId
      ? supabase
          .from("transactions")
          .update({ status: "confirmed" })
          .eq("installment_group_id", groupId)
      : supabase
          .from("transactions")
          .update({ status: "confirmed" })
          .eq("id", idParsed.data);

    const { error } = await query;
    if (error) {
      return { ok: false, error: `Erro ao confirmar: ${error.message}` };
    }

    revalidateFinancePages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao confirmar.",
    };
  }
}

export async function deleteTransactionAction(
  id: string,
  deleteGroup = false
): Promise<TransactionActionResult> {
  const idParsed = uuidSchema.safeParse(id);
  if (!idParsed.success) {
    return { ok: false, error: "ID de transação inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();
    const txRes = await supabase
      .from("transactions")
      .select("id, type, status, invoice_id, installment_group_id")
      .eq("id", idParsed.data)
      .single();

    if (txRes.error || !txRes.data) {
      return { ok: false, error: "Transação não encontrada." };
    }

    const tx = txRes.data as {
      id: string;
      type: string;
      status: "pending" | "confirmed";
      invoice_id: string | null;
      installment_group_id: string | null;
    };

    const shouldDeleteGroup =
      Boolean(tx.installment_group_id) &&
      (deleteGroup || tx.status === "pending");

    const deleteQuery = shouldDeleteGroup
      ? supabase
          .from("transactions")
          .delete()
          .eq("installment_group_id", tx.installment_group_id!)
      : supabase.from("transactions").delete().eq("id", tx.id);

    const { error } = await deleteQuery;
    if (error) {
      return { ok: false, error: `Erro ao excluir: ${error.message}` };
    }

    // If deleting an invoice_payment, reopen the invoice status cleanly
    if (tx.type === "invoice_payment" && tx.invoice_id) {
      const invRes = await supabase
        .from("invoices")
        .select("id, closing_date")
        .eq("id", tx.invoice_id)
        .maybeSingle();

      if (invRes.data?.closing_date) {
        const nextStatus = getEffectiveInvoiceStatus(
          {
            status: "open",
            closing_date: invRes.data.closing_date as string,
          },
          getTodayBRT()
        );
        await supabase
          .from("invoices")
          .update({ status: nextStatus, paid_at: null })
          .eq("id", tx.invoice_id);
      }
    }

    revalidateFinancePages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao excluir transação.",
    };
  }
}
