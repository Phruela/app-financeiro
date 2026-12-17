# Finanças Pessoais — Bot no Telegram + Painel Web

Aplicação pessoal (*single-user*) de controle financeiro com foco em **entrada manual ultrarrápida pelo Telegram** e **custo zero de hospedagem na nuvem** (100% Free Tier: Vercel + Supabase + Gemini API + Telegram Bot API).

Não depende de Open Finance, leitura de notificações ou acesso às suas senhas bancárias — você controla tudo manualmente em segundos pelo celular e acompanha pelo painel web.

---

## Objetivo do Projeto

- **Registrar qualquer movimentação em segundos pelo Telegram:** gastos no crédito (à vista ou parcelados), gastos no Pix/débito/dinheiro, receitas, transferências, aportes/resgates em caixinhas e atualização mensal de saldo (*checkpoints*), sempre com botões de confirmação (`Confirmar`, `Corrigir`, `Excluir`).
- **Evitar erros contábeis clássicos:**
  - Compras no cartão entram nos gastos mensais; o pagamento da fatura apenas desconta da conta corrente (**zero dupla contagem**).
  - Transferências e aportes/resgates em caixinhas ajustam saldos sem distorcer receitas e despesas do mês.
  - Parcelamentos dividem centavos residuais na 1ª parcela (ex.: `R$ 100,00 / 3` → `R$ 33,34`, `R$ 33,33`, `R$ 33,33`) e distribuem automaticamente nas faturas futuras corretas.
- **Planejar o futuro:** visão de comprometimento dos próximos 3 a 6 meses e acompanhamento de caixinhas/metas com cálculo de rendimento real (*Modified Dietz*).

---

## Funcionalidades Disponíveis

- **Fase 1 — Fundação e Banco:** Next.js App Router + TypeScript strict + Tailwind CSS + shadcn/ui + Supabase Auth (*single-user*) + RLS travada ao dono + schema PostgreSQL com 8 tabelas e 13 categorias iniciais.
- **Fase 2 — Motor Financeiro + Testes:** funções puras em centavos inteiros (`src/lib/finance/`) + fuso `America/Sao_Paulo` (`src/lib/date.ts`) cobertos por testes unitários no Vitest.
- **Fase 3 — Cadastros Base + Bot Telegram:**
  - Tela `/settings` com CRUD completo (e *soft-delete*) de **Contas**, **Cartões**, **Categorias** (com palavras-chave) e **Caixinhas**, além de status das variáveis do bot.
  - Parser híbrido: **Regex** (custo zero) + fallback **Gemini 2.5 Flash** (`thinkingBudget: 0` + JSON estruturado + Zod) para frases naturais.
  - Webhook seguro em `POST /api/telegram/webhook` com validação em duas camadas, idempotência, botões inline (`Confirmar`, `Corrigir`, `Excluir`) e comandos `/saldo`, `/faturas`, `/hoje`, `/caixinhas` e `/ajuda`.
- **Fase 4 — Extrato, Cartões e Recorrentes:**
  - **Extrato (`/transactions`):** livro-razão unificado, aba/badge para revisar e confirmar lançamentos `pending` vindos do Telegram, link direto `/transactions?edit=<id>`, filtros por mês/tipo/categoria/busca, criação manual (inclusive compras parceladas no cartão), edição (com opção de aplicar ao grupo de parcelas) e exclusão.
  - **Cartões e Faturas (`/cards`):** visão de limite total, utilizado (incluindo parcelas futuras) e disponível por cartão, navegação mês a mês com detalhamento de compras, ação **Pagar Fatura** (sem dupla contagem nos gastos) e opção para desfazer pagamento.
  - **Contas Fixas e Receitas Recorrentes (`/recurring`):** CRUD com *soft-delete* de despesas fixas, assinaturas e receitas recorrentes (com suporte a valores estimados como conta de luz) e botão **Lançar** para confirmar o mês atual sem duplicar na previsão futura.
