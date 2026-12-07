"""Integração do worker com o Postgres (migrações reais), usando o papel
restrito a3p_worker e armazenamento em memória. Executado por
supabase/tests/run_db_tests.sh (variável A3P_TEST_DSN)."""
import hashlib
import os
import uuid
from datetime import date

import psycopg
import pytest
from psycopg.rows import dict_row

from a3p_worker import cpf as cpfmod
from a3p_worker.ficticio import gerar_pdf_consolidado, gerar_pessoas, gerar_planilha
from a3p_worker.jobs import Contexto, preparar_conexao, processar, recuperar_travados, reivindicar
from a3p_worker.parser import ConfigParser
from a3p_worker.storage import MemoriaStorage

DSN = os.environ.get("A3P_TEST_DSN")
pytestmark = pytest.mark.skipif(not DSN, reason="requer A3P_TEST_DSN (run_db_tests.sh)")

PEPPER = "pepper-de-teste"
CHAVE = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="
RH = str(uuid.uuid4())
COMP = date(2026, 10, 1)


@pytest.fixture(scope="module")
def ambiente():
    admin = psycopg.connect(DSN, autocommit=True, row_factory=dict_row)
    worker = psycopg.connect(DSN)
    preparar_conexao(worker, "a3p_worker")
    storage = MemoriaStorage()
    ctx = Contexto(worker, storage, PEPPER, CHAVE, ConfigParser())
    yield admin, ctx, storage
    worker.close()
    admin.close()


