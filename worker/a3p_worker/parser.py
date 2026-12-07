"""Leitura do PDF consolidado da folha e segmentação em contracheques individuais.

Funções puras (sem banco nem rede), testadas com PDFs fictícios.

Estratégia de segmentação
-------------------------
Cada página é analisada isoladamente (matrícula, nome, competência e marcador de
fim, como "Líquido a receber"). Em seguida:

* página ilegível (sem texto: digitalizada/imagem) -> documento próprio, pendente
  "falha_leitura" (nunca é anexada a um vizinho por suposição);
* página com MAIS DE UMA matrícula -> documento próprio, pendente
  "multiplos_colaboradores" (não é possível separar com segurança);
* página com matrícula igual à do documento aberto e sem marcador de fim ainda ->
  continuação (layouts que repetem o cabeçalho em todas as folhas);
* página com matrícula nova -> inicia novo documento;
* página sem matrícula -> continuação do documento aberto, se ele ainda não
  terminou; senão vira documento "sem_identificacao".

Documentos sem marcador de fim recebem "pagina_incompleta" (se houver
marcadores configurados). O layout real da folha da A3P deve ser validado com
uma amostra anonimizada; os padrões são configuráveis no painel (Admin >
Configurações > Leitura do PDF), com PARSER_CONFIG_JSON como base do ambiente.
"""
from __future__ import annotations

import io
import json
import re
import unicodedata
from dataclasses import dataclass, field, replace
from datetime import date

MESES = {
    "JANEIRO": 1, "FEVEREIRO": 2, "MARCO": 3, "ABRIL": 4, "MAIO": 5, "JUNHO": 6, "JULHO": 7,
    "AGOSTO": 8, "SETEMBRO": 9, "OUTUBRO": 10, "NOVEMBRO": 11, "DEZEMBRO": 12,
    "JAN": 1, "FEV": 2, "MAR": 3, "ABR": 4, "MAI": 5, "JUN": 6, "JUL": 7, "AGO": 8,
    "SET": 9, "OUT": 10, "NOV": 11, "DEZ": 12,
}

_ROTULOS_SEGUINTES = r"(?:Matr[íi]cula|CPF|Cargo|Fun[çc][ãa]o|CBO|Admiss[ãa]o|Setor|Depto|Departamento|Compet[êe]ncia|Refer[êe]ncia|Unidade|Filial|C[óo]digo)"


