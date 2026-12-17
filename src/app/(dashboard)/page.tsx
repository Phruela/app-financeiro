import Link from "next/link";
import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  CreditCard,
  PiggyBank,
  Wallet,
} from "lucide-react";
import {
  CashflowHistoryChart,
  type MonthlyHistoryDatum,
} from "@/components/charts/cashflow-history-chart";
import {
  CategoryDonutChart,
  type CategoryExpenseDatum,
} from "@/components/charts/category-donut-chart";
import {
  FutureProjectionChart,
  type ProjectionChartDatum,
} from "@/components/charts/future-projection-chart";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  addMonthsToReferenceMonth,
  getCurrentReferenceMonthBRT,
  parseReferenceMonth,
} from "@/lib/date";
import {
  calculateAccountBalanceCents,
  calculateCashflowSummaryCents,
  calculateCreditCardLimitSummary,
  type AccountRecord,
  type CreditCardRecord,
  type InvoiceStatus,
  type LedgerTransaction,
} from "@/lib/finance/balances";
import {
  calculateCurrentBoxValueCents,
  type BoxTransaction,
  type CheckpointRecord,
} from "@/lib/finance/checkpoints";
import { formatBRL, sumCents, toCents } from "@/lib/finance/money";
import {
  projectFutureCashflow,
  type ProjectionInvoiceRecord,
  type RecurringRuleRecord,
} from "@/lib/finance/projections";
import { createClient } from "@/lib/supabase/server";

const MONTH_ABBR_PT = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

function formatMonthLabel(referenceMonth: string): string {
  const { year, month } = parseReferenceMonth(referenceMonth);
  return `${MONTH_ABBR_PT[month - 1]}/${String(year).slice(-2)}`;
}

