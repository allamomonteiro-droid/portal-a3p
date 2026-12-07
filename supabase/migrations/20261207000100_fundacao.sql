-- =============================================================================
-- PORTAL A3P — GENTE E GESTÃO
-- Migração 0100 — Fundação: extensões, tipos, tabelas, índices e restrições.
--
-- Princípios:
--   * Nenhuma tabela usa CPF como chave. Identificadores internos (uuid) e
--     matrícula (chave de correspondência com os documentos).
--   * CPF armazenado como HMAC-SHA256 (busca) + AES-256-GCM (cifrado). A chave
--     e o "pepper" ficam fora do banco (Edge Functions / worker).
--   * Nada é apagado fisicamente em tabelas com valor histórico
--     (colaboradores, contracheques, solicitações, auditoria).
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- Tipos
-- -----------------------------------------------------------------------------
create type public.situacao_colaborador as enum ('ativo', 'afastado', 'ferias', 'desligado');

create type public.tipo_folha as enum (
  'mensal', 'adiantamento', 'ferias', 'decimo_terceiro_1', 'decimo_terceiro_2', 'plr', 'rescisao'
);

create type public.tipo_importacao as enum ('contracheques', 'cadastro');

create type public.status_importacao as enum (
  'na_fila',      -- arquivo enviado, aguardando o worker
  'processando',  -- worker em execução
  'em_revisao',   -- processado; documentos aguardando conferência/publicação
  'publicada',    -- todos os documentos válidos publicados, sem pendências
  'concluida',    -- (cadastro) planilha aplicada
  'falhou',       -- erro irrecuperável (detalhe técnico em "erro", sem dados pessoais)
  'cancelada'
);

create type public.status_documento as enum (
  'identificado', -- identificação inequívoca, pronto para publicar
  'pendente',     -- precisa de validação humana (ver "motivos")
  'validado',     -- RH conferiu e associou manualmente
  'descartado',
  'publicado'
);

create type public.status_contracheque as enum ('publicado', 'substituido', 'revogado');

create type public.status_solicitacao as enum (
  'recebida', 'em_analise', 'aguardando_colaborador', 'respondida', 'finalizada'
);

create type public.canal_notificacao as enum ('portal', 'whatsapp', 'email', 'sms');

-- -----------------------------------------------------------------------------
-- Funções utilitárias imutáveis
-- -----------------------------------------------------------------------------

