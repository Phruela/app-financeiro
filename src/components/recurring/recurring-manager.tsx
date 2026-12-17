"use client";

import { useMemo, useState, useTransition } from "react";
import {
  CheckCircle2,
  Pencil,
  Play,
  Power,
} from "lucide-react";
import {
  createRecurringRuleAction,
  launchRecurringRuleForMonthAction,
  toggleRecurringRuleActiveAction,
  updateRecurringRuleAction,
  type RecurringActionResult,
} from "@/actions/recurring";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBRL, formatBRLFromAmount, sumCents, toCents } from "@/lib/finance/money";
import { cn } from "@/lib/utils";

export interface RecurringRuleItem {
  id: string;
  type: "expense" | "income";
  description: string;
  amount: string | number;
  is_estimated: boolean;
  day_of_month: number;
  category_id: string | null;
  account_id: string | null;
  credit_card_id: string | null;
  is_active: boolean;
}

export interface SimpleOption {
  id: string;
  name: string;
}

export interface CategoryOption {
  id: string;
  name: string;
  type: "expense" | "income";
  color: string;
}

interface RecurringManagerProps {
  rules: RecurringRuleItem[];
  launchedRuleIdsThisMonth: string[];
  accounts: SimpleOption[];
  creditCards: SimpleOption[];
  categories: CategoryOption[];
  currentMonth: string;
  todayBRT: string;
}

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export function RecurringManager({
  rules,
  launchedRuleIdsThisMonth,
  accounts,
  creditCards,
  categories,
  currentMonth,
  todayBRT,
}: RecurringManagerProps) {
  const [editingRule, setEditingRule] = useState<RecurringRuleItem | null>(
    null
  );
  const [formType, setFormType] = useState<"expense" | "income">("expense");
  const [launchingRuleId, setLaunchingRuleId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const launchedSet = useMemo(
    () => new Set(launchedRuleIdsThisMonth),
    [launchedRuleIdsThisMonth]
  );
  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );
  const cardById = useMemo(
    () => new Map(creditCards.map((c) => [c.id, c.name])),
    [creditCards]
  );
  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const activeExpenses = rules.filter(
    (r) => r.is_active && r.type === "expense"
  );
  const activeIncomes = rules.filter((r) => r.is_active && r.type === "income");
  const totalFixedExpenseCents = sumCents(
    activeExpenses.map((r) => toCents(r.amount))
  );
  const totalFixedIncomeCents = sumCents(
    activeIncomes.map((r) => toCents(r.amount))
  );
  const activeCount = activeExpenses.length + activeIncomes.length;
  const launchedActiveCount = [...activeExpenses, ...activeIncomes].filter(
    (r) => launchedSet.has(r.id)
  ).length;

  function runAction(
    fn: () => Promise<RecurringActionResult>,
    successMessage: string,
    onSuccess?: () => void
  ) {
    setFeedback(null);
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        setFeedback({ type: "success", message: successMessage });
        onSuccess?.();
      } else {
        setFeedback({
          type: "error",
          message: result.error ?? "Erro ao processar ação.",
        });
      }
    });
  }

  function paymentTargetDefault(rule: RecurringRuleItem | null): string {
    if (!rule) return "";
    if (rule.account_id) return `account:${rule.account_id}`;
    if (rule.credit_card_id) return `card:${rule.credit_card_id}`;
    return "";
  }

  function startEditing(rule: RecurringRuleItem) {
    setEditingRule(rule);
    setFormType(rule.type);
    setLaunchingRuleId(null);
    setFeedback(null);
  }

  const effectiveType = editingRule ? formType : formType;

  function renderRuleRow(rule: RecurringRuleItem) {
    const isLaunched = launchedSet.has(rule.id);
    const category = rule.category_id ? categoryById.get(rule.category_id) : null;
    const targetLabel = rule.credit_card_id
      ? `Cartão ${cardById.get(rule.credit_card_id) ?? "—"}`
      : rule.account_id
        ? accountById.get(rule.account_id) ?? "—"
        : "Sem conta/cartão vinculado";
    const isExpandingLaunch = launchingRuleId === rule.id;

    return (
      <div
        key={rule.id}
        className={cn(
          "space-y-3 rounded-lg border p-3",
          !rule.is_active && "opacity-60"
        )}
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              {category ? (
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: category.color }}
                />
              ) : null}
              <p className="truncate text-sm font-medium">
                {rule.description}
                {!rule.is_active ? (
                  <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                    (inativa)
                  </span>
                ) : null}
              </p>
              {rule.is_estimated ? (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                  Valor estimado
                </span>
              ) : null}
              {rule.is_active && isLaunched ? (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800">
                  <CheckCircle2 className="h-3 w-3" />
                  Lançada em {currentMonth}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              Dia {rule.day_of_month} • {targetLabel}
              {category ? ` • ${category.name}` : ""}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <span
              className={cn(
                "text-sm font-semibold",
                rule.type === "income" ? "text-emerald-700" : "text-foreground"
              )}
            >
              {rule.type === "income" ? "+" : ""}
              {formatBRLFromAmount(rule.amount)}
            </span>

            <div className="flex items-center gap-1">
              {rule.is_active && !isLaunched ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={() =>
                    setLaunchingRuleId(isExpandingLaunch ? null : rule.id)
                  }
                >
                  <Play className="h-3.5 w-3.5" />
                  Lançar
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Editar ${rule.description}`}
                disabled={isPending}
                onClick={() => startEditing(rule)}
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={
                  rule.is_active
                    ? `Desativar ${rule.description}`
                    : `Reativar ${rule.description}`
                }
                disabled={isPending}
                onClick={() =>
                  runAction(
                    () =>
                      toggleRecurringRuleActiveAction(rule.id, !rule.is_active),
                    rule.is_active
                      ? "Recorrência desativada."
                      : "Recorrência reativada."
                  )
                }
              >
                <Power className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>

        {/* Inline quick launch form for current month */}
        {isExpandingLaunch ? (
          <form
            action={(formData) => {
              formData.set("rule_id", rule.id);
              runAction(
                () => launchRecurringRuleForMonthAction(formData),
                `Lançamento de "${rule.description}" confirmado em ${currentMonth}.`,
                () => setLaunchingRuleId(null)
              );
            }}
            className="grid items-end gap-3 border-t pt-3 sm:grid-cols-4"
          >
            <div className="space-y-1">
              <Label htmlFor={`launch-val-${rule.id}`} className="text-xs">
                Valor real (R$)
              </Label>
              <Input
                id={`launch-val-${rule.id}`}
                name="amount"
                defaultValue={String(rule.amount)}
                required
                disabled={isPending}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor={`launch-date-${rule.id}`} className="text-xs">
                Data
              </Label>
              <Input
                id={`launch-date-${rule.id}`}
                name="date"
                type="date"
                defaultValue={todayBRT}
                required
                disabled={isPending}
              />
            </div>

            {!rule.account_id && !rule.credit_card_id ? (
              <div className="space-y-1">
                <Label htmlFor={`launch-acc-${rule.id}`} className="text-xs">
                  Conta
                </Label>
                <select
                  id={`launch-acc-${rule.id}`}
                  name="fallback_account_id"
                  className={SELECT_CLASS}
                  required
                  disabled={isPending}
                >
                  <option value="">Selecione...</option>
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="hidden sm:block" />
            )}

            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={isPending} className="flex-1">
                Confirmar lançamento
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Summary strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="py-3">
            <CardDescription className="text-xs">
              Despesas fixas ativas / mês
            </CardDescription>
            <CardTitle className="text-lg text-rose-700">
              {formatBRL(totalFixedExpenseCents)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="py-3">
            <CardDescription className="text-xs">
              Receitas recorrentes ativas / mês
            </CardDescription>
            <CardTitle className="text-lg text-emerald-700">
              {formatBRL(totalFixedIncomeCents)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="py-3">
            <CardDescription className="text-xs">
              Lançadas em {currentMonth}
            </CardDescription>
            <CardTitle className="text-lg">
              {launchedActiveCount} de {activeCount}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {feedback ? (
        <div
          role="status"
          className={cn(
            "rounded-md border px-4 py-3 text-sm",
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-destructive/30 bg-destructive/10 text-destructive"
          )}
        >
          {feedback.message}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-5">
        {/* Create / Edit form */}
        <Card className="h-fit lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">
              {editingRule ? "Editar recorrência" : "Nova conta fixa ou receita"}
            </CardTitle>
            <CardDescription>
              Entra automaticamente na previsão de 3 a 6 meses e nos lembretes
              do Telegram.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              key={editingRule?.id ?? "new-recurring"}
              action={(formData) => {
                if (editingRule) {
                  formData.set("id", editingRule.id);
                  runAction(
                    () => updateRecurringRuleAction(formData),
                    "Recorrência atualizada.",
                    () => {
                      setEditingRule(null);
                      setFormType("expense");
                    }
                  );
                } else {
                  runAction(
                    () => createRecurringRuleAction(formData),
                    "Recorrência criada."
                  );
                }
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="rec-type">Tipo</Label>
                <select
                  id="rec-type"
                  name="type"
                  value={effectiveType}
                  onChange={(e) =>
                    setFormType(e.target.value as "expense" | "income")
                  }
                  className={SELECT_CLASS}
                  disabled={isPending}
                >
                  <option value="expense">Despesa fixa / Assinatura</option>
                  <option value="income">Receita recorrente (ex: Salário)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rec-desc">Descrição</Label>
                <Input
                  id="rec-desc"
                  name="description"
                  placeholder="Ex: Aluguel, Internet, Netflix, Salário"
                  defaultValue={editingRule?.description ?? ""}
                  required
                  disabled={isPending}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="rec-amount">Valor (R$)</Label>
                  <Input
                    id="rec-amount"
                    name="amount"
                    placeholder="150,00"
                    defaultValue={editingRule ? String(editingRule.amount) : ""}
                    required
                    disabled={isPending}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rec-day">Dia do mês (1–28)</Label>
                  <Input
                    id="rec-day"
                    name="day_of_month"
                    type="number"
                    min={1}
                    max={28}
                    defaultValue={editingRule?.day_of_month ?? 5}
                    required
                    disabled={isPending}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rec-category">Categoria</Label>
                <select
                  id="rec-category"
                  name="category_id"
                  defaultValue={editingRule?.category_id ?? ""}
                  className={SELECT_CLASS}
                  disabled={isPending}
                >
                  <option value="">Sem categoria</option>
                  {categories
                    .filter((cat) => cat.type === effectiveType)
                    .map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rec-target">Conta ou Cartão</Label>
                <select
                  id="rec-target"
                  name="payment_target"
                  defaultValue={paymentTargetDefault(editingRule)}
                  className={SELECT_CLASS}
                  disabled={isPending}
                >
                  <option value="">Nenhum (definir ao lançar)</option>
                  <optgroup label="Contas">
                    {accounts.map((acc) => (
                      <option key={acc.id} value={`account:${acc.id}`}>
                        {acc.name}
                      </option>
                    ))}
                  </optgroup>
                  {effectiveType === "expense" && creditCards.length > 0 ? (
                    <optgroup label="Cartões de Crédito">
                      {creditCards.map((card) => (
                        <option key={card.id} value={`card:${card.id}`}>
                          {card.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="is_estimated"
                  value="true"
                  defaultChecked={editingRule?.is_estimated ?? false}
                />
                Valor variável/estimado (ex: conta de luz, água)
              </label>

              <div className="flex gap-2">
                <Button type="submit" disabled={isPending} className="flex-1">
                  {editingRule ? "Salvar alterações" : "Adicionar recorrência"}
                </Button>
                {editingRule ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setEditingRule(null);
                      setFormType("expense");
                    }}
                    disabled={isPending}
                  >
                    Cancelar
                  </Button>
                ) : null}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Rules lists */}
        <div className="space-y-6 lg:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Despesas fixas e assinaturas
              </CardTitle>
              <CardDescription>
                Clique em &quot;Lançar&quot; para confirmar o mês atual sem
                duplicar na previsão futura.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {rules.filter((r) => r.type === "expense").length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma despesa recorrente cadastrada.
                </p>
              ) : (
                rules
                  .filter((r) => r.type === "expense")
                  .map((rule) => renderRuleRow(rule))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Receitas recorrentes</CardTitle>
              <CardDescription>
                Salários e entradas fixas usadas para calcular o fluxo líquido
                projetado.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {rules.filter((r) => r.type === "income").length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma receita recorrente cadastrada.
                </p>
              ) : (
                rules
                  .filter((r) => r.type === "income")
                  .map((rule) => renderRuleRow(rule))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
