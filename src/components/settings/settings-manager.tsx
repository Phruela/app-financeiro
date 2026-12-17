"use client";

import { useState, useTransition } from "react";
import {
  Bot,
  CheckCircle2,
  CreditCard,
  Pencil,
  PiggyBank,
  Power,
  Tag,
  Trash2,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  createAccountAction,
  createCategoryAction,
  createCreditCardAction,
  createInvestmentBoxAction,
  deleteCategoryAction,
  toggleAccountActiveAction,
  toggleCreditCardActiveAction,
  toggleInvestmentBoxActiveAction,
  updateAccountAction,
  updateCategoryAction,
  updateCreditCardAction,
  updateInvestmentBoxAction,
  type ActionResult,
} from "@/actions/settings";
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
import { formatBRLFromAmount } from "@/lib/finance/money";
import { cn } from "@/lib/utils";

export interface SettingsAccount {
  id: string;
  name: string;
  type: "checking" | "cash";
  initial_balance: string | number;
  is_active: boolean;
}

export interface SettingsCreditCard {
  id: string;
  name: string;
  limit_amount: string | number;
  closing_day: number;
  due_day: number;
  default_account_id: string | null;
  is_active: boolean;
}

export interface SettingsCategory {
  id: string;
  name: string;
  type: "expense" | "income";
  keywords: string[];
  color: string;
  icon: string | null;
}

export interface SettingsInvestmentBox {
  id: string;
  name: string;
  target_amount: string | number;
  default_annual_rate: string | number;
  default_account_id: string | null;
  is_active: boolean;
}

export interface BotConfigStatus {
  hasBotToken: boolean;
  hasWebhookSecret: boolean;
  hasAllowedUserId: boolean;
  hasGeminiKey: boolean;
  appUrl: string | null;
}

interface SettingsManagerProps {
  accounts: SettingsAccount[];
  creditCards: SettingsCreditCard[];
  categories: SettingsCategory[];
  investmentBoxes: SettingsInvestmentBox[];
  botStatus: BotConfigStatus;
}

type SettingsTab = "accounts" | "cards" | "categories" | "boxes" | "bot";

const TABS: Array<{
  id: SettingsTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "accounts", label: "Contas", icon: Wallet },
  { id: "cards", label: "Cartões", icon: CreditCard },
  { id: "categories", label: "Categorias", icon: Tag },
  { id: "boxes", label: "Caixinhas", icon: PiggyBank },
  { id: "bot", label: "Bot Telegram", icon: Bot },
];

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

