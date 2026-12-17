"use client";

import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { formatBRL, fromCents } from "@/lib/finance/money";

export interface CategoryExpenseDatum {
  categoryId: string;
  name: string;
  color: string;
  amountCents: number;
  percentage: number;
}

interface CategoryDonutChartProps {
  data: CategoryExpenseDatum[];
  totalExpenseCents: number;
}

export function CategoryDonutChart({
  data,
  totalExpenseCents,
}: CategoryDonutChartProps) {
  if (data.length === 0 || totalExpenseCents <= 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
        Nenhuma despesa confirmada neste mês.
      </div>
    );
  }

  const chartData = data.map((item) => ({
    ...item,
    value: fromCents(item.amountCents),
  }));

  return (
    <div className="grid items-center gap-6 md:grid-cols-2">
      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={56}
              outerRadius={90}
              paddingAngle={2}
            >
              {chartData.map((entry) => (
                <Cell key={entry.categoryId} fill={entry.color} />
              ))}
            </Pie>
            <Tooltip
              formatter={(value) => {
                const numeric = typeof value === "number" ? value : Number(value);
                return Number.isFinite(numeric)
                  ? formatBRL(Math.round(numeric * 100))
                  : "R$ 0,00";
              }}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>

      <div className="space-y-2.5">
        {data.slice(0, 8).map((item) => (
          <div
            key={item.categoryId}
            className="flex items-center justify-between gap-2 text-sm"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-3 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <span className="truncate font-medium">{item.name}</span>
            </div>
            <div className="shrink-0 text-right">
              <span className="font-semibold">
                {formatBRL(item.amountCents)}
              </span>
              <span className="ml-1.5 text-xs text-muted-foreground">
                ({item.percentage.toFixed(1).replace(".", ",")}%)
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
