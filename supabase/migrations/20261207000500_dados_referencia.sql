-- =============================================================================
-- Migração 0500 — Dados de referência (sem dados pessoais).
-- =============================================================================

insert into public.perfis_acesso (codigo, nome, descricao, permissoes) values
  ('colaborador', 'Colaborador', 'Acesso somente aos próprios dados, documentos e solicitações.', '{}'),
  ('rh', 'Gente e Gestão (RH)', 'Gestão de colaboradores, importações, contracheques e atendimento.',
   array['painel_rh', 'colaboradores.ler', 'colaboradores.gerenciar', 'importacoes.gerenciar',
         'contracheques.publicar', 'solicitacoes.ler', 'solicitacoes.responder',
         'acessos.emitir_codigo', 'relatorios.ler']),
  ('admin', 'Administrador', 'Tudo do RH + usuários, permissões, configurações e auditoria.',
   array['painel_rh', 'colaboradores.ler', 'colaboradores.gerenciar', 'importacoes.gerenciar',
         'contracheques.publicar', 'solicitacoes.ler', 'solicitacoes.responder',
         'acessos.emitir_codigo', 'relatorios.ler',
         'usuarios.gerenciar', 'auditoria.ler', 'configuracoes.gerenciar'])
on conflict (codigo) do update set nome = excluded.nome, descricao = excluded.descricao, permissoes = excluded.permissoes;

insert into public.configuracoes (chave, valor, descricao, publica) values
  ('acesso_desligados_dias', '90', 'Dias, após o desligamento, em que o ex-colaborador ainda acessa o portal.', false),
  ('codigo_ativacao_validade_horas', '72', 'Validade do código de ativação emitido pelo RH.', false),
  ('limite_solicitacoes_abertas', '10', 'Máximo de solicitações abertas simultâneas por colaborador.', false),
  ('canais_notificacao_ativos', '["portal"]', 'Canais de notificação ativos. Canais externos exigem integração (fase 6).', false),
  ('retencao_consolidado_dias', '180', 'Dias de retenção do PDF consolidado após a publicação.', false),
  ('retencao_planilha_dias', '7', 'Dias de retenção da planilha cadastral original (contém CPFs) após o processamento.', false),
  ('mensagem_login', '"Use seu CPF e a senha criada no primeiro acesso."', 'Texto de apoio exibido na tela de entrada.', true)
on conflict (chave) do nothing;

insert into public.categorias_solicitacao (grupo, nome, slug, exige_competencia, sla_horas, ordem) values
  ('Folha de pagamento', 'Dúvida sobre desconto', 'folha-desconto', true, 48, 10),
  ('Folha de pagamento', 'Questionamento de valor recebido', 'folha-valor-recebido', true, 48, 20),
  ('Folha de pagamento', 'Horas extras', 'folha-horas-extras', true, 48, 30),
  ('Folha de pagamento', 'Adicional noturno', 'folha-adicional-noturno', true, 48, 40),
  ('Folha de pagamento', 'Faltas e atrasos', 'folha-faltas-atrasos', true, 48, 50),
  ('Folha de pagamento', 'DSR', 'folha-dsr', true, 48, 60),
  ('Folha de pagamento', 'Adiantamento salarial', 'folha-adiantamento', true, 48, 70),
  ('Folha de pagamento', 'Descontos de benefícios', 'folha-descontos-beneficios', true, 48, 80),
  ('Folha de pagamento', 'Empréstimos e consignados', 'folha-consignados', false, 72, 90),
  ('Folha de pagamento', 'Outros assuntos da folha', 'folha-outros', false, 72, 100),
  ('Departamento Pessoal', 'Férias', 'dp-ferias', false, 72, 110),
  ('Departamento Pessoal', 'Rescisão', 'dp-rescisao', false, 72, 120),
  ('Departamento Pessoal', 'Dados cadastrais', 'dp-dados-cadastrais', false, 72, 130),
  ('Departamento Pessoal', 'Documentação', 'dp-documentacao', false, 72, 140),
  ('Departamento Pessoal', 'Declarações e comprovantes', 'dp-declaracoes', false, 72, 150),
  ('Benefícios', 'Vale-alimentação', 'beneficios-vale-alimentacao', false, 72, 160),
  ('Benefícios', 'Vale-transporte', 'beneficios-vale-transporte', false, 72, 170),
  ('Benefícios', 'Plano de saúde', 'beneficios-plano-saude', false, 72, 180),
  ('Benefícios', 'Outros benefícios', 'beneficios-outros', false, 72, 190)
on conflict (slug) do nothing;
