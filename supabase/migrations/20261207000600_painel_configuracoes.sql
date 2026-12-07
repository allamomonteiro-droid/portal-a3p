-- =============================================================================
-- Migração 0600 — Painel de configurações.
--
-- O administrador ajusta pela tela (Admin > Configurações) os parâmetros do
-- portal e o layout de leitura do PDF da folha. Esta migração:
--   * cadastra a chave layout_contracheque ({} = padrão do sistema);
--   * valida cada valor no próprio banco (a tela não é a única porta);
--   * registra quem alterou e quando (a auditoria completa já existe via tg_auditar).
-- =============================================================================

insert into public.configuracoes (chave, valor, descricao, publica) values
  ('layout_contracheque', '{}',
   'Padrões de leitura do PDF da folha (matrícula, nome, competência e fim do documento). Vazio = padrão do sistema.',
   false)
on conflict (chave) do nothing;

-- Lista de padrões: 1 a 10 textos não vazios de até 500 caracteres, cada um com os grupos exigidos.
create or replace function public.validar_lista_padroes(p_valor jsonb, p_campo text, p_rotulo text, p_grupos text[])
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_txt  text;
  v_grupo text;
begin
  if p_valor is null then
    return;
  end if;
  if jsonb_typeof(p_valor) <> 'array' or jsonb_array_length(p_valor) not between 1 and 10 then
    raise exception '%: informe de 1 a 10 padrões, um por linha.', p_rotulo;
  end if;
  for v_item in select * from jsonb_array_elements(p_valor) loop
    if jsonb_typeof(v_item) <> 'string' then
      raise exception '%: cada padrão deve ser um texto.', p_rotulo;
    end if;
    v_txt := v_item #>> '{}';
    if length(btrim(v_txt)) = 0 or length(v_txt) > 500 then
      raise exception '%: cada padrão deve ter entre 1 e 500 caracteres.', p_rotulo;
    end if;
    if p_grupos is not null then
      -- Ao menos um dos grupos listados (ex.: mes OU mesnome) precisa aparecer.
      if not exists (select 1 from unnest(p_grupos) g where strpos(v_txt, '(?P<' || g || '>') > 0) then
        raise exception '%: cada padrão precisa marcar o trecho a ler com %.', p_rotulo,
          (select string_agg('(?P<' || g || '>...)', ' ou ') from unnest(p_grupos) g);
      end if;
    end if;
  end loop;
  if p_campo = 'padroes_competencia' then
    for v_item in select * from jsonb_array_elements(p_valor) loop
      if strpos(v_item #>> '{}', '(?P<ano>') = 0 then
        raise exception '%: cada padrão precisa marcar o ano com (?P<ano>...).', p_rotulo;
      end if;
    end loop;
  end if;
end;
$$;

create or replace function public.tg_validar_configuracao()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v       jsonb := new.valor;
  v_num   numeric;
  v_chave text;
  v_lim   record;
begin
  -- Inteiros com faixa permitida.
  select * into v_lim from (values
    ('acesso_desligados_dias',          0, 3650, 'Acesso após o desligamento (dias)'),
    ('codigo_ativacao_validade_horas',  1,  720, 'Validade do código de ativação (horas)'),
    ('limite_solicitacoes_abertas',     1,  100, 'Solicitações abertas por colaborador'),
    ('retencao_consolidado_dias',       1, 3650, 'Retenção do PDF consolidado (dias)'),
    ('retencao_planilha_dias',          0,   90, 'Retenção da planilha cadastral (dias)')
  ) as t(chave, minimo, maximo, rotulo) where t.chave = new.chave;

  if found then
    if jsonb_typeof(v) <> 'number' then
      raise exception '%: informe um número inteiro.', v_lim.rotulo;
    end if;
    v_num := (v #>> '{}')::numeric;
    if v_num <> trunc(v_num) or v_num < v_lim.minimo or v_num > v_lim.maximo then
      raise exception '%: informe um número inteiro entre % e %.', v_lim.rotulo, v_lim.minimo, v_lim.maximo;
    end if;

  elsif new.chave = 'mensagem_login' then
    if jsonb_typeof(v) <> 'string' or length(btrim(v #>> '{}')) not between 1 and 300 then
      raise exception 'Mensagem da tela de entrada: escreva de 1 a 300 caracteres.';
    end if;

  elsif new.chave = 'canais_notificacao_ativos' then
    -- WhatsApp/e-mail ainda não têm integração implementada: só o portal pode ficar ativo.
    if jsonb_typeof(v) <> 'array' or exists (
         select 1 from jsonb_array_elements(v) e where e <> '"portal"'::jsonb) then
      raise exception 'Canais de notificação: somente "portal" está disponível. WhatsApp e e-mail dependem de integração ainda não configurada.';
    end if;

  elsif new.chave = 'layout_contracheque' then
    if jsonb_typeof(v) <> 'object' then
      raise exception 'Layout de leitura: formato inválido.';
    end if;
    for v_chave in select jsonb_object_keys(v) loop
      if v_chave not in ('padroes_matricula', 'padroes_nome', 'padroes_competencia', 'marcadores_fim', 'min_caracteres_pagina') then
        raise exception 'Layout de leitura: campo desconhecido "%".', v_chave;
      end if;
    end loop;
    perform public.validar_lista_padroes(v -> 'padroes_matricula', 'padroes_matricula', 'Matrícula', array['matricula']);
    perform public.validar_lista_padroes(v -> 'padroes_nome', 'padroes_nome', 'Nome', array['nome']);
    perform public.validar_lista_padroes(v -> 'padroes_competencia', 'padroes_competencia', 'Competência', array['mes', 'mesnome']);
    perform public.validar_lista_padroes(v -> 'marcadores_fim', 'marcadores_fim', 'Fim do documento', null);
    if v ? 'min_caracteres_pagina' then
      if jsonb_typeof(v -> 'min_caracteres_pagina') <> 'number'
         or (v ->> 'min_caracteres_pagina')::numeric <> trunc((v ->> 'min_caracteres_pagina')::numeric)
         or (v ->> 'min_caracteres_pagina')::numeric not between 0 and 2000 then
        raise exception 'Layout de leitura: mínimo de caracteres por página deve ser um inteiro entre 0 e 2000.';
      end if;
    end if;

  elsif tg_op = 'UPDATE' and jsonb_typeof(v) <> jsonb_typeof(old.valor) then
    raise exception 'Configuração "%": o tipo do valor não pode mudar.', new.chave;
  end if;

  if tg_op = 'UPDATE' then
    new.atualizado_em := now();
    new.atualizado_por := auth.uid();
  end if;
  return new;
end;
$$;

drop trigger if exists validar on public.configuracoes;
create trigger validar before insert or update on public.configuracoes
  for each row execute function public.tg_validar_configuracao();

-- Categorias de solicitação: limites de texto e prazo coerentes (a RLS já exige configuracoes.gerenciar).
alter table public.categorias_solicitacao
  drop constraint if exists categorias_textos_ck,
  add constraint categorias_textos_ck check (
    length(btrim(grupo)) between 2 and 60 and length(btrim(nome)) between 2 and 80
    and length(descricao) <= 300 and sla_horas <= 720);

alter table public.unidades
  drop constraint if exists unidades_nome_ck,
  add constraint unidades_nome_ck check (length(btrim(nome)) between 2 and 80);
