"""Cruzamento dos documentos extraídos com a base cadastral.

Regra de ouro: um documento só fica "identificado" (publicável) quando
matrícula E nome conferem com o cadastro, a competência confere com a
selecionada e não há duplicidade. Qualquer dúvida => "pendente" com motivos.
"""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from difflib import SequenceMatcher

from .parser import DocumentoBruto, sem_acentos

LIMIAR_NOME = 0.90

MOTIVOS_DESCRICAO = {
    "matricula_nao_encontrada": "Matrícula não encontrada na base cadastral",
    "sem_identificacao": "Documento sem matrícula identificável",
    "duplicidade_arquivo": "Mais de um documento para a mesma matrícula neste arquivo",
    "ja_publicado": "Colaborador já possui contracheque publicado nesta competência",
    "pagina_incompleta": "Documento sem o fechamento esperado (ex.: 'Líquido a receber')",
    "divergencia_nome": "Nome no documento diverge do cadastro",
    "nome_nao_lido": "Nome do colaborador não foi lido no documento",
    "falha_leitura": "Página sem texto legível (possivelmente digitalizada)",
    "divergencia_competencia": "Competência do documento diverge da selecionada",
    "competencia_nao_lida": "Competência não foi lida no documento",
    "multiplos_colaboradores": "Página contém mais de um colaborador",
}


def normalizar_matricula(valor: str | None) -> str | None:
    """Mesma regra de public.normalizar_matricula (SQL)."""
    if valor is None:
        return None
    limpo = re.sub(r"[^A-Z0-9]", "", valor.upper())
    if not limpo:
        return None
    if limpo.isdigit():
        return limpo.lstrip("0") or "0"
    return limpo


def normalizar_nome(nome: str | None) -> str:
    if not nome:
        return ""
    texto = sem_acentos(nome).upper()
    texto = re.sub(r"[^A-Z ]", " ", texto)
    return re.sub(r"\s+", " ", texto).strip()


def similaridade_nome(no_documento: str | None, no_cadastro: str) -> float:
    a, b = normalizar_nome(no_documento), normalizar_nome(no_cadastro)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    # Sistemas de folha costumam truncar nomes longos (ex.: 30 caracteres).
    if len(a) >= 15 and b.startswith(a):
        return 1.0
    # Abreviação de nomes do meio: "JOSE C SILVA" x "JOSE CARLOS SILVA".
    ta, tb = a.split(), b.split()
    if len(ta) == len(tb) and ta[0] == tb[0] and ta[-1] == tb[-1] and all(
            x == y or (len(x) == 1 and y.startswith(x)) for x, y in zip(ta, tb)):
        return 0.95
    return round(SequenceMatcher(None, a, b).ratio(), 3)


@dataclass
class ColaboradorBase:
    id: str
    nome: str
    situacao: str


@dataclass
class Resultado:
    doc: DocumentoBruto
    colaborador_id: str | None
    status: str
    motivos: list[str] = field(default_factory=list)
    similaridade: float | None = None


def classificar(
    docs: list[DocumentoBruto],
    base: dict[str, ColaboradorBase],
    competencia_alvo: date,
    ja_publicados: set[str],
    exigir_competencia: bool = True,
    limiar_nome: float = LIMIAR_NOME,
) -> list[Resultado]:
    resultados: list[Resultado] = []
    for doc in docs:
        motivos = list(doc.motivos)
        colab_id = None
        sim = None
        chave = normalizar_matricula(doc.matricula)
        if chave:
            colab = base.get(chave)
            if colab is None:
                motivos.append("matricula_nao_encontrada")
            else:
                colab_id = colab.id
                if not doc.nome:
                    motivos.append("nome_nao_lido")
                else:
                    sim = similaridade_nome(doc.nome, colab.nome)
                    if sim < limiar_nome:
                        motivos.append("divergencia_nome")
        elif "sem_identificacao" not in motivos and "falha_leitura" not in motivos \
                and "multiplos_colaboradores" not in motivos:
            motivos.append("sem_identificacao")

        if doc.competencia is not None and doc.competencia != competencia_alvo:
            motivos.append("divergencia_competencia")
        elif doc.competencia is None and exigir_competencia and "falha_leitura" not in motivos:
            motivos.append("competencia_nao_lida")

        if colab_id and colab_id in ja_publicados:
            motivos.append("ja_publicado")

        resultados.append(Resultado(doc, colab_id, "pendente" if motivos else "identificado", motivos, sim))

    # Duplicidade: a mesma pessoa aparece mais de uma vez no arquivo.
    contagem = Counter(r.colaborador_id for r in resultados if r.colaborador_id)
    for r in resultados:
        if r.colaborador_id and contagem[r.colaborador_id] > 1:
            if "duplicidade_arquivo" not in r.motivos:
                r.motivos.append("duplicidade_arquivo")
            r.status = "pendente"

    # Documento pendente que não pode ser atribuído com segurança não carrega
    # sugestão de colaborador quando a matrícula não confere.
    for r in resultados:
        r.motivos = sorted(set(r.motivos))
    return resultados
