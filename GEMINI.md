# GEMINI.md — App de Finanças Pessoais (Telegram + Painel Web)

## 1. Visão Geral do Projeto

Aplicação pessoal (*single-user*) para controle financeiro completo com foco em **entrada manual ultrarrápida** e **custo zero de hospedagem na nuvem**. Não utiliza APIs bancárias (Open Finance), leitura de notificações ou parsing de e-mails.

O sistema opera em duas frentes conectadas ao mesmo banco de dados:
1. **Bot privado no Telegram:** captura gastos, receitas, transferências, aportes/resgates e checkpoints mensais via texto livre ou comandos curtos, com confirmação por botões inline.
2. **Painel Web responsivo:** autenticação pessoal para gestão de contas, cartões/faturas, contas fixas, gráficos de fluxo de caixa, previsão de comprometimento futuro (3 a 6 meses) e acompanhamento de caixinhas/investimentos com simulador de metas.

---

## 2. Stack Tecnológica (100% Free Tier)

| Camada | Tecnologia | Uso no Projeto |
| :--- | :--- | :--- |
| **Framework Full-Stack** | Next.js (App Router) + TypeScript (`strict: true`) | Painel Web, Server Actions e rotas de API (Webhook + Cron) em repositório único. |
| **UI e Gráficos** | Tailwind CSS + shadcn/ui + Recharts | Interface responsiva (desktop/mobile) e gráficos financeiros/projeções. |
| **Banco de Dados e Auth** | Supabase (PostgreSQL + Supabase Auth + RLS) | Persistência relacional, login único e isolamento estrito ao usuário dono. |
| **Bot de Captura** | Telegram Bot API (Webhook) | Entrada rápida de lançamentos, consultas `/comando` e botões inline. |
| **Parser de Texto** | Regex + Gemini API (`gemini-2.5-flash` / tier gratuito) | Regex trata formatos diretos sem custo; Gemini faz fallback para frases livres com `thinkingBudget: 0` e Structured Outputs (`responseMimeType: "application/json"` + `responseSchema`). |
| **Validação** | Zod | Validação estrita de Server Actions, payloads do Telegram e respostas do Gemini. |
| **Testes** | Vitest | Testes unitários obrigatórios para toda a matemática financeira em `src/lib/finance/` e o parser em `src/lib/parser/`. |
| **Hospedagem e Agendamento** | Vercel (Plano Hobby) + `vercel.json` | Deploy contínuo via Git e execução do Cron diário. |

---

## 3. Modelo de Dados (PostgreSQL / Supabase)

**Convenções obrigatórias de banco:**
- Todas as chaves primárias são `uuid` (`gen_random_uuid()`).
- Todos os valores monetários usam `numeric(12,2)` (nunca `float` ou `double precision`). Taxas percentuais mensais de checkpoint usam `numeric(8,6)`.
- `transactions.amount` é **sempre positivo** (`CHECK (amount > 0)`); a direção contábil é definida exclusivamente por `transactions.type`.
- Datas de calendário usam `date` e **sempre** seguem o fuso `America/Sao_Paulo` via helper centralizado (`src/lib/date.ts`); marcações de tempo usam `timestamptz`.
- **RLS *single-user* em duas camadas:** (1) desabilitar signups públicos no painel do Supabase Auth e (2) ativar RLS em todas as tabelas restringindo leitura/escrita explicitamente ao UUID do usuário dono (`auth.uid() = '<OWNER_USER_ID>'`), **nunca** usando apenas `auth.role() = 'authenticated'`.
- **Soft-delete obrigatório:** entidades com `is_active` (`accounts`, `credit_cards`, `recurring_rules`, `investment_boxes`) nunca sofrem `DELETE` físico; desativar via `is_active = false` para preservar o histórico contábil.