export default async function DashboardHomePage() {
  const supabase = await createClient();
  const currentMonth = getCurrentReferenceMonthBRT();

  const [
    accountsRes,
    cardsRes,
    invoicesRes,
    categoriesRes,
    rulesRes,
    boxesRes,
    checkpointsRes,
    confirmedTxRes,
    pendingCountRes,
  ] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, type, initial_balance")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("credit_cards")
      .select("id, name, limit_amount")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase.from("invoices").select("id, card_id, due_date, status"),
    supabase.from("categories").select("id, name, color"),
    supabase
      .from("recurring_rules")
      .select("id, type, description, amount, is_active")
      .eq("is_active", true),
    supabase
      .from("investment_boxes")
      .select("id, name")
      .eq("is_active", true),
    supabase
      .from("investment_checkpoints")
      .select("box_id, reference_date, reported_balance, yield_rate, status")
      .eq("status", "confirmed"),
    supabase
      .from("transactions")
      .select(
        "type, amount, date, status, category_id, account_id, destination_account_id, credit_card_id, invoice_id, recurring_rule_id, investment_box_id"
      )
      .eq("status", "confirmed"),
    supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
  ]);

  const accounts = (accountsRes.data ?? []) as Array<
    AccountRecord & { name: string; type: "checking" | "cash" }
  >;
  const cards = (cardsRes.data ?? []) as Array<
    CreditCardRecord & { name: string }
  >;
  const invoices = (invoicesRes.data ?? []) as Array<
    ProjectionInvoiceRecord & { card_id: string; status: InvoiceStatus }
  >;
  const categories = (categoriesRes.data ?? []) as Array<{
    id: string;
    name: string;
    color: string;
  }>;
  const recurringRules = (rulesRes.data ?? []) as RecurringRuleRecord[];
  const boxes = (boxesRes.data ?? []) as Array<{ id: string; name: string }>;
  const checkpoints = (checkpointsRes.data ?? []) as Array<
    CheckpointRecord & { box_id: string }
  >;
  const confirmedTransactions = (confirmedTxRes.data ?? []) as Array<
    LedgerTransaction & { date: string; category_id: string | null }
  >;
  const pendingCount = pendingCountRes.count ?? 0;

  // 1. Account balances
  const accountBalances = accounts.map((acc) => ({
    id: acc.id,
    name: acc.name,
    type: acc.type,
    balanceCents: calculateAccountBalanceCents(acc, confirmedTransactions),
  }));
  const totalAccountsCents = sumCents(
    accountBalances.map((item) => item.balanceCents)
  );

  // 2. Credit card limits (open/future debt)
  const cardSummaries = cards.map((card) => ({
    id: card.id,
    name: card.name,
    ...calculateCreditCardLimitSummary(card, invoices, confirmedTransactions),
  }));
  const totalCardsUsedCents = sumCents(cardSummaries.map((c) => c.usedCents));
  const totalCardsAvailableCents = sumCents(
    cardSummaries.map((c) => c.availableCents)
  );

  // 3. Investment boxes consolidated value
  const boxTransactions = confirmedTransactions.filter(
    (tx): tx is typeof tx & {
      type: "box_deposit" | "box_withdrawal";
      investment_box_id: string;
    } =>
      (tx.type === "box_deposit" || tx.type === "box_withdrawal") &&
      Boolean(tx.investment_box_id)
  );
  const totalBoxesCents = sumCents(
    boxes.map((box) =>
      calculateCurrentBoxValueCents(
        checkpoints.filter((cp) => cp.box_id === box.id),
        boxTransactions.filter(
          (tx) => tx.investment_box_id === box.id
        ) as BoxTransaction[]
      )
    )
  );

  // 4. Current month cashflow (zero double counting)
  const currentMonthTransactions = confirmedTransactions.filter((tx) =>
    tx.date.startsWith(currentMonth)
  );
  const currentMonthCashflow = calculateCashflowSummaryCents(
    currentMonthTransactions
  );

  // 5. Current month expenses by category
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const expenseByCategoryMap = new Map<string, number>();
  for (const tx of currentMonthTransactions) {
    if (tx.type !== "expense") continue;
    const key = tx.category_id ?? "uncategorized";
    expenseByCategoryMap.set(
      key,
      (expenseByCategoryMap.get(key) ?? 0) + toCents(tx.amount)
    );
  }

  const categoryChartData: CategoryExpenseDatum[] = Array.from(
    expenseByCategoryMap.entries()
  )
    .map(([categoryId, amountCents]) => {
      const cat = categoryById.get(categoryId);
      return {
        categoryId,
        name: cat?.name ?? "Sem categoria",
        color: cat?.color ?? "#94a3b8",
        amountCents,
        percentage:
          currentMonthCashflow.expenseCents > 0
            ? (amountCents / currentMonthCashflow.expenseCents) * 100
            : 0,
      };
    })
    .sort((a, b) => b.amountCents - a.amountCents);

  // 6. Historical 6-month cashflow (income vs expense)
  const historyMonths: MonthlyHistoryDatum[] = [];
  for (let offset = -5; offset <= 0; offset++) {
    const refMonth = addMonthsToReferenceMonth(currentMonth, offset);
    const monthTxs = confirmedTransactions.filter((tx) =>
      tx.date.startsWith(refMonth)
    );
    const summary = calculateCashflowSummaryCents(monthTxs);
    historyMonths.push({
      referenceMonth: refMonth,
      label: formatMonthLabel(refMonth),
      ...summary,
    });
  }

  // 7. Forward 6-month projection (displayed with 3/6 month toggle, zero double counting)
  const nextMonth = addMonthsToReferenceMonth(currentMonth, 1);
  const futureProjectionRaw = projectFutureCashflow({
    startMonth: nextMonth,
    months: 6,
    invoices,
    transactions: confirmedTransactions,
    recurringRules,
  });
  const futureProjectionData: ProjectionChartDatum[] = futureProjectionRaw.map(
    (row) => ({
      ...row,
      label: formatMonthLabel(row.referenceMonth),
    })
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Visão Geral</h1>
          <p className="text-sm text-muted-foreground">
            Resumo financeiro de {formatMonthLabel(currentMonth)} e previsão de
            comprometimento futuro.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/transactions">Ver Extrato</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/cards">Ver Faturas</Link>
          </Button>
        </div>
      </div>

      {/* Pending drafts callout */}
      {pendingCount > 0 ? (
        <Card className="border-amber-200 bg-amber-50/70">
          <CardHeader className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-900">
                <Clock className="h-4 w-4" />
                <CardTitle className="text-sm">
                  {pendingCount} lançamento(s) pendente(s) de confirmação no
                  extrato
                </CardTitle>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/transactions">Revisar agora</Link>
              </Button>
            </div>
          </CardHeader>
        </Card>
      ) : null}

      {/* Top KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs font-medium">
              Saldo em Contas
            </CardDescription>
            <Wallet className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              {formatBRL(totalAccountsCents)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {accounts.length} conta(s) ativa(s)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs font-medium">
              Receitas ({formatMonthLabel(currentMonth)})
            </CardDescription>
            <ArrowUpRight className="h-4 w-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-emerald-700">
              {formatBRL(currentMonthCashflow.incomeCents)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Saldo do mês: {formatBRL(currentMonthCashflow.netCents)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs font-medium">
              Despesas ({formatMonthLabel(currentMonth)})
            </CardDescription>
            <ArrowDownRight className="h-4 w-4 text-rose-600" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold text-rose-700">
              {formatBRL(currentMonthCashflow.expenseCents)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Inclui compras no cartão (sem dupla contagem)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs font-medium">
              Patrimônio em Caixinhas
            </CardDescription>
            <PiggyBank className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">{formatBRL(totalBoxesCents)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {boxes.length} objetivo(s) ativo(s)
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Accounts & Credit Cards snapshot */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Saldos por Conta</CardTitle>
            <CardDescription>
              Considerando apenas lançamentos confirmados.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {accountBalances.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma conta ativa.{" "}
                <Link href="/settings" className="underline">
                  Cadastrar em Configurações
                </Link>
                .
              </p>
            ) : (
              accountBalances.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between rounded-md border px-3 py-2 text-sm"
                >
                  <span className="font-medium">{acc.name}</span>
                  <span className="font-semibold">
                    {formatBRL(acc.balanceCents)}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <CreditCard className="h-4 w-4" />
                  Cartões de Crédito
                </CardTitle>
                <CardDescription>
                  Comprometido: {formatBRL(totalCardsUsedCents)} • Disponível:{" "}
                  {formatBRL(totalCardsAvailableCents)}
                </CardDescription>
              </div>
              <Button asChild variant="ghost" size="sm">
                <Link href="/cards">Detalhes</Link>
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {cardSummaries.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhum cartão ativo cadastrado.
              </p>
            ) : (
              cardSummaries.map((card) => (
                <div
                  key={card.id}
                  className="flex items-center justify-between rounded-md border px-3 py-2 text-sm"
                >
                  <span className="font-medium">{card.name}</span>
                  <div className="text-right">
                    <span className="font-semibold">
                      {formatBRL(card.availableCents)}
                    </span>
                    <span className="ml-1.5 text-xs text-muted-foreground">
                      disponível
                    </span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Charts row: Expenses by Category + 6-Month Cashflow History */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Gastos por Categoria ({formatMonthLabel(currentMonth)})
            </CardTitle>
            <CardDescription>
              Distribuição das despesas confirmadas no mês atual.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CategoryDonutChart
              data={categoryChartData}
              totalExpenseCents={currentMonthCashflow.expenseCents}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Fluxo de Caixa (Últimos 6 Meses)
            </CardTitle>
            <CardDescription>
              Comparativo mensal de receitas vs. despesas confirmadas.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CashflowHistoryChart data={historyMonths} />
          </CardContent>
        </Card>
      </div>

      {/* Forward 3-6 Month Commitment & Net Projection */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Previsão de Comprometimento e Fluxo Futuro (3 a 6 Meses)
          </CardTitle>
          <CardDescription>
            Parcelas futuras já lançadas no cartão + despesas e receitas
            recorrentes ativas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FutureProjectionChart data={futureProjectionData} />
        </CardContent>
      </Card>
    </div>
  );
}
