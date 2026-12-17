"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getTodayBRT, parseISODate } from "@/lib/date";
import { type LedgerTransaction } from "@/lib/finance/balances";
import {
  calculateInvoiceTotalCents,
  getEffectiveInvoiceStatus,
} from "@/lib/finance/invoices";
import { centsToDecimalString } from "@/lib/finance/money";
import { createClient } from "@/lib/supabase/server";

export interface CardActionResult {
  ok: boolean;
  error?: string;
}

const uuidSchema = z.string().uuid("Identificador inválido.");

const payInvoiceSchema = z.object({
  invoiceId: uuidSchema,
  accountId: uuidSchema,
  paymentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data de pagamento inválida."),
});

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

function revalidateCardPages() {
  revalidatePath("/cards");
  revalidatePath("/transactions");
  revalidatePath("/");
}

/**
 * Pays a credit card invoice cleanly:
 * - Creates a single confirmed `invoice_payment` transaction linked to `account_id` and `invoice_id`
 *   (deducts from account balance, NEVER enters monthly expense charts -> zero double counting).
 * - Updates `invoices.status = 'paid'` and `paid_at = now()`.
 */
export async function payInvoiceAction(
  formData: FormData
): Promise<CardActionResult> {
  const parsed = payInvoiceSchema.safeParse({
    invoiceId: formData.get("invoice_id"),
    accountId: formData.get("account_id"),
    paymentDate: String(formData.get("payment_date") ?? getTodayBRT()),
  });

  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message };
  }

  try {
    parseISODate(parsed.data.paymentDate);
  } catch {
    return { ok: false, error: "Data de pagamento inválida." };
  }

  try {
    const supabase = await requireAuthenticatedClient();

    const invoiceRes = await supabase
      .from("invoices")
      .select("id, card_id, reference_month, status")
      .eq("id", parsed.data.invoiceId)
      .single();

    if (invoiceRes.error || !invoiceRes.data) {
      return { ok: false, error: "Fatura não encontrada." };
    }

    if (invoiceRes.data.status === "paid") {
      return { ok: false, error: "Esta fatura já foi marcada como paga." };
    }

    const [cardRes, txRes] = await Promise.all([
      supabase
        .from("credit_cards")
        .select("name")
        .eq("id", invoiceRes.data.card_id as string)
        .single(),
      supabase
        .from("transactions")
        .select("type, amount, status, invoice_id")
        .eq("invoice_id", parsed.data.invoiceId)
        .eq("status", "confirmed"),
    ]);

    const invoiceTransactions = (txRes.data ?? []) as LedgerTransaction[];
    const totalCents = calculateInvoiceTotalCents(
      parsed.data.invoiceId,
      invoiceTransactions
    );

    if (totalCents <= 0) {
      return {
        ok: false,
        error: "Não há despesas confirmadas nesta fatura para pagar.",
      };
    }

    const cardName = (cardRes.data?.name as string | undefined) ?? "Cartão";
    const refMonth = invoiceRes.data.reference_month as string;

    const insertRes = await supabase.from("transactions").insert({
      type: "invoice_payment",
      amount: centsToDecimalString(totalCents),
      description: `Pagamento fatura ${cardName} (${refMonth})`,
      date: parsed.data.paymentDate,
      status: "confirmed",
      account_id: parsed.data.accountId,
      invoice_id: parsed.data.invoiceId,
    });

    if (insertRes.error) {
      if (insertRes.error.code === "23505") {
        return {
          ok: false,
          error: "Já existe um pagamento confirmado para esta fatura.",
        };
      }
      return {
        ok: false,
        error: `Erro ao registrar pagamento: ${insertRes.error.message}`,
      };
    }

    const updateRes = await supabase
      .from("invoices")
      .update({
        status: "paid",
        paid_at: new Date().toISOString(),
      })
      .eq("id", parsed.data.invoiceId);

    if (updateRes.error) {
      return {
        ok: false,
        error: `Pagamento lançado, mas erro ao atualizar fatura: ${updateRes.error.message}`,
      };
    }

    revalidateCardPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao pagar fatura.",
    };
  }
}

export async function reopenInvoicePaymentAction(
  invoiceId: string
): Promise<CardActionResult> {
  const parsed = uuidSchema.safeParse(invoiceId);
  if (!parsed.success) {
    return { ok: false, error: "ID de fatura inválido." };
  }

  try {
    const supabase = await requireAuthenticatedClient();

    const invoiceRes = await supabase
      .from("invoices")
      .select("id, closing_date")
      .eq("id", parsed.data)
      .single();

    if (invoiceRes.error || !invoiceRes.data) {
      return { ok: false, error: "Fatura não encontrada." };
    }

    const deleteRes = await supabase
      .from("transactions")
      .delete()
      .eq("invoice_id", parsed.data)
      .eq("type", "invoice_payment");

    if (deleteRes.error) {
      return {
        ok: false,
        error: `Erro ao estornar pagamento: ${deleteRes.error.message}`,
      };
    }

    const nextStatus = getEffectiveInvoiceStatus(
      {
        status: "open",
        closing_date: invoiceRes.data.closing_date as string,
      },
      getTodayBRT()
    );

    const updateRes = await supabase
      .from("invoices")
      .update({ status: nextStatus, paid_at: null })
      .eq("id", parsed.data);

    if (updateRes.error) {
      return {
        ok: false,
        error: `Erro ao reabrir fatura: ${updateRes.error.message}`,
      };
    }

    revalidateCardPages();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erro ao reabrir fatura.",
    };
  }
}
