"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  RotateCcw,
} from "lucide-react";
import {
  payInvoiceAction,
  reopenInvoicePaymentAction,
  type CardActionResult,
} from "@/actions/cards";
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
import {
  addMonthsToReferenceMonth,
  formatDateBR,
} from "@/lib/date";
import {
  calculateCreditCardLimitSummary,
  type InvoiceStatus,
  type LedgerTransaction,
} from "@/lib/finance/balances";
import {
  calculateInvoiceTotalCents,
  getEffectiveInvoiceStatus,
} from "@/lib/finance/invoices";
import { formatBRL, formatBRLFromAmount } from "@/lib/finance/money";
import { cn } from "@/lib/utils";

export interface CardViewModel {
  id: string;
  name: string;
  limit_amount: string | number;
  closing_day: number;
  due_day: number;
  default_account_id: string | null;
}

export interface InvoiceViewModel {
  id: string;
  card_id: string;
  reference_month: string;
  closing_date: string;
  due_date: string;
  status: InvoiceStatus;
  paid_at: string | null;
}

export interface CardExpenseItem {
  id: string;
  type: "expense";
  amount: string | number;
  description: string;
  date: string;
  status: "confirmed";
  category_id: string | null;
  credit_card_id: string;
  invoice_id: string;
  installment_number: number | null;
  installment_total: number | null;
}

export interface AccountOption {
  id: string;
  name: string;
}

export interface CategoryBadge {
  id: string;
  name: string;
  color: string;
}

