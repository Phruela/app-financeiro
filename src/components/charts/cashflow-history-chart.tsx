"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatBRL, fromCents } from "@/lib/finance/money";

export interface MonthlyHistoryDatum {
  referenceMonth: string;
  label: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}

interface CashflowHistoryChartProps {
  data: MonthlyHistoryDatum[];
}

export function CashflowHistoryChart({ data }: CashflowHistoryChartProps) {
  const hasAnyValue = data.some(
    (item) => item.incomeCents > 0 || item.expenseCents > 0
  );

  if (!hasAnyValue) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
        Ainda não há histórico confirmado nos últimos 6 meses.
      </div>
    );
  }

  const chartData = data.map((item) => ({
    label: item.label,
    Receitas: fromCents(item.incomeCents),
    Despesas: fromCents(item.expenseCents),
  }));

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={chartData}
          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="label" tick={{ fontSize: 12 }} />
          <YAxis
            tick={{ fontSize: 12 }}
            tickFormatter={(val: number) =>
              val >= 1000 ? `${(val / 1000).toFixed(0)}k` : String(val)
            }
            width={48}
          />
          <Tooltip
            formatter={(value) => {
              const numeric = typeof value === "number" ? value : Number(value);
              return Number.isFinite(numeric)
                ? formatBRL(Math.round(numeric * 100))
                : "R$ 0,00";
            }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Receitas" fill="#10b981" radius={[4, 4, 0, 0]} />
          <Bar dataKey="Despesas" fill="#f43f5e" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
