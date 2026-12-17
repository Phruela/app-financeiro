"use client";

import { useMemo, useState, useTransition } from "react";
import {
  Check,
  Clock,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  confirmTransactionAction,
  createTransactionAction,
  deleteTransactionAction,
  updateTransactionAction,
  type TransactionActionResult,
} from "@/actions/transactions";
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
import { formatDateBR } from "@/lib/date";
import {
  calculateCashflowSummaryCents,
  type TransactionStatus,
  type TransactionType,
} from "@/lib/finance/balances";
import { formatBRL, formatBRLFromAmount } from "@/lib/finance/money";
import { cn } from "@/lib/utils";

export interface TransactionItem {
  id: string;
  type: TransactionType;
  amount: string | number;
  description: string;
  date: string;
  status: TransactionStatus;
  category_id: string | null;
  account_id: string | null;
  destination_account_id: string | null;
  credit_card_id: string | null;
  invoice_id: string | null;
  installment_group_id: string | null;
  installment_number: number | null;
  installment_total: number | null;
  investment_box_id: string | null;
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

interface TransactionsManagerProps {
  transactions: TransactionItem[];
  accounts: SimpleOption[];
  creditCards: SimpleOption[];
  categories: CategoryOption[];
  investmentBoxes: SimpleOption[];
  todayBRT: string;
  initialEditId: string | null;
}

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const TYPE_LABELS: Record<TransactionType, string> = {
  expense: "Despesa",
  income: "Receita",
  transfer: "Transferência",
  invoice_payment: "Pgto Fatura",
  box_deposit: "Aporte",
  box_withdrawal: "Resgate",
};

export function TransactionsManager({
  transactions,
  accounts,
  creditCards,
  categories,
  investmentBoxes,
  todayBRT,
  initialEditId,
}: TransactionsManagerProps) {
  const [statusFilter, setStatusFilter] = useState<
    "all" | "confirmed" | "pending"
  >("all");
  const [typeFilter, setTypeFilter] = useState<"all" | TransactionType>("all");
  const [monthFilter, setMonthFilter] = useState<string>(todayBRT.slice(0, 7));
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createType, setCreateType] = useState<
    "expense" | "income" | "transfer" | "box_deposit" | "box_withdrawal"
  >("expense");
  const [expenseTarget, setExpenseTarget] = useState<"account" | "card">(
    "account"
  );