def enfileirar(admin, storage, tipo, dados, nome, competencia=None):
    imp_id = uuid.uuid4()
    caminho = f"{imp_id}/{nome}"
    storage.enviar("importacoes", caminho, dados, "application/octet-stream")
    admin.execute(
        """insert into public.importacoes (id, tipo, competencia, tipo_folha, arquivo_nome, arquivo_path,
                  arquivo_sha256, arquivo_bytes, criado_por)
           values (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
        (imp_id, tipo, competencia, "mensal" if competencia else None, nome, caminho,
         hashlib.sha256(dados).hexdigest(), len(dados), RH))
    return imp_id


def rodar(ctx):
    imp = reivindicar(ctx.conn)
    assert imp is not None
    processar(ctx, imp)
    return imp["id"]


def importacao(admin, imp_id):
    return admin.execute("select * from public.importacoes where id = %s", (imp_id,)).fetchone()


def test_1_importa_planilha_cadastral(ambiente):
    admin, ctx, storage = ambiente
    pessoas = gerar_pessoas()
    imp_id = enfileirar(admin, storage, "cadastro", gerar_planilha(pessoas), "cadastro.xlsx")
    assert rodar(ctx) == imp_id
    imp = importacao(admin, imp_id)
    assert imp["status"] == "concluida", imp["erro"]
    assert (imp["qtd_inseridos"], imp["qtd_atualizados"], imp["qtd_erros"]) == (12, 0, 3)
    assert {e["matricula"] for e in imp["relatorio"]["erros"]} == {"009999", "009998", pessoas[0].matricula}

    row = admin.execute("select * from public.colaboradores where matricula = %s", (pessoas[0].matricula,)).fetchone()
    assert row["cpf_hash"] == cpfmod.hash_cpf(pessoas[0].cpf, PEPPER)
    assert cpfmod.decifrar(row["cpf_cifrado"], CHAVE) == pessoas[0].cpf
    assert row["cpf_mascarado"] == cpfmod.mascarar(pessoas[0].cpf)
    assert admin.execute("select count(*) as n from public.unidades").fetchone()["n"] == 3
    # auditoria registrou a criação como "worker", sem CPF em claro
    aud = admin.execute("""select ator, dados_novos from public.auditoria
                            where tabela = 'colaboradores' and registro_id = %s""", (str(row["id"]),)).fetchone()
    assert aud["ator"] == "worker" and aud["dados_novos"]["cpf_hash"] == "[protegido]"
    assert pessoas[0].cpf not in str(aud["dados_novos"])


def test_2_processa_pdf_consolidado(ambiente):
    admin, ctx, storage = ambiente
    pdf, gabarito = gerar_pdf_consolidado(gerar_pessoas(), COMP)
    imp_id = enfileirar(admin, storage, "contracheques", pdf, "folha.pdf", COMP)
    rodar(ctx)
    imp = importacao(admin, imp_id)
    assert imp["status"] == "em_revisao", imp["erro"]
    assert (imp["total_paginas"], imp["qtd_identificados"], imp["qtd_processados"], imp["qtd_pendencias"]) == (14, 13, 5, 8)
    docs = admin.execute("select * from public.documentos_processados where importacao_id = %s order by ordem",
                         (imp_id,)).fetchall()
    assert [d["status"] for d in docs].count("identificado") == 5
    assert all(("contracheques", d["storage_path"]) in storage.objetos for d in docs)
    # nada foi publicado automaticamente
    assert admin.execute("select count(*) as n from public.contracheques").fetchone()["n"] == 0
    # texto financeiro não é persistido no banco
    colunas = admin.execute("""select column_name from information_schema.columns
                                where table_name = 'documentos_processados'""").fetchall()
    assert not any("texto" in c["column_name"] for c in colunas)


def test_3_reprocessamento_e_idempotente(ambiente):
    admin, ctx, storage = ambiente
    imp_id = admin.execute("select id from public.importacoes where tipo = 'contracheques'").fetchone()["id"]
    admin.execute("update public.importacoes set status = 'na_fila' where id = %s", (imp_id,))
    rodar(ctx)
    n_docs = admin.execute("select count(*) as n from public.documentos_processados where importacao_id = %s",
                           (imp_id,)).fetchone()["n"]
    n_objs = sum(1 for (b, c) in storage.objetos if b == "contracheques" and c.startswith(f"{imp_id}/"))
    assert n_docs == n_objs == 13


def test_4_recontratacao_e_protecao_de_identidade(ambiente):
    admin, ctx, storage = ambiente
    pessoas = gerar_pessoas()
    novo = gerar_pessoas()
    novo[1].situacao = "Desligado"                         # desliga vínculo antigo...
    recontratado = type(novo[1])(matricula="005555", nome=novo[1].nome, cpf=novo[1].cpf,
                                 cargo="Motorista", unidade="CD Sul")   # ...e recontrata com nova matrícula
    novo[2].cpf = pessoas[5].cpf                           # erro de planilha: CPF de outra pessoa
    imp_id = enfileirar(admin, storage, "cadastro", gerar_planilha(novo + [recontratado], linhas_invalidas=False),
                        "cadastro-2.xlsx")
    rodar(ctx)
    imp = importacao(admin, imp_id)
    assert imp["status"] == "concluida"
    erros = {e["matricula"]: e["mensagem"] for e in imp["relatorio"]["erros"]}
    assert "CPF diverge" in erros[novo[2].matricula]
    vinculos = admin.execute("select matricula, situacao from public.colaboradores where cpf_hash = %s order by matricula",
                             (cpfmod.hash_cpf(novo[1].cpf, PEPPER),)).fetchall()
    assert [(v["matricula"], v["situacao"]) for v in vinculos] == [(novo[1].matricula, "desligado"), ("005555", "ativo")]
    # a matrícula com CPF divergente manteve a identidade original
    row = admin.execute("select cpf_hash from public.colaboradores where matricula = %s", (novo[2].matricula,)).fetchone()
    assert row["cpf_hash"] == cpfmod.hash_cpf(pessoas[2].cpf, PEPPER)


def test_5_falha_de_integridade(ambiente):
    admin, ctx, storage = ambiente
    imp_id = enfileirar(admin, storage, "contracheques", b"%PDF-1.4 original", "x.pdf", date(2026, 9, 1))
    caminho = importacao(admin, imp_id)["arquivo_path"]
    storage.enviar("importacoes", caminho, b"%PDF-1.4 adulterado", "application/pdf")
    rodar(ctx)
    imp = importacao(admin, imp_id)
    assert imp["status"] == "falhou" and "integridade" in imp["erro"]


def test_6_pdf_digitalizado_falha_com_orientacao(ambiente):
    from reportlab.pdfgen import canvas
    import io

    admin, ctx, storage = ambiente
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.rect(10, 10, 100, 100)
    c.showPage()
    c.save()
    imp_id = enfileirar(admin, storage, "contracheques", buf.getvalue(), "scan.pdf", date(2026, 8, 1))
    rodar(ctx)
    imp = importacao(admin, imp_id)
    assert imp["status"] == "falhou" and "digitalizado" in imp["erro"]


def test_7_recupera_processamento_travado(ambiente):
    admin, ctx, storage = ambiente
    imp_id = enfileirar(admin, storage, "cadastro", gerar_planilha(gerar_pessoas(3, 99)), "c3.xlsx")
    admin.execute("""update public.importacoes set status = 'processando', tentativas = 1,
                       heartbeat_em = now() - interval '1 hour' where id = %s""", (imp_id,))
    assert recuperar_travados(ctx.conn, 15, 3) == 1
    assert importacao(admin, imp_id)["status"] == "na_fila"
    admin.execute("""update public.importacoes set status = 'processando', tentativas = 3,
                       heartbeat_em = now() - interval '1 hour' where id = %s""", (imp_id,))
    recuperar_travados(ctx.conn, 15, 3)
    assert importacao(admin, imp_id)["status"] == "falhou"


def test_8_papel_do_worker_nao_le_dados_de_autenticacao(ambiente):
    _, ctx, _ = ambiente
    for sql in ("select * from public.codigos_verificacao", "select cpf_hash, telefone from public.usuarios",
                "select * from public.solicitacoes", "insert into public.contracheques default values"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with ctx.conn.transaction():
                ctx.conn.execute(sql)


def test_9_retencao_remove_so_arquivos_originais_vencidos(ambiente):
    from a3p_worker.jobs import limpar_originais
    admin, ctx, storage = ambiente
    # Conteúdos distintos: o banco recusa (corretamente) o mesmo arquivo duas vezes.
    recente = enfileirar(admin, storage, "cadastro", gerar_planilha(gerar_pessoas(semente=901)), "recente.xlsx")
    rodar(ctx)
    antiga = enfileirar(admin, storage, "cadastro", gerar_planilha(gerar_pessoas(semente=902)), "antiga.xlsx")
    rodar(ctx)
    admin.execute("update public.importacoes set concluido_em = now() - interval '8 days' where id = %s", (antiga,))
    caminho_antiga, caminho_recente = f"{antiga}/antiga.xlsx", f"{recente}/recente.xlsx"
    assert ("importacoes", caminho_antiga) in storage.objetos
    limpar_originais(ctx)
    assert not ("importacoes", caminho_antiga) in storage.objetos
    assert ("importacoes", caminho_recente) in storage.objetos
    assert importacao(admin, antiga)["etapa"] == "Arquivo original removido"
    assert importacao(admin, antiga)["relatorio"] is not None  # o relatório (sem CPF) permanece
    assert limpar_originais(ctx) == 0  # idempotente


def test_10_layout_salvo_no_painel_vale_na_proxima_importacao(ambiente):
    admin, ctx, storage = ambiente
    import json as _json

    def definir(layout):
        admin.execute("update public.configuracoes set valor = %s::jsonb where chave = 'layout_contracheque'",
                      (_json.dumps(layout),))

    try:
        # Layout que não reconhece a matrícula do PDF fictício: tudo vira pendência, nada é identificado.
        definir({"padroes_matricula": [r"Chapa\s*:\s*(?P<matricula>\d+)"]})
        pdf, _ = gerar_pdf_consolidado(gerar_pessoas(), date(2026, 7, 1), semente=1010)
        imp_id = enfileirar(admin, storage, "contracheques", pdf, "folha-julho.pdf", date(2026, 7, 1))
        rodar(ctx)
        imp = importacao(admin, imp_id)
        assert imp["status"] == "em_revisao", imp["erro"]
        assert imp["qtd_processados"] == 0 and imp["qtd_pendencias"] > 0

        # Padrão aceito pelo banco (marca o grupo), mas que o Python não compila: falha com orientação.
        definir({"padroes_matricula": [r"Matr[íi]cula: (?P<matricula>[0-9"]})
        admin.execute("update public.importacoes set status = 'na_fila' where id = %s", (imp_id,))
        rodar(ctx)
        imp = importacao(admin, imp_id)
        assert imp["status"] == "falhou" and "layout de leitura salvo em Configurações" in imp["erro"]

        # Volta ao padrão e reprocessa: identifica como no teste 2.
        definir({})
        admin.execute("update public.importacoes set status = 'na_fila' where id = %s", (imp_id,))
        rodar(ctx)
        imp = importacao(admin, imp_id)
        assert imp["status"] == "em_revisao" and imp["qtd_processados"] > 0
    finally:
        definir({})


def test_11_modo_uma_vez_esvazia_a_fila_e_para(ambiente):
    from types import SimpleNamespace

    from a3p_worker.main import esvaziar_fila

    admin, ctx, storage = ambiente
    ids = [enfileirar(admin, storage, "contracheques", b"%PDF-1.4 a", f"u{i}.pdf", date(2025, 1 + i, 1)) for i in range(2)]
    for imp_id in ids:  # adultera para falhar rápido: o que importa aqui é a fila, não o conteúdo
        storage.enviar("importacoes", importacao(admin, imp_id)["arquivo_path"], b"%PDF-1.4 b", "application/pdf")
    cfg = SimpleNamespace(timeout_travado_min=15, max_tentativas=3)
    assert esvaziar_fila(ctx, cfg) == 2
    assert all(importacao(admin, i)["status"] == "falhou" for i in ids)
    assert esvaziar_fila(ctx, cfg) == 0
