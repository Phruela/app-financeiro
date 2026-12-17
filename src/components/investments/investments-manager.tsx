"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  PiggyBank,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  confirmCheckpointAction,
  createBoxFlowAction,
  createCheckpointAction,
  deleteCheckpointAction,
  type InvestmentActionResult,
} from "@/actions/investments";
import { GoalSimulatorChart } from "@/components/charts/goal-simulator-chart";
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
import { type TransactionStatus } from "@/lib/finance/balances";
import { formatBRL, formatBRLFromAmount } from "@/lib/finance/money";
import { type BoxIndicators } from "@/lib/finance/projections";
import { cn } from "@/lib/utils";

export interface InvestmentBoxViewModel {
  id: string;
  name: string;
  target_amount: string | number;
  default_annual_rate: string | number;
  default_account_id: string | null;
  indicators: BoxIndicators;
}

export interface CheckpointViewModel {
  id: string;
  box_id: string;
  reference_date: string;
  reported_balance: string | number;
  net_contributions: string | number;
  yield_amount: string | number;
  yield_rate: string | number;
  status: TransactionStatus;
}

export interface AccountOption {
  id: string;
  name: string;
}

interface InvestmentsManagerProps {
  boxes: InvestmentBoxViewModel[];
  checkpoints: CheckpointViewModel[];
  accounts: AccountOption[];
  todayBRT: string;
  currentMonth: string;
}

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export function InvestmentsManager({
  boxes,
  checkpoints,
  accounts,
  todayBRT,
  currentMonth,
}: InvestmentsManagerProps) {
  const [selectedBoxId, setSelectedBoxId] = useState<string>(
    boxes[0]?.id ?? ""
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const boxNameById = useMemo(
    () => new Map(boxes.map((b) => [b.id, b.name])),
    [boxes]
  );

  const selectedBox =
    boxes.find((b) => b.id === selectedBoxId) ?? boxes[0] ?? null;

  const pendingCheckpoints = useMemo(
    () => checkpoints.filter((cp) => cp.status === "pending"),
    [checkpoints]
  );

  const selectedBoxCheckpoints = useMemo(
    () =>
      selectedBox
        ? checkpoints
            .filter((cp) => cp.box_id === selectedBox.id)
            .sort((a, b) => b.reference_date.localeCompare(a.reference_date))
        : [],
    [checkpoints, selectedBox]
  );

  function runAction(
    fn: () => Promise<InvestmentActionResult>,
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

  if (boxes.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Nenhuma caixinha cadastrada
          </CardTitle>
          <CardDescription>
            Cadastre seus objetivos em{" "}
            <Link href="/settings" className="underline">
              Configurações
            </Link>{" "}
            para acompanhar rendimento real e simular metas.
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

      {/* Pending Checkpoints from Telegram */}
      {pendingCheckpoints.length > 0 ? (
        <Card className="border-amber-200 bg-amber-50/70">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm text-amber-900">
              <Clock className="h-4 w-4" />
              Checkpoints pendentes de confirmação ({pendingCheckpoints.length})
            </CardTitle>
            <CardDescription className="text-xs text-amber-800">
              Checkpoints pendentes enviados pelo Telegram só entram no saldo e
              na taxa histórica após confirmação.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingCheckpoints.map((cp) => (
              <div
                key={cp.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-background px-3 py-2 text-sm"
              >
                <div>
                  <span className="font-medium">
                    {boxNameById.get(cp.box_id) ?? "Caixinha"}
                  </span>{" "}
                  • {formatDateBR(cp.reference_date)} • Saldo:{" "}
                  <b>{formatBRLFromAmount(cp.reported_balance)}</b>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() =>
                      runAction(
                        () => confirmCheckpointAction(cp.id),
                        "Checkpoint confirmado!"
                      )
                    }
                  >
                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                    Confirmar
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Excluir checkpoint pendente"
                    disabled={isPending}
                    onClick={() =>
                      runAction(
                        () => deleteCheckpointAction(cp.id),
                        "Checkpoint pendente excluído."
                      )
                    }
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* Box Goal Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {boxes.map((box) => {
          const ind = box.indicators;
          const clampedPct = Math.min(100, Math.max(0, ind.progressPercent));
          const isSelected = selectedBox?.id === box.id;

          return (
            <button
              key={box.id}
              type="button"
              onClick={() => {
                setSelectedBoxId(box.id);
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
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <PiggyBank className="h-4 w-4" />
                      {box.name}
                    </CardTitle>
                    <span className="text-xs font-semibold text-emerald-700">
                      {ind.progressPercent.toFixed(1).replace(".", ",")}%
                    </span>
                  </div>
                  <CardDescription className="text-xs">
                    Meta: {formatBRL(ind.targetAmountCents)} • Falta:{" "}
                    {formatBRL(ind.remainingCents)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-2xl font-bold">
                    {formatBRL(ind.currentValueCents)}
                  </p>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all"
                      style={{ width: `${clampedPct}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                    <div>
                      <p className="text-muted-foreground">Último rendimento</p>
                      <p className="font-semibold">
                        {formatBRL(ind.lastMonthYieldCents)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Est. mensal atual</p>
                      <p className="font-semibold text-emerald-700">
                        {formatBRL(ind.estimatedMonthlyYieldCents)}
                      </p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-muted-foreground">
                        Previsão da meta (aporte médio{" "}
                        {formatBRL(ind.averageMonthlyContributionCents)}/mês)
                      </p>
                      <p className="font-semibold">
                        {ind.monthsToGoal === 0
                          ? "Meta atingida!"
                          : ind.estimatedGoalMonth
                            ? `${ind.estimatedGoalMonth} (${ind.monthsToGoal} meses)`
                            : "Defina aportes no simulador"}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </button>
          );
        })}
      </div>

      {/* Selected box actions + history + interactive simulator */}
      {selectedBox ? (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Deposit / Withdrawal Form */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Aporte ou Resgate — {selectedBox.name}
                </CardTitle>
                <CardDescription>
                  Movimenta o saldo da caixinha e da conta vinculada sem afetar
                  despesas/receitas do mês.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  key={`${selectedBox.id}-flow`}
                  action={(formData) => {
                    formData.set("box_id", selectedBox.id);
                    runAction(
                      () => createBoxFlowAction(formData),
                      "Movimentação registrada com sucesso."
                    );
                  }}
                  className="grid gap-3 sm:grid-cols-2"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="flow-type">Operação</Label>
                    <select
                      id="flow-type"
                      name="type"
                      defaultValue="box_deposit"
                      className={SELECT_CLASS}
                      disabled={isPending}
                    >
                      <option value="box_deposit">Aporte (+)</option>
                      <option value="box_withdrawal">Resgate (-)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="flow-amount">Valor (R$)</Label>
                    <Input
                      id="flow-amount"
                      name="amount"
                      placeholder="500,00"
                      required
                      disabled={isPending}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="flow-date">Data</Label>
                    <Input
                      id="flow-date"
                      name="date"
                      type="date"
                      defaultValue={todayBRT}
                      required
                      disabled={isPending}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="flow-account">Conta</Label>
                    <select
                      id="flow-account"
                      name="account_id"
                      defaultValue={selectedBox.default_account_id ?? ""}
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
                  <div className="sm:col-span-2">
                    <Button type="submit" disabled={isPending} className="w-full">
                      Registrar movimentação
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* Monthly Checkpoint Form */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Novo Checkpoint Mensal — {selectedBox.name}
                </CardTitle>
                <CardDescription>
                  Informe o saldo exibido no banco para calcular rendimento real
                  (Modified Dietz + normalização de 30 dias).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  key={`${selectedBox.id}-cp`}
                  action={(formData) => {
                    formData.set("box_id", selectedBox.id);
                    runAction(
                      () => createCheckpointAction(formData),
                      "Checkpoint registrado e rendimento real calculado!"
                    );
                  }}
                  className="grid gap-3 sm:grid-cols-2"
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="cp-balance">Saldo atual no banco (R$)</Label>
                    <Input
                      id="cp-balance"
                      name="reported_balance"
                      placeholder="12450,00"
                      required
                      disabled={isPending}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cp-date">Data do checkpoint</Label>
                    <Input
                      id="cp-date"
                      name="reference_date"
                      type="date"
                      defaultValue={todayBRT}
                      required
                      disabled={isPending}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Button type="submit" disabled={isPending} className="w-full">
                      Salvar checkpoint
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>

          {/* Interactive Compound Interest Simulator */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <TrendingUp className="h-4 w-4" />
                Simulador Interativo de Meta — {selectedBox.name}
              </CardTitle>
              <CardDescription>
                Simule diferentes aportes mensais e taxas de juros compostos para
                prever quando a meta será alcançada.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <GoalSimulatorChart
                key={selectedBox.id}
                boxName={selectedBox.name}
                currentValueCents={selectedBox.indicators.currentValueCents}
                initialTargetCents={selectedBox.indicators.targetAmountCents}
                initialMonthlyContributionCents={
                  selectedBox.indicators.averageMonthlyContributionCents
                }
                initialMonthlyRate={selectedBox.indicators.monthlyProjectionRate}
                rateSource={selectedBox.indicators.rateSource}
                startMonth={currentMonth}
              />
            </CardContent>
          </Card>

          {/* Checkpoint History Table */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Histórico de Checkpoints — {selectedBox.name}
              </CardTitle>
              <CardDescription>
                Taxa de projeção atual:{" "}
                <b>
                  {(selectedBox.indicators.monthlyProjectionRate * 100)
                    .toFixed(2)
                    .replace(".", ",")}
                  %/mês
                </b>{" "}
                (
                {selectedBox.indicators.rateSource === "historical"
                  ? "média dos últimos 3–6 checkpoints válidos"
                  : `fallback de ${selectedBox.default_annual_rate}% a.a.`}
                ).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {selectedBoxCheckpoints.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  Nenhum checkpoint registrado ainda para esta caixinha.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="border-b bg-muted/50 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Data</th>
                        <th className="px-3 py-2 text-right font-medium">
                          Saldo Informado
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Aportes Líq.
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Rendimento Real
                        </th>
                        <th className="px-3 py-2 text-right font-medium">
                          Taxa (30d)
                        </th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 text-right font-medium">
                          Ações
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {selectedBoxCheckpoints.map((cp) => {
                        const ratePct = (Number(cp.yield_rate) * 100)
                          .toFixed(2)
                          .replace(".", ",");
                        return (
                          <tr key={cp.id}>
                            <td className="px-3 py-2">
                              {formatDateBR(cp.reference_date)}
                            </td>
                            <td className="px-3 py-2 text-right font-medium">
                              {formatBRLFromAmount(cp.reported_balance)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {formatBRLFromAmount(cp.net_contributions)}
                            </td>
                            <td className="px-3 py-2 text-right font-medium text-emerald-700">
                              {formatBRLFromAmount(cp.yield_amount)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {ratePct}%
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={cn(
                                  "rounded-full px-2 py-0.5 text-[11px] font-medium",
                                  cp.status === "confirmed"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-amber-100 text-amber-800"
                                )}
                              >
                                {cp.status === "confirmed"
                                  ? "Confirmado"
                                  : "Pendente"}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center gap-1">
                                {cp.status === "pending" ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label="Confirmar checkpoint"
                                    disabled={isPending}
                                    onClick={() =>
                                      runAction(
                                        () => confirmCheckpointAction(cp.id),
                                        "Checkpoint confirmado!"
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
                                  aria-label="Excluir checkpoint"
                                  disabled={isPending}
                                  onClick={() =>
                                    runAction(
                                      () => deleteCheckpointAction(cp.id),
                                      "Checkpoint excluído."
                                    )
                                  }
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