```sql
-- 1. Contas (corrente, Pix, carteira física)
accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,                       -- ex: "Inter", "Carteira"
  type text NOT NULL CHECK (type IN ('checking', 'cash')),
  initial_balance numeric(12,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
)

-- 2. Cartões de Crédito
credit_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,                       -- ex: "Nubank"
  limit_amount numeric(12,2) NOT NULL,
  closing_day int NOT NULL CHECK (closing_day BETWEEN 1 AND 28),
  due_day int NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  default_account_id uuid REFERENCES accounts(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
)

-- 3. Categorias
categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,                       -- ex: "Alimentação"
  type text NOT NULL CHECK (type IN ('expense', 'income')),
  keywords text[] NOT NULL DEFAULT '{}',    -- ex: ['almoço', 'ifood', 'mercado']
  color text NOT NULL DEFAULT '#64748b',
  icon text
)

-- 4. Faturas Mensais de Cartão
invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES credit_cards(id),
  reference_month char(7) NOT NULL,         -- formato 'YYYY-MM'
  closing_date date NOT NULL,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'paid')),
  paid_at timestamptz,
  UNIQUE (card_id, reference_month)
)

-- 5. Contas Fixas, Receitas Recorrentes e Assinaturas
recurring_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL DEFAULT 'expense' CHECK (type IN ('expense', 'income')),
  description text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  is_estimated boolean NOT NULL DEFAULT false, -- true para contas variáveis (ex: luz)
  day_of_month int NOT NULL CHECK (day_of_month BETWEEN 1 AND 28),
  category_id uuid REFERENCES categories(id),
  account_id uuid REFERENCES accounts(id),
  credit_card_id uuid REFERENCES credit_cards(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT (account_id IS NOT NULL AND credit_card_id IS NOT NULL)),
  CHECK (type <> 'income' OR credit_card_id IS NULL)
)

-- 6. Caixinhas / Objetivos de Investimento
investment_boxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,                       -- ex: "Reserva de Emergência"
  target_amount numeric(12,2) NOT NULL CHECK (target_amount > 0),
  default_annual_rate numeric(5,2) NOT NULL DEFAULT 10.00, -- % a.a. fallback sem histórico
  default_account_id uuid REFERENCES accounts(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
)

-- 7. Transações (Livro-Razão Unificado)
transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN (
    'expense', 'income', 'transfer', 'invoice_payment', 'box_deposit', 'box_withdrawal'
  )),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  description text NOT NULL,
  date date NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed')),
  category_id uuid REFERENCES categories(id),
  account_id uuid REFERENCES accounts(id),
  destination_account_id uuid REFERENCES accounts(id), -- apenas para 'transfer'
  credit_card_id uuid REFERENCES credit_cards(id),
  invoice_id uuid REFERENCES invoices(id),
  installment_group_id uuid,                -- agrupa parcelas da mesma compra
  installment_number int,                   -- 1..N
  installment_total int,                    -- N
  recurring_rule_id uuid REFERENCES recurring_rules(id),
  investment_box_id uuid REFERENCES investment_boxes(id),
  telegram_message_id bigint,               -- idempotência contra retries do webhook
  raw_message text,                         -- mensagem original enviada no Telegram
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (type <> 'transfer' OR (account_id IS NOT NULL AND destination_account_id IS NOT NULL AND account_id <> destination_account_id)),
  CHECK (type <> 'expense' OR ((credit_card_id IS NOT NULL AND invoice_id IS NOT NULL AND account_id IS NULL) OR (credit_card_id IS NULL AND account_id IS NOT NULL))),
  CHECK (type <> 'income' OR account_id IS NOT NULL),
  CHECK (type <> 'invoice_payment' OR (account_id IS NOT NULL AND invoice_id IS NOT NULL)),
  CHECK (type NOT IN ('box_deposit', 'box_withdrawal') OR investment_box_id IS NOT NULL),
  CHECK ((installment_group_id IS NULL AND installment_number IS NULL AND installment_total IS NULL)
    OR (installment_group_id IS NOT NULL AND installment_number BETWEEN 1 AND installment_total))
)

-- 8. Checkpoints Mensais de Saldo das Caixinhas
investment_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  box_id uuid NOT NULL REFERENCES investment_boxes(id),
  reference_date date NOT NULL,
  reported_balance numeric(12,2) NOT NULL CHECK (reported_balance >= 0),
  net_contributions numeric(12,2) NOT NULL DEFAULT 0, -- aportes - resgates desde o último checkpoint
  yield_amount numeric(12,2) NOT NULL DEFAULT 0,      -- ganho real em R$ no período
  yield_rate numeric(8,6) NOT NULL DEFAULT 0,         -- rentabilidade decimal normalizada (ex: 0.008500 = 0,85%)
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed')),
  telegram_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (box_id, reference_date)
)
```

