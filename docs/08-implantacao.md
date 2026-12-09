# 8. Implantação

> Tudo abaixo exige ações manuais com credenciais da A3P. Nenhuma credencial está no código.

## 1. Pré-requisitos
- Projeto Supabase (sugestão: região **South America (São Paulo)**), um para homologação e outro para produção.
- Supabase CLI, Node 22+, Python 3.12+.
- Um local para rodar o **worker** (qualquer serviço de containers ou uma VM pequena; ele só faz conexões de saída).
- Hospedagem estática para o frontend (com fallback de SPA para `index.html` e HTTPS).

## 2. Segredos (gere uma vez e guarde num cofre)
```bash
openssl rand -base64 48   # CPF_PEPPER
openssl rand -base64 32   # CPF_ENC_KEY (32 bytes)
```
**Nunca troque esses valores depois de importar dados**: o pepper muda todos os hashes (ninguém mais conseguiria entrar) e a chave muda a cifragem.

## 3. Banco e Storage
```bash
supabase link --project-ref <ref>
supabase db push            # aplica supabase/migrations
```
No painel do Supabase confira:
- **Authentication → Sign In / Providers:** desativar cadastro público ("Allow new users to sign up" desligado); e-mail sem confirmação (as contas são criadas pela Edge com `email_confirm`).
- **Authentication → Sessions/JWT:** expiração do token de acesso de 1800 s.
- **Authentication → Rate limits:** aumentar o limite de *sign-in* por IP (todos os logins chegam do IP das Edge Functions). O controle por CPF/IP real é feito pelo portal.
- **Storage:** os buckets `importacoes`, `contracheques` e `anexos` devem aparecer como **privados**.

## 4. Edge Functions
```bash
cp supabase/functions/.env.example supabase/functions/.env   # preencher
supabase secrets set --env-file supabase/functions/.env
supabase functions deploy auth-login acesso admin-acesso documento-url --no-verify-jwt
```
As funções validam o usuário internamente; `--no-verify-jwt` é necessário porque as públicas (login e primeiro acesso) são chamadas sem sessão. `SUPABASE_URL` e as chaves do projeto (`SUPABASE_SECRET_KEYS`/`SUPABASE_PUBLISHABLE_KEYS`, com fallback para as legadas) são injetadas pela plataforma.

**SMS (opcional):** `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`. Sem isso, o portal informa que o SMS não está disponível.

## 5. Worker
1. Dê login ao papel restrito (no SQL Editor, com uma senha forte gerada na hora):
   ```sql
   alter role a3p_worker with login password '<senha-forte>';
   ```
2. Configure as variáveis a partir de `worker/.env.example` (`WORKER_DATABASE_URL` com o usuário `a3p_worker`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `CPF_PEPPER`, `CPF_ENC_KEY`).
   - A conexão direta (`db.<ref>.supabase.co:5432`) pode exigir IPv6; se o seu provedor só tiver IPv4, use o *pooler* em **modo sessão** (o usuário costuma ser `a3p_worker.<ref>`). **Confirme no painel (Connect) qual formato vale para papéis personalizados no seu projeto.**
3. Build e execução:
   ```bash
   docker build -t a3p-worker worker/
   docker run --env-file worker/.env --restart unless-stopped a3p-worker
   ```
   Uma instância basta; mais instâncias funcionam em paralelo com segurança (SKIP LOCKED).

## 6. Primeiro administrador
```bash
pip install -r worker/requirements.txt
export DATABASE_URL='<connection string do dono do banco>' CPF_PEPPER=... CPF_ENC_KEY=...
python scripts/bootstrap_admin.py cadastrar   # CPF digitado oculto; imprime o código
# a pessoa faz "Primeiro acesso" no portal
python scripts/bootstrap_admin.py promover
```
Depois, o administrador entra em **Configurações** (menu do RH):
1. Na aba **Enviar arquivos**, envia a planilha de colaboradores.
2. Revisa **Parâmetros**, **Unidades** e **Categorias**.
3. Na primeira folha, confere a **Leitura do PDF** colando o texto de uma página real.
4. Concede o perfil RH à equipe em **Usuários e perfis**.

## 7. Frontend
```bash
cd web
cp .env.example .env    # VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY (chave publicável, nunca a secreta)
npm ci && npm run build # gera web/dist
```
Publique `web/dist` com fallback de SPA e cabeçalhos de segurança, por exemplo:
```
Content-Security-Policy: default-src 'self'; connect-src 'self' https://<ref>.supabase.co; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
Strict-Transport-Security: max-age=63072000; includeSubDomains
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=()
```
Inclua o domínio final em `ALLOWED_ORIGINS` das Edge Functions.

