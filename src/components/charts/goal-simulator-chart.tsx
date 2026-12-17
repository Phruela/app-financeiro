"use client";

import { useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBRL, fromCents } from "@/lib/finance/money";
import { simulateBoxGoal } from "@/lib/finance/projections";

interface GoalSimulatorChartProps {
  boxName: string;
  currentValueCents: number;
  initialTargetCents: number;
  initialMonthlyContributionCents: number;
  initialMonthlyRate: number;
  rateSource: "historical" | "fallback";
  startMonth: string;
}

export function GoalSimulatorChart({
  boxName,
  currentValueCents,
  initialTargetCents,
  initialMonthlyContributionCents,
  initialMonthlyRate,
  rateSource,
  startMonth,
}: GoalSimulatorChartProps) {
  const [contributionInput, setContributionInput] = useState<string>(
    String(
      Math.max(
        100,
        Math.round(fromCents(initialMonthlyContributionCents || 50000))
      )
    )
  );
  const [ratePercentInput, setRatePercentInput] = useState<string>(
    (initialMonthlyRate * 100).toFixed(2)
  );
  const [targetInput, setTargetInput] = useState<string>(
    String(Math.round(fromCents(initialTargetCents)))
  );

  const parsedContributionCents = useMemo(() => {
    const num = Number(contributionInput.replace(",", "."));
    return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : 0;
  }, [contributionInput]);

  const parsedMonthlyRate = useMemo(() => {
    const num = Number(ratePercentInput.replace(",", "."));
    return Number.isFinite(num) ? num / 100 : initialMonthlyRate;
  }, [ratePercentInput, initialMonthlyRate]);

  const parsedTargetCents = useMemo(() => {
    const num = Number(targetInput.replace(",", "."));
    return Number.isFinite(num) && num > 0
      ? Math.round(num * 100)
      : initialTargetCents;
  }, [targetInput, initialTargetCents]);

  const simulation = useMemo(
    () =>
      simulateBoxGoal({
        currentValueCents,
        targetAmountCents: parsedTargetCents,
        monthlyContributionCents: parsedContributionCents,
        monthlyRate: parsedMonthlyRate,
        startMonth,
        maxMonths: 240,
      }),
    [
      currentValueCents,
      parsedTargetCents,
      parsedContributionCents,
      parsedMonthlyRate,
      startMonth,
    ]
  );

  const chartData = useMemo(() => {
    // Downsample gently if timeline is very long so Recharts stays crisp
    const points = simulation.timeline;
    const step = points.length > 60 ? Math.ceil(points.length / 60) : 1;
    const sampled = points.filter(
      (_, idx) => idx % step === 0 || idx === points.length - 1
    );
    return sampled.map((pt) => ({
      month: pt.referenceMonth,
      Saldo: fromCents(pt.balanceCents),
    }));
  }, [simulation.timeline]);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="sim-contrib">Aporte mensal (R$)</Label>
          <Input
            id="sim-contrib"
            type="number"
            min={0}
            step={50}
            value={contributionInput}
            onChange={(e) => setContributionInput(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="sim-rate">
            Taxa mensal (% a.m.){" "}
            <span className="text-xs font-normal text-muted-foreground">
              ({rateSource === "historical" ? "histórico" : "fallback"})
            </span>
          </Label>
          <Input
            id="sim-rate"
            type="number"
            step={0.05}
            value={ratePercentInput}
            onChange={(e) => setRatePercentInput(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="sim-target">Meta simulada (R$)</Label>
          <Input
            id="sim-target"
            type="number"
            min={100}
            step={500}
            value={targetInput}
            onChange={(e) => setTargetInput(e.target.value)}
          />
        </div>
      </div>

      {/* Simulation KPIs */}
      <div className="grid gap-3 rounded-lg border bg-muted/30 p-4 sm:grid-cols-4">
        <div>
          <p className="text-xs text-muted-foreground">Previsão da meta</p>
          <p className="text-base font-bold">
            {simulation.reachable
              ? simulation.monthsToGoal === 0
                ? "Meta atingida!"
                : `${simulation.estimatedGoalMonth} (${simulation.monthsToGoal} meses)`
              : "Acima de 20 anos"}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Saldo final</p>
          <p className="text-base font-bold">
            {formatBRL(simulation.finalBalanceCents)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Total em aportes</p>
          <p className="text-base font-semibold">
            {formatBRL(simulation.totalContributedCents)}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Total em juros</p>
          <p className="text-base font-semibold text-emerald-700">
            {formatBRL(simulation.totalYieldCents)}
          </p>
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={chartData}
            margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} />
            <YAxis
              tick={{ fontSize: 11 }}
              tickFormatter={(val: number) =>
                val >= 1000 ? `${(val / 1000).toFixed(0)}k` : String(val)
              }
              width={50}
            />
            <Tooltip
              formatter={(value) => {
                const numeric =
                  typeof value === "number" ? value : Number(value);
                return Number.isFinite(numeric)
                  ? formatBRL(Math.round(numeric * 100))
                  : "R$ 0,00";
              }}
              labelFormatter={(label) => `${boxName} — ${String(label)}`}
            />
            <ReferenceLine
              y={fromCents(parsedTargetCents)}
              stroke="#10b981"
              strokeDasharray="5 5"
              label={{
                value: "Meta",
                position: "insideTopRight",
                fill: "#047857",
                fontSize: 11,
              }}
            />
            <Area
              type="monotone"
              dataKey="Saldo"
              stroke="#0f172a"
              fill="#cbd5e1"
              fillOpacity={0.5}
              strokeWidth={2}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
