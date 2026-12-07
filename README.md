# Portal A3P — Gente e Gestão

Portal de autoatendimento dos colaboradores da A3P: contracheques por CPF, solicitações ao RH com protocolo e notificações, além de um painel para a equipe de Gente e Gestão importar a folha, conferir e publicar documentos e atender as solicitações.

> Todos os dados de exemplo e de teste são **fictícios**.

## Estrutura
```
web/                 Frontend React (PWA, mobile-first) — colaborador, RH e admin
supabase/migrations  Modelo de dados, RLS, regras de negócio, storage, dados de referência
supabase/functions   Edge Functions: auth-login, acesso, admin-acesso, documento-url
supabase/tests       Testes de autorização e regras (Postgres local + stubs do Supabase)
worker/              Processador Python da planilha e do PDF consolidado (+ testes)
scripts/             Primeiro administrador; geração de arquivos fictícios
docs/                Documentação da primeira entrega
testar.sh            Executa todas as suítes
```

## Documentação
1. [Arquitetura e decisões técnicas](docs/01-arquitetura.md)
2. [Modelo de dados](docs/02-modelo-de-dados.md)
3. [Autenticação e acesso](docs/03-autenticacao.md)
4. [Importação da planilha e do PDF](docs/04-importacao-pdf.md)
5. [Estrutura de telas](docs/05-telas.md)
6. [Plano de implementação e riscos](docs/06-plano-implementacao.md)
7. [Segurança e LGPD](docs/07-seguranca-lgpd.md)
8. [Implantação](docs/08-implantacao.md)

## Desenvolvimento rápido
```bash
./testar.sh                                   # banco + worker + Edge + frontend
python scripts/gerar_ficticios.py amostras    # planilha e PDF fictícios para homologação
cd web && cp .env.example .env && npm ci && npm run dev
```

## Situação
Fases 1 a 5 implementadas e cobertas por testes automatizados. Dependem de configuração externa: projeto Supabase, SMS (Twilio) e **calibração do leitor com o layout real do contracheque**. Canais WhatsApp/e-mail e o service worker estão planejados para a fase 6 (ver docs/06).
