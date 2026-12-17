import {
  RecurringManager,
  type CategoryOption,
  type RecurringRuleItem,
  type SimpleOption,
} from "@/components/recurring/recurring-manager";
import {
  formatISODate,
  getCurrentReferenceMonthBRT,
  getTodayBRT,
  parseReferenceMonth,
} from "@/lib/date";
import { createClient } from "@/lib/supabase/server";

export default async function RecurringPage() {
  const supabase = await createClient();
  const todayBRT = getTodayBRT();
  const currentMonth = getCurrentReferenceMonthBRT();
  const { year, month } = parseReferenceMonth(currentMonth);
  const monthStart = formatISODate(year, month, 1);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = formatISODate(year, month, lastDay);

  const [rulesRes, launchedRes, accountsRes, cardsRes, categoriesRes] =
    await Promise.all([
      supabase
        .from("recurring_rules")
        .select(
          "id, type, description, amount, is_estimated, day_of_month, category_id, account_id, credit_card_id, is_active"
        )
        .order("is_active", { ascending: false })
        .order("day_of_month", { ascending: true }),
      supabase
        .from("transactions")
        .select("recurring_rule_id")
        .eq("status", "confirmed")
        .not("recurring_rule_id", "is", null)
        .gte("date", monthStart)
        .lte("date", monthEnd),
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
    ]);

  const launchedRuleIdsThisMonth = Array.from(
    new Set(
      (launchedRes.data ?? [])
        .map((row) => row.recurring_rule_id as string | null)
        .filter((id): id is string => Boolean(id))
    )
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Contas Fixas e Receitas Recorrentes
        </h1>
        <p className="text-sm text-muted-foreground">
          Cadastre despesas fixas, assinaturas e receitas mensais para alimentar
          os lembretes do bot e a previsão de fluxo futuro.
        </p>
      </div>

      <RecurringManager
        rules={(rulesRes.data ?? []) as RecurringRuleItem[]}
        launchedRuleIdsThisMonth={launchedRuleIdsThisMonth}
        accounts={(accountsRes.data ?? []) as SimpleOption[]}
        creditCards={(cardsRes.data ?? []) as SimpleOption[]}
        categories={(categoriesRes.data ?? []) as CategoryOption[]}
        currentMonth={currentMonth}
        todayBRT={todayBRT}
      />
    </div>
  );
}