**Índices obrigatórios em `001_initial_schema.sql`:**
- `transactions (status, date)` — consultas de extrato, fluxo mensal e `/hoje`.
- `transactions (invoice_id)` — soma de faturas e cálculo de limite disponível.
- `transactions (installment_group_id)` — confirmação/exclusão em lote de compras parceladas.
- `transactions (investment_box_id, date)` — cálculo de aportes/resgates entre checkpoints.
- `transactions (recurring_rule_id, date)` — prevenção de dupla contagem em projeções e lembretes do Cron.
- Índice único parcial de idempotência do Telegram em `transactions (telegram_message_id, COALESCE(installment_number, 0)) WHERE telegram_message_id IS NOT NULL` e em `investment_checkpoints (telegram_message_id) WHERE telegram_message_id IS NOT NULL`.
- Índice único parcial contra pagamento duplicado de fatura: `transactions (invoice_id) WHERE type = 'invoice_payment' AND status = 'confirmed'`.
- `investment_checkpoints (box_id, reference_date DESC)` — leitura rápida do último checkpoint confirmado.

---

## 4. Regras de Negócio Financeiras (Inegociáveis)

Toda a lógica abaixo deve residir como **funções puras** em `src/lib/finance/`, operando internamente em centavos inteiros para evitar erro de ponto flutuante, e cobertas por testes no Vitest.

1. **Saldos de contas e limite disponível (`balances.ts`):**
   - **Saldo atual da conta:** `initial_balance + SUM(income) + SUM(transfer onde destination_account_id = conta) + SUM(box_withdrawal) - SUM(expense sem credit_card_id) - SUM(transfer onde account_id = conta) - SUM(invoice_payment) - SUM(box_deposit)` (considerando apenas transações `status = 'confirmed'`).
   - **Limite disponível do cartão:** `limit_amount - SUM(expenses confirmed vinculadas ao cartão em faturas com status != 'paid')`, incluindo todas as parcelas futuras já lançadas.
2. **Zero dupla contagem no cartão de crédito:**
   - Compras no crédito entram como `expense` ligadas a `credit_card_id` + `invoice_id` (`account_id = null`) e **contam** nos relatórios de gastos por categoria e despesas mensais.
   - O pagamento da fatura cria uma transação `invoice_payment` ligada à `account_id` e à `invoice_id` (desconta do saldo da conta) e atualiza `invoices.status = 'paid'`, mas **nunca entra** nos gráficos de despesas mensais. Cada fatura admite no máximo um `invoice_payment` confirmado.
3. **Cálculo de mês de referência, vencimento e status da fatura (`invoices.ts`):**
   - Se o dia da compra for `< closing_day`, a compra entra na fatura cujo `closing_date` está no **mesmo mês** (`YYYY-MM`).
   - Se o dia da compra for `>= closing_day`, entra na fatura do **mês seguinte** (tratando corretamente virada de dezembro para janeiro).
   - **Cálculo de `due_date`:** se `due_day <= closing_day`, a data de vencimento (`due_date`) cai no **mês seguinte** ao `closing_date` (tratando virada de dezembro para janeiro); se `due_day > closing_day`, cai no mesmo mês do `closing_date`.
   - **Status efetivo da fatura:** se `status === 'paid'`, permanece `paid`; caso contrário, derivar `closed` quando `todayBRT >= closing_date` e `open` antes disso (o Cron diário também sincroniza `open` → `closed` no banco).
   - Se a linha da fatura ainda não existir em `invoices`, criá-la automaticamente antes de inserir a transação.
