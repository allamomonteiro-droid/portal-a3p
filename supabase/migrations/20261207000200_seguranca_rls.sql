-- =============================================================================
-- Migração 0200 — Segurança: funções de apoio, auditoria, privilégios e RLS.
--
-- Modelo de defesa em camadas:
--   1. Privilégios de tabela/coluna (o cliente nunca enxerga cpf_hash/cpf_cifrado).
--   2. Row Level Security em TODAS as tabelas do schema public.
--   3. Escritas sensíveis somente via funções SECURITY DEFINER que validam
--      permissão e regra de negócio (nenhum UPDATE direto em status).
--   4. Auditoria automática por gatilho, mascarando campos sensíveis.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Papel dedicado do worker de processamento (conexão direta ao Postgres).
-- A senha é definida manualmente na implantação (ver docs/08-implantacao.md).
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'a3p_worker') then
    create role a3p_worker nologin;
  end if;
end $$;
grant usage on schema public to a3p_worker;

-- -----------------------------------------------------------------------------
-- Funções de identidade e permissão (usadas pelas políticas)
-- -----------------------------------------------------------------------------
create or replace function public.tem_permissao(p_permissao text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.usuarios u
      join public.perfis_acesso p on p.codigo = u.perfil
     where u.id = auth.uid()
       and u.ativo
       and p_permissao = any (p.permissoes)
  )
$$;

-- Vínculos (colaboradores) da pessoa autenticada. Vazio se o usuário estiver inativo.
create or replace function public.meus_vinculos()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
    from public.colaboradores c
    join public.usuarios u on u.cpf_hash = c.cpf_hash
   where u.id = auth.uid()
     and u.ativo
$$;

-- Vínculo principal: o não desligado; senão, o mais recente.
create or replace function public.vinculo_principal(p_cpf_hash text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
    from public.colaboradores c
   where c.cpf_hash = p_cpf_hash
   order by (c.situacao <> 'desligado') desc, c.data_admissao desc nulls last, c.criado_em desc
   limit 1
$$;

create or replace function public.meu_colaborador_principal()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select public.vinculo_principal(u.cpf_hash)
    from public.usuarios u
   where u.id = auth.uid() and u.ativo
$$;

create or replace function public.minha_solicitacao(p_solicitacao uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.solicitacoes s
     where s.id = p_solicitacao
       and s.colaborador_id in (select public.meus_vinculos())
  )
$$;

-- -----------------------------------------------------------------------------
-- Auditoria
-- -----------------------------------------------------------------------------
create or replace function public.mascarar_sensiveis(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (select jsonb_object_agg(
              key,
              case when key in ('cpf_hash', 'cpf_cifrado', 'codigo_hash', 'telefone') and value <> 'null'::jsonb
                   then to_jsonb('[protegido]'::text) else value end)
       from jsonb_each(p)),
    '{}'::jsonb)
$$;

create or replace function public.ator_atual()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    nullif(current_setting('app.ator', true), ''),
    case when auth.uid() is null then 'sistema' else 'usuario' end)
$$;

-- Gatilho genérico. TG_ARGV contém colunas cuja alteração isolada não é auditada
-- (ex.: progresso de importação).
create or replace function public.tg_auditar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_antes jsonb := '{}'::jsonb;
  v_depois jsonb := '{}'::jsonb;
  v_ignorar text[] := array['atualizado_em'] || coalesce(TG_ARGV::text[], '{}');
  v_chave text;
begin
  if TG_OP in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  if TG_OP in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;

  if TG_OP = 'UPDATE' then
    for v_chave in select jsonb_object_keys(v_new) loop
      if (v_old -> v_chave) is distinct from (v_new -> v_chave) and not (v_chave = any (v_ignorar)) then
        v_antes := v_antes || jsonb_build_object(v_chave, v_old -> v_chave);
        v_depois := v_depois || jsonb_build_object(v_chave, v_new -> v_chave);
      end if;
    end loop;
    if v_depois = '{}'::jsonb then
      return new;
    end if;
  elsif TG_OP = 'INSERT' then
    v_depois := v_new;
    v_antes := null;
  else
    v_antes := v_old;
    v_depois := null;
  end if;

  insert into public.auditoria (usuario_id, ator, acao, tabela, registro_id, dados_anteriores, dados_novos)
  values (
    auth.uid(),
    public.ator_atual(),
    TG_OP,
    TG_TABLE_NAME,
    coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'chave', v_old ->> 'chave', v_new ->> 'codigo'),
    case when v_antes is null then null else public.mascarar_sensiveis(v_antes) end,
    case when v_depois is null then null else public.mascarar_sensiveis(v_depois) end
  );
  return coalesce(new, old);
