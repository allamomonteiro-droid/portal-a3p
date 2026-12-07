# 6. Plano de implementação

Legenda: ✅ entregue e testado nesta versão · 🟡 entregue, depende de configuração/validação externa · ⬜ não iniciado

## Fase 1 — Fundação ✅
Modelo de dados, RLS, auditoria imutável, perfis/permissões, storage privado, configurações, testes de autorização.

## Fase 2 — Autenticação ✅ / 🟡
- ✅ Login por CPF, primeiro acesso com código do RH, política de senha, bloqueio progressivo, sessão curta e inatividade, desativação imediata.
- 🟡 Recuperação por SMS — implementada, **requer conta Twilio** (não testada contra o provedor real).

## Fase 3 — Importação e distribuição ✅ / 🟡
- ✅ Planilha cadastral; PDF consolidado (segmentação, matching conservador, fila de conferência, publicação, retificação); retenção dos originais.
- 🟡 **Calibração com o layout real** do contracheque da A3P (ver 04-importacao-pdf.md).
- ⬜ OCR para PDFs digitalizados (não previsto — o sistema de folha deve exportar PDF com texto).

## Fase 4 — Portal do colaborador ✅
Início, contracheques por ano (ver/baixar por URL de 60 s, selo de novo), notificações, meus dados, histórico de acessos.

## Fase 5 — Solicitações e painel do RH ✅
Abertura com protocolo, categorias e SLA, anexos, conversa, observações internas, responsável, status, prazos/atrasos, painel de indicadores.

## Fase 6 — Canais externos e PWA ⬜
- ⬜ Despachante de notificações (WhatsApp Business API / e-mail / SMS) lendo `notificacao_envios` — a fila e o trigger já existem; falta o processo que envia e as credenciais.
- ⬜ Service worker (instalação offline). Hoje: manifesto e ícones prontos (instalável como atalho), sem cache offline — proposital, para não guardar contracheques no aparelho.

## Próximos passos recomendados (ordem)
1. Criar o projeto Supabase de **homologação** e seguir [08-implantacao.md](08-implantacao.md).
2. Calibrar o parser com um PDF real anonimizado; rodar a importação de homologação.
3. Piloto com uma unidade (≈ 20–30 pessoas): emissão de códigos impressos, primeiro acesso assistido, coleta de dúvidas.
4. Revisar textos do aviso de privacidade com o jurídico/DPO.
5. Decidir canal de recuperação (SMS) e de notificação (WhatsApp) → fase 6.
6. Teste de intrusão externo antes da abertura para toda a empresa.

## Pontos em aberto / riscos
| Risco | Mitigação |
|---|---|
| Layout real do PDF diferente do fictício | Padrões configuráveis por JSON; tudo que não casar vai para conferência (nunca publica errado) |
| Duas pessoas na mesma página do PDF | Detectado (`multiplos_colaboradores`); exige exportar uma pessoa por página |
| Limite de login por IP do Supabase Auth (todos os logins saem do IP da Edge) | Ajustar o limite "sign-in" no painel; o bloqueio real por CPF/IP fica na tabela `tentativas_login` |
| SLA em horas corridas (sem calendário útil/feriados) | Aceito para a v1; calendário pode ser adicionado em `abrir_solicitacao` |
| Arquivo de anexo órfão se a gravação do registro falhar após o upload | Raro; limpeza periódica pode ser adicionada ao worker |
| Alteração de senha não checa dígitos do CPF (a Edge não tem a chave de cifragem) | O cadastro inicial checa; a troca valida as demais regras |
| Tipos do banco não gerados para o frontend (`supabase gen types`) | Recomendado ao conectar o projeto real |