- **Fase 5 — Visão Geral e Previsão de Fluxo (`/`):**
  - Cards de resumo consolidado (saldo em contas, receitas/despesas do mês atual sem dupla contagem, patrimônio em caixinhas e alerta de pendentes).
  - Gráficos interativos com **Recharts**: distribuição de gastos por categoria no mês atual, histórico de fluxo de caixa dos últimos 6 meses e **previsão de 3 a 6 meses** (alternável) combinando parcelas futuras + despesas/receitas recorrentes com tabela de saldo líquido projetado.
- **Fase 6 — Caixinhas, Simulador de Metas e Cron Diário:**
  - **Caixinhas e Metas (`/investments`):** cards com todos os indicadores obrigatórios (valor atual, `%` da meta, quanto falta, último rendimento real, rendimento mensal estimado e previsão da meta pelo aporte médio), confirmação/exclusão de checkpoints `pending` do Telegram, registro de aportes/resgates e novos checkpoints (**Modified Dietz** + normalização de 30 dias), histórico completo e **simulador interativo de juros compostos** com gráfico de evolução até a meta.
  - **Automação Diária (`GET /api/cron/daily` + `vercel.json`):** executa todo dia às **08:00 BRT** (`0 11 * * *` UTC) protegido por `CRON_SECRET` (`timingSafeEqual`) para:
    1. Manter o Supabase Free Tier ativo (*keep-alive* contra pausa de 7 dias).
    2. Fechar faturas vencidas (`open` → `closed` quando `closing_date <= hoje`).
    3. Enviar lembretes no Telegram de contas fixas/receitas que vencem hoje ou em até 2 dias (somente se ainda não lançadas no mês), com botão **Lançar** em 1 toque (valor fixo) ou **Informar valor** via resposta rápida (valor estimado).
    4. Limpar rascunhos `pending` órfãos com mais de 7 dias.
    5. Enviar no dia 1º de cada mês o lembrete para atualizar o saldo das caixinhas ativas.

---

## Pré-requisitos (Instalação na Máquina)

Se você nunca rodou um projeto Next.js antes, instale estas duas ferramentas gratuitas:

