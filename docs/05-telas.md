# 5. Estrutura de telas

Mobile-first (alvos de toque ≥ 48 px, fonte base 17 px, alto contraste, rótulos sempre visíveis, mensagens de erro anunciadas para leitores de tela). A área do RH é carregada sob demanda — o colaborador não baixa esse código.

## Linguagem visual

Tokens em `web/src/index.css` (`@theme`): trocar ali atualiza todas as telas.

| Elemento | Valor | Uso |
|---|---|---|
| Canvas | `#e1f2ff` | Fundo das páginas |
| Cartões | `#ffffff`, raio 10 px, sombra `0 6px 40px rgb(0 0 0 / .04)` | Conteúdo |
| Texto e títulos | `#183d6d` (navy) | 9,5:1 sobre o canvas |
| Texto de apoio | `#666666` | 5,0:1 sobre o canvas |
| Painéis escuros | `#051e38` (cabeçalho, menu, login) e `#022e57` (cartão do último contracheque) | Texto branco; apoio em `#8bb3da` (7,7:1) |
| Destaque | `#fd8d32` | Selos "NOVO", contador de notificações. **Não** é cor de status |
| Ação decisiva | gradiente `#ff7a53 → #ffa84a` com **texto navy** (6,5–8,8:1) | Só em Entrar, Ver contracheque, Publicar e Emitir códigos. Branco sobre coral daria 2,6:1 e foi descartado |
| Campos | contorno `#6f87a3` (3,7:1), raio 6 px | WCAG 1.4.11 |
| Foco | contorno navy em fundo claro; laranja em fundo escuro (7,2:1) | Navegação por teclado |
| Status | verde / âmbar / vermelho / cinza (mantidos) | Sempre com texto, nunca só cor |
| Fonte | Rubik variável (OFL), só alfabetos latinos, servida pelo próprio portal | Sem CDN de terceiros (CSP e LGPD) |

Inspiração: referência de estilo enviada pela A3P (paleta, tipografia e formas). Não usamos ilustrações, mascote nem nome de outra marca; o desenho de órbitas da tela de entrada é original.

## Públicas
| Rota | Tela |
|---|---|
| `/entrar` | CPF (máscara automática) + senha, "mostrar senha", "manter conectado neste aparelho", links para primeiro acesso e recuperação |
| `/primeiro-acesso` | Passo 1: CPF + matrícula + código do RH → Passo 2: criar senha (regras visíveis) |
| `/primeiro-acesso?modo=redefinir` | Mesmo fluxo com código de redefinição |
| `/recuperar` | Opções: SMS (se celular validado e SMS configurado) ou "procure o RH" |

## Colaborador (barra inferior: Início · Contracheques · Solicitações · Meus dados; sino de notificações no topo)
| Rota | Tela |
|---|---|
| `/` | Saudação, cartão do último contracheque (selo "NOVO" até a primeira abertura), atalhos |
| `/contracheques` | Abas por ano; cada mês mostra Ver / Baixar / "Tenho dúvida neste contracheque" (abre solicitação já com a competência) ou "Ainda não disponível". Inclui 13º, férias, PLR, rescisão |
| `/solicitacoes`, `/solicitacoes/nova`, `/solicitacoes/:id` | Lista com status; abertura por categoria (competência obrigatória para assuntos de folha) com anexo opcional; conversa em linha do tempo, resposta, "minha dúvida foi resolvida" |
| `/notificacoes` | Lista; marca como lida ao abrir |
| `/meus-dados` | Dados cadastrais (CPF mascarado), celular para recuperação, alterar senha, últimos acessos, aviso de privacidade (LGPD), sair |

## RH / Administrador (menu lateral no desktop, horizontal no celular)
| Rota | Permissão | Tela |
|---|---|---|
| `/rh` | `painel_rh` | Indicadores (ativos, adesão ao portal, publicados, visualização da última competência, solicitações por status, atrasadas, tempo médio de atendimento e de 1ª resposta, % no prazo), barras por categoria, unidade e motivos de folha; períodos 30/90/365 dias; alertas de atraso e de importações pendentes |
| `/rh/solicitacoes` | `solicitacoes.ler` | Filtros na URL (status, categoria, unidade, competência, responsável, atrasadas), destaque de prazo, paginação |
| `/rh/solicitacoes/:id` | `solicitacoes.ler` | Conversa, resposta com status seguinte, observação interna, anexos, assumir/atribuir responsável, mudar status, reabrir |
| `/rh/importacoes`, `/rh/importacoes/nova` | `importacoes.gerenciar` | Histórico; envio de planilha ou PDF (competência e tipo de folha), checagem de duplicidade antes do envio |
| `/rh/importacoes/:id` | `importacoes.gerenciar` | Progresso ao vivo; contadores; fila de pendências com motivos; abrir PDF; validar (busca de colaborador + justificativa + "substituir" para retificação); descartar; publicar com confirmação; reprocessar/cancelar; relatório da planilha |
| `/rh/colaboradores` | `colaboradores.ler` | Busca, filtros (situação, unidade, **acesso ao portal: não ativou / com acesso / desativado**), seleção em lote para emitir códigos, folha de impressão |
| `/rh/colaboradores/:id` | `colaboradores.ler` | Dados funcionais (editar cargo/unidade/situação), situação de acesso, emitir código, desativar/reativar, histórico de contracheques (inclusive substituídos, com data da 1ª visualização) e solicitações |
| `/admin/usuarios` | `usuarios.gerenciar` | Equipe RH/admin, alteração de perfil (não o próprio) |
| `/admin/configuracoes` | `configuracoes.gerenciar` | Abas: **Enviar arquivos** (atalhos para a planilha de colaboradores e o PDF da folha, último envio de cada um, ordem recomendada de implantação) · **Parâmetros** (limite de solicitações, validade do código, acesso de desligados, retenção dos originais, mensagem da tela de entrada; canais externos aparecem como indisponíveis) · **Unidades** (cadastrar, renomear, desativar; exige `colaboradores.gerenciar`) · **Categorias** (grupo, nome, prazo em horas, pedir competência, ordem, ativa) · **Leitura do PDF** (padrões por campo, mínimo de caracteres, teste com o texto de uma página, restaurar padrão) |
| `/admin/auditoria` | `auditoria.ler` | Alterações de dados (antes/depois, dados sensíveis como `[protegido]`) e histórico de acessos/visualizações, com filtros por data, tabela, registro e evento |

Capturas de tela (dados fictícios, celular e desktop) foram geradas durante a verificação; ver o relatório da entrega.