4. **Parcelamentos e arredondamento (`installments.ts`):**
   - Compras em `N` parcelas geram todas as `N` linhas em `transactions` de uma só vez, compartilhando o mesmo `installment_group_id`, distribuídas em `N` faturas mensais consecutivas.
   - Quando o valor não é divisível exatamente por `N`, os centavos residuais ficam na **parcela 1** (ex: `100.00 / 3` → `33.34`, `33.33`, `33.33`) para que a soma bata exatamente com o total.
   - Confirmar ou excluir um lançamento parcelado no Telegram (`pending`) atualiza/remove todo o `installment_group_id`.
5. **Isolamento de transferências e patrimônio:**
   - `transfer`, `box_deposit` e `box_withdrawal` alteram os saldos das contas e das caixinhas, mas **são ignorados** nos cálculos de Receita e Despesa do fluxo de caixa mensal.
   - `box_deposit` desconta de `account_id` (quando informada; caso contrário usa `investment_boxes.default_account_id`, se definido) e soma na caixinha; `box_withdrawal` faz o inverso.
6. **Caixinhas e Checkpoint Mensal (`checkpoints.ts` e `projections.ts`):**
   - Não cadastrar ativos individuais; o banco do usuário já diversifica a carteira.
   - Apenas checkpoints e transações com `status = 'confirmed'` entram nos cálculos de valor atual, rendimento e projeção.
   - Ao registrar um checkpoint (`reported_balance` na data `D`), somar as transações `confirmed` daquela caixinha no intervalo `(previous_date, D]`:
     - `net_contributions = SUM(box_deposit) - SUM(box_withdrawal)`
     - `yield_amount = reported_balance - (previous_balance + net_contributions)`
     - **Base ponderada (Modified Dietz):** para cada aporte (`+`) ou resgate (`-`) na data `d_i` dentro do período de `T` dias (`T = D - previous_date`), ponderar pelo tempo restante `w_i = (D - d_i) / T`, obtendo `base = previous_balance + SUM(fluxo_i * w_i)` (fallback `previous_balance + 0.5 * net_contributions` quando não houver datas granulares).
     - `r_periodo = base > 0 ? yield_amount / base : 0`
     - **Normalização mensal:** converter para taxa equivalente de 30 dias `yield_rate = (1 + r_periodo)^(30 / T) - 1` (no 1º checkpoint sem histórico ou quando `base <= 0`, `yield_amount = 0` e `yield_rate = 0`).
   - **Valor atual exibido da caixinha:** último `reported_balance` confirmado + `net_contributions` confirmados após a data desse checkpoint.
   - **Taxa de projeção:** média dos últimos 3 a 6 **checkpoints válidos** (`status = 'confirmed'`, com checkpoint anterior confirmado, intervalo `T >= 15` dias e `base > 0`); enquanto não houver histórico suficiente, converter `default_annual_rate` para taxa mensal equivalente `(1 + r_anual)^(1/12) - 1`.
   - **Indicadores obrigatórios por caixinha:** valor atual, `%` da meta, quanto falta (`max(0, target_amount - current_value)`), rendimento real do último mês, rendimento mensal estimado atual e data prevista para atingir a meta com base no aporte médio mensal.
7. **Previsão de fluxo futuro (3 a 6 meses):**
   - Para cada mês futuro, somar nas **despesas previstas**: (a) todas as parcelas já lançadas cuja fatura vence naquele mês + (b) todas as `recurring_rules` ativas com `type = 'expense'` que **ainda não possuam** transação confirmada vinculada (`recurring_rule_id`) naquele mês (evitando dupla contagem).
   - Somar separadamente nas **receitas previstas** as `recurring_rules` ativas com `type = 'income'` ainda não lançadas no mês, permitindo exibir tanto o comprometimento de despesas quanto o saldo líquido projetado.
8. **Ciclo de confirmação do Telegram:**
   - Todo lançamento (`transactions`) e checkpoint (`investment_checkpoints`) criado via bot nasce com `status = 'pending'`.
   - Apenas registros com `status = 'confirmed'` entram nos saldos, faturas consolidadas, gráficos e projeções.
   - Botões inline no card de resposta:
     - `Confirmar`: atualiza `status = 'confirmed'` (todo o `installment_group_id` no caso de parcelamentos) e edita a mensagem removendo os botões.
     - `Corrigir`: remove o rascunho `pending` (ou o grupo de parcelas) e responde com `ForceReply` contendo o texto original para reenvio rápido; o card também pode oferecer link direto para `/transactions?edit=<id>` no painel web.
     - `Excluir`: remove o rascunho `pending` (ou o grupo inteiro) e edita a mensagem confirmando a exclusão.