### 7.1 Opção adotada: GitHub Pages + worker no GitHub Actions
Os workflows ficam em `.github/workflows/`:

| Workflow | Quando roda | O que faz |
|---|---|---|
| `site.yml` | push na `main` ou manual | typecheck, testes e build do `web/` com `VITE_BASE=/<repo>/`; copia `index.html` para `404.html` (rotas da SPA) e envia o build para a branch `gh-pages` |
| `worker.yml` | a cada 5 min, manual ou `repository_dispatch` (`importacao`) | `python -m a3p_worker.main --uma-vez`: esvazia a fila, faz a limpeza de retenção e termina |
| `testes.yml` | PR e push na `main` | Postgres descartável com migrações, testes de RLS/regras e do worker |

Configuração no GitHub (Settings do repositório):
1. **Pages → Source: Deploy from a branch → `gh-pages` / (root)** (fica assim automaticamente após o primeiro envio da branch). O endereço fica `https://<usuário>.github.io/<repo>/`. Ponha esse endereço (só a origem, `https://<usuário>.github.io`) em `ALLOWED_ORIGINS` das Edge Functions.
2. **Actions → Variables** (opcional): `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`. Sem elas, o `site.yml` usa o projeto de produção `xqxlsczovupdbqxakbzd` (São Paulo).
3. **Actions → Secrets**: `WORKER_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `CPF_PEPPER`, `CPF_ENC_KEY`.
   - Os runners do GitHub não têm IPv6: use a string do **pooler em modo sessão** (`...pooler.supabase.com:5432`, usuário `a3p_worker.<ref>`, `sslmode=require`). Como o login já é o papel restrito, não defina `WORKER_DB_ROLE`.

Limitações conhecidas desta opção (decisão consciente para começar sem custo):
- **Atraso das importações:** execuções agendadas do GitHub podem atrasar vários minutos em horários de pico. Para processar na hora, use "Run workflow" ou dispare `repository_dispatch` (exige um token do GitHub guardado como segredo, ainda não integrado ao portal).
- **Agendamento pausado por inatividade:** em repositório público, o GitHub desativa workflows agendados após 60 dias sem atividade no repositório; reative em Actions se isso ocorrer.
- **Cabeçalhos de segurança:** o GitHub Pages não permite cabeçalhos HTTP próprios (CSP, `frame-ancestors`, HSTS próprio). Para tê-los, publique o mesmo `web/dist` atrás de um serviço que permita cabeçalhos (Cloudflare Pages, Netlify ou CDN própria) e use o domínio do RH.
- **Repositório público:** o código é visível; nenhum segredo, CPF ou dado pessoal fica no repositório (eles vivem só nos Secrets do GitHub, nos segredos do Supabase e no banco).

## 8. Homologação (roteiro)
```bash
python scripts/gerar_ficticios.py amostras 2026-11
```
1. Importe `amostras/colaboradores-ficticios.xlsx` → esperado: 12 inseridos, 3 linhas com erro.
2. Emita códigos para 2 colaboradores fictícios e faça o primeiro acesso no celular.
3. Importe `amostras/contracheques-ficticios.pdf` (competência 11/2026, mensal) → esperado: 14 páginas, 13 documentos, 5 prontos e 8 pendentes, cada um com o motivo do `gabarito.json`.
4. Valide um pendente com justificativa, descarte outro, publique; confira notificação e download no celular.
5. Entre como outro colaborador e tente abrir o contracheque do primeiro (deve falhar).
6. Abra e responda uma solicitação; confira a auditoria.
7. Em **Configurações**:
   - mude a mensagem da tela de entrada e confira-a deslogado;
   - tente salvar uma retenção de planilha de 120 dias (deve recusar);
   - em Leitura do PDF, cole o texto de uma página e confira os campos lidos.
   Confira as alterações na auditoria.

## 9. Testes automatizados
```bash
./testar.sh
```
Requer PostgreSQL local (binários `initdb`/`pg_ctl`) para as suítes de banco e worker; elas usam stubs mínimos de `auth`/`storage` do Supabase (`supabase/tests/supabase_stubs.sql`), não o Supabase real.

## 10. Integrações que dependem de credenciais/serviços externos
| Integração | Situação | O que falta |
|---|---|---|
| Supabase (Auth, banco, Storage, Edge) | Código pronto | Projeto, chaves, deploy |
| SMS (Twilio) | Código pronto, não testado com o provedor | Conta, número remetente, credenciais |
| WhatsApp / e-mail | **Não implementado** (fila pronta) | Escolha do provedor, templates aprovados, despachante |
| Hospedagem do worker | Dockerfile pronto | Serviço de containers |