export function SettingsManager({
  accounts,
  creditCards,
  categories,
  investmentBoxes,
  botStatus,
}: SettingsManagerProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("accounts");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const [editingAccount, setEditingAccount] = useState<SettingsAccount | null>(
    null
  );
  const [editingCard, setEditingCard] = useState<SettingsCreditCard | null>(
    null
  );
  const [editingCategory, setEditingCategory] =
    useState<SettingsCategory | null>(null);
  const [editingBox, setEditingBox] = useState<SettingsInvestmentBox | null>(
    null
  );

  const activeAccounts = accounts.filter((acc) => acc.is_active);
  const accountNameById = new Map(accounts.map((acc) => [acc.id, acc.name]));

  function runAction(
    fn: () => Promise<ActionResult>,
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
          message: result.error ?? "Ocorreu um erro inesperado.",
        });
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 border-b pb-3">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              type="button"
              variant={active ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setActiveTab(tab.id);
                setFeedback(null);
              }}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </Button>
          );
        })}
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

      {/* ACCOUNTS TAB */}
      {activeTab === "accounts" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">
                {editingAccount ? "Editar conta" : "Nova conta"}
              </CardTitle>
              <CardDescription>
                Conta corrente, Pix ou carteira física.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                key={editingAccount?.id ?? "new-account"}
                action={(formData) => {
                  if (editingAccount) {
                    formData.set("id", editingAccount.id);
                    runAction(
                      () => updateAccountAction(formData),
                      "Conta atualizada com sucesso.",
                      () => setEditingAccount(null)
                    );
                  } else {
                    runAction(
                      () => createAccountAction(formData),
                      "Conta criada com sucesso."
                    );
                  }
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="account-name">Nome</Label>
                  <Input
                    id="account-name"
                    name="name"
                    placeholder="Ex: Inter, Carteira"
                    defaultValue={editingAccount?.name ?? ""}
                    required
                    disabled={isPending}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="account-type">Tipo</Label>
                  <select
                    id="account-type"
                    name="type"
                    defaultValue={editingAccount?.type ?? "checking"}
                    className={SELECT_CLASS}
                    disabled={isPending}
                  >
                    <option value="checking">Conta corrente / Pix</option>
                    <option value="cash">Dinheiro / Carteira</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="account-balance">Saldo inicial (R$)</Label>
                  <Input
                    id="account-balance"
                    name="initial_balance"
                    placeholder="0,00"
                    defaultValue={
                      editingAccount ? String(editingAccount.initial_balance) : "0"
                    }
                    disabled={isPending}
                  />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={isPending} className="flex-1">
                    {editingAccount ? "Salvar alterações" : "Adicionar conta"}
                  </Button>
                  {editingAccount ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditingAccount(null)}
                      disabled={isPending}
                    >
                      Cancelar
                    </Button>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="text-base">Contas cadastradas</CardTitle>
              <CardDescription>
                Contas desativadas preservam o histórico contábil.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma conta cadastrada ainda.
                </p>
              ) : (
                accounts.map((acc) => (
                  <div
                    key={acc.id}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-lg border p-3",
                      !acc.is_active && "opacity-60"
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {acc.name}{" "}
                        {!acc.is_active ? (
                          <span className="text-xs font-normal text-muted-foreground">
                            (inativa)
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {acc.type === "checking"
                          ? "Conta corrente / Pix"
                          : "Carteira física"}{" "}
                        • Saldo inicial:{" "}
                        {formatBRLFromAmount(acc.initial_balance)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Editar ${acc.name}`}
                        onClick={() => setEditingAccount(acc)}
                        disabled={isPending}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={
                          acc.is_active
                            ? `Desativar ${acc.name}`
                            : `Reativar ${acc.name}`
                        }
                        onClick={() =>
                          runAction(
                            () =>
                              toggleAccountActiveAction(acc.id, !acc.is_active),
                            acc.is_active
                              ? "Conta desativada."
                              : "Conta reativada."
                          )
                        }
                        disabled={isPending}
                      >
                        <Power className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* CREDIT CARDS TAB */}
      {activeTab === "cards" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">
                {editingCard ? "Editar cartão" : "Novo cartão de crédito"}
              </CardTitle>
              <CardDescription>
                Informe dias de fechamento e vencimento (1 a 28).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                key={editingCard?.id ?? "new-card"}
                action={(formData) => {
                  if (editingCard) {
                    formData.set("id", editingCard.id);
                    runAction(
                      () => updateCreditCardAction(formData),
                      "Cartão atualizado com sucesso.",
                      () => setEditingCard(null)
                    );
                  } else {
                    runAction(
                      () => createCreditCardAction(formData),
                      "Cartão criado com sucesso."
                    );
                  }
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="card-name">Nome do cartão</Label>
                  <Input
                    id="card-name"
                    name="name"
                    placeholder="Ex: Nubank, Inter Black"
                    defaultValue={editingCard?.name ?? ""}
                    required
                    disabled={isPending}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="card-limit">Limite total (R$)</Label>
                  <Input
                    id="card-limit"
                    name="limit_amount"
                    placeholder="5000,00"
                    defaultValue={
                      editingCard ? String(editingCard.limit_amount) : ""
                    }
                    required
                    disabled={isPending}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="card-closing">Fechamento</Label>
                    <Input
                      id="card-closing"
                      name="closing_day"
                      type="number"
                      min={1}
                      max={28}
                      defaultValue={editingCard?.closing_day ?? 25}
                      required
                      disabled={isPending}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="card-due">Vencimento</Label>
                    <Input
                      id="card-due"
                      name="due_day"
                      type="number"
                      min={1}
                      max={28}
                      defaultValue={editingCard?.due_day ?? 5}
                      required
                      disabled={isPending}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="card-default-account">
                    Conta padrão p/ pagamento
                  </Label>
                  <select
                    id="card-default-account"
                    name="default_account_id"
                    defaultValue={editingCard?.default_account_id ?? ""}
                    className={SELECT_CLASS}
                    disabled={isPending}
                  >
                    <option value="">Nenhuma</option>
                    {activeAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={isPending} className="flex-1">
                    {editingCard ? "Salvar alterações" : "Adicionar cartão"}
                  </Button>
                  {editingCard ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditingCard(null)}
                      disabled={isPending}
                    >
                      Cancelar
                    </Button>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="text-base">Cartões cadastrados</CardTitle>
              <CardDescription>
                Use nomes curtos para agilizar os lançamentos no Telegram.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {creditCards.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum cartão cadastrado ainda.
                </p>
              ) : (
                creditCards.map((card) => (
                  <div
                    key={card.id}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-lg border p-3",
                      !card.is_active && "opacity-60"
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {card.name}{" "}
                        {!card.is_active ? (
                          <span className="text-xs font-normal text-muted-foreground">
                            (inativo)
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Limite: {formatBRLFromAmount(card.limit_amount)} • Fecha
                        dia {card.closing_day} • Vence dia {card.due_day}
                        {card.default_account_id
                          ? ` • Pagto: ${accountNameById.get(card.default_account_id) ?? "—"}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Editar ${card.name}`}
                        onClick={() => setEditingCard(card)}
                        disabled={isPending}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={
                          card.is_active
                            ? `Desativar ${card.name}`
                            : `Reativar ${card.name}`
                        }
                        onClick={() =>
                          runAction(
                            () =>
                              toggleCreditCardActiveAction(
                                card.id,
                                !card.is_active
                              ),
                            card.is_active
                              ? "Cartão desativado."
                              : "Cartão reativado."
                          )
                        }
                        disabled={isPending}
                      >
                        <Power className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* CATEGORIES TAB */}
      {activeTab === "categories" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">
                {editingCategory ? "Editar categoria" : "Nova categoria"}
              </CardTitle>
              <CardDescription>
                Palavras-chave ajudam o bot a categorizar gastos automaticamente.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                key={editingCategory?.id ?? "new-category"}
                action={(formData) => {
                  if (editingCategory) {
                    formData.set("id", editingCategory.id);
                    runAction(
                      () => updateCategoryAction(formData),
                      "Categoria atualizada com sucesso.",
                      () => setEditingCategory(null)
                    );
                  } else {
                    runAction(
                      () => createCategoryAction(formData),
                      "Categoria criada com sucesso."
                    );
                  }
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="cat-name">Nome</Label>
                  <Input
                    id="cat-name"
                    name="name"
                    placeholder="Ex: Alimentação"
                    defaultValue={editingCategory?.name ?? ""}
                    required
                    disabled={isPending}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cat-type">Tipo</Label>
                    <select
                      id="cat-type"
                      name="type"
                      defaultValue={editingCategory?.type ?? "expense"}
                      className={SELECT_CLASS}
                      disabled={isPending}
                    >
                      <option value="expense">Despesa</option>
                      <option value="income">Receita</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cat-color">Cor</Label>
                    <Input
                      id="cat-color"
                      name="color"
                      type="color"
                      defaultValue={editingCategory?.color ?? "#64748b"}
                      className="h-9 cursor-pointer p-1"
                      disabled={isPending}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cat-keywords">
                    Palavras-chave (separadas por vírgula)
                  </Label>
                  <Input
                    id="cat-keywords"
                    name="keywords"
                    placeholder="almoço, ifood, mercado"
                    defaultValue={editingCategory?.keywords.join(", ") ?? ""}
                    disabled={isPending}
                  />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={isPending} className="flex-1">
                    {editingCategory ? "Salvar alterações" : "Adicionar categoria"}
                  </Button>
                  {editingCategory ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditingCategory(null)}
                      disabled={isPending}
                    >
                      Cancelar
                    </Button>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="text-base">
                Categorias ({categories.length})
              </CardTitle>
              <CardDescription>
                Despesas e receitas usadas no painel e no parser do bot.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color }}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {cat.name}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          ({cat.type === "expense" ? "Despesa" : "Receita"})
                        </span>
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {cat.keywords.length > 0
                          ? cat.keywords.join(", ")
                          : "Sem palavras-chave"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Editar ${cat.name}`}
                      onClick={() => setEditingCategory(cat)}
                      disabled={isPending}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Excluir ${cat.name}`}
                      onClick={() =>
                        runAction(
                          () => deleteCategoryAction(cat.id),
                          "Categoria excluída."
                        )
                      }
                      disabled={isPending}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* INVESTMENT BOXES TAB */}
      {activeTab === "boxes" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-base">
                {editingBox ? "Editar caixinha" : "Nova caixinha / objetivo"}
              </CardTitle>
              <CardDescription>
                Objetivos financeiros com meta e taxa anual de referência.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                key={editingBox?.id ?? "new-box"}
                action={(formData) => {
                  if (editingBox) {
                    formData.set("id", editingBox.id);
                    runAction(
                      () => updateInvestmentBoxAction(formData),
                      "Caixinha atualizada com sucesso.",
                      () => setEditingBox(null)
                    );
                  } else {
                    runAction(
                      () => createInvestmentBoxAction(formData),
                      "Caixinha criada com sucesso."
                    );
                  }
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="box-name">Nome</Label>
                  <Input
                    id="box-name"
                    name="name"
                    placeholder="Ex: Reserva de Emergência"
                    defaultValue={editingBox?.name ?? ""}
                    required
                    disabled={isPending}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="box-target">Meta (R$)</Label>
                    <Input
                      id="box-target"
                      name="target_amount"
                      placeholder="20000,00"
                      defaultValue={
                        editingBox ? String(editingBox.target_amount) : ""
                      }
                      required
                      disabled={isPending}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="box-rate">Taxa fallback (% a.a.)</Label>
                    <Input
                      id="box-rate"
                      name="default_annual_rate"
                      placeholder="10.00"
                      defaultValue={
                        editingBox ? String(editingBox.default_annual_rate) : "10"
                      }
                      required
                      disabled={isPending}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="box-default-account">
                    Conta padrão p/ aportes e resgates
                  </Label>
                  <select
                    id="box-default-account"
                    name="default_account_id"
                    defaultValue={editingBox?.default_account_id ?? ""}
                    className={SELECT_CLASS}
                    disabled={isPending}
                  >
                    <option value="">Nenhuma (informar manualmente)</option>
                    {activeAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <Button type="submit" disabled={isPending} className="flex-1">
                    {editingBox ? "Salvar alterações" : "Adicionar caixinha"}
                  </Button>
                  {editingBox ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditingBox(null)}
                      disabled={isPending}
                    >
                      Cancelar
                    </Button>
                  ) : null}
                </div>
              </form>
            </CardContent>
          </Card>

          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="text-base">Caixinhas cadastradas</CardTitle>
              <CardDescription>
                Aportes via Telegram: <code>inv 500 reserva [inter]</code> e
                checkpoint: <code>saldo reserva 12450</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {investmentBoxes.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhuma caixinha cadastrada ainda.
                </p>
              ) : (
                investmentBoxes.map((box) => (
                  <div
                    key={box.id}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-lg border p-3",
                      !box.is_active && "opacity-60"
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {box.name}{" "}
                        {!box.is_active ? (
                          <span className="text-xs font-normal text-muted-foreground">
                            (inativa)
                          </span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Meta: {formatBRLFromAmount(box.target_amount)} • Taxa
                        padrão: {box.default_annual_rate}% a.a.
                        {box.default_account_id
                          ? ` • Conta: ${accountNameById.get(box.default_account_id) ?? "—"}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Editar ${box.name}`}
                        onClick={() => setEditingBox(box)}
                        disabled={isPending}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={
                          box.is_active
                            ? `Desativar ${box.name}`
                            : `Reativar ${box.name}`
                        }
                        onClick={() =>
                          runAction(
                            () =>
                              toggleInvestmentBoxActiveAction(
                                box.id,
                                !box.is_active
                              ),
                            box.is_active
                              ? "Caixinha desativada."
                              : "Caixinha reativada."
                          )
                        }
                        disabled={isPending}
                      >
                        <Power className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* BOT TELEGRAM TAB */}
      {activeTab === "bot" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Status do Bot do Telegram e IA
            </CardTitle>
            <CardDescription>
              Verificação das variáveis de ambiente necessárias para o webhook
              em <code>POST /api/telegram/webhook</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ul className="space-y-2 text-sm">
              {[
                { label: "TELEGRAM_BOT_TOKEN", ok: botStatus.hasBotToken },
                {
                  label: "TELEGRAM_WEBHOOK_SECRET",
                  ok: botStatus.hasWebhookSecret,
                },
                {
                  label: "ALLOWED_TELEGRAM_USER_ID",
                  ok: botStatus.hasAllowedUserId,
                },
                {
                  label: "GEMINI_API_KEY (fallback de texto livre)",
                  ok: botStatus.hasGeminiKey,
                },
              ].map((item) => (
                <li
                  key={item.label}
                  className="flex items-center justify-between rounded-md border px-3 py-2"
                >
                  <span className="font-mono text-xs">{item.label}</span>
                  {item.ok ? (
                    <span className="flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      Configurada
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-xs font-medium text-amber-700">
                      <XCircle className="h-4 w-4" />
                      Pendente
                    </span>
                  )}
                </li>
              ))}
            </ul>

            <div className="space-y-1.5 rounded-md bg-muted/60 p-3 text-xs">
              <p className="font-medium text-foreground">
                URL do Webhook esperada:
              </p>
              <code className="block break-all text-muted-foreground">
                {botStatus.appUrl
                  ? `${botStatus.appUrl.replace(/\/$/, "")}/api/telegram/webhook`
                  : "https://seu-dominio.vercel.app/api/telegram/webhook"}
              </code>
              <p className="pt-2 text-muted-foreground">
                Comandos suportados: <code>/saldo</code>, <code>/faturas</code>,{" "}
                <code>/hoje</code>, <code>/caixinhas</code> e{" "}
                <code>/ajuda</code>.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
