from datetime import date

import pytest

from a3p_worker.ficticio import gerar_pdf_consolidado, gerar_pessoas
from a3p_worker.matching import ColaboradorBase, classificar, normalizar_matricula, similaridade_nome
from a3p_worker.parser import ConfigParser, analisar_pagina, ler_textos, segmentar, separar_pdf

COMP = date(2026, 10, 1)


@pytest.fixture(scope="module")
def cenario():
    pessoas = gerar_pessoas()
    pdf, gabarito = gerar_pdf_consolidado(pessoas, COMP)
    cfg = ConfigParser()
    textos = ler_textos(pdf)
    paginas = [analisar_pagina(i, t, cfg) for i, t in enumerate(textos, 1)]
    docs = segmentar(paginas, cfg)
    base = {normalizar_matricula(p.matricula): ColaboradorBase(f"id-{p.matricula}", p.nome, "ativo") for p in pessoas}
    resultados = classificar(docs, base, COMP, ja_publicados=set())
    return pessoas, pdf, gabarito, textos, docs, resultados


def test_quantidade_de_paginas_e_documentos(cenario):
    pessoas, pdf, gabarito, textos, docs, _ = cenario
    assert len(textos) == gabarito["paginas"] == 14
    assert len(docs) == len(gabarito["casos"]) == 13


def test_resultado_de_cada_caso(cenario):
    _, _, gabarito, _, _, resultados = cenario
    esperado = {
        "ok": ("identificado", []),
        "truncado": ("identificado", []),
        "duas_paginas": ("identificado", []),
        "matricula_nao_encontrada": ("pendente", ["matricula_nao_encontrada"]),
        "divergencia_nome": ("pendente", ["divergencia_nome"]),
        "falha_leitura": ("pendente", ["falha_leitura"]),
        "duplicidade": ("pendente", ["duplicidade_arquivo"]),
        "divergencia_competencia": ("pendente", ["divergencia_competencia"]),
        "multiplos_colaboradores": ("pendente", ["multiplos_colaboradores"]),
        "pagina_incompleta": ("pendente", ["pagina_incompleta"]),
    }
    for caso, r in zip(gabarito["casos"], resultados):
        status, motivos = esperado[caso]
        assert (caso, r.status, r.motivos) == (caso, status, motivos)


def test_contracheque_de_duas_paginas_fica_junto(cenario):
    _, _, gabarito, _, _, resultados = cenario
    r = resultados[gabarito["casos"].index("duas_paginas")]
    assert (r.doc.pagina_inicial, r.doc.pagina_final) == (5, 6)


def test_nunca_identifica_sem_matricula_e_nome_conferidos(cenario):
    *_, resultados = cenario
    for r in resultados:
        if r.status == "identificado":
            assert r.colaborador_id and r.similaridade is not None and r.similaridade >= 0.9
            assert r.doc.competencia == COMP


def test_separacao_gera_um_pdf_por_documento_com_as_paginas_certas(cenario):
    from io import BytesIO
    from pypdf import PdfReader

    _, pdf, _, _, docs, _ = cenario
    partes = dict(separar_pdf(pdf, docs))
    assert len(partes) == len(docs)
    for doc in docs:
        leitor = PdfReader(BytesIO(partes[doc.ordem]))
        assert len(leitor.pages) == doc.pagina_final - doc.pagina_inicial + 1
        if doc.matricula:
            assert doc.matricula in (leitor.pages[0].extract_text() or "")


def test_ja_publicado_vira_pendencia():
    pessoas = gerar_pessoas()
    pdf, _ = gerar_pdf_consolidado(pessoas, COMP)
    cfg = ConfigParser()
    docs = segmentar([analisar_pagina(i, t, cfg) for i, t in enumerate(ler_textos(pdf), 1)], cfg)
    base = {normalizar_matricula(p.matricula): ColaboradorBase(f"id-{p.matricula}", p.nome, "ativo") for p in pessoas}
    r = classificar(docs, base, COMP, ja_publicados={f"id-{pessoas[0].matricula}"})[0]
    assert r.status == "pendente" and r.motivos == ["ja_publicado"]