@dataclass
class ConfigParser:
    padroes_matricula: list[str] = field(default_factory=lambda: [
        r"Matr[íi]cula\s*[:.\-]?\s*(?P<matricula>[0-9][0-9.\-/]{0,19})",
        r"\bRegistro\s*[:.\-]\s*(?P<matricula>[0-9][0-9.\-/]{0,19})",
    ])
    padroes_nome: list[str] = field(default_factory=lambda: [
        r"Nome(?:\s+do\s+(?:Funcion[áa]rio|Colaborador|Empregado))?\s*[:\-]\s*"
        r"(?P<nome>[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'´`.\- ]+?)(?=\s{2,}|\s+" + _ROTULOS_SEGUINTES + r"|\s*$)",
    ])
    padroes_competencia: list[str] = field(default_factory=lambda: [
        r"(?:Compet[êe]ncia|Refer[êe]ncia|M[êe]s\s*/\s*Ano|Per[íi]odo)\s*[:\-]?\s*(?P<mes>\d{1,2})\s*/\s*(?P<ano>\d{4})",
        r"(?:Compet[êe]ncia|Refer[êe]ncia|M[êe]s\s*/\s*Ano|Per[íi]odo)\s*[:\-]?\s*(?P<mesnome>[A-Za-zçÇ]{3,9})\s*(?:/|de)\s*(?P<ano>\d{4})",
    ])
    marcadores_fim: list[str] = field(default_factory=lambda: [
        r"L[íi]quido\s+a\s+Receber", r"Valor\s+L[íi]quido", r"Total\s+L[íi]quido",
    ])
    min_caracteres_pagina: int = 30

    @classmethod
    def de_json(cls, texto: str | None) -> "ConfigParser":
        if not texto:
            return cls()
        return cls.de_dict(json.loads(texto))

    @classmethod
    def de_dict(cls, dados: dict | None, base: "ConfigParser | None" = None) -> "ConfigParser":
        """Aplica um layout (do ambiente ou do painel de configurações) sobre `base`.

        Campos ausentes mantêm o valor de `base`. Lança ValueError com mensagem legível
        se algum padrão não compilar ou não marcar o trecho a ser lido.
        """
        cfg = replace(base) if base else cls()
        if not dados:
            return cfg
        if not isinstance(dados, dict):
            raise ValueError("o layout deve ser um objeto JSON")
        for chave, valor in dados.items():
            if chave not in _CAMPOS_LAYOUT:
                raise ValueError(f"campo desconhecido no layout: {chave}")
            setattr(cfg, chave, valor)
        cfg.validar()
        return cfg

    def validar(self) -> None:
        if not isinstance(self.min_caracteres_pagina, int) or not 0 <= self.min_caracteres_pagina <= 2000:
            raise ValueError("mínimo de caracteres por página deve ser um inteiro entre 0 e 2000")
        for campo, (rotulo, grupos) in _CAMPOS_LAYOUT.items():
            if campo == "min_caracteres_pagina":
                continue
            padroes = getattr(self, campo)
            if not isinstance(padroes, list) or not padroes or not all(isinstance(p, str) and p.strip() for p in padroes):
                raise ValueError(f"{rotulo}: informe ao menos um padrão")
            for padrao in padroes:
                try:
                    compilado = re.compile(padrao)
                except re.error as exc:
                    raise ValueError(f"{rotulo}: padrão inválido ({exc.msg}): {padrao[:80]}") from exc
                nomes = set(compilado.groupindex)
                for exigidos in grupos:
                    if not nomes & exigidos:
                        raise ValueError(f"{rotulo}: o padrão precisa marcar {' ou '.join(sorted(exigidos))}: {padrao[:80]}")


# campo -> (rótulo, grupos nomeados exigidos: cada conjunto precisa de ao menos um)
_CAMPOS_LAYOUT: dict[str, tuple[str, list[set[str]]]] = {
    "padroes_matricula": ("Matrícula", [{"matricula"}]),
    "padroes_nome": ("Nome", [{"nome"}]),
    "padroes_competencia": ("Competência", [{"ano"}, {"mes", "mesnome"}]),
    "marcadores_fim": ("Fim do documento", []),
    "min_caracteres_pagina": ("Mínimo de caracteres", []),
}


@dataclass
class PaginaLida:
    numero: int  # 1-based
    legivel: bool
    matriculas: list[str]
    nome: str | None
    competencia: date | None
    tem_fim: bool


@dataclass
class DocumentoBruto:
    ordem: int
    pagina_inicial: int
    pagina_final: int
    matricula: str | None = None
    nome: str | None = None
    competencia: date | None = None
    tem_fim: bool = False
    motivos: list[str] = field(default_factory=list)

    @property
    def paginas(self) -> range:
        return range(self.pagina_inicial, self.pagina_final + 1)


def sem_acentos(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c))


def ler_textos(pdf_bytes: bytes, ao_ler_pagina=None) -> list[str]:
    """Extrai o texto de cada página. Lança ValueError se o PDF for inválido/protegido."""
    import pdfplumber

    textos: list[str] = []
    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            total = len(pdf.pages)
            for i, pagina in enumerate(pdf.pages, start=1):
                try:
                    textos.append(pagina.extract_text() or "")
                except Exception:  # página corrompida: tratada como ilegível
                    textos.append("")
                if ao_ler_pagina:
                    ao_ler_pagina(i, total)
    except Exception as exc:  # noqa: BLE001 - qualquer falha de abertura vira erro de negócio
        raise ValueError(f"Não foi possível abrir o PDF ({type(exc).__name__}).") from exc
    return textos