---

## 5. Bot do Telegram: Segurança e Gramática

### Segurança e Robustez do Webhook (`POST /api/telegram/webhook`)
- Validar **sempre** duas camadas antes de qualquer processamento:
  1. Cabeçalho `X-Telegram-Bot-Api-Secret-Token` comparado com `process.env.TELEGRAM_WEBHOOK_SECRET` via `crypto.timingSafeEqual` (retornar `401` se ausente ou inválido).
  2. ID do remetente (`message.from.id` ou `callback_query.from.id`) igual a `Number(process.env.ALLOWED_TELEGRAM_USER_ID)` (se falhar, retornar `200 OK` silenciosamente sem responder nem gravar nada).
- **Idempotência:** verificar `telegram_message_id` antes de inserir para ignorar retries automáticos do Telegram sem duplicar lançamentos.
- **Limites da Bot API:** manter `callback_data` sempre dentro de **64 bytes** usando prefixos curtos (ex: `c:<uuid>`, `e:<uuid>`, `d:<uuid>`). Sempre chamar `answerCallbackQuery` e editar a mensagem original (`editMessageText`) após `Confirmar` ou `Excluir` para impedir clique duplo.
- **Execução síncrona e timeout:** definir `export const maxDuration = 30` na rota do webhook, aplicar timeout explícito na chamada ao Gemini e enviar a resposta ao Telegram via `fetch` **antes** de retornar a `NextResponse`.

### Parser Híbrido (`src/lib/parser/`)
1. **Camada 1 — Regex (`regex-parser.ts`):** tenta reconhecer os padrões curtos abaixo com latência mínima e custo zero.
2. **Camada 2 — Gemini Fallback (`gemini-parser.ts`):** acionado apenas quando o Regex não casa (frases naturais como *"gastei 74 no mercado ontem no crédito"*). Usa `gemini-2.5-flash` com `thinkingBudget: 0`, Structured Outputs (`responseMimeType: "application/json"` + `responseSchema`), envia no prompt as listas atuais de contas, cartões, categorias e caixinhas cadastradas no banco e valida a saída com **Zod**. Se a API falhar ou atingir cota, responder no chat com fallback amigável indicando os formatos curtos do Regex.

### Gramática Oficial

| Intenção | Exemplo | Resultado Esperado |
| :--- | :--- | :--- |
| **Gasto no cartão (à vista ou parcelado)** | `450 tenis nubank 3x` | 3x `expense` de `150.00` nas próximas 3 faturas do Nubank |
| **Gasto na conta / Pix / Dinheiro** | `38 almoço pix inter` | `expense` de `38.00` na conta Inter (categoria Alimentação) |
| **Receita** | `+3500 salario inter` | `income` de `3500.00` na conta Inter |
| **Transferência entre contas** | `transf 500 inter carteira` | `transfer` de Inter para Carteira |
| **Aporte em caixinha** | `inv 500 reserva [inter]` | `box_deposit` de `500.00` na caixinha Reserva (usa conta informada ou `default_account_id`) |
| **Resgate de caixinha** | `resgate 200 reserva [inter]` | `box_withdrawal` de `200.00` da caixinha Reserva (usa conta informada ou `default_account_id`) |
| **Checkpoint mensal** | `saldo reserva 12450` | Novo `investment_checkpoints` (`pending`) com cálculo de rendimento real |
| **Consultas rápidas** | `/saldo`, `/faturas`, `/hoje`, `/caixinhas` | Resposta resumida direta no chat |

---

## 6. Estrutura de Pastas e Rotas