end;
$$;

create or replace function public.registrar_auditoria(p_acao text, p_tabela text, p_registro text, p_contexto jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.auditoria (usuario_id, ator, acao, tabela, registro_id, contexto)
  values (auth.uid(), public.ator_atual(), p_acao, p_tabela, p_registro, public.mascarar_sensiveis(coalesce(p_contexto, '{}'::jsonb)));
$$;

create trigger auditar after insert or update or delete on public.perfis_acesso for each row execute function public.tg_auditar();
create trigger auditar after insert or update or delete on public.unidades for each row execute function public.tg_auditar();
create trigger auditar after insert or update or delete on public.colaboradores for each row execute function public.tg_auditar('ultima_importacao_id');
create trigger auditar after insert or update or delete on public.usuarios for each row execute function public.tg_auditar('ultimo_acesso_em');
create trigger auditar after insert or update or delete on public.importacoes for each row
  execute function public.tg_auditar('progresso', 'etapa', 'heartbeat_em', 'total_paginas', 'qtd_identificados', 'qtd_processados',
                                     'qtd_pendencias', 'qtd_publicados', 'qtd_descartados', 'qtd_linhas', 'qtd_inseridos',
                                     'qtd_atualizados', 'qtd_erros', 'relatorio', 'tentativas', 'iniciado_em');
create trigger auditar after update or delete on public.documentos_processados for each row execute function public.tg_auditar();
create trigger auditar after insert or update or delete on public.contracheques for each row execute function public.tg_auditar('primeira_visualizacao_em');
create trigger auditar after insert or update or delete on public.categorias_solicitacao for each row execute function public.tg_auditar();
create trigger auditar after update or delete on public.solicitacoes for each row execute function public.tg_auditar('primeira_resposta_em');
create trigger auditar after insert or update or delete on public.configuracoes for each row execute function public.tg_auditar();

-- Tabelas de log são somente-inserção, inclusive para o próprio dono das tabelas
-- via API (service_role não precisa alterar histórico).
create or replace function public.tg_bloquear_alteracao()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Registros de % não podem ser alterados ou excluídos.', TG_TABLE_NAME
    using errcode = 'insufficient_privilege';
end;
$$;
create trigger somente_insercao before update or delete on public.auditoria for each row execute function public.tg_bloquear_alteracao();
create trigger somente_insercao before update or delete on public.historico_acessos for each row execute function public.tg_bloquear_alteracao();
-- Histórico documental e de atendimento nunca é excluído fisicamente.
create trigger sem_exclusao before delete on public.colaboradores for each row execute function public.tg_bloquear_alteracao();
create trigger sem_exclusao before delete on public.contracheques for each row execute function public.tg_bloquear_alteracao();
create trigger sem_exclusao before delete on public.solicitacoes for each row execute function public.tg_bloquear_alteracao();
create trigger sem_exclusao before delete on public.mensagens for each row execute function public.tg_bloquear_alteracao();

-- -----------------------------------------------------------------------------
-- Notificações
-- -----------------------------------------------------------------------------
create or replace function public.notificar(
  p_colaborador uuid, p_tipo text, p_titulo text, p_mensagem text, p_link text, p_referencia uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_colaborador is null then
    return null;
  end if;
  insert into public.notificacoes (colaborador_id, tipo, titulo, mensagem, link, referencia_id)
  values (p_colaborador, p_tipo, p_titulo, p_mensagem, p_link, p_referencia)
  returning id into v_id;
  return v_id;
end;
$$;

-- Para cada canal externo ativo (configuração), enfileira um envio pendente.
-- Os canais externos NÃO estão implementados nesta fase: por padrão só "portal"
-- está ativo e nenhuma linha é criada.
create or replace function public.tg_enfileirar_envios()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notificacao_envios (notificacao_id, canal)
  select new.id, c::public.canal_notificacao
    from public.configuracoes cfg,
         jsonb_array_elements_text(cfg.valor) c
   where cfg.chave = 'canais_notificacao_ativos'
     and c <> 'portal'
     and c in ('whatsapp', 'email', 'sms');
  return new;
end;
$$;
create trigger enfileirar_envios after insert on public.notificacoes for each row execute function public.tg_enfileirar_envios();

-- =============================================================================
-- PRIVILÉGIOS
-- =============================================================================
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Funções chamáveis por usuários autenticados (as demais só por service_role).
grant execute on function public.tem_permissao(text) to authenticated;
grant execute on function public.meus_vinculos() to authenticated;
grant execute on function public.meu_colaborador_principal() to authenticated;
grant execute on function public.minha_solicitacao(uuid) to authenticated;
grant execute on function public.normalizar_matricula(text) to authenticated, a3p_worker;
grant execute on function public.tg_atualizado_em() to a3p_worker;

-- perfis_acesso / unidades / categorias: leitura geral
grant select on public.perfis_acesso to authenticated;
grant select on public.unidades to authenticated;
grant insert (codigo, nome, ativo), update (codigo, nome, ativo) on public.unidades to authenticated;
grant select on public.categorias_solicitacao to authenticated;
grant insert (grupo, nome, slug, descricao, exige_competencia, sla_horas, ordem, ativo),
      update (grupo, nome, descricao, exige_competencia, sla_horas, ordem, ativo)
   on public.categorias_solicitacao to authenticated;

-- colaboradores: nunca expor cpf_hash / cpf_cifrado ao cliente
grant select (id, matricula, matricula_chave, nome, cpf_mascarado, cargo, unidade_id, situacao,
              data_admissao, data_desligamento, criado_em, atualizado_em)
   on public.colaboradores to authenticated;
grant update (cargo, unidade_id, situacao, data_desligamento) on public.colaboradores to authenticated;

-- usuarios: sem cpf_hash
grant select (id, perfil, ativo, telefone, telefone_validado_em, senha_definida_em, ultimo_acesso_em,
              desativado_em, criado_em) on public.usuarios to authenticated;

grant select on public.importacoes to authenticated;
grant insert (tipo, competencia, tipo_folha, arquivo_nome, arquivo_path, arquivo_sha256, arquivo_bytes, criado_por)
   on public.importacoes to authenticated;
grant select on public.documentos_processados to authenticated;
grant select on public.contracheques to authenticated;
grant select on public.solicitacoes to authenticated;
grant select on public.mensagens to authenticated;
grant select on public.anexos to authenticated;
grant insert (solicitacao_id, mensagem_id, storage_path, nome_arquivo, mime_type, tamanho_bytes, interno, enviado_por)
   on public.anexos to authenticated;
grant select on public.notificacoes to authenticated;
grant update (lida_em) on public.notificacoes to authenticated;
grant select on public.configuracoes to authenticated;
grant update (valor) on public.configuracoes to authenticated;
grant select on public.auditoria to authenticated;
grant select on public.historico_acessos to authenticated;

-- worker
grant select, insert, update on public.unidades to a3p_worker;
grant select, insert, update on public.colaboradores to a3p_worker;
grant select, update on public.importacoes to a3p_worker;
grant select, insert, update, delete on public.documentos_processados to a3p_worker;
grant select on public.contracheques to a3p_worker;
grant select on public.configuracoes to a3p_worker;
grant select (id, cpf_hash) on public.usuarios to a3p_worker;

-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================
alter table public.perfis_acesso enable row level security;
alter table public.unidades enable row level security;
alter table public.importacoes enable row level security;
alter table public.colaboradores enable row level security;
alter table public.usuarios enable row level security;
alter table public.codigos_verificacao enable row level security;
alter table public.tentativas_login enable row level security;
alter table public.documentos_processados enable row level security;
alter table public.contracheques enable row level security;
alter table public.categorias_solicitacao enable row level security;
alter table public.protocolos_contador enable row level security;
alter table public.solicitacoes enable row level security;
alter table public.mensagens enable row level security;
alter table public.anexos enable row level security;
alter table public.notificacoes enable row level security;
alter table public.notificacao_envios enable row level security;
alter table public.configuracoes enable row level security;
alter table public.auditoria enable row level security;
alter table public.historico_acessos enable row level security;

-- codigos_verificacao, tentativas_login, protocolos_contador, notificacao_envios:
-- RLS ativa e nenhuma política para clientes => inacessíveis via API pública.

create policy perfis_leitura on public.perfis_acesso for select to authenticated using (true);

create policy unidades_leitura on public.unidades for select to authenticated using (true);
create policy unidades_inclusao on public.unidades for insert to authenticated
  with check (public.tem_permissao('colaboradores.gerenciar'));
create policy unidades_alteracao on public.unidades for update to authenticated
  using (public.tem_permissao('colaboradores.gerenciar'))
  with check (public.tem_permissao('colaboradores.gerenciar'));
create policy unidades_worker on public.unidades for all to a3p_worker using (true) with check (true);

create policy colaboradores_leitura on public.colaboradores for select to authenticated
  using (id in (select public.meus_vinculos()) or public.tem_permissao('colaboradores.ler'));
create policy colaboradores_alteracao on public.colaboradores for update to authenticated
  using (public.tem_permissao('colaboradores.gerenciar'))
  with check (public.tem_permissao('colaboradores.gerenciar'));
create policy colaboradores_worker on public.colaboradores for all to a3p_worker using (true) with check (true);

create policy usuarios_leitura on public.usuarios for select to authenticated
  using (id = auth.uid() or public.tem_permissao('colaboradores.ler'));
create policy usuarios_worker on public.usuarios for select to a3p_worker using (true);

create policy importacoes_leitura on public.importacoes for select to authenticated
  using (public.tem_permissao('importacoes.gerenciar'));
create policy importacoes_inclusao on public.importacoes for insert to authenticated
  with check (
    public.tem_permissao('importacoes.gerenciar')
    and criado_por = auth.uid()
    and status = 'na_fila'
    and arquivo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,200}$'
  );
create policy importacoes_worker on public.importacoes for all to a3p_worker using (true) with check (true);

create policy documentos_leitura on public.documentos_processados for select to authenticated
  using (public.tem_permissao('importacoes.gerenciar'));
create policy documentos_worker on public.documentos_processados for all to a3p_worker using (true) with check (true);

create policy contracheques_leitura on public.contracheques for select to authenticated
  using (
    (status = 'publicado' and colaborador_id in (select public.meus_vinculos()))
    or public.tem_permissao('colaboradores.ler')
  );
create policy contracheques_worker on public.contracheques for select to a3p_worker using (true);

create policy categorias_leitura on public.categorias_solicitacao for select to authenticated
  using (ativo or public.tem_permissao('configuracoes.gerenciar'));
create policy categorias_inclusao on public.categorias_solicitacao for insert to authenticated
  with check (public.tem_permissao('configuracoes.gerenciar'));
create policy categorias_alteracao on public.categorias_solicitacao for update to authenticated
  using (public.tem_permissao('configuracoes.gerenciar'))
  with check (public.tem_permissao('configuracoes.gerenciar'));

create policy solicitacoes_leitura on public.solicitacoes for select to authenticated
  using (colaborador_id in (select public.meus_vinculos()) or public.tem_permissao('solicitacoes.ler'));

create policy mensagens_leitura on public.mensagens for select to authenticated
  using (
    (not interna and public.minha_solicitacao(solicitacao_id))
    or public.tem_permissao('solicitacoes.ler')
  );

create policy anexos_leitura on public.anexos for select to authenticated
  using (
    (not interno and public.minha_solicitacao(solicitacao_id))
    or public.tem_permissao('solicitacoes.ler')
  );
create policy anexos_inclusao on public.anexos for insert to authenticated
  with check (
    enviado_por = auth.uid()
    and (
      (
        not interno
        and public.minha_solicitacao(solicitacao_id)
        and storage_path like solicitacao_id::text || '/c/%'
        and exists (select 1 from public.solicitacoes s where s.id = solicitacao_id and s.status <> 'finalizada')
      )
      or (
        public.tem_permissao('solicitacoes.responder')
        and storage_path like solicitacao_id::text || case when interno then '/interno/%' else '/rh/%' end
      )
    )
  );

create policy notificacoes_leitura on public.notificacoes for select to authenticated
  using (colaborador_id in (select public.meus_vinculos()));
create policy notificacoes_marcar_lida on public.notificacoes for update to authenticated
  using (colaborador_id in (select public.meus_vinculos()))
  with check (colaborador_id in (select public.meus_vinculos()));

create policy configuracoes_leitura on public.configuracoes for select to authenticated
  using (publica or public.tem_permissao('configuracoes.gerenciar'));
create policy configuracoes_alteracao on public.configuracoes for update to authenticated
  using (public.tem_permissao('configuracoes.gerenciar'))
  with check (public.tem_permissao('configuracoes.gerenciar'));
create policy configuracoes_worker on public.configuracoes for select to a3p_worker using (true);

create policy auditoria_leitura on public.auditoria for select to authenticated
  using (public.tem_permissao('auditoria.ler'));

-- O titular pode consultar o próprio histórico de acessos (transparência — LGPD art. 9º).
create policy historico_leitura on public.historico_acessos for select to authenticated
  using (usuario_id = auth.uid() or public.tem_permissao('auditoria.ler'));