def _competencia(texto: str, cfg: ConfigParser) -> date | None:
    for padrao in cfg.padroes_competencia:
        m = re.search(padrao, texto, re.IGNORECASE)
        if not m:
            continue
        grupos = m.groupdict()
        ano = int(grupos["ano"])
        if grupos.get("mes"):
            mes = int(grupos["mes"])
        else:
            mes = MESES.get(sem_acentos(grupos.get("mesnome", "")).upper())
        if mes and 1 <= mes <= 12 and 2000 <= ano <= 2100:
            return date(ano, mes, 1)
    return None


def analisar_pagina(numero: int, texto: str, cfg: ConfigParser) -> PaginaLida:
    limpo = texto or ""
    legivel = len(re.sub(r"\s", "", limpo)) >= cfg.min_caracteres_pagina
    if not legivel:
        return PaginaLida(numero, False, [], None, None, False)

    matriculas: list[str] = []
    for padrao in cfg.padroes_matricula:
        for m in re.finditer(padrao, limpo, re.IGNORECASE):
            valor = m.group("matricula").strip(" .-/")
            if valor and valor not in matriculas:
                matriculas.append(valor)
        if matriculas:
            break

    nome = None
    for padrao in cfg.padroes_nome:
        m = re.search(padrao, limpo, re.MULTILINE)
        if m:
            nome = re.sub(r"\s+", " ", m.group("nome")).strip(" .-")
            if len(nome) >= 3:
                break
            nome = None

    tem_fim = any(re.search(p, limpo, re.IGNORECASE) for p in cfg.marcadores_fim)
    return PaginaLida(numero, True, matriculas, nome, _competencia(limpo, cfg), tem_fim)


def segmentar(paginas: list[PaginaLida], cfg: ConfigParser) -> list[DocumentoBruto]:
    docs: list[DocumentoBruto] = []
    atual: DocumentoBruto | None = None

    def fechar() -> None:
        nonlocal atual
        if atual is None:
            return
        if cfg.marcadores_fim and not atual.tem_fim and "falha_leitura" not in atual.motivos \
                and "multiplos_colaboradores" not in atual.motivos:
            atual.motivos.append("pagina_incompleta")
        docs.append(atual)
        atual = None

    def novo(p: PaginaLida, **kw) -> DocumentoBruto:
        return DocumentoBruto(ordem=len(docs) + 1, pagina_inicial=p.numero, pagina_final=p.numero, **kw)

    for p in paginas:
        if not p.legivel:
            fechar()
            atual = novo(p, motivos=["falha_leitura"])
            fechar()
            continue
        if len(p.matriculas) > 1:
            fechar()
            atual = novo(p, competencia=p.competencia, tem_fim=p.tem_fim, motivos=["multiplos_colaboradores"])
            fechar()
            continue
        if len(p.matriculas) == 1:
            mat = p.matriculas[0]
            if atual is not None and atual.matricula == mat and not atual.tem_fim:
                atual.pagina_final = p.numero
            else:
                fechar()
                atual = novo(p, matricula=mat, nome=p.nome, competencia=p.competencia)
        else:
            if atual is not None and not atual.tem_fim and "sem_identificacao" not in atual.motivos:
                atual.pagina_final = p.numero
            else:
                fechar()
                atual = novo(p, competencia=p.competencia, motivos=["sem_identificacao"])
        atual.nome = atual.nome or p.nome
        atual.competencia = atual.competencia or p.competencia
        atual.tem_fim = atual.tem_fim or p.tem_fim
    fechar()
    return docs


def separar_pdf(pdf_bytes: bytes, docs: list[DocumentoBruto]):
    """Gera (ordem, bytes) de cada documento, sem carregar todos na memória de uma vez."""
    from pypdf import PdfReader, PdfWriter

    leitor = PdfReader(io.BytesIO(pdf_bytes))
    for doc in docs:
        escritor = PdfWriter()
        for n in doc.paginas:
            escritor.add_page(leitor.pages[n - 1])
        escritor.add_metadata({"/Title": "Contracheque", "/Producer": "Portal A3P"})
        saida = io.BytesIO()
        escritor.write(saida)
        yield doc.ordem, saida.getvalue()