-- Normaliza matrícula para comparação: maiúsculas, só [A-Z0-9], sem zeros à
-- esquerda quando puramente numérica ("000123" == "123" == "12-3"? não: "123").
create or replace function public.normalizar_matricula(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p is null then null
    when regexp_replace(upper(p), '[^A-Z0-9]', '', 'g') ~ '^[0-9]+$'
      then coalesce(nullif(ltrim(regexp_replace(upper(p), '[^A-Z0-9]', '', 'g'), '0'), ''), '0')
    else nullif(regexp_replace(upper(p), '[^A-Z0-9]', '', 'g'), '')
  end
$$;

create or replace function public.tg_atualizado_em()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.atualizado_em := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Perfis de acesso
-- -----------------------------------------------------------------------------
create table public.perfis_acesso (
  codigo      text primary key check (codigo ~ '^[a-z_]{2,30}$'),
  nome        text not null,
  descricao   text not null default '',
  permissoes  text[] not null default '{}',
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.perfis_acesso is 'Perfis (colaborador, rh, admin) e suas permissões granulares.';

-- -----------------------------------------------------------------------------
-- Unidades
-- -----------------------------------------------------------------------------
create table public.unidades (
  id          uuid primary key default gen_random_uuid(),
  codigo      text unique,
  nome        text not null,
  nome_chave  text generated always as (upper(regexp_replace(btrim(nome), '\s+', ' ', 'g'))) stored,
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint unidades_nome_chave_uk unique (nome_chave)
);

-- -----------------------------------------------------------------------------
-- Importações (planilha cadastral e PDF consolidado)
-- -----------------------------------------------------------------------------
create table public.importacoes (
  id                uuid primary key default gen_random_uuid(),
  tipo              public.tipo_importacao not null,
  competencia       date,
  tipo_folha        public.tipo_folha,
  arquivo_nome      text not null check (length(arquivo_nome) between 1 and 255),
  arquivo_path      text not null,
  arquivo_sha256    text not null check (arquivo_sha256 ~ '^[0-9a-f]{64}$'),
  arquivo_bytes     bigint not null check (arquivo_bytes > 0),
  status            public.status_importacao not null default 'na_fila',
  progresso         smallint not null default 0 check (progresso between 0 and 100),
  etapa             text,
  erro              text,
  -- métricas (contracheques)
  total_paginas     integer,
  qtd_identificados integer not null default 0, -- documentos localizados no PDF
  qtd_processados   integer not null default 0, -- associados sem pendência
  qtd_pendencias    integer not null default 0,
  qtd_publicados    integer not null default 0,
  qtd_descartados   integer not null default 0,
  -- métricas (cadastro)
  qtd_linhas        integer,
  qtd_inseridos     integer,
  qtd_atualizados   integer,
  qtd_erros         integer,
  relatorio         jsonb not null default '{}'::jsonb, -- erros por linha (sem CPF)
  tentativas        integer not null default 0,
  heartbeat_em      timestamptz,
  reprocessamentos  integer not null default 0,
  criado_por        uuid not null,
  criado_em         timestamptz not null default now(),
  iniciado_em       timestamptz,
  concluido_em      timestamptz,
  publicado_em      timestamptz,
  publicado_por     uuid,
  atualizado_em     timestamptz not null default now(),
  constraint importacoes_competencia_ck check (
    (tipo = 'contracheques' and competencia is not null and tipo_folha is not null
       and extract(day from competencia) = 1)
    or (tipo = 'cadastro' and competencia is null and tipo_folha is null)
  )
);
-- Proteção contra importação duplicada do mesmo arquivo para a mesma competência.
create unique index importacoes_arquivo_duplicado_uk
  on public.importacoes (tipo, coalesce(competencia, date '1900-01-01'), coalesce(tipo_folha, 'mensal'), arquivo_sha256)
  where status not in ('cancelada', 'falhou');
create index importacoes_fila_idx on public.importacoes (criado_em) where status = 'na_fila';
create index importacoes_competencia_idx on public.importacoes (competencia desc, tipo_folha);

-- -----------------------------------------------------------------------------
-- Colaboradores (vínculos empregatícios). Uma pessoa (CPF) pode ter mais de um
-- vínculo ao longo do tempo (ex.: recontratação com nova matrícula).
-- -----------------------------------------------------------------------------
create table public.colaboradores (
  id                uuid primary key default gen_random_uuid(),
  matricula         text not null check (length(btrim(matricula)) between 1 and 30),
  matricula_chave   text generated always as (public.normalizar_matricula(matricula)) stored,
  nome              text not null check (length(btrim(nome)) between 2 and 200),
  cpf_hash          text not null check (cpf_hash ~ '^[0-9a-f]{64}$'),
  cpf_cifrado       text not null,
  cpf_mascarado     text not null check (cpf_mascarado ~ '^\*\*\*\.[0-9]{3}\.[0-9]{3}-\*\*$'),
  cargo             text,
  unidade_id        uuid references public.unidades (id),
  situacao          public.situacao_colaborador not null default 'ativo',
  data_admissao     date,
  data_desligamento date,
  ultima_importacao_id uuid references public.importacoes (id),
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  constraint colaboradores_matricula_uk unique (matricula_chave),
  constraint colaboradores_desligamento_ck check (
    data_desligamento is null or data_admissao is null or data_desligamento >= data_admissao
  )
);
-- No máximo um vínculo não desligado por CPF.
create unique index colaboradores_cpf_vinculo_ativo_uk
  on public.colaboradores (cpf_hash) where situacao <> 'desligado';
create index colaboradores_cpf_hash_idx on public.colaboradores (cpf_hash);
create index colaboradores_unidade_idx on public.colaboradores (unidade_id);
create index colaboradores_nome_idx on public.colaboradores (lower(nome) text_pattern_ops);

comment on column public.colaboradores.cpf_hash is 'HMAC-SHA256(cpf, CPF_PEPPER) em hexadecimal. Usado apenas para localizar o cadastro.';
comment on column public.colaboradores.cpf_cifrado is 'AES-256-GCM (base64: iv|tag|ciphertext). Chave fora do banco.';

-- -----------------------------------------------------------------------------
-- Usuários do portal (1:1 com auth.users). Identidade = pessoa (CPF).
-- -----------------------------------------------------------------------------
create table public.usuarios (
  id                    uuid primary key references auth.users (id) on delete cascade,
  cpf_hash              text not null unique check (cpf_hash ~ '^[0-9a-f]{64}$'),
  perfil                text not null default 'colaborador' references public.perfis_acesso (codigo),
  ativo                 boolean not null default true,
  telefone              text check (telefone is null or telefone ~ '^\+[1-9][0-9]{7,14}$'),
  telefone_validado_em  timestamptz,
  senha_definida_em     timestamptz,
  ultimo_acesso_em      timestamptz,
  desativado_em         timestamptz,
  desativado_por        uuid,
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  constraint usuarios_telefone_validado_ck check (telefone_validado_em is null or telefone is not null)
);
create index usuarios_perfil_idx on public.usuarios (perfil);

-- -----------------------------------------------------------------------------
-- Códigos de verificação (código de ativação emitido pelo RH, OTP por SMS e
-- token curto de definição de senha). Somente hashes são armazenados.
-- -----------------------------------------------------------------------------
create table public.codigos_verificacao (
  id              uuid primary key default gen_random_uuid(),
  cpf_hash        text not null,
  colaborador_id  uuid references public.colaboradores (id),
  canal           text not null check (canal in ('rh', 'sms', 'token')),
  finalidade      text not null check (finalidade in ('primeiro_acesso', 'redefinicao', 'recuperacao', 'validar_telefone', 'definir_senha')),
  codigo_hash     text not null,
  telefone        text,
  tentativas      integer not null default 0,
  max_tentativas  integer not null default 5,
  expira_em       timestamptz not null,
  usado_em        timestamptz,
  invalidado_em   timestamptz,
  emitido_por     uuid,
  criado_em       timestamptz not null default now()
);
create index codigos_verificacao_busca_idx
  on public.codigos_verificacao (cpf_hash, canal, finalidade)
  where usado_em is null and invalidado_em is null;
create unique index codigos_verificacao_hash_uk on public.codigos_verificacao (codigo_hash) where canal = 'token';

-- -----------------------------------------------------------------------------
-- Controle de tentativas (força bruta)
-- -----------------------------------------------------------------------------
create table public.tentativas_login (
  tipo            text not null check (tipo in ('cpf', 'ip', 'acesso_cpf', 'acesso_ip', 'sms_cpf')),
  chave           text not null, -- HMAC; nunca CPF/IP em claro
  falhas          integer not null default 0,
  bloqueios       integer not null default 0,
  janela_inicio   timestamptz not null default now(),
  bloqueado_ate   timestamptz,
  atualizado_em   timestamptz not null default now(),
  primary key (tipo, chave)
);

-- -----------------------------------------------------------------------------
-- Documentos extraídos do PDF consolidado (antes da publicação)
-- -----------------------------------------------------------------------------
create table public.documentos_processados (
  id                    uuid primary key default gen_random_uuid(),
  importacao_id         uuid not null references public.importacoes (id),
  ordem                 integer not null check (ordem > 0),
  pagina_inicial        integer not null check (pagina_inicial > 0),
  pagina_final          integer not null,
  matricula_extraida    text,
  nome_extraido         text,
  competencia_extraida  date,
  colaborador_id        uuid references public.colaboradores (id),
  status                public.status_documento not null,
  motivos               text[] not null default '{}',
  similaridade_nome     numeric(4, 3),
  storage_path          text,
  sha256                text,
  substituir_existente  boolean not null default false,
  validado_por          uuid,
  validado_em           timestamptz,
  observacao            text,
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  constraint documentos_paginas_ck check (pagina_final >= pagina_inicial),
  constraint documentos_ordem_uk unique (importacao_id, ordem),
  constraint documentos_identificado_ck check (
    status not in ('identificado', 'validado', 'publicado') or (colaborador_id is not null and storage_path is not null)
  ),
  constraint documentos_pendente_motivo_ck check (status <> 'pendente' or cardinality(motivos) > 0)
);
create index documentos_importacao_status_idx on public.documentos_processados (importacao_id, status);
create index documentos_colaborador_idx on public.documentos_processados (colaborador_id);

-- -----------------------------------------------------------------------------
-- Contracheques publicados
-- -----------------------------------------------------------------------------
create table public.contracheques (
  id              uuid primary key default gen_random_uuid(),
  colaborador_id  uuid not null references public.colaboradores (id),
  competencia     date not null check (extract(day from competencia) = 1),
  tipo_folha      public.tipo_folha not null default 'mensal',
  documento_id    uuid not null unique references public.documentos_processados (id),
  importacao_id   uuid not null references public.importacoes (id),
  storage_path    text not null,
  status          public.status_contracheque not null default 'publicado',
  publicado_em    timestamptz not null default now(),
  publicado_por   uuid,
  substituido_em  timestamptz,
  primeira_visualizacao_em timestamptz,
  criado_em       timestamptz not null default now()
);
create unique index contracheques_unico_publicado_uk
  on public.contracheques (colaborador_id, competencia, tipo_folha) where status = 'publicado';
create index contracheques_colaborador_idx on public.contracheques (colaborador_id, competencia desc);

-- -----------------------------------------------------------------------------
-- Central de solicitações
-- -----------------------------------------------------------------------------
create table public.categorias_solicitacao (
  id                 uuid primary key default gen_random_uuid(),
  grupo              text not null,
  nome               text not null,
  slug               text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  descricao          text not null default '',
  exige_competencia  boolean not null default false,
  sla_horas          integer not null default 72 check (sla_horas > 0),
  ordem              integer not null default 0,
  ativo              boolean not null default true,
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now()
);

create table public.protocolos_contador (
  ano     integer primary key,
  ultimo  integer not null default 0
);

create table public.solicitacoes (
  id                    uuid primary key default gen_random_uuid(),
  protocolo             text not null unique,
  colaborador_id        uuid not null references public.colaboradores (id),
  aberta_por            uuid not null references public.usuarios (id),
  unidade_id            uuid references public.unidades (id), -- retrato da unidade na abertura
  categoria_id          uuid not null references public.categorias_solicitacao (id),
  assunto               text not null check (length(btrim(assunto)) between 3 and 150),
  competencia           date check (competencia is null or extract(day from competencia) = 1),
  descricao             text not null check (length(btrim(descricao)) between 10 and 5000),
  status                public.status_solicitacao not null default 'recebida',
  responsavel_id        uuid references public.usuarios (id),
  prazo_em              timestamptz not null,
  primeira_resposta_em  timestamptz,
  respondida_em         timestamptz,
  finalizada_em         timestamptz,
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now()
);
create index solicitacoes_colaborador_idx on public.solicitacoes (colaborador_id, criado_em desc);
create index solicitacoes_status_idx on public.solicitacoes (status, prazo_em);
create index solicitacoes_categoria_idx on public.solicitacoes (categoria_id);
create index solicitacoes_unidade_idx on public.solicitacoes (unidade_id);
create index solicitacoes_responsavel_idx on public.solicitacoes (responsavel_id);

create table public.mensagens (
  id              uuid primary key default gen_random_uuid(),
  solicitacao_id  uuid not null references public.solicitacoes (id),
  autor_id        uuid references public.usuarios (id),
  autor_tipo      text not null check (autor_tipo in ('colaborador', 'rh', 'sistema')),
  conteudo        text not null check (length(btrim(conteudo)) between 1 and 5000),
  interna         boolean not null default false,
  criado_em       timestamptz not null default now(),
  constraint mensagens_interna_ck check (not interna or autor_tipo = 'rh')
);
create index mensagens_solicitacao_idx on public.mensagens (solicitacao_id, criado_em);

create table public.anexos (
  id              uuid primary key default gen_random_uuid(),
  solicitacao_id  uuid not null references public.solicitacoes (id),
  mensagem_id     uuid references public.mensagens (id),
  storage_path    text not null unique,
  nome_arquivo    text not null check (length(nome_arquivo) between 1 and 200),
  mime_type       text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic')),
  tamanho_bytes   integer not null check (tamanho_bytes between 1 and 10485760),
  interno         boolean not null default false,
  enviado_por     uuid not null references public.usuarios (id),
  criado_em       timestamptz not null default now()
);
create index anexos_solicitacao_idx on public.anexos (solicitacao_id);

-- -----------------------------------------------------------------------------
-- Notificações (portal + estrutura para canais externos)
-- -----------------------------------------------------------------------------
create table public.notificacoes (
  id              uuid primary key default gen_random_uuid(),
  colaborador_id  uuid not null references public.colaboradores (id),
  tipo            text not null check (tipo in (
                    'contracheque_disponivel', 'solicitacao_recebida', 'solicitacao_respondida',
                    'solicitacao_aguardando', 'solicitacao_finalizada', 'solicitacao_atualizada',
                    'solicitacao_nova_mensagem', 'solicitacao_atribuida')),
  titulo          text not null,
  mensagem        text not null,
  link            text check (link is null or link ~ '^/[A-Za-z0-9/_\-?=&]*$'),
  referencia_id   uuid,
  lida_em         timestamptz,
  criado_em       timestamptz not null default now()
);
create index notificacoes_colaborador_idx on public.notificacoes (colaborador_id, criado_em desc);
create index notificacoes_nao_lidas_idx on public.notificacoes (colaborador_id) where lida_em is null;

create table public.notificacao_envios (
  id              uuid primary key default gen_random_uuid(),
  notificacao_id  uuid not null references public.notificacoes (id),
  canal           public.canal_notificacao not null check (canal <> 'portal'),
  status          text not null default 'pendente' check (status in ('pendente', 'enviado', 'falhou', 'ignorado')),
  tentativas      integer not null default 0,
  erro            text,
  enviado_em      timestamptz,
  criado_em       timestamptz not null default now(),
  constraint notificacao_envios_uk unique (notificacao_id, canal)
);
create index notificacao_envios_pendentes_idx on public.notificacao_envios (criado_em) where status = 'pendente';

-- -----------------------------------------------------------------------------
-- Configurações
-- -----------------------------------------------------------------------------
create table public.configuracoes (
  chave         text primary key check (chave ~ '^[a-z_]{2,60}$'),
  valor         jsonb not null,
  descricao     text not null default '',
  publica       boolean not null default false, -- legível por qualquer usuário autenticado
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);

-- -----------------------------------------------------------------------------
-- Auditoria e histórico de acessos (somente inserção)
-- -----------------------------------------------------------------------------
create table public.auditoria (
  id                bigint generated always as identity primary key,
  ocorrido_em       timestamptz not null default now(),
  usuario_id        uuid,
  ator              text not null default 'usuario', -- usuario | worker | sistema
  acao              text not null,
  tabela            text,
  registro_id       text,
  dados_anteriores  jsonb,
  dados_novos       jsonb,
  contexto          jsonb not null default '{}'::jsonb
);
create index auditoria_ocorrido_idx on public.auditoria (ocorrido_em desc);
create index auditoria_registro_idx on public.auditoria (tabela, registro_id);
create index auditoria_usuario_idx on public.auditoria (usuario_id, ocorrido_em desc);

create table public.historico_acessos (
  id              bigint generated always as identity primary key,
  ocorrido_em     timestamptz not null default now(),
  usuario_id      uuid,
  colaborador_id  uuid,
  evento          text not null check (evento in (
                    'login_sucesso', 'login_falha', 'login_bloqueado', 'logout',
                    'primeiro_acesso_verificado', 'primeiro_acesso_concluido', 'senha_redefinida', 'senha_alterada',
                    'acesso_verificacao_falha', 'sms_enviado', 'sms_verificado', 'telefone_validado',
                    'codigo_emitido', 'contracheque_visualizado', 'contracheque_baixado',
                    'documento_rh_visualizado', 'usuario_desativado', 'usuario_reativado')),
  sucesso         boolean not null default true,
  ip              inet,
  user_agent      text check (user_agent is null or length(user_agent) <= 300),
  detalhe         jsonb not null default '{}'::jsonb
);
create index historico_acessos_usuario_idx on public.historico_acessos (usuario_id, ocorrido_em desc);
create index historico_acessos_colaborador_idx on public.historico_acessos (colaborador_id, ocorrido_em desc);
create index historico_acessos_ocorrido_idx on public.historico_acessos (ocorrido_em desc);

-- -----------------------------------------------------------------------------
-- Gatilhos de atualizado_em
-- -----------------------------------------------------------------------------
create trigger perfis_acesso_atualizado before update on public.perfis_acesso for each row execute function public.tg_atualizado_em();
create trigger unidades_atualizado before update on public.unidades for each row execute function public.tg_atualizado_em();
create trigger importacoes_atualizado before update on public.importacoes for each row execute function public.tg_atualizado_em();
create trigger colaboradores_atualizado before update on public.colaboradores for each row execute function public.tg_atualizado_em();
create trigger usuarios_atualizado before update on public.usuarios for each row execute function public.tg_atualizado_em();
create trigger documentos_atualizado before update on public.documentos_processados for each row execute function public.tg_atualizado_em();
create trigger categorias_atualizado before update on public.categorias_solicitacao for each row execute function public.tg_atualizado_em();
create trigger solicitacoes_atualizado before update on public.solicitacoes for each row execute function public.tg_atualizado_em();