def test_pdf_invalido():
    with pytest.raises(ValueError):
        ler_textos(b"isto nao e um pdf")


@pytest.mark.parametrize("doc,cad,minimo", [
    ("JOAO DA SILVA", "João da Silva", 1.0),
    ("MARIA APARECIDA DOS SANTOS FER", "MARIA APARECIDA DOS SANTOS FERREIRA", 1.0),
    ("JOSE C SILVA", "JOSE CARLOS SILVA", 0.95),
])
def test_similaridade_aceita_variacoes_legitimas(doc, cad, minimo):
    assert similaridade_nome(doc, cad) >= minimo


@pytest.mark.parametrize("doc,cad", [
    ("PEDRO SOUZA", "PAULO SOUZA LIMA"),
    ("ANA", "ANA BEATRIZ COSTA"),   # prefixo curto demais não conta como truncamento
    ("", "ANA"),
])
def test_similaridade_rejeita_nomes_diferentes(doc, cad):
    assert similaridade_nome(doc, cad) < 0.9


def test_competencia_por_extenso():
    cfg = ConfigParser()
    p = analisar_pagina(1, "Referência: Novembro/2026  Matrícula: 12  Nome: ANA LIMA   Cargo: X  Líquido a receber 10", cfg)
    assert p.competencia == date(2026, 11, 1) and p.matriculas == ["12"] and p.nome == "ANA LIMA" and p.tem_fim


def test_config_por_json():
    cfg = ConfigParser.de_json('{"padroes_matricula": ["Chapa: (?P<matricula>\\\\d+)"]}')
    assert analisar_pagina(1, "x" * 40 + " Chapa: 55", cfg).matriculas == ["55"]
    with pytest.raises(ValueError):
        ConfigParser.de_json('{"inexistente": 1}')


def test_layout_do_painel_sobrepoe_so_os_campos_informados():
    base = ConfigParser(min_caracteres_pagina=10)
    cfg = ConfigParser.de_dict({"padroes_nome": [r"Empregado: (?P<nome>[A-Z ]+?)\s{2}"]}, base)
    assert cfg.min_caracteres_pagina == 10 and cfg.padroes_matricula == base.padroes_matricula
    p = analisar_pagina(1, "Matrícula: 77  Empregado: JOAO DA SILVA  Competência: 10/2026 Líquido a receber", cfg)
    assert (p.matriculas, p.nome, p.competencia) == (["77"], "JOAO DA SILVA", date(2026, 10, 1))
    assert ConfigParser.de_dict({}, base) == base and ConfigParser.de_dict(None) == ConfigParser()


@pytest.mark.parametrize("layout, trecho", [
    ({"padroes_matricula": [r"Matricula (?P<matricula>[0-9"]}, "padrão inválido"),
    ({"padroes_matricula": [r"Matricula (\d+)"]}, "matricula"),
    ({"padroes_competencia": [r"(?P<mes>\d\d)/\d{4}"]}, "ano"),
    ({"padroes_competencia": [r"(?P<ano>\d{4})"]}, "mes ou mesnome"),
    ({"marcadores_fim": []}, "ao menos um"),
    ({"min_caracteres_pagina": 5000}, "entre 0 e 2000"),
    ({"outro": 1}, "desconhecido"),
])
def test_layout_invalido_explica_o_problema(layout, trecho):
    with pytest.raises(ValueError, match=trecho):
        ConfigParser.de_dict(layout)


def test_layout_padrao_da_tela_igual_ao_do_processador():
    """A tela de Configurações mostra web/src/lib/layoutPadrao.json como padrão: não pode divergir."""
    import json
    from dataclasses import asdict
    from pathlib import Path

    caminho = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "layoutPadrao.json"
    assert json.loads(caminho.read_text(encoding="utf-8")) == asdict(ConfigParser())