1. **Node.js (versão 20 LTS ou superior):**
   - Baixe em [nodejs.org](https://nodejs.org/) (escolha a versão **LTS**).
   - Durante a instalação, clique em *Next* até concluir.
   - Para conferir se deu certo, abra o **PowerShell** (ou Terminal) e digite:
     ```powershell
     node -v
     npm -v
     ```
     Os dois comandos devem mostrar números de versão (ex.: `v20.18.0` e `10.8.2`).
2. **Git (opcional, caso baixe via repositório):**
   - Baixe em [git-scm.com](https://git-scm.com/).

---

## Passo a Passo Completo para Colocar para Funcionar

Siga a ordem abaixo com calma — cada etapa depende da anterior.

### Passo 1 — Baixar o projeto e instalar dependências

Abra o PowerShell dentro da pasta do projeto e execute:

```powershell
npm install
```

Isso baixa todas as bibliotecas necessárias para a pasta `node_modules`.

---

### Passo 2 — Criar o banco de dados gratuito no Supabase

1. Crie uma conta gratuita em [supabase.com](https://supabase.com/) e clique em **New Project**.
2. Escolha um nome (ex.: `app-financeiro`), crie uma senha forte para o banco e selecione a região mais próxima (ex.: `South America (São Paulo)`). Aguarde cerca de 1–2 minutos até o projeto ficar pronto.
3. **Desative o cadastro público (segurança *single-user*):**
   - No menu lateral, vá em **Authentication → Sign In / Providers → User Signups**.
   - Desmarque **Allow new users to sign up** e salve.
4. **Crie seu usuário pessoal de login:**
   - Vá em **Authentication → Users → Add user → Create new user**.
   - Digite seu e-mail e uma senha forte, marque **Auto Confirm User** e clique em **Create user**.
   - Na lista de usuários, copie o **User UID** (um código parecido com `a1b2c3d4-e5f6-...`). Guarde esse código!
5. **Crie as tabelas e políticas de segurança (Migration SQL):**
   - No menu lateral do Supabase, abra o **SQL Editor → New query**.
   - Abra o arquivo `supabase/migrations/001_initial_schema.sql` deste projeto e copie todo o conteúdo para o SQL Editor.
   - Procure a linha:
     ```sql
     owner_user_id CONSTANT uuid := '00000000-0000-0000-0000-000000000000';
     ```
   - Substitua `00000000-0000-0000-0000-000000000000` pelo **User UID** que você copiou no item 4 (mantendo as aspas simples).
   - Clique em **Run**. Deve aparecer `Success. No rows returned`.
   - Confira em **Table Editor** se as 8 tabelas foram criadas e se `categories` já tem 13 categorias em português.
6. **Anote as chaves do Supabase:**
   - Vá em **Project Settings → API** e deixe anotados:
     - **Project URL** (`NEXT_PUBLIC_SUPABASE_URL`)
     - **anon / public key** (`NEXT_PUBLIC_SUPABASE_ANON_KEY`)
     - **service_role key** (`SUPABASE_SERVICE_ROLE_KEY`) — *nunca compartilhe essa chave!*

---

### Passo 3 — Criar o Bot privado no Telegram

1. Abra o Telegram no celular ou PC e procure por **@BotFather** (conta oficial com selo azul).
2. Envie `/newbot`, escolha um nome (ex.: `Minhas Finanças`) e um username terminado em `bot` (ex.: `pedro_financas_bot`).
3. O BotFather vai responder com o **HTTP API Token** → guarde para `TELEGRAM_BOT_TOKEN`.
4. **Descubra o seu ID numérico do Telegram** (para que apenas você possa usar o bot):
   - Procure por **@userinfobot** (ou `@RawDataBot`), envie `/start` e copie o número exibido em **Id** → guarde para `ALLOWED_TELEGRAM_USER_ID`.
5. **Invente uma senha secreta para o Webhook (`TELEGRAM_WEBHOOK_SECRET`):**
   - Pode ser qualquer texto longo só com letras, números e hífen (ex.: `meu-segredo-telegram-2026-x9k2p8`). No PowerShell você pode gerar uma automaticamente:
     ```powershell
     [guid]::NewGuid().ToString("N")
     ```

---

### Passo 4 — Criar chave gratuita da Gemini API (para frases livres)

*Opcional, mas recomendado:* sem ela o bot continua funcionando perfeitamente com os formatos curtos do Regex; com ela, você também pode escrever frases soltas como *"gastei 74 no mercado ontem no crédito"*.

1. Acesse [aistudio.google.com/apikey](https://aistudio.google.com/apikey) com sua conta Google.
2. Clique em **Create API key** e copie a chave gerada → guarde para `GEMINI_API_KEY`.

---

### Passo 5 — Configurar o arquivo `.env.local`

Na raiz do projeto, faça uma cópia do arquivo `.env.example` com o nome `.env.local`:

```powershell
Copy-Item .env.example .env.local
```

Abra `.env.local` no seu editor e preencha os valores coletados nos passos anteriores:

```env
# Supabase (Passo 2)
NEXT_PUBLIC_SUPABASE_URL=https://SEU-PROJETO.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sua-chave-anon
SUPABASE_SERVICE_ROLE_KEY=sua-chave-service-role
SUPABASE_OWNER_USER_ID=seu-user-uid-do-supabase-auth

# URL do App (use http://localhost:3000 localmente; na Vercel use https://seu-app.vercel.app)
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Telegram (Passo 3)
TELEGRAM_BOT_TOKEN=123456789:ABCdef...
TELEGRAM_WEBHOOK_SECRET=seu-segredo-gerado
ALLOWED_TELEGRAM_USER_ID=123456789

# Gemini IA (Passo 4)
GEMINI_API_KEY=AIza...

# Segredo do Cron diário (gere outro GUID aleatório; usado na Vercel)
CRON_SECRET=outro-segredo-gerado
```

> **Atenção:** o arquivo `.env.local` está listado no `.gitignore` e nunca deve ser enviado para o GitHub.

---

### Passo 6 — Rodar localmente e fazer os cadastros iniciais

1. No PowerShell, inicie o servidor local:
   ```powershell
   npm run dev
   ```
2. Abra o navegador em [http://localhost:3000](http://localhost:3000).
3. Você será direcionado para `/login`. Entre com o e-mail e a senha que criou no Supabase (Passo 2).
4. Acesse a aba **Configurações** (`/settings`) no menu e cadastre:
   - Suas **Contas** (ex.: `Inter`, `Carteira`) com o saldo inicial atual.
   - Seus **Cartões de Crédito** (ex.: `Nubank`) com limite, dia de fechamento e dia de vencimento.
   - Suas **Caixinhas** (ex.: `Reserva de Emergência`) com meta e conta padrão.
   - Verifique na aba **Bot Telegram** se todas as variáveis aparecem como **Configurada**.
5. Comece a usar o painel web:
   - Na **Visão Geral** (`/`), acompanhe o saldo consolidado, gastos por categoria, histórico dos últimos 6 meses e a previsão de 3 a 6 meses.
   - Em **Extrato** (`/transactions`), crie lançamentos manuais ou revise/confirme os rascunhos pendentes enviados pelo Telegram.
   - Em **Cartões** (`/cards`), acompanhe suas faturas mês a mês e clique em **Pagar Fatura** quando quitar o cartão.
   - Em **Recorrentes** (`/recurring`), cadastre contas fixas (aluguel, internet, assinaturas) e receitas fixas (salário) e use o botão **Lançar** no mês atual.
   - Em **Caixinhas** (`/investments`), registre aportes/resgates, informe o saldo mensal do banco (*checkpoint*) para acompanhar o rendimento real e use o **Simulador de Metas** para testar cenários de aporte mensal.

---

### Passo 7 — Publicar gratuitamente na Vercel e conectar o Telegram

O Telegram só envia mensagens de webhook para endereços **HTTPS** públicos. A forma mais simples e gratuita é publicar o projeto na Vercel:

1. Suba o repositório (privado!) no **GitHub**.
2. Crie uma conta gratuita em [vercel.com](https://vercel.com/), clique em **Add New → Project** e importe o repositório.
3. Em **Environment Variables**, cadastre todas as mesmas variáveis do seu `.env.local`, trocando `NEXT_PUBLIC_APP_URL` pela URL HTTPS gerada pela Vercel (ex.: `https://meu-app-financeiro.vercel.app`).
4. Clique em **Deploy**.
5. Assim que o deploy terminar, registre o webhook do Telegram executando **uma única vez** no PowerShell (substituindo os 3 campos entre `<...>`):
   ```powershell
   Invoke-RestMethod -Method Post `
     -Uri "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" `
     -ContentType "application/json" `
     -Body '{"url":"https://<SEU-DOMINIO>.vercel.app/api/telegram/webhook","secret_token":"<TELEGRAM_WEBHOOK_SECRET>"}'
   ```
   Se a resposta mostrar `ok : True`, o bot já está conectado! Envie `/ajuda` para o seu bot no Telegram para testar.
6. **Cron Diário automático (já configurado em `vercel.json`):**
   - A Vercel lê o arquivo `vercel.json` automaticamente e agenda `GET /api/cron/daily` para rodar todos os dias às **08:00 (horário de Brasília)** enviando o cabeçalho `Authorization: Bearer <CRON_SECRET>`.
   - Basta garantir que a variável `CRON_SECRET` esteja preenchida em **Project Settings → Environment Variables** na Vercel.
   - Para testar o Cron manualmente no PowerShell quando quiser:
     ```powershell
     Invoke-RestMethod -Method Get `
       -Uri "https://<SEU-DOMINIO>.vercel.app/api/cron/daily" `
       -Headers @{ Authorization = "Bearer <CRON_SECRET>" }
     ```

---

## Como Usar o Bot no Telegram

### Formatos rápidos (instantâneos e custo zero)

| O que você quer registrar | Exemplo para enviar no chat |
| :--- | :--- |
| **Gasto no cartão (à vista ou parcelado)** | `450 tenis nubank 3x` |
| **Gasto na conta / Pix / Dinheiro** | `38,50 almoço pix inter` |
| **Receita (salário, freela, etc.)** | `+3500 salario inter` |
| **Transferência entre contas** | `transf 500 inter carteira` |
| **Aporte em caixinha** | `inv 500 reserva` ou `inv 500 reserva inter` |
| **Resgate de caixinha** | `resgate 200 reserva` ou `resgate 200 reserva inter` |
| **Atualização mensal de caixinha (checkpoint)** | `saldo reserva 12450` |
| **Frase natural (usa Gemini como fallback)** | `gastei 74 no mercado ontem no crédito` |

Todo lançamento nasce como **pendente** e o bot responde com 3 botões:
- **Confirmar:** efetiva o lançamento (ou todas as parcelas) nos saldos e gráficos.
- **Corrigir:** descarta o rascunho e devolve o texto original para você reenviar ajustado em segundos.
- **Excluir:** remove o rascunho definitivamente.

### Comandos de consulta
- `/saldo` — Saldo atual de cada conta e total consolidado.
- `/faturas` — Faturas abertas/fechadas de cada cartão e limite disponível.
- `/hoje` — Todos os lançamentos confirmados de hoje (horário de Brasília).
- `/caixinhas` — Valor atual, progresso da meta e rendimento estimado de cada caixinha.
- `/ajuda` — Resumo rápido dos comandos.

---

## Comandos Úteis de Desenvolvimento

```powershell
npm run dev        # Inicia o servidor local em http://localhost:3000
npm test           # Roda todos os testes unitários (Vitest)
npm run typecheck  # Verifica erros de TypeScript (strict)
npm run lint       # Verifica padrões de código com ESLint
npm run build      # Gera e valida o build de produção do Next.js
```

---

## Estrutura de Pastas

```text
├── supabase/migrations/001_initial_schema.sql  # Tabelas, índices, RLS e categorias iniciais
├── src/
│   ├── middleware.ts                           # Proteção de sessão do painel web
│   ├── actions/                                # Server Actions validadas com Zod
│   ├── app/
│   │   ├── (auth)/login/                       # Tela de login único
│   │   ├── (dashboard)/                        # Painel responsivo (Visão Geral, Extrato, Cartões, Recorrentes, Caixinhas, Configurações)
│   │   └── api/
│   │       ├── telegram/webhook/               # Webhook seguro do Bot Telegram
│   │       └── cron/daily/                     # Automação diária (keep-alive, faturas, lembretes e limpeza)
│   ├── components/                             # Componentes shadcn/ui, gráficos Recharts e telas interativas
│   └── lib/
│       ├── date.ts                             # Utilitários de data no fuso America/Sao_Paulo
│       ├── cron/                               # Regras puras do agendador diário
│       ├── supabase/                           # Clients (browser, server, admin)
│       ├── finance/                            # Motor financeiro puro em centavos inteiros
│       ├── parser/                             # Parser híbrido (Regex + Gemini + Zod)
│       └── telegram/                           # Cliente da Bot API, comandos e callbacks
├── tests/                                      # Testes unitários (finance + parser)
├── GEMINI.md                                   # Especificação técnica e arquitetura do projeto
├── vercel.json                                 # Agendamento do Cron diário na Vercel (08:00 BRT)
└── .env.example                                # Modelo das variáveis de ambiente
```

---

## Problemas Comuns (FAQ)

- **"Substitua owner_user_id pelo UUID real..." ao rodar o SQL no Supabase:** volte ao Passo 2 (item 5) e substitua `'00000000-0000-0000-0000-000000000000'` pelo seu **User UID** real.
- **"E-mail ou senha incorretos" ou "Usuário não autorizado" no `/login`:** confirme que você marcou **Auto Confirm User** ao criar o usuário no Supabase Auth e que `SUPABASE_OWNER_USER_ID` no `.env.local` é exatamente igual ao **User UID**.
- **O bot do Telegram não responde:** verifique se o `setWebhook` retornou `ok: True`, se o `TELEGRAM_WEBHOOK_SECRET` na Vercel é idêntico ao enviado no `setWebhook` e se `ALLOWED_TELEGRAM_USER_ID` corresponde ao seu ID numérico (o bot ignora silenciosamente qualquer outro usuário por segurança).
- **Erro de build com Node.js antigo:** certifique-se de estar usando **Node.js 20.18+** (`node -v`).
