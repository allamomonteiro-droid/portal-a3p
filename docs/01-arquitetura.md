# 1. Arquitetura

## Visão geral

```
 Celular / navegador (PWA React)                         Equipe RH (mesmo app, área /rh)
        │  HTTPS (chave publicável + JWT do usuário)
        ▼
 ┌────────────────────────────── Supabase ───────────────────────────────┐
 │  Edge Functions (Deno)          Postgres (RLS em todas as tabelas)   │
 │  ─ auth-login     (CPF→sessão)  ─ RPCs SECURITY DEFINER com regras   │
 │  ─ acesso         (1º acesso,   ─ auditoria por trigger (imutável)   │
 │     SMS, senha, telefone)       ─ fila de importações                │
 │  ─ admin-acesso   (códigos,     Storage privado                      │
 │     ativar/desativar)           ─ importacoes/   (originais do RH)   │
 │  ─ documento-url  (URL 60 s)    ─ contracheques/ (PDF individual)    │
 │  Auth (sessões, senhas bcrypt)  ─ anexos/        (solicitações)      │
 └───────────────────────────────────────▲───────────────────────────────┘
                                         │ conexão Postgres (papel a3p_worker)
                                         │ + Storage REST (chave secreta)
                              ┌──────────┴──────────┐
                              │ Worker Python        │  lê PDF/planilha, separa,
                              │ (container próprio)  │  associa, envia para conferência
                              └──────────────────────┘
```

## Componentes e responsabilidades

| Componente | Tecnologia | Responsabilidade |
|---|---|---|
| `web/` | React 19, Vite 8, TypeScript, Tailwind 4, React Query, React Router 8 | Interface do colaborador (mobile-first) e do RH/admin. **Nenhuma regra de segurança depende do frontend.** |
| `supabase/migrations/` | Postgres 17 | Modelo de dados, RLS, permissões por coluna, regras de negócio em RPCs, auditoria, storage policies. |
| `supabase/functions/` | Deno + supabase-js 2.120 | Tudo que precisa de segredo do servidor: hash do CPF, login por CPF, emissão de códigos, criação de conta, SMS, URLs assinadas. |
| `worker/` | Python 3.12, pdfplumber, pypdf, openpyxl, psycopg 3 | Processamento pesado e assíncrono: planilha cadastral e PDF consolidado. |
| `scripts/` | Python | Criação do primeiro administrador e geração de arquivos fictícios de homologação. |

## Decisões técnicas (e por quê)

1. **Supabase como base.** Auth, Postgres com RLS, Storage privado e URLs assinadas resolvem a maior parte dos requisitos de segurança de forma nativa e auditável, com custo baixo para ~centenas de colaboradores.
2. **Autorização no banco (RLS), não no frontend.** Mesmo com a chave publicável e um token válido, um colaborador só lê linhas suas. Permissões de RH são verificadas por `tem_permissao()` em cada política e RPC. Colunas sensíveis (`cpf_hash`, `cpf_cifrado`) **não têm GRANT** para clientes.
3. **Login por CPF sem expor o CPF ao Auth.** O Supabase Auth exige e-mail/telefone; usamos um e-mail sintético `u-<uuid>@colaboradores.portal-a3p.invalid` (domínio `.invalid` nunca recebe mensagens) e a Edge Function `auth-login` traduz CPF → usuário. O CPF nunca é gravado no Auth.
4. **CPF protegido em duas formas:** HMAC-SHA256 com *pepper* (busca exata, irreversível sem o segredo) e AES-256-GCM (recuperável apenas pelo worker, que precisa conferir a planilha). A chave de cifragem **não existe** nas Edge Functions nem no banco.
5. **Pessoa ≠ vínculo.** `usuarios` representa a pessoa (um login por CPF); `colaboradores` representa o vínculo empregatício (matrícula). Recontratação gera novo vínculo e a pessoa continua vendo o histórico dos dois.
6. **Processamento assíncrono em worker separado.** PDFs de folha com centenas de páginas não cabem no limite de tempo/memória de Edge Functions. O worker reivindica tarefas com `FOR UPDATE SKIP LOCKED`, envia *heartbeat* e é idempotente (reprocessar não duplica nada).
7. **Nada é publicado automaticamente.** O worker apenas classifica. A publicação é um ato explícito do RH (`publicar_importacao`), que só publica documentos `identificado`/`validado`.
8. **Matching conservador.** A matrícula precisa existir **e** o nome lido precisa bater (≥ 0,90 de similaridade, com regras para nome truncado/abreviado) **e** a competência precisa coincidir. Qualquer dúvida vai para a fila de conferência.
9. **URLs assinadas de 60 s.** O arquivo do contracheque nunca é público; cada abertura gera um link efêmero após checar a permissão com o próprio token do usuário (RLS) e registra o acesso.
10. **Notificações com estrutura de fila.** O portal grava `notificacoes`; um trigger enfileira `notificacao_envios` apenas para canais externos ativados em `configuracoes.canais_notificacao_ativos` (hoje só `portal`). O despachante de WhatsApp/e-mail/SMS é fase 6 e **não está implementado** — nada é simulado.

## Fluxos principais

- **Primeiro acesso:** CPF + matrícula + código entregue pelo RH → token de 15 min → cria senha → entra. Ver [03-autenticacao.md](03-autenticacao.md).
- **Distribuição de contracheques:** upload do PDF pelo RH → worker separa e associa → RH confere pendências → publica → colaborador é notificado. Ver [04-importacao-pdf.md](04-importacao-pdf.md).
- **Atendimento:** colaborador abre solicitação (protocolo `A3P-AAAA-000123`) → RH assume, responde, pede informação ou finaliza → colaborador é notificado a cada mudança.