  const initialEditTx =
    initialEditId
      ? transactions.find((tx) => tx.id === initialEditId) ?? null
      : null;
  const [editingTx, setEditingTx] = useState<TransactionItem | null>(
    initialEditTx
  );

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const accountNameById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts]
  );
  const cardNameById = useMemo(
    () => new Map(creditCards.map((c) => [c.id, c.name])),
    [creditCards]
  );
  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );
  const boxNameById = useMemo(
    () => new Map(investmentBoxes.map((b) => [b.id, b.name])),
    [investmentBoxes]
  );

  const pendingTransactions = useMemo(
    () => transactions.filter((tx) => tx.status === "pending"),
    [transactions]
  );

  const filteredTransactions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (statusFilter !== "all" && tx.status !== statusFilter) return false;
      if (typeFilter !== "all" && tx.type !== typeFilter) return false;
      if (
        monthFilter &&
        statusFilter !== "pending" &&
        !tx.date.startsWith(monthFilter)
      ) {
        return false;
      }
      if (categoryFilter !== "all" && tx.category_id !== categoryFilter) {
        return false;
      }
      if (query && !tx.description.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    });
  }, [
    transactions,
    statusFilter,
    typeFilter,
    monthFilter,
    categoryFilter,
    searchQuery,
  ]);

  const cashflowSummary = useMemo(
    () => calculateCashflowSummaryCents(filteredTransactions),
    [filteredTransactions]
  );

  function runAction(
    fn: () => Promise<TransactionActionResult>,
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

  function renderOriginLabel(tx: TransactionItem): string {
    if (tx.type === "transfer") {
      const from = tx.account_id ? accountNameById.get(tx.account_id) : "—";
      const to = tx.destination_account_id
        ? accountNameById.get(tx.destination_account_id)
        : "—";
      return `${from ?? "—"} → ${to ?? "—"}`;
    }
    if (tx.type === "box_deposit" || tx.type === "box_withdrawal") {
      const box = tx.investment_box_id
        ? boxNameById.get(tx.investment_box_id)
        : "Caixinha";
      const acc = tx.account_id ? accountNameById.get(tx.account_id) : null;
      return acc ? `${box} (${acc})` : (box ?? "Caixinha");
    }
    if (tx.credit_card_id) {
      return `Cartão ${cardNameById.get(tx.credit_card_id) ?? "—"}`;
    }
    if (tx.account_id) {
      return accountNameById.get(tx.account_id) ?? "—";
    }
    return "—";
  }

  return (
    <div className="space-y-6">
      {/* Header action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={statusFilter === "all" ? "default" : "outline"}
            size="sm"
            onClick={() => setStatusFilter("all")}
          >
            Todos
          </Button>
          <Button
            type="button"
            variant={statusFilter === "confirmed" ? "default" : "outline"}
            size="sm"
            onClick={() => setStatusFilter("confirmed")}
          >
            Confirmados
          </Button>
          <Button
            type="button"
            variant={statusFilter === "pending" ? "default" : "outline"}
            size="sm"
            onClick={() => setStatusFilter("pending")}
          >
            <Clock className="h-3.5 w-3.5" />
            Pendentes ({pendingTransactions.length})
          </Button>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => {
            setEditingTx(null);
            setShowCreateForm((v) => !v);
            setFeedback(null);
          }}
        >
          {showCreateForm ? (
            <>
              <X className="h-4 w-4" /> Fechar formulário
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" /> Novo lançamento
            </>
          )}
        </Button>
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

      {/* Pending drafts alert */}
      {pendingTransactions.length > 0 && statusFilter !== "pending" ? (
        <Card className="border-amber-200 bg-amber-50/70">
          <CardHeader className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm text-amber-900">
                  Você tem {pendingTransactions.length} lançamento(s) pendente(s)
                  de confirmação
                </CardTitle>
                <CardDescription className="text-xs text-amber-800">
                  Registros pendentes não entram nos saldos nem nos gráficos até
                  serem confirmados.
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setStatusFilter("pending")}
              >
                Revisar pendentes
              </Button>
            </div>
          </CardHeader>
        </Card>
      ) : null}

      {/* Create form */}
      {showCreateForm ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Novo lançamento manual</CardTitle>
            <CardDescription>
              Lançamentos feitos pelo painel já entram como confirmados.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              action={(formData) => {
                if (createType === "expense" && expenseTarget === "account") {
                  formData.delete("credit_card_id");
                  formData.set("installments", "1");
                }
                if (createType === "expense" && expenseTarget === "card") {
                  formData.delete("account_id");
                }
                runAction(
                  () => createTransactionAction(formData),
                  "Lançamento criado com sucesso.",
                  () => setShowCreateForm(false)
                );
              }}
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
            >
              <div className="space-y-1.5">
                <Label htmlFor="tx-type">Tipo</Label>
                <select
                  id="tx-type"
                  name="type"
                  value={createType}
                  onChange={(e) =>
                    setCreateType(
                      e.target.value as typeof createType
                    )
                  }
                  className={SELECT_CLASS}
                  disabled={isPending}
                >
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                  <option value="transfer">Transferência</option>
                  <option value="box_deposit">Aporte em caixinha</option>
                  <option value="box_withdrawal">Resgate de caixinha</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tx-amount">Valor (R$)</Label>
                <Input
                  id="tx-amount"
                  name="amount"
                  placeholder="150,00"
                  required
                  disabled={isPending}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tx-date">Data</Label>
                <Input
                  id="tx-date"
                  name="date"
                  type="date"
                  defaultValue={todayBRT}
                  required
                  disabled={isPending}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
                <Label htmlFor="tx-desc">Descrição</Label>
                <Input
                  id="tx-desc"
                  name="description"
                  placeholder="Ex: Supermercado, Salário, Aporte reserva"
                  required
                  disabled={isPending}
                />
              </div>

              {createType === "expense" ? (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-pay-method">Meio de pagamento</Label>
                    <select
                      id="tx-pay-method"
                      value={expenseTarget}
                      onChange={(e) =>
                        setExpenseTarget(e.target.value as "account" | "card")
                      }
                      className={SELECT_CLASS}
                      disabled={isPending}
                    >
                      <option value="account">Conta / Pix / Dinheiro</option>
                      <option value="card">Cartão de Crédito</option>
                    </select>
                  </div>

                  {expenseTarget === "account" ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="tx-account">Conta</Label>
                      <select
                        id="tx-account"
                        name="account_id"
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
                    <>
                      <div className="space-y-1.5">
                        <Label htmlFor="tx-card">Cartão de Crédito</Label>
                        <select
                          id="tx-card"
                          name="credit_card_id"
                          className={SELECT_CLASS}
                          required
                          disabled={isPending}
                        >
                          <option value="">Selecione...</option>
                          {creditCards.map((card) => (
                            <option key={card.id} value={card.id}>
                              {card.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="tx-installments">Parcelas</Label>
                        <Input
                          id="tx-installments"
                          name="installments"
                          type="number"
                          min={1}
                          max={48}
                          defaultValue={1}
                          disabled={isPending}
                        />
                      </div>
                    </>
                  )}
                </>
              ) : null}

              {createType === "income" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="tx-inc-account">Conta</Label>
                  <select
                    id="tx-inc-account"
                    name="account_id"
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
              ) : null}

              {createType === "transfer" ? (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-from-acc">Conta de origem</Label>
                    <select
                      id="tx-from-acc"
                      name="account_id"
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
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-to-acc">Conta de destino</Label>
                    <select
                      id="tx-to-acc"
                      name="destination_account_id"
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
                </>
              ) : null}

              {createType === "box_deposit" ||
              createType === "box_withdrawal" ? (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-box">Caixinha</Label>
                    <select
                      id="tx-box"
                      name="investment_box_id"
                      className={SELECT_CLASS}
                      required
                      disabled={isPending}
                    >
                      <option value="">Selecione...</option>
                      {investmentBoxes.map((box) => (
                        <option key={box.id} value={box.id}>
                          {box.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="tx-box-acc">Conta (opcional)</Label>
                    <select
                      id="tx-box-acc"
                      name="account_id"
                      className={SELECT_CLASS}
                      disabled={isPending}
                    >
                      <option value="">Sem vínculo de conta</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : null}

              {createType === "expense" || createType === "income" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="tx-cat">Categoria</Label>
                  <select
                    id="tx-cat"
                    name="category_id"
                    className={SELECT_CLASS}
                    disabled={isPending}
                  >
                    <option value="">Sem categoria</option>
                    {categories
                      .filter((cat) => cat.type === createType)
                      .map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                  </select>
                </div>
              ) : null}

              <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
                <Button type="submit" disabled={isPending}>
                  Salvar lançamento
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCreateForm(false)}
                  disabled={isPending}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Edit form */}
      {editingTx ? (
        <Card className="border-primary/40">
          <CardHeader>
            <CardTitle className="text-base">
              Editar lançamento{" "}
              {editingTx.status === "pending" ? "(pendente)" : ""}
            </CardTitle>
            <CardDescription>
              {TYPE_LABELS[editingTx.type]} • {renderOriginLabel(editingTx)}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              key={editingTx.id}
              action={(formData) => {
                formData.set("id", editingTx.id);
                runAction(
                  () => updateTransactionAction(formData),
                  "Lançamento atualizado com sucesso.",
                  () => setEditingTx(null)
                );
              }}
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="edit-desc">Descrição</Label>
                <Input
                  id="edit-desc"
                  name="description"
                  defaultValue={editingTx.description}
                  required
                  disabled={isPending}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-amount">Valor (R$)</Label>
                <Input
                  id="edit-amount"
                  name="amount"
                  defaultValue={String(editingTx.amount)}
                  required
                  disabled={isPending}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-date">Data</Label>
                <Input
                  id="edit-date"
                  name="date"
                  type="date"
                  defaultValue={editingTx.date}
                  required
                  disabled={isPending}
                />
              </div>

              {editingTx.type === "expense" || editingTx.type === "income" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="edit-cat">Categoria</Label>
                  <select
                    id="edit-cat"
                    name="category_id"
                    defaultValue={editingTx.category_id ?? ""}
                    className={SELECT_CLASS}
                    disabled={isPending}
                  >
                    <option value="">Sem categoria</option>
                    {categories
                      .filter((c) => c.type === editingTx.type)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
              ) : null}

              {!editingTx.credit_card_id && editingTx.type !== "transfer" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="edit-acc">Conta</Label>
                  <select
                    id="edit-acc"
                    name="account_id"
                    defaultValue={editingTx.account_id ?? ""}
                    className={SELECT_CLASS}
                    disabled={isPending}
                  >
                    <option value="">Manter atual</option>
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-4 sm:col-span-2 lg:col-span-4">
                {editingTx.status === "pending" ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="confirm_after_edit"
                      value="true"
                      defaultChecked
                    />
                    Confirmar lançamento ao salvar
                  </label>
                ) : null}

                {editingTx.installment_group_id ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="apply_to_group"
                      value="true"
                      defaultChecked
                    />
                    Aplicar descrição/categoria a todas as parcelas
                  </label>
                ) : null}
              </div>

              <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
                <Button type="submit" disabled={isPending}>
                  Salvar alterações
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingTx(null)}
                  disabled={isPending}
                >
                  Cancelar
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Filter bar & summary */}
      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="filter-month" className="text-xs">
              Mês (vazio = todos)
            </Label>
            <div className="flex gap-1">
              <Input
                id="filter-month"
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
              />
              {monthFilter ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Limpar mês"
                  onClick={() => setMonthFilter("")}
                >
                  <X className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="filter-type" className="text-xs">
              Tipo
            </Label>
            <select
              id="filter-type"
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as "all" | TransactionType)
              }
              className={SELECT_CLASS}
            >
              <option value="all">Todos os tipos</option>
              <option value="expense">Despesas</option>
              <option value="income">Receitas</option>
              <option value="transfer">Transferências</option>
              <option value="invoice_payment">Pagamento de fatura</option>
              <option value="box_deposit">Aportes em caixinha</option>
              <option value="box_withdrawal">Resgates de caixinha</option>
            </select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="filter-cat" className="text-xs">
              Categoria
            </Label>
            <select
              id="filter-cat"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="all">Todas as categorias</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="filter-search" className="text-xs">
              Buscar descrição
            </Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                id="filter-search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ex: mercado, uber..."
                className="pl-8"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Filtered Cashflow Strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="py-3">
            <CardDescription className="text-xs">
              Receitas (confirmadas no filtro)
            </CardDescription>
            <CardTitle className="text-lg text-emerald-700">
              {formatBRL(cashflowSummary.incomeCents)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="py-3">
            <CardDescription className="text-xs">
              Despesas (confirmadas no filtro)
            </CardDescription>
            <CardTitle className="text-lg text-rose-700">
              {formatBRL(cashflowSummary.expenseCents)}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="py-3">
            <CardDescription className="text-xs">
              Saldo do filtro
            </CardDescription>
            <CardTitle className="text-lg">
              {formatBRL(cashflowSummary.netCents)}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Ledger list */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Lançamentos ({filteredTransactions.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {filteredTransactions.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nenhum lançamento encontrado para os filtros selecionados.
            </p>
          ) : (
            filteredTransactions.map((tx) => {
              const category = tx.category_id
                ? categoryById.get(tx.category_id)
                : null;
              const installmentLabel =
                tx.installment_number && tx.installment_total
                  ? ` (${tx.installment_number}/${tx.installment_total})`
                  : "";

              const amountColor =
                tx.type === "income"
                  ? "text-emerald-700"
                  : tx.type === "expense"
                    ? "text-rose-700"
                    : "text-foreground";

              const amountPrefix =
                tx.type === "income"
                  ? "+"
                  : tx.type === "expense"
                    ? "-"
                    : "";

              return (
                <div
                  key={tx.id}
                  className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {category ? (
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: category.color }}
                        />
                      ) : null}
                      <p className="truncate text-sm font-medium">
                        {tx.description}
                        {installmentLabel}
                      </p>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        {TYPE_LABELS[tx.type]}
                      </span>
                      {tx.status === "pending" ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                          Pendente
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {formatDateBR(tx.date)} • {renderOriginLabel(tx)}
                      {category ? ` • ${category.name}` : ""}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 sm:justify-end">
                    <span className={cn("text-sm font-semibold", amountColor)}>
                      {amountPrefix}
                      {formatBRLFromAmount(tx.amount)}
                    </span>

                    <div className="flex items-center gap-1">
                      {tx.status === "pending" ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          title="Confirmar"
                          aria-label={`Confirmar ${tx.description}`}
                          disabled={isPending}
                          onClick={() =>
                            runAction(
                              () => confirmTransactionAction(tx.id),
                              "Lançamento confirmado!"
                            )
                          }
                        >
                          <Check className="h-4 w-4 text-emerald-700" />
                        </Button>
                      ) : null}

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        title="Editar"
                        aria-label={`Editar ${tx.description}`}
                        disabled={isPending}
                        onClick={() => {
                          setShowCreateForm(false);
                          setEditingTx(tx);
                          setFeedback(null);
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        title={
                          tx.installment_group_id
                            ? "Excluir parcela (ou grupo se pendente)"
                            : "Excluir"
                        }
                        aria-label={`Excluir ${tx.description}`}
                        disabled={isPending}
                        onClick={() => {
                          const deleteGroup = Boolean(
                            tx.installment_group_id &&
                              window.confirm(
                                "Esta compra é parcelada. Clique OK para excluir TODAS as parcelas do grupo, ou Cancelar para excluir apenas esta parcela."
                              )
                          );
                          runAction(
                            () => deleteTransactionAction(tx.id, deleteGroup),
                            "Lançamento excluído."
                          );
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