```text
├── supabase/
│   └── migrations/
│       └── 001_initial_schema.sql
├── src/
│   ├── middleware.ts                 # Proteção de sessão (exclui /login, /api/telegram/* e /api/cron/*)
│   ├── app/
│   │   ├── (auth)/
│   │   │   └── login/page.tsx
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx            # Sidebar desktop + bottom nav mobile
│   │   │   ├── page.tsx              # Visão Geral + Previsão 3-6 meses
│   │   │   ├── transactions/page.tsx # Extrato unificado, pendentes, filtros e edição
│   │   │   ├── cards/page.tsx        # Cartões, faturas por mês e "Pagar Fatura"
│   │   │   ├── recurring/page.tsx    # Contas fixas e receitas recorrentes
│   │   │   ├── investments/page.tsx  # Caixinhas, metas, checkpoints e simulador
│   │   │   └── settings/page.tsx     # CRUD de contas, cartões, categorias e status do bot
│   │   └── api/
│   │       ├── telegram/
│   │       │   └── webhook/route.ts  # Recebe mensagens e callback_queries
│   │       └── cron/
│   │           └── daily/route.ts    # Keep-alive, faturas, lembretes e limpeza de pendentes
│   ├── actions/                      # Server Actions do painel web (validadas com Zod)
│   ├── components/
│   │   ├── ui/                       # shadcn/ui
│   │   └── charts/                   # Componentes Recharts
│   └── lib/
│       ├── date.ts                   # getTodayBRT() e utilitários em America/Sao_Paulo
│       ├── supabase/
│       │   ├── client.ts             # Browser client (anon key + RLS)
│       │   ├── server.ts             # Server Components / Actions (cookies + RLS)
│       │   └── admin.ts              # Service Role (EXCLUSIVO para Webhook e Cron)
│       ├── finance/                  # Funções puras (sem import de DB ou React)
│       │   ├── money.ts              # Conversões reais <-> centavos e formatação BRL
│       │   ├── balances.ts           # Saldo de contas e limite disponível de cartões
│       │   ├── invoices.ts
│       │   ├── installments.ts
│       │   ├── checkpoints.ts
│       │   └── projections.ts
│       ├── parser/
│       │   ├── regex-parser.ts
│       │   ├── gemini-parser.ts
│       │   └── index.ts
│       └── telegram/
│           ├── client.ts
│           ├── commands.ts
│           └── callbacks.ts
├── tests/
│   ├── finance/                      # Testes unitários Vitest (motor financeiro)
│   └── parser/                       # Testes unitários Vitest (regex parser e schemas)
├── GEMINI.md
└── vercel.json
```

### Automação Diária (`GET /api/cron/daily`)
- Agendada via `vercel.json` 1x por dia (08:00 BRT / `0 11 * * *` UTC).
- Protegida por `Authorization: Bearer ${process.env.CRON_SECRET}` validado via `crypto.timingSafeEqual`.
- **Funções:**
  1. **Keep-alive do Supabase:** sempre executar ao menos uma consulta leve no banco (impede a pausa automática após 7 dias de inatividade no Free Tier).
  2. **Fechamento de faturas:** atualizar `invoices.status` de `open` para `closed` quando `closing_date <= todayBRT`.
  3. **Lembrete de recorrências:** enviar alerta no Telegram apenas para `recurring_rules` ativas com vencimento hoje ou em até 2 dias que **ainda não possuam** transação confirmada no mês atual — botão `Lançar` em 1 toque para `is_estimated = false` e botão `Informar valor` (`ForceReply`) para `is_estimated = true`.
  4. **Limpeza de rascunhos órfãos:** remover `transactions` e `investment_checkpoints` com `status = 'pending'` criados há mais de 7 dias.
  5. **Checkpoint mensal:** todo dia 1º do mês (BRT), enviar lembrete listando as `investment_boxes` ativas para o usuário atualizar os saldos via `saldo <caixinha> <valor>`.

---

## 7. Convenções de Código e Guardrails para a IA