interface CardsManagerProps {
  cards: CardViewModel[];
  accounts: AccountOption[];
  invoices: InvoiceViewModel[];
  expenses: CardExpenseItem[];
  categories: CategoryBadge[];
  todayBRT: string;
  currentMonth: string;
}

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export function CardsManager({
  cards,
  accounts,
  invoices,
  expenses,
  categories,
  todayBRT,
  currentMonth,
}: CardsManagerProps) {
  const [selectedCardId, setSelectedCardId] = useState<string>(
    cards[0]?.id ?? ""
  );
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const ledgerTxs = expenses as unknown as LedgerTransaction[];

  const selectedCard =
    cards.find((card) => card.id === selectedCardId) ?? cards[0] ?? null;

  const cardInvoices = useMemo(
    () =>
      selectedCard
        ? invoices
            .filter((inv) => inv.card_id === selectedCard.id)
            .sort((a, b) => a.reference_month.localeCompare(b.reference_month))
        : [],
    [invoices, selectedCard]
  );

  const selectedInvoice =
    cardInvoices.find((inv) => inv.reference_month === selectedMonth) ?? null;

  const selectedInvoiceExpenses = useMemo(
    () =>
      selectedInvoice
        ? expenses.filter((tx) => tx.invoice_id === selectedInvoice.id)
        : [],
    [expenses, selectedInvoice]
  );

  const selectedInvoiceTotalCents = selectedInvoice
    ? calculateInvoiceTotalCents(selectedInvoice.id, ledgerTxs)
    : 0;

  const selectedInvoiceEffectiveStatus: InvoiceStatus | null = selectedInvoice
    ? getEffectiveInvoiceStatus(
        {
          status: selectedInvoice.status,
          closing_date: selectedInvoice.closing_date,
        },
        todayBRT
      )
    : null;

  function runAction(
    fn: () => Promise<CardActionResult>,
    successMessage: string
  ) {
    setFeedback(null);
    startTransition(async () => {
      const result = await fn();
      if (result.ok) {
        setFeedback({ type: "success", message: successMessage });
      } else {
        setFeedback({
          type: "error",
          message: result.error ?? "Erro ao processar ação.",
        });
      }
    });
  }

  if (cards.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Nenhum cartão cadastrado</CardTitle>
          <CardDescription>
            Cadastre seus cartões de crédito em{" "}
            <Link href="/settings" className="underline">
              Configurações
            </Link>{" "}
            para acompanhar faturas e limites.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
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

      {/* Cards overview grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => {
          const summary = calculateCreditCardLimitSummary(
            card,
            invoices,
            ledgerTxs
          );
          const usedPct =
            summary.limitCents > 0
              ? Math.min(
                  100,
                  Math.max(0, (summary.usedCents / summary.limitCents) * 100)
                )
              : 0;
          const isSelected = selectedCard?.id === card.id;

          return (
            <button
              key={card.id}
              type="button"
              onClick={() => {
                setSelectedCardId(card.id);
                setFeedback(null);
              }}
              className="text-left"
            >
              <Card
                className={cn(
                  "h-full transition-colors",
                  isSelected
                    ? "border-primary ring-1 ring-primary"
                    : "hover:border-primary/50"
                )}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <CreditCard className="h-4 w-4" />
                      {card.name}
                    </CardTitle>
                    <span className="text-xs text-muted-foreground">
                      Fecha {card.closing_day} • Vence {card.due_day}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div>
                    <p className="text-xs text-muted-foreground">
                      Limite disponível
                    </p>
                    <p className="text-xl font-bold">
                      {formatBRL(summary.availableCents)}
                    </p>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all",
                        usedPct >= 85 ? "bg-rose-600" : "bg-primary"
                      )}
                      style={{ width: `${usedPct}%` }}
                    />
                  </div>

                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Usado: {formatBRL(summary.usedCents)}</span>
                    <span>Total: {formatBRL(summary.limitCents)}</span>
                  </div>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>

      {/* Selected card monthly invoice */}
      {selectedCard ? (
        <Card>
          <CardHeader className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">
                  Fatura — {selectedCard.name}
                </CardTitle>
                <CardDescription>
                  Navegue entre meses para conferir parcelas futuras ou quitar
                  faturas fechadas.
                </CardDescription>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Mês anterior"
                  onClick={() =>
                    setSelectedMonth((m) => addMonthsToReferenceMonth(m, -1))
                  }
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="min-w-[84px] text-center font-mono text-sm font-semibold">
                  {selectedMonth}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Próximo mês"
                  onClick={() =>
                    setSelectedMonth((m) => addMonthsToReferenceMonth(m, 1))
                  }
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>

            {/* Quick month pills */}
            {cardInvoices.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {cardInvoices.map((inv) => {
                  const effStatus = getEffectiveInvoiceStatus(
                    { status: inv.status, closing_date: inv.closing_date },
                    todayBRT
                  );
                  return (
                    <Button
                      key={inv.id}
                      type="button"
                      size="sm"
                      variant={
                        inv.reference_month === selectedMonth
                          ? "default"
                          : "outline"
                      }
                      onClick={() => setSelectedMonth(inv.reference_month)}
                    >
                      {inv.reference_month}
                      {effStatus === "paid" ? " ✓" : ""}
                    </Button>
                  );
                })}
              </div>
            ) : null}
          </CardHeader>

          <CardContent className="space-y-6">
            {!selectedInvoice ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Nenhuma fatura registrada para {selectedCard.name} em{" "}
                {selectedMonth}.
              </p>
            ) : (
              <>
                <div className="grid gap-4 rounded-lg border bg-muted/30 p-4 sm:grid-cols-4">
                  <div>
                    <p className="text-xs text-muted-foreground">
                      Total da fatura
                    </p>
                    <p className="text-xl font-bold">
                      {formatBRL(selectedInvoiceTotalCents)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Fechamento</p>
                    <p className="text-sm font-medium">
                      {formatDateBR(selectedInvoice.closing_date)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Vencimento</p>
                    <p className="text-sm font-medium">
                      {formatDateBR(selectedInvoice.due_date)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Status</p>
                    <span
                      className={cn(
                        "mt-0.5 inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium",
                        selectedInvoiceEffectiveStatus === "paid"
                          ? "bg-emerald-100 text-emerald-800"
                          : selectedInvoiceEffectiveStatus === "closed"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-sky-100 text-sky-800"
                      )}
                    >
                      {selectedInvoiceEffectiveStatus === "paid"
                        ? "Paga"
                        : selectedInvoiceEffectiveStatus === "closed"
                          ? "Fechada"
                          : "Aberta"}
                    </span>
                  </div>
                </div>

                {/* Pay Invoice Action */}
                {selectedInvoiceEffectiveStatus !== "paid" &&
                selectedInvoiceTotalCents > 0 ? (
                  <form
                    key={`${selectedInvoice.id}-pay`}
                    action={(formData) => {
                      formData.set("invoice_id", selectedInvoice.id);
                      runAction(
                        () => payInvoiceAction(formData),
                        "Fatura paga! Saldo da conta atualizado sem duplicar despesas."
                      );
                    }}
                    className="grid items-end gap-3 rounded-lg border p-4 sm:grid-cols-3"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="pay-account">Conta de pagamento</Label>
                      <select
                        id="pay-account"
                        name="account_id"
                        defaultValue={selectedCard.default_account_id ?? ""}
                        className={SELECT_CLASS}
                        required
                        disabled={isPending}
                      >
                        <option value="">Selecione a conta...</option>
                        {accounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pay-date">Data do pagamento</Label>
                      <Input
                        id="pay-date"
                        name="payment_date"
                        type="date"
                        defaultValue={todayBRT}
                        required
                        disabled={isPending}
                      />
                    </div>
                    <Button type="submit" disabled={isPending}>
                      <CheckCircle2 className="h-4 w-4" />
                      Pagar Fatura ({formatBRL(selectedInvoiceTotalCents)})
                    </Button>
                  </form>
                ) : selectedInvoiceEffectiveStatus === "paid" ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 text-sm text-emerald-900">
                    <span className="flex items-center gap-2 font-medium">
                      <CheckCircle2 className="h-4 w-4" />
                      Fatura quitada. O limite foi liberado e o valor não entra
                      em duplicidade nos gastos.
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Desfazer o pagamento desta fatura e remover a transação de pagamento?"
                          )
                        ) {
                          runAction(
                            () =>
                              reopenInvoicePaymentAction(selectedInvoice.id),
                            "Pagamento estornado e fatura reaberta."
                          );
                        }
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Desfazer pagamento
                    </Button>
                  </div>
                ) : null}

                {/* Itemized invoice expenses */}
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold">
                    Lançamentos da fatura ({selectedInvoiceExpenses.length})
                  </h4>
                  {selectedInvoiceExpenses.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Nenhuma despesa confirmada nesta fatura.
                    </p>
                  ) : (
                    <div className="divide-y rounded-lg border">
                      {selectedInvoiceExpenses.map((tx) => {
                        const category = tx.category_id
                          ? categoryById.get(tx.category_id)
                          : null;
                        const installmentText =
                          tx.installment_number && tx.installment_total
                            ? ` (${tx.installment_number}/${tx.installment_total})`
                            : "";

                        return (
                          <div
                            key={tx.id}
                            className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                {category ? (
                                  <span
                                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: category.color }}
                                  />
                                ) : null}
                                <span className="truncate font-medium">
                                  {tx.description}
                                  {installmentText}
                                </span>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {formatDateBR(tx.date)}
                                {category ? ` • ${category.name}` : ""}
                              </p>
                            </div>
                            <span className="shrink-0 font-semibold">
                              {formatBRLFromAmount(tx.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
