-- ============================================================================
-- 001_initial_schema.sql
-- Initial schema, constraints, indexes, single-user RLS, and category seed
-- Source of truth: GEMINI.md (Section 3)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Accounts (checking, Pix, physical cash)
CREATE TABLE IF NOT EXISTS public.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('checking', 'cash')),
  initial_balance numeric(12,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Credit Cards
CREATE TABLE IF NOT EXISTS public.credit_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  limit_amount numeric(12,2) NOT NULL,
  closing_day int NOT NULL CHECK (closing_day BETWEEN 1 AND 28),
  due_day int NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  default_account_id uuid REFERENCES public.accounts(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Categories
CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('expense', 'income')),
  keywords text[] NOT NULL DEFAULT '{}',
  color text NOT NULL DEFAULT '#64748b',
  icon text
);

-- 4. Monthly Credit Card Invoices
CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES public.credit_cards(id),
  reference_month char(7) NOT NULL,
  closing_date date NOT NULL,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'paid')),
  paid_at timestamptz,
  UNIQUE (card_id, reference_month)
);

-- 5. Recurring Rules (fixed bills, recurring income, subscriptions)
CREATE TABLE IF NOT EXISTS public.recurring_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL DEFAULT 'expense' CHECK (type IN ('expense', 'income')),
  description text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  is_estimated boolean NOT NULL DEFAULT false,
  day_of_month int NOT NULL CHECK (day_of_month BETWEEN 1 AND 28),
  category_id uuid REFERENCES public.categories(id),
  account_id uuid REFERENCES public.accounts(id),
  credit_card_id uuid REFERENCES public.credit_cards(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (account_id IS NOT NULL AND credit_card_id IS NOT NULL)),
  CHECK (type <> 'income' OR credit_card_id IS NULL)
);

-- 6. Investment Boxes / Goals
CREATE TABLE IF NOT EXISTS public.investment_boxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  target_amount numeric(12,2) NOT NULL CHECK (target_amount > 0),
  default_annual_rate numeric(5,2) NOT NULL DEFAULT 10.00,
  default_account_id uuid REFERENCES public.accounts(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Transactions (Unified Ledger)
CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN (
    'expense', 'income', 'transfer', 'invoice_payment', 'box_deposit', 'box_withdrawal'
  )),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  description text NOT NULL,
  date date NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed')),
  category_id uuid REFERENCES public.categories(id),
  account_id uuid REFERENCES public.accounts(id),
  destination_account_id uuid REFERENCES public.accounts(id),
  credit_card_id uuid REFERENCES public.credit_cards(id),
  invoice_id uuid REFERENCES public.invoices(id),
  installment_group_id uuid,
  installment_number int,
  installment_total int,
  recurring_rule_id uuid REFERENCES public.recurring_rules(id),
  investment_box_id uuid REFERENCES public.investment_boxes(id),
  telegram_message_id bigint,
  raw_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    type <> 'transfer'
    OR (account_id IS NOT NULL AND destination_account_id IS NOT NULL AND account_id <> destination_account_id)
  ),
  CHECK (
    type <> 'expense'
    OR (
      (credit_card_id IS NOT NULL AND invoice_id IS NOT NULL AND account_id IS NULL)
      OR (credit_card_id IS NULL AND account_id IS NOT NULL)
    )
  ),
  CHECK (type <> 'income' OR account_id IS NOT NULL),
  CHECK (type <> 'invoice_payment' OR (account_id IS NOT NULL AND invoice_id IS NOT NULL)),
  CHECK (type NOT IN ('box_deposit', 'box_withdrawal') OR investment_box_id IS NOT NULL),
  CHECK (
    (installment_group_id IS NULL AND installment_number IS NULL AND installment_total IS NULL)
    OR (installment_group_id IS NOT NULL AND installment_number BETWEEN 1 AND installment_total)
  )
);

-- 8. Monthly Investment Checkpoints
CREATE TABLE IF NOT EXISTS public.investment_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  box_id uuid NOT NULL REFERENCES public.investment_boxes(id),
  reference_date date NOT NULL,
  reported_balance numeric(12,2) NOT NULL CHECK (reported_balance >= 0),
  net_contributions numeric(12,2) NOT NULL DEFAULT 0,
  yield_amount numeric(12,2) NOT NULL DEFAULT 0,
  yield_rate numeric(8,6) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed')),
  telegram_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (box_id, reference_date)
);

-- ============================================================================
-- Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_transactions_status_date
  ON public.transactions (status, date);

CREATE INDEX IF NOT EXISTS idx_transactions_date
  ON public.transactions (date);

CREATE INDEX IF NOT EXISTS idx_transactions_invoice_id
  ON public.transactions (invoice_id);

CREATE INDEX IF NOT EXISTS idx_transactions_installment_group_id
  ON public.transactions (installment_group_id);

CREATE INDEX IF NOT EXISTS idx_transactions_investment_box_date
  ON public.transactions (investment_box_id, date);

CREATE INDEX IF NOT EXISTS idx_transactions_recurring_rule_date
  ON public.transactions (recurring_rule_id, date);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_telegram_idempotency
  ON public.transactions (telegram_message_id, COALESCE(installment_number, 0))
  WHERE telegram_message_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_invoice_payment_unique
  ON public.transactions (invoice_id)
  WHERE type = 'invoice_payment' AND status = 'confirmed';

