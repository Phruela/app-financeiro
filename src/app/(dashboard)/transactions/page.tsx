import {
  TransactionsManager,
  type CategoryOption,
  type SimpleOption,
  type TransactionItem,
} from "@/components/transactions/transactions-manager";
import { getTodayBRT } from "@/lib/date";
import { createClient } from "@/lib/supabase/server";

interface TransactionsPageProps {
  searchParams: Promise<{ edit?: string }>;
}

export default async function TransactionsPage({
  searchParams,
}: TransactionsPageProps) {
  const params = await searchParams;
  const supabase = await createClient();
  const todayBRT = getTodayBRT();

  const [txRes, accountsRes, cardsRes, categoriesRes, boxesRes] =
    await Promise.all([
      supabase
        .from("transactions")
        .select(
          "id, type, amount, description, date, status, category_id, account_id, destination_account_id, credit_card_id, invoice_id, installment_group_id, installment_number, installment_total, investment_box_id"
        )
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("accounts")
        .select("id, name")
        .eq("is_active", true)
        .order("name", { ascending: true }),
      supabase
        .from("credit_cards")
        .select("id, name")
        .eq("is_active", true)
        .order("name", { ascending: true }),
      supabase
        .from("categories")
        .select("id, name, type, color")
        .order("name", { ascending: true }),
      supabase
        .from("investment_boxes")
        .select("id, name")
        .eq("is_active", true)
        .order("name", { ascending: true }),
    ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Extrato</h1>
        <p className="text-sm text-muted-foreground">
          Livro-razão unificado, revisão de pendentes do Telegram, filtros e
          lançamentos manuais.
        </p>
      </div>

      <TransactionsManager
        transactions={(txRes.data ?? []) as TransactionItem[]}
        accounts={(accountsRes.data ?? []) as SimpleOption[]}
        creditCards={(cardsRes.data ?? []) as SimpleOption[]}
        categories={(categoriesRes.data ?? []) as CategoryOption[]}
        investmentBoxes={(boxesRes.data ?? []) as SimpleOption[]}
        todayBRT={todayBRT}
        initialEditId={params.edit ?? null}
      />
    </div>
  );
}
