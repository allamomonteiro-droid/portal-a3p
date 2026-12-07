"""Leitura e validação da planilha cadastral (Excel .xlsx).

Colunas obrigatórias: matrícula, nome, CPF. Opcionais: cargo, unidade,
situação, data de admissão, data de desligamento. O cabeçalho é localizado
automaticamente nas 15 primeiras linhas e os nomes de coluna aceitam variações.

Mensagens de erro citam linha e matrícula, NUNCA o CPF.
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime

from . import cpf as cpfmod
from .matching import normalizar_matricula
from .parser import sem_acentos

ALIASES = {
    "matricula": {"matricula", "mat", "registro", "chapa", "codigo funcionario", "cod funcionario", "codigo"},
    "nome": {"nome", "nome completo", "colaborador", "funcionario", "nome do colaborador", "nome do funcionario"},
    "cpf": {"cpf", "cpf do colaborador", "numero do cpf"},
    "cargo": {"cargo", "funcao", "cargo funcao"},
    "unidade": {"unidade", "filial", "estabelecimento", "centro de distribuicao", "cd", "local", "lotacao"},
    "situacao": {"situacao", "situacao cadastral", "status", "situacao do colaborador"},
    "data_admissao": {"admissao", "data de admissao", "data admissao", "dt admissao"},
    "data_desligamento": {"desligamento", "data de desligamento", "demissao", "data de demissao", "data demissao",
                          "dt demissao", "data desligamento"},
}
OBRIGATORIAS = ("matricula", "nome", "cpf")

SITUACOES = [
    (("DESLIG", "DEMIT", "RESCIS", "INATIV", "DISPENS"), "desligado"),
    (("FERIAS",), "ferias"),
    (("AFAST", "LICENC", "AUXILIO", "INSS", "MATERN"), "afastado"),
    (("ATIV", "TRABALH", "NORMAL", "EXPERIENC"), "ativo"),
]


@dataclass
class LinhaCadastro:
    linha: int
    matricula: str
    matricula_chave: str
    nome: str
    cpf: str
    cargo: str | None
    unidade: str | None
    situacao: str
    data_admissao: date | None
    data_desligamento: date | None


@dataclass
class ResultadoPlanilha:
    linhas: list[LinhaCadastro] = field(default_factory=list)
    erros: list[dict] = field(default_factory=list)
    total_linhas: int = 0


def _rotulo(valor: object) -> str:
    texto = sem_acentos(str(valor or "")).lower()
    texto = re.sub(r"[^a-z0-9 ]", " ", texto)
    return re.sub(r"\s+", " ", texto).strip()


def _texto(valor: object) -> str | None:
    if valor is None:
        return None
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    texto = re.sub(r"\s+", " ", str(valor)).strip()
    return texto or None


def _data(valor: object) -> date | None:
    if valor in (None, ""):
        return None
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    texto = str(valor).strip()
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y"):
        try:
            return datetime.strptime(texto, fmt).date()
        except ValueError:
            continue
    raise ValueError("data inválida")


def _situacao(valor: object) -> str | None:
    texto = sem_acentos(str(valor or "")).upper()
    if not texto.strip():
        return "ativo"
    for chaves, situacao in SITUACOES:
        if any(c in texto for c in chaves):
            return situacao
    return None


def _localizar_cabecalho(linhas: list[tuple]) -> tuple[int, dict[str, int]] | None:
    for idx, linha in enumerate(linhas[:15]):
        mapa: dict[str, int] = {}
        for col, valor in enumerate(linha):
            rot = _rotulo(valor)
            for campo, aliases in ALIASES.items():
                if rot in aliases and campo not in mapa:
                    mapa[campo] = col
        if all(c in mapa for c in OBRIGATORIAS):
            return idx, mapa
    return None


def ler_planilha(xlsx_bytes: bytes) -> ResultadoPlanilha:
    from openpyxl import load_workbook

    try:
        wb = load_workbook(io.BytesIO(xlsx_bytes), read_only=True, data_only=True)
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"Arquivo Excel inválido ({type(exc).__name__}).") from exc
    ws = wb.worksheets[0]
    todas = list(ws.iter_rows(values_only=True))
    wb.close()

    achado = _localizar_cabecalho(todas)
    if not achado:
        raise ValueError("Cabeçalho não encontrado: a planilha precisa das colunas Matrícula, Nome e CPF.")
    idx_cab, mapa = achado

    res = ResultadoPlanilha()
    vistos_mat: dict[str, int] = {}
    vistos_cpf_ativo: dict[str, int] = {}

    def campo(linha: tuple, nome: str):
        col = mapa.get(nome)
        return linha[col] if col is not None and col < len(linha) else None

    for numero, linha in enumerate(todas[idx_cab + 1:], start=idx_cab + 2):
        if not any(v not in (None, "") for v in linha):
            continue
        res.total_linhas += 1
        matricula = _texto(campo(linha, "matricula"))
        erros: list[str] = []
        chave = normalizar_matricula(matricula)
        if not chave:
            erros.append("matrícula ausente")
        nome = _texto(campo(linha, "nome"))
        if not nome or len(nome) < 2:
            erros.append("nome ausente")
        cpf_valor = cpfmod.normalizar(campo(linha, "cpf"))
        if not cpf_valor:
            erros.append("CPF ausente ou inválido")
        situacao = _situacao(campo(linha, "situacao"))
        if situacao is None:
            erros.append("situação não reconhecida")
        try:
            admissao = _data(campo(linha, "data_admissao"))
            desligamento = _data(campo(linha, "data_desligamento"))
        except ValueError:
            erros.append("data inválida")
            admissao = desligamento = None
        if admissao and desligamento and desligamento < admissao:
            erros.append("desligamento anterior à admissão")

        if chave and chave in vistos_mat:
            erros.append(f"matrícula repetida (linha {vistos_mat[chave]})")
        if cpf_valor and situacao != "desligado" and cpf_valor in vistos_cpf_ativo:
            erros.append(f"CPF repetido em outro vínculo ativo (linha {vistos_cpf_ativo[cpf_valor]})")

        if erros:
            res.erros.append({"linha": numero, "matricula": matricula, "mensagem": "; ".join(erros)})
            continue
        vistos_mat[chave] = numero
        if situacao != "desligado":
            vistos_cpf_ativo[cpf_valor] = numero
        res.linhas.append(LinhaCadastro(
            linha=numero, matricula=matricula, matricula_chave=chave, nome=nome.upper(), cpf=cpf_valor,
            cargo=_texto(campo(linha, "cargo")), unidade=_texto(campo(linha, "unidade")),
            situacao=situacao, data_admissao=admissao, data_desligamento=desligamento,
        ))
    return res
