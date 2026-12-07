-- =============================================================================
-- Migração 0300 — Regras de negócio (funções RPC).
-- Toda função SECURITY DEFINER valida permissão explicitamente e usa
-- search_path vazio (nomes totalmente qualificados).
-- =============================================================================

create or replace function public.exigir_permissao(p_permissao text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.tem_permissao(p_permissao) then
    raise exception 'Acesso negado.' using errcode = 'insufficient_privilege', hint = p_permissao;
  end if;
end;
$$;

create or replace function public.config_int(p_chave text, p_padrao integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (valor #>> '{}')::integer from public.configuracoes where chave = p_chave), p_padrao)
$$;

create or replace function public.rotulo_competencia(p date)
returns text
language sql
immutable
set search_path = ''
as $$
  select (array['janeiro','fevereiro','março','abril','maio','junho','julho','agosto',
                'setembro','outubro','novembro','dezembro'])[extract(month from p)::int]
         || '/' || extract(year from p)::int
$$;

-- =============================================================================
-- IMPORTAÇÃO / VALIDAÇÃO / PUBLICAÇÃO DE CONTRACHEQUES
-- =============================================================================

create or replace function public.recontar_importacao(p_importacao uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.importacoes i
     set qtd_identificados = d.total,
         qtd_processados   = d.processados,
         qtd_pendencias    = d.pendentes,
         qtd_publicados    = d.publicados,
         qtd_descartados   = d.descartados
    from (
      select count(*)::int as total,
             count(*) filter (where status in ('identificado', 'validado', 'publicado'))::int as processados,
             count(*) filter (where status = 'pendente')::int as pendentes,
             count(*) filter (where status = 'publicado')::int as publicados,
             count(*) filter (where status = 'descartado')::int as descartados
        from public.documentos_processados
       where importacao_id = p_importacao
    ) d
   where i.id = p_importacao;
$$;

-- Associação manual (validação humana) de um documento pendente.
create or replace function public.validar_documento(
  p_documento uuid, p_colaborador uuid, p_observacao text, p_substituir boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documentos_processados;
  v_imp public.importacoes;
begin
  perform public.exigir_permissao('importacoes.gerenciar');

  select * into v_doc from public.documentos_processados where id = p_documento for update;
  if not found then
    raise exception 'Documento não encontrado.' using errcode = 'no_data_found';
  end if;
  select * into v_imp from public.importacoes where id = v_doc.importacao_id for update;

  if v_imp.status not in ('em_revisao', 'publicada') then
    raise exception 'A importação não está em revisão.' using errcode = 'check_violation';
  end if;
  if v_doc.status not in ('pendente', 'identificado', 'validado') then
    raise exception 'Documento não pode ser validado no status atual.' using errcode = 'check_violation';
  end if;
  if v_doc.storage_path is null then
    raise exception 'Documento sem arquivo separado: descarte e trate manualmente.' using errcode = 'check_violation';
  end if;
  if 'multiplos_colaboradores' = any (v_doc.motivos) then
    raise exception 'Página com mais de um colaborador não pode ser publicada: descarte e trate manualmente.'
      using errcode = 'check_violation';
  end if;
  if coalesce(length(btrim(p_observacao)), 0) < 5 then
    raise exception 'Informe uma justificativa para a validação (mínimo 5 caracteres).' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.colaboradores where id = p_colaborador) then
    raise exception 'Colaborador não encontrado.' using errcode = 'foreign_key_violation';
  end if;
  if exists (
    select 1 from public.documentos_processados
     where importacao_id = v_doc.importacao_id
       and colaborador_id = p_colaborador
       and id <> v_doc.id
       and status in ('identificado', 'validado', 'publicado')
  ) then
    raise exception 'Já existe outro documento desta importação associado a este colaborador.'
      using errcode = 'unique_violation';
  end if;
  if not p_substituir and exists (
    select 1 from public.contracheques
     where colaborador_id = p_colaborador
       and competencia = v_imp.competencia
       and tipo_folha = v_imp.tipo_folha
       and status = 'publicado'
  ) then
    raise exception 'O colaborador já possui contracheque publicado nesta competência. Marque "substituir" para trocar o documento.'
      using errcode = 'unique_violation';
  end if;

  update public.documentos_processados
     set colaborador_id = p_colaborador,
         status = 'validado',
         substituir_existente = coalesce(p_substituir, false),
         validado_por = auth.uid(),
         validado_em = now(),
         observacao = btrim(p_observacao)
   where id = v_doc.id;

  perform public.recontar_importacao(v_doc.importacao_id);
end;
$$;

create or replace function public.descartar_documento(p_documento uuid, p_observacao text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documentos_processados;
begin
  perform public.exigir_permissao('importacoes.gerenciar');
  select * into v_doc from public.documentos_processados where id = p_documento for update;
  if not found then
    raise exception 'Documento não encontrado.' using errcode = 'no_data_found';
  end if;
  if v_doc.status = 'publicado' then
    raise exception 'Documento já publicado não pode ser descartado.' using errcode = 'check_violation';
  end if;
  if coalesce(length(btrim(p_observacao)), 0) < 5 then
    raise exception 'Informe o motivo do descarte (mínimo 5 caracteres).' using errcode = 'check_violation';
  end if;
  update public.documentos_processados
     set status = 'descartado', validado_por = auth.uid(), validado_em = now(), observacao = btrim(p_observacao)
   where id = v_doc.id;
  perform public.recontar_importacao(v_doc.importacao_id);
end;
$$;

-- Publica todos os documentos identificados/validados. Documentos pendentes
-- permanecem pendentes: NUNCA são publicados automaticamente.
create or replace function public.publicar_importacao(p_importacao uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_imp public.importacoes;
  v_doc public.documentos_processados;
  v_existente uuid;
  v_contracheque uuid;
  v_publicados integer := 0;
  v_rotulo text;
begin
  perform public.exigir_permissao('contracheques.publicar');

  select * into v_imp from public.importacoes where id = p_importacao for update;
  if not found or v_imp.tipo <> 'contracheques' then
    raise exception 'Importação não encontrada.' using errcode = 'no_data_found';
  end if;
  if v_imp.status not in ('em_revisao', 'publicada') then
    raise exception 'A importação não está pronta para publicação.' using errcode = 'check_violation';
  end if;

  v_rotulo := public.rotulo_competencia(v_imp.competencia);

  for v_doc in
    select * from public.documentos_processados
     where importacao_id = p_importacao and status in ('identificado', 'validado')
     order by ordem
     for update
  loop
    select id into v_existente
      from public.contracheques
     where colaborador_id = v_doc.colaborador_id
       and competencia = v_imp.competencia
       and tipo_folha = v_imp.tipo_folha
       and status = 'publicado'
     for update;

    if v_existente is not null then
      if v_doc.substituir_existente then
        update public.contracheques set status = 'substituido', substituido_em = now() where id = v_existente;
      else
        update public.documentos_processados
           set status = 'pendente',
               motivos = (select array_agg(distinct m) from unnest(v_doc.motivos || array['ja_publicado']) m)
         where id = v_doc.id;
        continue;
      end if;
    end if;

    insert into public.contracheques (colaborador_id, competencia, tipo_folha, documento_id, importacao_id, storage_path, publicado_por)
    values (v_doc.colaborador_id, v_imp.competencia, v_imp.tipo_folha, v_doc.id, v_imp.id, v_doc.storage_path, auth.uid())
    returning id into v_contracheque;

    update public.documentos_processados set status = 'publicado' where id = v_doc.id;

    perform public.notificar(
      v_doc.colaborador_id,
      'contracheque_disponivel',
      case when v_existente is not null then 'Contracheque atualizado' else 'Novo contracheque disponível' end,
      'Seu contracheque de ' || v_rotulo || ' já pode ser consultado.',
      '/contracheques',
      v_contracheque);

    v_publicados := v_publicados + 1;
  end loop;

  perform public.recontar_importacao(p_importacao);

  update public.importacoes
     set status = case when qtd_pendencias = 0 then 'publicada'::public.status_importacao else 'em_revisao'::public.status_importacao end,
         publicado_em = case when v_publicados > 0 then now() else publicado_em end,
         publicado_por = case when v_publicados > 0 then auth.uid() else publicado_por end
   where id = p_importacao;

  perform public.registrar_auditoria('importacao.publicar', 'importacoes', p_importacao::text,
                                     jsonb_build_object('publicados', v_publicados));
  return v_publicados;
end;
$$;

-- Reprocessamento controlado: somente antes de qualquer publicação.
create or replace function public.reprocessar_importacao(p_importacao uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_imp public.importacoes;
begin
  perform public.exigir_permissao('importacoes.gerenciar');
  select * into v_imp from public.importacoes where id = p_importacao for update;
  if not found then
    raise exception 'Importação não encontrada.' using errcode = 'no_data_found';
  end if;
  if v_imp.status not in ('em_revisao', 'falhou') then
    raise exception 'Somente importações em revisão ou com falha podem ser reprocessadas.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.documentos_processados where importacao_id = p_importacao and status = 'publicado') then
    raise exception 'Importação com documentos publicados não pode ser reprocessada. Faça uma nova importação.'
      using errcode = 'check_violation';
  end if;

  delete from public.documentos_processados where importacao_id = p_importacao;
  update public.importacoes
     set status = 'na_fila', progresso = 0, etapa = 'Aguardando reprocessamento', erro = null,
         tentativas = 0, heartbeat_em = null, iniciado_em = null, concluido_em = null,
         reprocessamentos = reprocessamentos + 1,
         qtd_identificados = 0, qtd_processados = 0, qtd_pendencias = 0, qtd_publicados = 0, qtd_descartados = 0
   where id = p_importacao;
  perform public.registrar_auditoria('importacao.reprocessar', 'importacoes', p_importacao::text, '{}'::jsonb);
end;
$$;

create or replace function public.cancelar_importacao(p_importacao uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_imp public.importacoes;
begin
  perform public.exigir_permissao('importacoes.gerenciar');
  select * into v_imp from public.importacoes where id = p_importacao for update;
  if not found then
    raise exception 'Importação não encontrada.' using errcode = 'no_data_found';
  end if;
  if v_imp.status in ('processando', 'publicada', 'concluida', 'cancelada') then
    raise exception 'Esta importação não pode ser cancelada no status atual.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.documentos_processados where importacao_id = p_importacao and status = 'publicado') then
    raise exception 'Importação com documentos publicados não pode ser cancelada.' using errcode = 'check_violation';
  end if;
  update public.importacoes set status = 'cancelada', etapa = 'Cancelada pelo RH' where id = p_importacao;
end;
$$;

-- =============================================================================
-- CENTRAL DE SOLICITAÇÕES
-- =============================================================================

create or replace function public.gerar_protocolo()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ano integer := extract(year from now() at time zone 'America/Sao_Paulo')::int;
  v_num integer;
begin
  insert into public.protocolos_contador (ano, ultimo) values (v_ano, 1)
  on conflict (ano) do update set ultimo = public.protocolos_contador.ultimo + 1
  returning ultimo into v_num;
  return 'A3P-' || v_ano || '-' || lpad(v_num::text, 6, '0');
end;
$$;

create or replace function public.abrir_solicitacao(
  p_categoria uuid, p_assunto text, p_descricao text, p_competencia date default null)
returns table (id uuid, protocolo text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_colab uuid := public.meu_colaborador_principal();
  v_cat public.categorias_solicitacao;
  v_unidade uuid;
  v_id uuid;
  v_protocolo text;
  v_abertas integer;
begin
  if v_colab is null then
    raise exception 'Usuário sem vínculo ativo.' using errcode = 'insufficient_privilege';
  end if;

  select * into v_cat from public.categorias_solicitacao c where c.id = p_categoria and c.ativo;
  if not found then
    raise exception 'Categoria inválida.' using errcode = 'check_violation';
  end if;
  if v_cat.exige_competencia and p_competencia is null then
    raise exception 'Informe o mês de referência.' using errcode = 'check_violation';
  end if;
  if p_competencia is not null and (extract(day from p_competencia) <> 1 or p_competencia > date_trunc('month', now())::date
                                     or p_competencia < (date_trunc('month', now()) - interval '10 years')::date) then
    raise exception 'Mês de referência inválido.' using errcode = 'check_violation';
  end if;

  -- Limite anti-abuso: no máximo 10 solicitações abertas simultâneas por colaborador.
  select count(*) into v_abertas from public.solicitacoes s
   where s.colaborador_id = v_colab and s.status <> 'finalizada';
  if v_abertas >= public.config_int('limite_solicitacoes_abertas', 10) then
    raise exception 'Você já possui muitas solicitações em aberto. Aguarde o retorno do RH.' using errcode = 'check_violation';
  end if;

  select unidade_id into v_unidade from public.colaboradores where colaboradores.id = v_colab;
  v_protocolo := public.gerar_protocolo();

  insert into public.solicitacoes (protocolo, colaborador_id, aberta_por, unidade_id, categoria_id, assunto,
                                   competencia, descricao, prazo_em)
  values (v_protocolo, v_colab, auth.uid(), v_unidade, v_cat.id, btrim(p_assunto), p_competencia,
          btrim(p_descricao), now() + make_interval(hours => v_cat.sla_horas))
  returning solicitacoes.id into v_id;

  perform public.notificar(v_colab, 'solicitacao_recebida', 'Solicitação recebida',
    'Recebemos sua solicitação ' || v_protocolo || '. Você será avisado quando houver resposta.',
    '/solicitacoes/' || v_id, v_id);

  return query select v_id, v_protocolo;
end;
$$;

create or replace function public.texto_status_solicitacao(p public.status_solicitacao)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p
    when 'recebida' then 'Recebida'
    when 'em_analise' then 'Em análise'
    when 'aguardando_colaborador' then 'Aguardando suas informações'
    when 'respondida' then 'Respondida'
    when 'finalizada' then 'Finalizada'
  end
$$;

-- Aplica mudança de status, carimbos de data e notificação ao colaborador.
create or replace function public.aplicar_status_solicitacao(p_id uuid, p_status public.status_solicitacao)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sol public.solicitacoes;
begin
  select * into v_sol from public.solicitacoes where id = p_id;
  if v_sol.status = p_status then
    return;
  end if;
  update public.solicitacoes
     set status = p_status,
         respondida_em = case when p_status = 'respondida' then now() else respondida_em end,
         finalizada_em = case when p_status = 'finalizada' then now() else null end
   where id = p_id;

  if p_status in ('respondida', 'aguardando_colaborador', 'finalizada') then
    perform public.notificar(
      v_sol.colaborador_id,
      case p_status when 'respondida' then 'solicitacao_respondida'
                    when 'aguardando_colaborador' then 'solicitacao_aguardando'
                    else 'solicitacao_finalizada' end,
      case p_status when 'respondida' then 'Sua solicitação foi respondida'
                    when 'aguardando_colaborador' then 'O RH precisa de mais informações'
                    else 'Solicitação finalizada' end,
      'Protocolo ' || v_sol.protocolo || ': ' || public.texto_status_solicitacao(p_status) || '.',
      '/solicitacoes/' || v_sol.id,
      v_sol.id);
  elsif p_status = 'em_analise' and v_sol.status = 'recebida' then
    perform public.notificar(v_sol.colaborador_id, 'solicitacao_atualizada', 'Solicitação em análise',
      'Protocolo ' || v_sol.protocolo || ' está sendo analisado pelo RH.', '/solicitacoes/' || v_sol.id, v_sol.id);
  end if;
end;
$$;

-- Envio de mensagem por colaborador (dono) ou RH. Regras de transição:
--   colaborador: não pode escrever em solicitação finalizada; se estava
--                "aguardando_colaborador" ou "respondida", volta para "em_analise".
--   RH (pública): status passa para p_novo_status (padrão "respondida").
--   RH (interna): não altera status nem notifica o colaborador.
create or replace function public.enviar_mensagem(
  p_solicitacao uuid, p_conteudo text, p_interna boolean default false,
  p_novo_status public.status_solicitacao default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sol public.solicitacoes;
  v_id uuid;
  v_eh_dono boolean;
  v_eh_rh boolean;
  v_destino uuid;
begin
  select * into v_sol from public.solicitacoes where id = p_solicitacao for update;
  if not found then
    raise exception 'Solicitação não encontrada.' using errcode = 'no_data_found';
  end if;
  v_eh_dono := public.minha_solicitacao(p_solicitacao);
  v_eh_rh := public.tem_permissao('solicitacoes.responder');
  if coalesce(length(btrim(p_conteudo)), 0) = 0 then
    raise exception 'Escreva uma mensagem.' using errcode = 'check_violation';
  end if;

  -- Quem é dono da solicitação (inclusive um atendente do RH) escreve sempre
  -- como colaborador: ninguém atende a própria solicitação.
  if not v_eh_dono and v_eh_rh then
    if p_interna and p_novo_status is not null then
      raise exception 'Observação interna não altera status.' using errcode = 'check_violation';
    end if;
    if not coalesce(p_interna, false) and p_novo_status = 'recebida' then
      raise exception 'Status inválido para resposta.' using errcode = 'check_violation';
    end if;

    insert into public.mensagens (solicitacao_id, autor_id, autor_tipo, conteudo, interna)
    values (p_solicitacao, auth.uid(), 'rh', btrim(p_conteudo), coalesce(p_interna, false))
    returning id into v_id;

    if not coalesce(p_interna, false) then
      update public.solicitacoes
         set primeira_resposta_em = coalesce(primeira_resposta_em, now()),
             responsavel_id = coalesce(responsavel_id, auth.uid())
       where id = p_solicitacao;
      if coalesce(p_novo_status, 'respondida') = v_sol.status then
        perform public.notificar(v_sol.colaborador_id, 'solicitacao_nova_mensagem', 'Nova mensagem do RH',
          'Protocolo ' || v_sol.protocolo || ': você recebeu uma nova mensagem.', '/solicitacoes/' || v_sol.id, v_sol.id);
      else
        perform public.aplicar_status_solicitacao(p_solicitacao, coalesce(p_novo_status, 'respondida'));
      end if;
    end if;
    return v_id;
  end if;

  if not v_eh_dono then
    raise exception 'Acesso negado.' using errcode = 'insufficient_privilege';
  end if;
  if p_interna or p_novo_status is not null then
    raise exception 'Operação não permitida.' using errcode = 'insufficient_privilege';
  end if;
  if v_sol.status = 'finalizada' then
    raise exception 'Esta solicitação foi finalizada. Abra uma nova solicitação.' using errcode = 'check_violation';
  end if;

  insert into public.mensagens (solicitacao_id, autor_id, autor_tipo, conteudo, interna)
  values (p_solicitacao, auth.uid(), 'colaborador', btrim(p_conteudo), false)
  returning id into v_id;

  if v_sol.status in ('aguardando_colaborador', 'respondida') then
    update public.solicitacoes set status = 'em_analise' where id = p_solicitacao;
  end if;

  if v_sol.responsavel_id is not null then
    select public.vinculo_principal(u.cpf_hash) into v_destino from public.usuarios u where u.id = v_sol.responsavel_id;
    perform public.notificar(v_destino, 'solicitacao_nova_mensagem', 'Colaborador respondeu',
      'Protocolo ' || v_sol.protocolo || ' recebeu nova mensagem do colaborador.', '/rh/solicitacoes/' || v_sol.id, v_sol.id);
  end if;
  return v_id;
end;
$$;

-- Ações do RH sobre a solicitação: status e responsável.
create or replace function public.atualizar_solicitacao(
  p_solicitacao uuid, p_status public.status_solicitacao default null, p_responsavel uuid default null,
  p_remover_responsavel boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sol public.solicitacoes;
  v_destino uuid;
begin
  perform public.exigir_permissao('solicitacoes.responder');
  select * into v_sol from public.solicitacoes where id = p_solicitacao for update;
  if not found then
    raise exception 'Solicitação não encontrada.' using errcode = 'no_data_found';
  end if;
  if public.minha_solicitacao(p_solicitacao) then
    raise exception 'Você não pode atender a sua própria solicitação.' using errcode = 'insufficient_privilege';
  end if;

  if p_responsavel is not null then
    if not exists (
      select 1 from public.usuarios u join public.perfis_acesso p on p.codigo = u.perfil
       where u.id = p_responsavel and u.ativo and 'solicitacoes.responder' = any (p.permissoes)
    ) then
      raise exception 'Responsável inválido.' using errcode = 'check_violation';
    end if;
    update public.solicitacoes set responsavel_id = p_responsavel where id = p_solicitacao;
    if p_responsavel is distinct from auth.uid() and p_responsavel is distinct from v_sol.responsavel_id then
      select public.vinculo_principal(u.cpf_hash) into v_destino from public.usuarios u where u.id = p_responsavel;
      perform public.notificar(v_destino, 'solicitacao_atribuida', 'Solicitação atribuída a você',
        'Protocolo ' || v_sol.protocolo || ' foi atribuído a você.', '/rh/solicitacoes/' || v_sol.id, v_sol.id);
    end if;
  elsif p_remover_responsavel then
    update public.solicitacoes set responsavel_id = null where id = p_solicitacao;
  end if;

  if p_status is not null then
    if p_status = 'recebida' and v_sol.status <> 'recebida' then
      raise exception 'Não é possível voltar para "Recebida".' using errcode = 'check_violation';
    end if;
    perform public.aplicar_status_solicitacao(p_solicitacao, p_status);
  end if;
end;
$$;

-- O colaborador pode encerrar a própria solicitação (ex.: dúvida resolvida).
create or replace function public.encerrar_minha_solicitacao(p_solicitacao uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.minha_solicitacao(p_solicitacao) then
    raise exception 'Acesso negado.' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.solicitacoes where id = p_solicitacao and status = 'finalizada') then
    return;
  end if;
  insert into public.mensagens (solicitacao_id, autor_id, autor_tipo, conteudo)
  values (p_solicitacao, auth.uid(), 'sistema', 'Solicitação encerrada pelo colaborador.');
  perform public.aplicar_status_solicitacao(p_solicitacao, 'finalizada');
end;
$$;

-- =============================================================================
-- ADMINISTRAÇÃO
-- =============================================================================

create or replace function public.admin_definir_perfil(p_usuario uuid, p_perfil text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.exigir_permissao('usuarios.gerenciar');
  if p_usuario = auth.uid() then
    raise exception 'Você não pode alterar o seu próprio perfil.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.perfis_acesso where codigo = p_perfil) then
    raise exception 'Perfil inválido.' using errcode = 'check_violation';
  end if;
  update public.usuarios set perfil = p_perfil where id = p_usuario;
  if not found then
    raise exception 'Usuário não encontrado.' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Lista da equipe de atendimento (para atribuição de responsável).
create or replace function public.equipe_atendimento()
returns table (usuario_id uuid, nome text, perfil text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, c.nome, u.perfil
    from public.usuarios u
    join public.perfis_acesso p on p.codigo = u.perfil
    join public.colaboradores c on c.id = public.vinculo_principal(u.cpf_hash)
   where public.tem_permissao('solicitacoes.ler')
     and u.ativo
     and 'solicitacoes.responder' = any (p.permissoes)
   order by c.nome
$$;

-- Usuários com nome (tela de administração / gestão de colaboradores).
create or replace function public.listar_usuarios(p_busca text default null)
returns table (usuario_id uuid, colaborador_id uuid, nome text, matricula text, perfil text, ativo boolean,
               ultimo_acesso_em timestamptz, telefone_validado boolean, criado_em timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, c.id, c.nome, c.matricula, u.perfil, u.ativo, u.ultimo_acesso_em,
         u.telefone_validado_em is not null, u.criado_em
    from public.usuarios u
    join public.colaboradores c on c.id = public.vinculo_principal(u.cpf_hash)
   where public.tem_permissao('colaboradores.ler')
     and (p_busca is null or c.nome ilike '%' || p_busca || '%' or c.matricula_chave = public.normalizar_matricula(p_busca))
   order by c.nome
   limit 200
$$;

-- Listagem paginada de colaboradores para o RH, com situação de acesso ao portal.
-- p_acesso: null (todos) | 'com_acesso' | 'sem_acesso' | 'desativado'
create or replace function public.listar_colaboradores(
  p_busca text default null, p_situacao public.situacao_colaborador default null, p_unidade uuid default null,
  p_acesso text default null, p_limite integer default 50, p_deslocamento integer default 0)
returns table (id uuid, nome text, matricula text, cargo text, unidade text, situacao public.situacao_colaborador,
               data_admissao date, acesso text, ultimo_acesso_em timestamptz, total bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select c.id, c.nome, c.matricula, c.cargo, un.nome as unidade, c.situacao, c.data_admissao,
           case when u.id is null then 'sem_acesso' when u.ativo then 'com_acesso' else 'desativado' end as acesso,
           u.ultimo_acesso_em
      from public.colaboradores c
      left join public.unidades un on un.id = c.unidade_id
      left join public.usuarios u on u.cpf_hash = c.cpf_hash
     where public.tem_permissao('colaboradores.ler')
       and (p_busca is null or btrim(p_busca) = ''
            or c.nome ilike '%' || btrim(p_busca) || '%'
            or c.matricula_chave = public.normalizar_matricula(p_busca))
       and (p_situacao is null or c.situacao = p_situacao)
       and (p_unidade is null or c.unidade_id = p_unidade)
  )
  select b.*, count(*) over () as total
    from base b
   where p_acesso is null or b.acesso = p_acesso
   order by b.nome, b.matricula
   limit least(greatest(coalesce(p_limite, 50), 1), 500)
  offset greatest(coalesce(p_deslocamento, 0), 0)
$$;

-- Situação de acesso ao portal de um colaborador (para o RH).
create or replace function public.situacao_acesso_colaborador(p_colaborador uuid)
returns table (usuario_id uuid, ativo boolean, perfil text, ultimo_acesso_em timestamptz,
               telefone_validado boolean, codigo_pendente_expira_em timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.ativo, u.perfil, u.ultimo_acesso_em, u.telefone_validado_em is not null,
         (select max(cv.expira_em) from public.codigos_verificacao cv
           where cv.cpf_hash = c.cpf_hash and cv.canal = 'rh' and cv.usado_em is null
             and cv.invalidado_em is null and cv.expira_em > now())
    from public.colaboradores c
    left join public.usuarios u on u.cpf_hash = c.cpf_hash
   where c.id = p_colaborador
     and public.tem_permissao('colaboradores.ler')
$$;

-- =============================================================================
-- DASHBOARD DO RH
-- =============================================================================
create or replace function public.dashboard_rh(p_inicio date default null, p_fim date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inicio timestamptz := coalesce(p_inicio, (now() - interval '90 days')::date);
  v_fim timestamptz := coalesce(p_fim, now()::date) + interval '1 day';
  v_ultima_comp record;
  v_resultado jsonb;
begin
  perform public.exigir_permissao('relatorios.ler');

  select competencia, tipo_folha into v_ultima_comp
    from public.contracheques where status = 'publicado'
   order by competencia desc, publicado_em desc limit 1;

  select jsonb_build_object(
    'periodo', jsonb_build_object('inicio', v_inicio::date, 'fim', (v_fim - interval '1 day')::date),
    'colaboradores_ativos', (select count(*) from public.colaboradores where situacao <> 'desligado'),
    'colaboradores_total', (select count(*) from public.colaboradores),
    'usuarios_com_acesso', (select count(*) from public.usuarios where ativo),
    'contracheques_publicados', (select count(*) from public.contracheques where status = 'publicado'),
    'contracheques_publicados_periodo', (select count(*) from public.contracheques
                                          where status = 'publicado' and publicado_em >= v_inicio and publicado_em < v_fim),
    'ultima_competencia', case when v_ultima_comp.competencia is null then null else jsonb_build_object(
        'competencia', v_ultima_comp.competencia,
        'tipo_folha', v_ultima_comp.tipo_folha,
        'publicados', (select count(*) from public.contracheques
                        where status = 'publicado' and competencia = v_ultima_comp.competencia and tipo_folha = v_ultima_comp.tipo_folha),
        'visualizados', (select count(*) from public.contracheques
                          where status = 'publicado' and competencia = v_ultima_comp.competencia
                            and tipo_folha = v_ultima_comp.tipo_folha and primeira_visualizacao_em is not null)) end,
    'importacoes_com_pendencias', (select count(*) from public.importacoes where status = 'em_revisao' and qtd_pendencias > 0),
    'solicitacoes', jsonb_build_object(
        'abertas', (select count(*) from public.solicitacoes where status <> 'finalizada'),
        'recebidas', (select count(*) from public.solicitacoes where status = 'recebida'),
        'em_andamento', (select count(*) from public.solicitacoes where status = 'em_analise'),
        'aguardando_colaborador', (select count(*) from public.solicitacoes where status = 'aguardando_colaborador'),
        'respondidas', (select count(*) from public.solicitacoes where status = 'respondida'),
        'finalizadas_periodo', (select count(*) from public.solicitacoes
                                 where status = 'finalizada' and finalizada_em >= v_inicio and finalizada_em < v_fim),
        'abertas_periodo', (select count(*) from public.solicitacoes where criado_em >= v_inicio and criado_em < v_fim),
        'atrasadas', (select count(*) from public.solicitacoes
                       where status in ('recebida', 'em_analise') and prazo_em < now()),
        'sem_responsavel', (select count(*) from public.solicitacoes
                             where status <> 'finalizada' and responsavel_id is null),
        'tempo_medio_atendimento_horas', (select round((extract(epoch from avg(finalizada_em - criado_em)) / 3600)::numeric, 1)
                                            from public.solicitacoes
                                           where status = 'finalizada' and finalizada_em >= v_inicio and finalizada_em < v_fim),
        'tempo_medio_primeira_resposta_horas', (select round((extract(epoch from avg(primeira_resposta_em - criado_em)) / 3600)::numeric, 1)
                                                  from public.solicitacoes
                                                 where primeira_resposta_em is not null and criado_em >= v_inicio and criado_em < v_fim),
        'dentro_do_prazo_pct', (select round(100.0 * count(*) filter (where coalesce(primeira_resposta_em, now()) <= prazo_em)
                                             / nullif(count(*), 0), 1)
                                  from public.solicitacoes where criado_em >= v_inicio and criado_em < v_fim)
    ),
    'por_categoria', coalesce((
        select jsonb_agg(jsonb_build_object('grupo', x.grupo, 'categoria', x.nome, 'total', x.total) order by x.total desc)
          from (select c.grupo, c.nome, count(*) as total
                  from public.solicitacoes s join public.categorias_solicitacao c on c.id = s.categoria_id
                 where s.criado_em >= v_inicio and s.criado_em < v_fim
                 group by c.grupo, c.nome) x), '[]'::jsonb),
    'por_unidade', coalesce((
        select jsonb_agg(jsonb_build_object('unidade', x.nome, 'total', x.total) order by x.total desc)
          from (select coalesce(u.nome, 'Sem unidade') as nome, count(*) as total
                  from public.solicitacoes s left join public.unidades u on u.id = s.unidade_id
                 where s.criado_em >= v_inicio and s.criado_em < v_fim
                 group by coalesce(u.nome, 'Sem unidade')) x), '[]'::jsonb),
    'motivos_folha', coalesce((
        select jsonb_agg(jsonb_build_object('categoria', x.nome, 'total', x.total) order by x.total desc)
          from (select c.nome, count(*) as total
                  from public.solicitacoes s join public.categorias_solicitacao c on c.id = s.categoria_id
                 where c.grupo = 'Folha de pagamento' and s.criado_em >= v_inicio and s.criado_em < v_fim
                 group by c.nome order by count(*) desc limit 5) x), '[]'::jsonb),
    'competencias_mais_questionadas', coalesce((
        select jsonb_agg(jsonb_build_object('competencia', x.competencia, 'total', x.total) order by x.competencia desc)
          from (select competencia, count(*) as total from public.solicitacoes
                 where competencia is not null and criado_em >= v_inicio and criado_em < v_fim
                 group by competencia order by competencia desc limit 6) x), '[]'::jsonb)
  ) into v_resultado;

  return v_resultado;
end;
$$;

-- =============================================================================
-- FUNÇÕES EXCLUSIVAS DAS EDGE FUNCTIONS (service_role)
-- =============================================================================

-- Localiza a pessoa pelo hash do CPF e avalia se pode acessar o portal.
-- Desligados mantêm acesso por N dias (configuração) para consultar documentos.
create or replace function public.acesso_localizar(p_cpf_hash text)
returns table (colaborador_id uuid, primeiro_nome text, elegivel boolean, usuario_id uuid,
               usuario_ativo boolean, telefone text, telefone_validado boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with principal as (
    select c.* from public.colaboradores c where c.id = public.vinculo_principal(p_cpf_hash)
  )
  select p.id,
         initcap(split_part(btrim(p.nome), ' ', 1)),
         (p.situacao <> 'desligado'
           or coalesce(p.data_desligamento, p.atualizado_em::date)
              >= current_date - public.config_int('acesso_desligados_dias', 90)),
         u.id, u.ativo, u.telefone, u.telefone_validado_em is not null
    from principal p
    left join public.usuarios u on u.cpf_hash = p_cpf_hash
$$;

-- Confere CPF + matrícula (qualquer vínculo da pessoa).
create or replace function public.acesso_conferir_matricula(p_cpf_hash text, p_matricula text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.colaboradores c
   where c.cpf_hash = p_cpf_hash
     and c.matricula_chave = public.normalizar_matricula(p_matricula)
   limit 1
$$;

create or replace function public.tentativa_bloqueada_ate(p_tipo text, p_chave text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select bloqueado_ate from public.tentativas_login
   where tipo = p_tipo and chave = p_chave and bloqueado_ate > now()
$$;

-- Registra falha e devolve o fim do bloqueio (se atingido o limite).
-- Bloqueio progressivo: base, 2x, 4x... limitado a 24h.
create or replace function public.tentativa_registrar_falha(
  p_tipo text, p_chave text, p_max integer, p_janela interval, p_bloqueio_base interval)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.tentativas_login;
begin
  insert into public.tentativas_login as t (tipo, chave, falhas, janela_inicio)
  values (p_tipo, p_chave, 0, now())
  on conflict (tipo, chave) do update set atualizado_em = t.atualizado_em
  returning * into v_row;

  select * into v_row from public.tentativas_login where tipo = p_tipo and chave = p_chave for update;

  if v_row.atualizado_em < now() - interval '24 hours' then
    v_row.bloqueios := 0;
  end if;
  if v_row.janela_inicio < now() - p_janela then
    v_row.falhas := 0;
    v_row.janela_inicio := now();
  end if;
  v_row.falhas := v_row.falhas + 1;
  if v_row.falhas >= p_max then
    v_row.bloqueios := v_row.bloqueios + 1;
    v_row.bloqueado_ate := now() + least(p_bloqueio_base * power(2, v_row.bloqueios - 1), interval '24 hours');
    v_row.falhas := 0;
    v_row.janela_inicio := now();
  end if;

  update public.tentativas_login
     set falhas = v_row.falhas, bloqueios = v_row.bloqueios, janela_inicio = v_row.janela_inicio,
         bloqueado_ate = v_row.bloqueado_ate, atualizado_em = now()
   where tipo = p_tipo and chave = p_chave;

  return case when v_row.bloqueado_ate > now() then v_row.bloqueado_ate else null end;
end;
$$;

create or replace function public.tentativa_limpar(p_tipo text, p_chave text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.tentativas_login set falhas = 0, janela_inicio = now(), atualizado_em = now()
   where tipo = p_tipo and chave = p_chave;
$$;

-- Emite código (RH ou SMS) invalidando códigos anteriores da mesma finalidade.
create or replace function public.codigo_emitir(
  p_cpf_hash text, p_colaborador uuid, p_canal text, p_finalidade text, p_codigo_hash text,
  p_validade interval, p_emitido_por uuid default null, p_telefone text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.codigos_verificacao
     set invalidado_em = now()
   where cpf_hash = p_cpf_hash and canal = p_canal and finalidade = p_finalidade
     and usado_em is null and invalidado_em is null;

  insert into public.codigos_verificacao (cpf_hash, colaborador_id, canal, finalidade, codigo_hash, telefone,
                                          expira_em, emitido_por)
  values (p_cpf_hash, p_colaborador, p_canal, p_finalidade, p_codigo_hash, p_telefone, now() + p_validade, p_emitido_por)
  returning id into v_id;
  return v_id;
end;
$$;

-- Confere um código (RH/SMS) de forma atômica. Cada conferência consome uma
-- tentativa; ao exceder o limite o código é invalidado.
create or replace function public.codigo_conferir(
  p_cpf_hash text, p_canais text[], p_finalidades text[], p_codigo_hash text)
returns table (codigo_id uuid, colaborador_id uuid, finalidade text, telefone text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cod public.codigos_verificacao;
begin
  -- Pode haver um código ativo por finalidade; confere todos os candidatos.
  for v_cod in
    select cv.* from public.codigos_verificacao cv
     where cv.cpf_hash = p_cpf_hash and cv.canal = any (p_canais) and cv.finalidade = any (p_finalidades)
       and cv.usado_em is null and cv.invalidado_em is null and cv.expira_em > now()
     order by cv.criado_em desc
     for update
  loop
    if v_cod.codigo_hash = p_codigo_hash then
      update public.codigos_verificacao set usado_em = now(), tentativas = tentativas + 1 where id = v_cod.id;
      return query select v_cod.id, v_cod.colaborador_id, v_cod.finalidade, v_cod.telefone;
      return;
    end if;
    update public.codigos_verificacao
       set tentativas = tentativas + 1,
           invalidado_em = case when tentativas + 1 >= max_tentativas then now() else null end
     where id = v_cod.id;
  end loop;
  return;
end;
$$;

-- Token curto para definir senha após a verificação de identidade.
create or replace function public.token_emitir(p_cpf_hash text, p_colaborador uuid, p_token_hash text, p_finalidade_origem text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.codigos_verificacao (cpf_hash, colaborador_id, canal, finalidade, codigo_hash, telefone, expira_em, max_tentativas)
  values (p_cpf_hash, p_colaborador, 'token', 'definir_senha', p_token_hash, p_finalidade_origem, now() + interval '15 minutes', 1);
$$;

create or replace function public.token_consultar(p_token_hash text)
returns table (cpf_hash text, colaborador_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select cpf_hash, colaborador_id from public.codigos_verificacao
   where canal = 'token' and codigo_hash = p_token_hash
     and usado_em is null and invalidado_em is null and expira_em > now()
$$;

create or replace function public.token_consumir(p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.codigos_verificacao set usado_em = now()
   where canal = 'token' and codigo_hash = p_token_hash
     and usado_em is null and invalidado_em is null and expira_em > now();
  return found;
end;
$$;

-- Marca a primeira visualização de um contracheque (usado pela Edge Function).
create or replace function public.contracheque_registrar_visualizacao(p_contracheque uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.contracheques set primeira_visualizacao_em = coalesce(primeira_visualizacao_em, now())
   where id = p_contracheque;
$$;

-- =============================================================================
-- PRIVILÉGIOS DE EXECUÇÃO
-- =============================================================================
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.tem_permissao(text) to authenticated;
grant execute on function public.meus_vinculos() to authenticated;
grant execute on function public.meu_colaborador_principal() to authenticated;
grant execute on function public.minha_solicitacao(uuid) to authenticated;
grant execute on function public.normalizar_matricula(text) to authenticated, a3p_worker;
grant execute on function public.rotulo_competencia(date) to authenticated;
grant execute on function public.validar_documento(uuid, uuid, text, boolean) to authenticated;
grant execute on function public.descartar_documento(uuid, text) to authenticated;
grant execute on function public.publicar_importacao(uuid) to authenticated;
grant execute on function public.reprocessar_importacao(uuid) to authenticated;
grant execute on function public.cancelar_importacao(uuid) to authenticated;
grant execute on function public.abrir_solicitacao(uuid, text, text, date) to authenticated;
grant execute on function public.enviar_mensagem(uuid, text, boolean, public.status_solicitacao) to authenticated;
grant execute on function public.atualizar_solicitacao(uuid, public.status_solicitacao, uuid, boolean) to authenticated;
grant execute on function public.encerrar_minha_solicitacao(uuid) to authenticated;
grant execute on function public.admin_definir_perfil(uuid, text) to authenticated;
grant execute on function public.equipe_atendimento() to authenticated;
grant execute on function public.listar_usuarios(text) to authenticated;
grant execute on function public.listar_colaboradores(text, public.situacao_colaborador, uuid, text, integer, integer) to authenticated;
grant execute on function public.situacao_acesso_colaborador(uuid) to authenticated;
grant execute on function public.dashboard_rh(date, date) to authenticated;

-- worker: recontagem após processamento e auditoria
grant execute on function public.recontar_importacao(uuid) to a3p_worker;
grant execute on function public.registrar_auditoria(text, text, text, jsonb) to a3p_worker;