- **Idioma:** código, tabelas, rotas, tipos e comentários técnicos em **inglês**; textos de interface, mensagens do Telegram e formatação monetária (`Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })`) em **português (PT-BR)**.
- **Fuso horário (`America/Sao_Paulo`):** **NUNCA** usar `new Date().toISOString().slice(0, 10)` para obter a data de calendário atual; usar sempre `src/lib/date.ts` (`getTodayBRT()`).
- **Isolamento de credenciais:** **NUNCA** importar `src/lib/supabase/admin.ts` em Client Components, Server Components do dashboard ou Server Actions do painel web. Ele só pode ser usado dentro de `src/app/api/telegram/` e `src/app/api/cron/`.
- **Pureza da lógica financeira:** toda regra de cálculo (saldos, limites, fechamento/vencimento, parcelas, checkpoints, Modified Dietz, juros compostos) deve viver em `src/lib/finance/` como função pura determinística. Nunca duplicar matemática financeira dentro de componentes React ou rotas de API.
- **Testes obrigatórios:** ao criar ou modificar qualquer arquivo em `src/lib/finance/` ou `src/lib/parser/`, atualizar e rodar `npm test` cobrindo casos de borda (`due_day <= closing_day`, virada de ano, dia exato do fechamento, dízimas periódicas em parcelas, primeiro checkpoint sem histórico, Modified Dietz e intervalos irregulares, saldo zerado, vírgula vs ponto, `R$`, acentos e nomes compostos).
- **Verificação de fase:** antes de encerrar qualquer fase do plano, executar e garantir sucesso em `npm test`, `npm run typecheck` e `npm run lint`.
- **Preferir Server Components e Server Actions** para o painel web; usar `"use client"` apenas em formulários interativos, gráficos Recharts e simuladores.

---

## 8. Variáveis de Ambiente

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_OWNER_USER_ID=

# App
NEXT_PUBLIC_APP_URL=

# Telegram
TELEGRAM_BOT_TOKEN=
TELEGRAM_WEBHOOK_SECRET=
ALLOWED_TELEGRAM_USER_ID=

# IA (Parser fallback)
GEMINI_API_KEY=

# Cron Vercel
CRON_SECRET=
```

---

## 9. Plano de Implementação em Fases

Seguir esta ordem rigorosa para ter um app utilizável cedo e minimizar retrabalho:

1. **Fase 1 — Fundação e Banco:** inicializar projeto Next.js + Tailwind + shadcn/ui + Vitest; criar `001_initial_schema.sql` (tabelas na ordem de dependências, constraints, índices, RLS travada ao `OWNER_USER_ID` e seed básico de categorias) e aplicar no Supabase; configurar login único (`/login`, signups desabilitados) e `src/middleware.ts` protegendo `(dashboard)` sem bloquear `/api/telegram/*` e `/api/cron/*`.
2. **Fase 2 — Motor Financeiro + Testes:** implementar `src/lib/date.ts` e implementar + testar `money.ts`, `balances.ts`, `invoices.ts`, `installments.ts`, `checkpoints.ts` (Modified Dietz + normalização mensal) e `projections.ts` em `src/lib/finance/`.
3. **Fase 3 — Cadastros Base + Bot Telegram (Marco Usável):** implementar `/settings` (CRUD com soft-delete de contas, cartões, categorias e caixinhas), `src/lib/parser/` (Regex + Gemini `thinkingBudget: 0` + Zod + testes em `tests/parser/`) e `POST /api/telegram/webhook` (idempotência, `timingSafeEqual`, `maxDuration = 30`, botões `Confirmar / Corrigir / Excluir` com `ForceReply` e comandos `/saldo`, `/faturas`, `/hoje`, `/caixinhas`).
4. **Fase 4 — Painel de Extrato, Cartões e Contas Fixas:** construir `/transactions` (incluindo aba/filtro e edição rápida de `pending`), `/cards` (com limite disponível e ação "Pagar Fatura") e `/recurring` (despesas e receitas recorrentes).
5. **Fase 5 — Visão Geral e Previsão de Fluxo:** construir `/` com cards de resumo, gráfico por categoria e projeção de despesas + fluxo líquido dos próximos 3 a 6 meses sem dupla contagem.
6. **Fase 6 — Módulo de Caixinhas e Cron Diário:** construir `/investments` (cards de meta, histórico de checkpoints com confirmação e simulador interativo de juros compostos) e configurar `GET /api/cron/daily` (keep-alive, fechamento de faturas, lembretes não duplicados, limpeza de pendentes > 7 dias e alerta do dia 1º) no `vercel.json`.
