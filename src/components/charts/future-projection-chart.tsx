"use client";

import { useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { formatBRL, fromCents } from "@/lib/finance/money";
import { type MonthlyCashflowProjection } from "@/lib/finance/projections";
import { cn } from "@/lib/utils";

export interface ProjectionChartDatum extends MonthlyCashflowProjection {
  label: string;
}

interface FutureProjectionChartProps {
  data: ProjectionChartDatum[];
}

export function FutureProjectionChart({ data }: FutureProjectionChartProps) {
  const [horizon, setHorizon] = useState<3 | 6>(6);

  const visibleData = data.slice(0, horizon);

  const chartData = visibleData.map((item) => ({
    label: item.label,
    Parcelas: fromCents(item.installmentsCents),
    "Fixas pendentes": fromCents(item.recurringExpenseCents),
    "Receitas previstas": fromCents(item.projectedIncomeCents),
    "Saldo projetado": fromCents(item.projectedNetCents),
  }));

  const hasAnyData = visibleData.some(
    (item) =>
      item.projectedExpenseCents > 0 || item.projectedIncomeCents > 0
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Soma parcelas em aberto + recorrências ainda não confirmadas no mês
          (sem dupla contagem).
        </p>
        <div className="flex gap-1.5">
          <Button
            type="button"
            size="sm"
            variant={horizon === 3 ? "default" : "outline"}
            onClick={() => setHorizon(3)}
          >
            3 meses
          </Button>
          <Button
            type="button"
            size="sm"
            variant={horizon === 6 ? "default" : "outline"}
            onClick={() => setHorizon(6)}
          >
            6 meses
          </Button>
        </div>
      </div>

      {!hasAnyData ? (
        <div className="flex h-64 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
          Cadastre contas fixas em Recorrentes ou compras parceladas para ver a
          projeção futura.
        </div>
      ) : (
        <>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={chartData}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis
                  tick={{ fontSize: 12 }}
                  tickFormatter={(val: number) =>
                    Math.abs(val) >= 1000
                      ? `${(val / 1000).toFixed(0)}k`
                      : String(val)
                  }
                  width={52}
                />
                <Tooltip
                  formatter={(value) => {
                    const numeric =
                      typeof value === "number" ? value : Number(value);
                    return Number.isFinite(numeric)
                      ? formatBRL(Math.round(numeric * 100))
                      : "R$ 0,00";
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="Parcelas"
                  stackId="expenses"
                  fill="#f97316"
                  radius={[0, 0, 0, 0]}
                />
                <Bar
                  dataKey="Fixas pendentes"
                  stackId="expenses"
                  fill="#f43f5e"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="Receitas previstas"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                />
                <Line
                  type="monotone"
                  dataKey="Saldo projetado"
                  stroke="#0f172a"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Mês</th>
                  <th className="px-3 py-2 text-right font-medium">Parcelas</th>
                  <th className="px-3 py-2 text-right font-medium">Fixas</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Despesa Prev.
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Receita Prev.
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    Saldo Líquido
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {visibleData.map((row) => (
                  <tr key={row.referenceMonth}>
                    <td className="px-3 py-2 font-medium">{row.label}</td>
                    <td className="px-3 py-2 text-right">
                      {formatBRL(row.installmentsCents)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatBRL(row.recurringExpenseCents)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-rose-700">
                      {formatBRL(row.projectedExpenseCents)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-emerald-700">
                      {formatBRL(row.projectedIncomeCents)}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-2 text-right font-semibold",
                        row.projectedNetCents >= 0
                          ? "text-emerald-700"
                          : "text-rose-700"
                      )}
                    >
                      {formatBRL(row.projectedNetCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
