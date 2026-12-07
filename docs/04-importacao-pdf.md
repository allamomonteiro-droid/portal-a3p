# 4. Importação da planilha e do PDF consolidado

## 4.1 Planilha de colaboradores (.xlsx)

**Colunas reconhecidas** (o cabeçalho pode estar em qualquer uma das 15 primeiras linhas; nomes com ou sem acento):

| Campo | Exemplos de cabeçalho aceitos | Obrigatório |
|---|---|---|
| Matrícula | `Matrícula`, `Mat`, `Registro`, `Chapa`, `Código funcionário` | Sim |
| Nome | `Nome`, `Nome completo`, `Colaborador`, `Funcionário`, `Nome do colaborador` | Sim |
| CPF | `CPF` (com ou sem máscara; número do Excel sem zeros à esquerda é corrigido) | Sim |
| Cargo | `Cargo`, `Função`, `Cargo/Função` | Não |
| Unidade | `Unidade`, `Filial`, `Estabelecimento`, `CD`, `Centro de distribuição`, `Local`, `Lotação` | Não (cria a unidade se não existir) |
| Situação | `Situação`, `Status` → ativo / férias / afastado / desligado ("Demitido", "Rescisão", "Inativo" contam como desligado) | Não (padrão: ativo) |
| Admissão / Desligamento | `Admissão`, `Data de admissão`, `Desligamento`, `Demissão` | Não |

**Regras:**
- Linha com CPF inválido, matrícula/nome vazios ou duplicados na planilha → **não importada**, listada no relatório (linha, matrícula e motivo, **sem CPF**).
- Matrícula existente com **CPF diferente** → recusada ("CPF diverge…"). Troca de CPF de um vínculo só por correção manual, para evitar que um contracheque vá para outra pessoa.
- CPF já com outro vínculo ativo → recusado (desligue o vínculo antigo primeiro, na mesma planilha).
- Desligamentos são processados antes das admissões (permite recontratação na mesma planilha).
- Colaboradores ativos **ausentes** da planilha não são alterados; o relatório informa quantos são.
- A planilha original é apagada do Storage `retencao_planilha_dias` (7) dias após o processamento.

## 4.2 PDF consolidado de contracheques

### Fluxo

```
RH envia PDF (competência + tipo de folha)
  │  navegador calcula SHA-256; banco bloqueia arquivo repetido
  ▼
importacoes (na_fila) ──▶ worker reivindica (SKIP LOCKED), confere SHA-256
  ▼
leitura de texto por página (pdfplumber)
  ▼
segmentação: cada documento começa numa página com matrícula; páginas
seguintes sem matrícula e sem "marcador de fim" são continuação
  ▼
para cada documento: matrícula, nome e competência extraídos por expressões
regulares configuráveis → classificação (abaixo)
  ▼
separação (pypdf) → contracheques/{importação}/{documento}.pdf (bucket privado)
  ▼
importacoes (em_revisao) — NADA publicado ainda
  ▼
RH confere pendências (abre o PDF, valida com justificativa ou descarta)
  ▼
RH publica → contracheques + notificação para cada colaborador
```

### Classificação

Um documento só fica **identificado** (pronto para publicar) se **todas** as condições valem:

1. matrícula lida e existente na base;
2. nome lido com similaridade ≥ 0,90 ao cadastro (nome truncado pelo sistema de folha, a partir de 15 caracteres, conta como igual; abreviações do meio, como "J." para "José", valem 0,95);
3. competência lida igual à informada no envio;
4. nenhum outro documento da mesma matrícula no arquivo;
5. ainda não existe contracheque publicado para aquela competência/tipo (senão: pendente "já publicado", e o RH decide se é retificação).

Caso contrário vira **pendente**, com os motivos:

| Motivo | Significado |
|---|---|
| `matricula_nao_encontrada` | Matrícula não existe no cadastro (importe a planilha atualizada) |
| `sem_identificacao` | Nenhuma matrícula legível |
| `divergencia_nome` / `nome_nao_lido` | Nome não confere ou não foi lido |
| `divergencia_competencia` / `competencia_nao_lida` | Mês do documento ≠ mês informado |
| `duplicidade_arquivo` | Mesma matrícula aparece duas vezes no PDF |
| `ja_publicado` | Já existe contracheque publicado — validar com "substituir" se for retificação |
| `falha_leitura` | Página sem texto (provavelmente digitalizada) |
| `multiplos_colaboradores` | Mais de uma matrícula na mesma página — **não pode ser separada**; precisa de PDF com uma pessoa por página |
| `pagina_incompleta` | Documento sem o marcador de fim esperado |

Na conferência, a validação manual exige escolher o colaborador e escrever uma justificativa (mín. 5 caracteres); tudo fica na auditoria. Documentos com `multiplos_colaboradores` não podem ser validados, só descartados.

### Robustez
- **Idempotente:** reprocessar apaga os documentos e arquivos anteriores daquela importação antes de refazer (só permitido enquanto nada foi publicado).
- **Travamento:** tarefas sem *heartbeat* por 15 min voltam para a fila (até 3 tentativas, depois `falhou` com mensagem para o RH).
- **PDF digitalizado (imagem):** falha com orientação — OCR não está implementado (exporte o PDF direto do sistema de folha).
- **Retenção:** o PDF consolidado original é apagado `retencao_consolidado_dias` (180) dias após a publicação; os contracheques individuais permanecem.

### Ajuste ao layout real (IMPORTANTE)

Os padrões de leitura foram escritos para um layout típico e validados com PDFs **fictícios** (`scripts/gerar_ficticios.py`). **O layout real da A3P ainda não foi testado.** Antes de produção:

1. Obtenha um PDF real **anonimizado** (ou de poucos colaboradores que autorizem).
2. Ajuste, se necessário, em **Admin > Configurações > Leitura do PDF** (sem mudar código nem reiniciar nada). A tela tem um teste: cole o texto de uma página do PDF e veja na hora a matrícula, o nome, a competência e o fim encontrados. É uma prévia no navegador; o processador valida o layout de novo e, se algum padrão não compilar em Python, a importação falha com a mensagem "O layout de leitura salvo em Configurações é inválido…", sem ler nada errado. O layout salvo vale para os próximos envios e para **Reprocessar** uma importação em conferência; **Restaurar padrão** volta ao do código.

   A variável `PARSER_CONFIG_JSON` do worker continua aceita como base do ambiente; o que estiver salvo no painel tem prioridade, campo a campo. Formato (o mesmo nos dois lugares):

Cada expressão precisa de **grupos nomeados**: `matricula`, `nome`, e `mes`+`ano` (ou `mesnome`+`ano`, ex.: "Outubro/2026").

```json
{
  "padroes_matricula": ["Matr[íi]cula\\s*[:.\\-]?\\s*(?P<matricula>[0-9][0-9.\\-/]{0,19})"],
  "padroes_nome": ["Nome\\s*[:\\-]\\s*(?P<nome>[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'. ]+?)(?=\\s{2,}|\\s*$)"],
  "padroes_competencia": ["Compet[êe]ncia\\s*[:\\-]?\\s*(?P<mes>\\d{1,2})\\s*/\\s*(?P<ano>\\d{4})"],
  "marcadores_fim": ["L[íi]quido\\s+a\\s+Receber", "Valor\\s+L[íi]quido"],
  "min_caracteres_pagina": 30
}
```

Campos omitidos mantêm o padrão do código (`worker/a3p_worker/parser.py`, espelhado em `web/src/lib/layoutPadrao.json` para a tela; um teste garante que os dois são iguais).

3. Rode o arquivo de homologação e confira se o número de documentos e de pendências bate com o esperado.
