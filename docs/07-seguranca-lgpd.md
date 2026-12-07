# 7. Segurança da informação e LGPD

## Controles implementados

| Tema | Controle | Onde |
|---|---|---|
| Isolamento de dados | RLS em **todas** as tabelas; colaborador só vê os próprios vínculos (`meus_vinculos()`); RH por permissão | `…000200_seguranca_rls.sql` |
| Colunas sensíveis | Sem GRANT de `cpf_hash`/`cpf_cifrado` para clientes; UPDATE do RH limitado a cargo/unidade/situação/desligamento | idem |
| CPF | HMAC-SHA256 + pepper (busca), AES-256-GCM (worker), máscara na interface; nunca em logs, URLs ou mensagens | Edge `_shared/cpf.ts`, `worker/a3p_worker/cpf.py` |
| Segredos | Pepper/chave de cifragem/chave secreta só em secrets do servidor. Frontend usa apenas a chave **publicável** | `env.ts`, `config.py` |
| Força bruta | Bloqueio progressivo por CPF e por IP (chaves em HMAC), limites de SMS e de troca de senha, códigos com 5 tentativas | `registro.ts`, `tentativas_login` |
| Enumeração | Mensagens genéricas; tempo mínimo de resposta nas falhas; recuperação por SMS responde igual exista ou não o CPF | `auth-login`, `acesso` |
| Sessão | JWT 30 min com rotação de refresh token; sessão por aba (opt-in para lembrar); logout por inatividade; desativação vale na hora via RLS | `sessao.tsx`, `config.toml` |
| Documentos | Buckets privados; contracheques **sem nenhuma política para clientes** (só via Edge, URL de 60 s após checagem RLS); anexos só na própria solicitação | `…000400_storage.sql`, `documento-url` |
| Publicação | Nunca automática; exige identidade + matrícula + nome + competência ou validação humana justificada | `publicar_importacao`, `validar_documento` |
| Auditoria | Trigger em tabelas de negócio grava antes/depois **só dos campos alterados**, com dados sensíveis substituídos por `[protegido]`; tabelas imutáveis; histórico de acessos e visualizações de contracheque | `tg_auditar`, `historico_acessos` |
| Mínimo privilégio do worker | Papel `a3p_worker` sem acesso a `auth.*`, `usuarios`, códigos, tentativas; não pode publicar | testes `test_8_…` |
| Erros | Frontend nunca mostra mensagem técnica do banco; Edge responde códigos genéricos; logs sem dados pessoais | `api.ts` (`mensagemErro`), `http.ts` |
| Upload | Tipos e tamanhos restritos no bucket e no banco (PDF/XLSX até 100 MB; anexos PDF/imagem até 10 MB); nome de arquivo sanitizado; integridade por SHA-256 | storage, `nomeSeguro`, worker |
| CORS | Somente origens em `ALLOWED_ORIGINS` | `http.ts` |

## Testes automatizados de segurança (executados)
- **Banco (55):** colaborador não lê cadastro/contracheque de terceiro nem pelo ID; não lê CPF cifrado/hash; desativado não vê nada com token válido; anônimo não lê nem executa RPC; RH sem acesso à auditoria; storage de contracheques inacessível a clientes; anexos só na própria solicitação; exclusões bloqueadas até para o dono do banco; regras de publicação, substituição, protocolo, SLA, status.
- **Worker (41):** distribuição correta e casos de pendência do PDF fictício, idempotência, proteção contra troca de CPF por planilha, recontratação, falha de integridade, retenção, papel restrito.
- **Edge (7):** códigos, política de senha, normalização de telefone.
- **Frontend (15):** rotas protegidas por perfil, mensagens de erro seguras, formatação de CPF/datas.

## LGPD — mapeamento
| Item | Situação |
|---|---|
| Base legal | Execução do contrato de trabalho e cumprimento de obrigação legal (art. 7º, II e V) — **validar com o jurídico/DPO** |
| Finalidade e necessidade | Coleta apenas o necessário para identificar e distribuir documentos; planilha original apagada em 7 dias, PDF consolidado em 180 |
| Transparência | Aviso de privacidade em "Meus dados"; o titular vê os próprios acessos recentes |
| Direitos do titular | Solicitação pela categoria "Dados cadastrais"; correção de dados pela planilha oficial |
| Segurança | Controles acima; recomenda-se teste de intrusão antes da abertura geral |
| Retenção de contracheques | Mantidos (histórico trabalhista). Definir prazo com o jurídico; exclusões estão bloqueadas por padrão |
| Operadores | Supabase (e o provedor de SMS/WhatsApp, quando houver) — verificar DPA e região de hospedagem (há região São Paulo) |
| Incidentes | Auditoria e histórico permitem reconstruir quem acessou o quê e quando |
