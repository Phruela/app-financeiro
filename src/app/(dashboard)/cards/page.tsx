import {
  CardsManager,
  type AccountOption,
  type CardExpenseItem,
  type CardViewModel,
  type CategoryBadge,
  type InvoiceViewModel,
} from "@/components/cards/cards-manager";
import { getCurrentReferenceMonthBRT, getTodayBRT } from "@/lib/date";
import { createClient } from "@/lib/supabase/server";

export default async function CardsPage() {
  const supabase = await createClient();
  const todayBRT = getTodayBRT();
  const currentMonth = getCurrentReferenceMonthBRT();

  const [cardsRes, accountsRes, invoicesRes, expensesRes, categoriesRes] =
    await Promise.all([
      supabase
        .from("credit_cards")
        .select(
          "id, name, limit_amount, closing_day, due_day, default_account_id"
        )
        .eq("is_active", true)
        .order("name", { ascending: true }),
      supabase
        .from("accounts")
        .select("id, name")
        .eq("is_active", true)
        .order("name", { ascending: true }),
      supabase
        .from("invoices")
        .select(
          "id, card_id, reference_month, closing_date, due_date, status, paid_at"
        )
        .order("reference_month", { ascending: true }),
      supabase
        .from("transactions")
        .select(
          "id, type, amount, description, date, status, category_id, credit_card_id, invoice_id, installment_number, installment_total"
        )
        .eq("status", "confirmed")
        .eq("type", "expense")
        .not("credit_card_id", "is", null)
        .not("invoice_id", "is", null)
        .order("date", { ascending: false }),
      supabase.from("categories").select("id, name, color"),
    ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Cartões e Faturas
        </h1>
        <p className="text-sm text-muted-foreground">
          Acompanhe limites disponíveis (incluindo parcelas futuras), detalhe
          faturas mês a mês e registre pagamentos sem dupla contagem.
        </p>
      </div>

      <CardsManager
        cards={(cardsRes.data ?? []) as CardViewModel[]}
        accounts={(accountsRes.data ?? []) as AccountOption[]}
        invoices={(invoicesRes.data ?? []) as InvoiceViewModel[]}
        expenses={(expensesRes.data ?? []) as CardExpenseItem[]}
        categories={(categoriesRes.data ?? []) as CategoryBadge[]}
        todayBRT={todayBRT}
        currentMonth={currentMonth}
      />
    </div>
  );
}