CREATE INDEX IF NOT EXISTS idx_investment_checkpoints_box_date
  ON public.investment_checkpoints (box_id, reference_date DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_investment_checkpoints_telegram_idempotency
  ON public.investment_checkpoints (telegram_message_id)
  WHERE telegram_message_id IS NOT NULL;

-- ============================================================================
-- Row Level Security (Single-user strict owner isolation)
-- IMPORTANT: Replace the UUID below with your Supabase Auth user UUID
--            (Authentication -> Users -> User UID) before running this script.
-- ============================================================================

ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investment_boxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investment_checkpoints ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  owner_user_id CONSTANT uuid := '00000000-0000-0000-0000-000000000000';
  target_table text;
  tables text[] := ARRAY[
    'accounts',
    'credit_cards',
    'categories',
    'invoices',
    'recurring_rules',
    'investment_boxes',
    'transactions',
    'investment_checkpoints'
  ];
BEGIN
  IF owner_user_id = '00000000-0000-0000-0000-000000000000'::uuid THEN
    RAISE EXCEPTION 'Substitua owner_user_id pelo UUID real do seu usuário no Supabase Auth antes de executar esta migration.';
  END IF;

  FOREACH target_table IN ARRAY tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS owner_full_access ON public.%I', target_table);
    EXECUTE format(
      'CREATE POLICY owner_full_access ON public.%I FOR ALL TO authenticated USING (auth.uid() = %L::uuid) WITH CHECK (auth.uid() = %L::uuid)',
      target_table,
      owner_user_id,
      owner_user_id
    );
  END LOOP;
END $$;

-- ============================================================================
-- Idempotent Seed: Default Categories (PT-BR)
-- ============================================================================

WITH seed_categories(name, type, keywords, color, icon) AS (
  VALUES
    -- Expense categories
    ('Alimentação', 'expense', ARRAY['almoço', 'almoco', 'jantar', 'café', 'cafe', 'lanche', 'ifood', 'restaurante', 'padaria', 'mercado', 'supermercado', 'açougue', 'acougue', 'hortifruti', 'pizza', 'hamburguer'], '#f97316', 'utensils'),
    ('Moradia', 'expense', ARRAY['aluguel', 'condominio', 'condomínio', 'luz', 'energia', 'agua', 'água', 'gas', 'gás', 'internet', 'iptu', 'reforma', 'manutencao', 'manutenção'], '#3b82f6', 'home'),
    ('Transporte', 'expense', ARRAY['uber', '99', 'gasolina', 'combustivel', 'combustível', 'etanol', 'estacionamento', 'pedagio', 'pedágio', 'onibus', 'ônibus', 'metro', 'metrô', 'mecanico', 'mecânico', 'ipva'], '#0ea5e9', 'car'),
    ('Saúde', 'expense', ARRAY['farmacia', 'farmácia', 'remedio', 'remédio', 'medico', 'médico', 'consulta', 'exame', 'dentista', 'plano de saude', 'academia', 'terapia'], '#ef4444', 'heart-pulse'),
    ('Lazer', 'expense', ARRAY['cinema', 'bar', 'show', 'viagem', 'hotel', 'ingresso', 'jogo', 'games', 'steam', 'passeio', 'churrasco'], '#a855f7', 'gamepad-2'),
    ('Assinaturas', 'expense', ARRAY['netflix', 'spotify', 'youtube', 'amazon prime', 'prime', 'icloud', 'chatgpt', 'gemini', 'disney', 'max', 'globoplay', 'assinatura'], '#6366f1', 'repeat'),
    ('Compras', 'expense', ARRAY['roupa', 'tenis', 'tênis', 'sapato', 'amazon', 'mercado livre', 'shopee', 'eletronico', 'eletrônico', 'presente', 'shopping'], '#ec4899', 'shopping-bag'),
    ('Educação', 'expense', ARRAY['curso', 'livro', 'faculdade', 'pos', 'pós', 'ingles', 'inglês', 'udemy', 'alura', 'material'], '#14b8a6', 'graduation-cap'),
    ('Outros Gastos', 'expense', ARRAY['outros', 'diversos', 'taxa', 'tarifa', 'imposto'], '#64748b', 'tag'),

    -- Income categories
    ('Salário', 'income', ARRAY['salario', 'salário', 'pagamento', 'holerite', 'adiantamento', 'vale', '13', 'decimo terceiro'], '#10b981', 'briefcase'),
    ('Freelance', 'income', ARRAY['freela', 'freelance', 'projeto', 'consultoria', 'servico', 'serviço', 'bico'], '#22c55e', 'laptop'),
    ('Rendimentos', 'income', ARRAY['dividendo', 'dividendos', 'rendimento', 'juros', 'jcp', 'cashback'], '#059669', 'trending-up'),
    ('Outras Receitas', 'income', ARRAY['reembolso', 'venda', 'pix recebido', 'presente', 'bonus', 'bônus', 'restituicao', 'restituição'], '#84cc16', 'plus-circle')
)
INSERT INTO public.categories (name, type, keywords, color, icon)
SELECT sc.name, sc.type, sc.keywords, sc.color, sc.icon
FROM seed_categories sc
WHERE NOT EXISTS (
  SELECT 1
  FROM public.categories c
  WHERE c.name = sc.name AND c.type = sc.type
);
