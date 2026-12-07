# 2. Modelo de dados

Migrações em `supabase/migrations/` (ordem de aplicação):

| Arquivo | Conteúdo |
|---|---|
| `…000100_fundacao.sql` | Tipos, tabelas, índices, `normalizar_matricula()` |
| `…000200_seguranca_rls.sql` | Papel `a3p_worker`, funções de permissão, auditoria, GRANTs por coluna, RLS |
| `…000300_regras_negocio.sql` | RPCs de negócio (publicação, validação, solicitações, painel) e RPCs internas das Edge Functions |
| `…000400_storage.sql` | Buckets privados e políticas do Storage |
| `…000500_dados_referencia.sql` | Perfis, permissões, configurações e categorias de solicitação |
| `…000600_painel_configuracoes.sql` | Chave `layout_contracheque`, validação de cada configuração no banco, limites de categorias e unidades |

## Entidades

```
perfis_acesso (codigo PK, permissoes[])
      ▲
usuarios (id = auth.users.id, cpf_hash UNIQUE, perfil, ativo, telefone, ...)   ← a PESSOA
      ┆ (ligação lógica por cpf_hash — sem FK, para não acoplar vínculos ao login)
colaboradores (id, matricula, matricula_chave UNIQUE, nome, cpf_hash, cpf_cifrado,  ← o VÍNCULO
               cpf_mascarado, cargo, unidade_id → unidades, situacao, admissao, desligamento)
      │
      ├── contracheques (colaborador_id, competencia, tipo_folha, documento_id → documentos_processados,
      │                  status publicado|substituido|revogado, primeira_visualizacao_em)
      ├── solicitacoes (protocolo UNIQUE, categoria → categorias_solicitacao, status, responsavel → usuarios,
      │     │           prazo_em, primeira_resposta_em, finalizada_em)
      │     └── mensagens (autor_tipo colaborador|rh, interna) ── anexos (storage_path, mime, tamanho)
      └── notificacoes ── notificacao_envios (fila para canais externos)

importacoes (tipo cadastro|contracheques, competencia, tipo_folha, arquivo_sha256, status, progresso,
             contadores, relatorio jsonb sem CPF)
      └── documentos_processados (paginas, matricula/nome/competencia extraídos, colaborador_id,
                                   status identificado|pendente|validado|descartado|publicado, motivos[])

codigos_verificacao (cpf_hash, canal rh|sms|token, finalidade, codigo_hash, tentativas, expira_em)
tentativas_login (tipo cpf|ip, chave = HMAC, falhas, bloqueado_ate)
configuracoes (chave, valor jsonb, publica)
auditoria (imutável)  ·  historico_acessos (imutável)
protocolos_contador (ano → último número)
```

## Regras garantidas pelo banco

- **CPF nunca é chave primária** nem aparece em claro: `cpf_hash` (HMAC), `cpf_cifrado` (AES-GCM) e `cpf_mascarado` (`***.456.789-**`, validado por CHECK).
- **Matrícula única** após normalização (`000123` = `123` = `0123`).
- **No máximo um vínculo não desligado por CPF** (índice único parcial).
- **Um contracheque publicado por colaborador/competência/tipo de folha** (índice único parcial); retificação marca o anterior como `substituido`.
- **Arquivo duplicado bloqueado:** mesma soma SHA-256 + tipo + competência + tipo de folha não pode ser importada duas vezes (exceto se a anterior foi cancelada/falhou).
- **Exclusões bloqueadas** em `colaboradores`, `contracheques`, `solicitacoes` e `mensagens` (trigger) — histórico de desligados nunca é apagado. `auditoria` e `historico_acessos` não aceitam UPDATE nem DELETE.
- **Competência sempre dia 1** (CHECK), protocolo gerado em transação (`gerar_protocolo`, ano de America/Sao_Paulo).

## Perfis e permissões

| Permissão | colaborador | rh | admin |
|---|:-:|:-:|:-:|
| ver os próprios documentos e solicitações | ✔ | ✔ | ✔ |
| `painel_rh`, `relatorios.ler` | | ✔ | ✔ |
| `colaboradores.ler` / `colaboradores.gerenciar` | | ✔ | ✔ |
| `importacoes.gerenciar`, `contracheques.publicar` | | ✔ | ✔ |
| `solicitacoes.ler` / `solicitacoes.responder` | | ✔ | ✔ |
| `acessos.emitir_codigo` | | ✔ | ✔ |
| `usuarios.gerenciar`, `auditoria.ler`, `configuracoes.gerenciar` | | | ✔ |

As permissões ficam em `perfis_acesso.permissoes` e podem ser ajustadas sem mudar código. Um usuário desativado (`usuarios.ativo = false`) perde todas as permissões **imediatamente**, mesmo com token ainda válido.

## Configurações (`configuracoes`)

| Chave | Padrão | Uso |
|---|---|---|
| `acesso_desligados_dias` | 90 | Por quanto tempo o ex-colaborador ainda entra para baixar documentos |
| `codigo_ativacao_validade_horas` | 72 | Validade do código emitido pelo RH |
| `limite_solicitacoes_abertas` | 10 | Anti-abuso por colaborador |
| `canais_notificacao_ativos` | `["portal"]` | Canais externos só quando houver integração |
| `retencao_consolidado_dias` | 180 | Remoção do PDF consolidado original após publicação |
| `retencao_planilha_dias` | 7 | Remoção da planilha original (contém CPFs) após processamento |
| `mensagem_login` | texto | Exibido na tela de entrada (única configuração pública; servido pela função `acesso`) |
| `layout_contracheque` | `{}` | Padrões de leitura do PDF salvos no painel; `{}` = padrão do sistema |

Todas são editadas em **Admin > Configurações** (permissão `configuracoes.gerenciar`). O gatilho `tg_validar_configuracao` recusa valores fora da regra mesmo que alguém tente gravar sem a tela:
- números inteiros dentro de faixas (ex.: retenção da planilha de 0 a 90 dias);
- mensagem de 1 a 300 caracteres;
- canais restritos a `portal` enquanto não houver integração externa;
- cada padrão do layout precisa marcar o trecho a ler.

Cada alteração registra `atualizado_por` e entra na auditoria. Chaves não são criadas nem apagadas pela tela.
