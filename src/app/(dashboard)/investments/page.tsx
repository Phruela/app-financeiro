import {
  InvestmentsManager,
  type AccountOption,
  type CheckpointViewModel,
  type InvestmentBoxViewModel,
} from "@/components/investments/investments-manager";
import { getCurrentReferenceMonthBRT, getTodayBRT } from "@/lib/date";
import {
  type BoxTransaction,
  type CheckpointRecord,
} from "@/lib/finance/checkpoints";
import { calculateBoxIndicators } from "@/lib/finance/projections";
import { createClient } from "@/lib/supabase/server";

export default async function InvestmentsPage() {
  const supabase = await createClient();
  const todayBRT = getTodayBRT();
  const currentMonth = getCurrentReferenceMonthBRT();

  const [boxesRes, checkpointsRes, txRes, accountsRes] = await Promise.all([
    supabase
      .from("investment_boxes")
      .select(
        "id, name, target_amount, default_annual_rate, default_account_id"
      )
      .eq("is_active", true)
      .order("name", { ascending: true }),
    supabase
      .from("investment_checkpoints")
      .select(
        "id, box_id, reference_date, reported_balance, net_contributions, yield_amount, yield_rate, status"
      )
      .order("reference_date", { ascending: false }),
    supabase
      .from("transactions")
      .select("investment_box_id, type, amount, date, status")
      .eq("status", "confirmed")
      .in("type", ["box_deposit", "box_withdrawal"])
      .not("investment_box_id", "is", null),
    supabase
      .from("accounts")
      .select("id, name")
      .eq("is_active", true)
      .order("name", { ascending: true }),
  ]);

  const rawBoxes = (boxesRes.data ?? []) as Array<{
    id: string;
    name: string;
    target_amount: string | number;
    default_annual_rate: string | number;
    default_account_id: string | null;
  }>;
  const allCheckpoints = (checkpointsRes.data ?? []) as CheckpointViewModel[];
  const allBoxTxs = (txRes.data ?? []) as Array<
    BoxTransaction & { investment_box_id: string }
  >;

  const boxes: InvestmentBoxViewModel[] = rawBoxes.map((box) => {
    const boxCheckpoints = allCheckpoints.filter(
      (cp) => cp.box_id === box.id
    ) as CheckpointRecord[];
    const boxTxs = allBoxTxs.filter((tx) => tx.investment_box_id === box.id);

    return {
      ...box,
      indicators: calculateBoxIndicators({
        targetAmount: box.target_amount,
        defaultAnnualRatePercent: Number(box.default_annual_rate),
        checkpoints: boxCheckpoints,
        transactions: boxTxs,
        currentReferenceMonth: currentMonth,
      }),
    };
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Caixinhas e Metas
        </h1>
        <p className="text-sm text-muted-foreground">
          Acompanhe o rendimento real por checkpoints mensais (Modified Dietz),
          confirme registros do Telegram e simule o alcance das suas metas.
        </p>
      </div>

      <InvestmentsManager
        boxes={boxes}
        checkpoints={allCheckpoints}
        accounts={(accountsRes.data ?? []) as AccountOption[]}
        todayBRT={todayBRT}
        currentMonth={currentMonth}
      />
    </div>
  );
}
