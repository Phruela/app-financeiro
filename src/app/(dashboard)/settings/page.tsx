import {
  SettingsManager,
  type BotConfigStatus,
  type SettingsAccount,
  type SettingsCategory,
  type SettingsCreditCard,
  type SettingsInvestmentBox,
} from "@/components/settings/settings-manager";
import { createClient } from "@/lib/supabase/server";

export default async function SettingsPage() {
  const supabase = await createClient();

  const [accountsRes, cardsRes, categoriesRes, boxesRes] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, type, initial_balance, is_active")
      .order("is_active", { ascending: false })
      .order("name", { ascending: true }),
    supabase
      .from("credit_cards")
      .select(
        "id, name, limit_amount, closing_day, due_day, default_account_id, is_active"
      )
      .order("is_active", { ascending: false })
      .order("name", { ascending: true }),
    supabase
      .from("categories")
      .select("id, name, type, keywords, color, icon")
      .order("type", { ascending: true })
      .order("name", { ascending: true }),
    supabase
      .from("investment_boxes")
      .select(
        "id, name, target_amount, default_annual_rate, default_account_id, is_active"
      )
      .order("is_active", { ascending: false })
      .order("name", { ascending: true }),
  ]);

  const botStatus: BotConfigStatus = {
    hasBotToken: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    hasWebhookSecret: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim()),
    hasAllowedUserId: Boolean(process.env.ALLOWED_TELEGRAM_USER_ID?.trim()),
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    appUrl: process.env.NEXT_PUBLIC_APP_URL?.trim() || null,
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Configurações</h1>
        <p className="text-sm text-muted-foreground">
          Gerencie contas, cartões, categorias, caixinhas e o status do bot do
          Telegram.
        </p>
      </div>

      <SettingsManager
        accounts={(accountsRes.data ?? []) as SettingsAccount[]}
        creditCards={(cardsRes.data ?? []) as SettingsCreditCard[]}
        categories={(categoriesRes.data ?? []) as SettingsCategory[]}
        investmentBoxes={(boxesRes.data ?? []) as SettingsInvestmentBox[]}
        botStatus={botStatus}
      />
    </div>
  );
}
