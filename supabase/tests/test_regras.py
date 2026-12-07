"""Regras de negócio: solicitações, validação/publicação, autenticação e auditoria."""
import re

import psycopg
import pytest

from conftest import IDS, h

ERRO_PERMISSAO = psycopg.errors.InsufficientPrivilege


def categoria(db, slug="folha-desconto"):
    return db.um("select id from public.categorias_solicitacao where slug = %s", (slug,))


def abrir(db, usuario="u_ana"):
    with db.como(usuario):
        return db.q("select id, protocolo from public.abrir_solicitacao(%s, %s, %s, %s)",
                    (categoria(db), "Desconto indevido", "Houve desconto de VT em dobro no mês.", "2026-10-01"))[0]


# ------------------------------------------------------------ solicitações
def test_abertura_gera_protocolo_prazo_e_notificacao(db):
    sid, protocolo = abrir(db)
    assert re.fullmatch(r"A3P-\d{4}-\d{6}", protocolo)
    sid2, protocolo2 = abrir(db)
    assert int(protocolo2[-6:]) == int(protocolo[-6:]) + 1
    status, prazo_ok, unidade = db.q(
        "select status, prazo_em > now() + interval '47 hours', unidade_id from public.solicitacoes where id = %s", (sid,))[0]
    assert status == "recebida" and prazo_ok and str(unidade) == IDS["un_norte"]
    with db.como("u_ana"):
        assert db.um("select count(*) from public.notificacoes where referencia_id = %s", (sid,)) == 1


def test_solicitacao_invisivel_para_outro_colaborador(db):
    sid, _ = abrir(db)
    with db.como("u_bruno"):
        assert db.q("select id from public.solicitacoes where id = %s", (sid,)) == []
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_bruno"):
            db.q("select public.enviar_mensagem(%s, 'oi')", (sid,))


def test_categoria_que_exige_competencia(db):
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.como("u_ana"):
            db.q("select * from public.abrir_solicitacao(%s, 'Assunto', 'Descrição longa o bastante', null)",
                 (categoria(db),))


def test_colaborador_nao_insere_solicitacao_direto(db):
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("""insert into public.solicitacoes (protocolo, colaborador_id, aberta_por, categoria_id, assunto, descricao, prazo_em)
                    values ('X', %s, %s, %s, 'abc', 'descrição qualquer', now())""",
                 (IDS["c_bruno"], IDS["u_ana"], categoria(db)))


def test_fluxo_de_atendimento_completo(db):
    sid, _ = abrir(db)
    with db.como("u_rita"):
        db.q("select public.enviar_mensagem(%s, 'Nota: checar ponto', true)", (sid,))
        db.q("select public.enviar_mensagem(%s, 'Envie o comprovante, por favor.', false, 'aguardando_colaborador')", (sid,))
    st, resp = db.q("select status, responsavel_id from public.solicitacoes where id = %s", (sid,))[0]
    assert st == "aguardando_colaborador" and str(resp) == IDS["u_rita"]

    with db.como("u_ana"):
        # nota interna invisível ao colaborador
        assert [r[0] for r in db.q("select conteudo from public.mensagens where solicitacao_id = %s", (sid,))] == [
            "Envie o comprovante, por favor."]
        db.q("select public.enviar_mensagem(%s, 'Segue o comprovante.')", (sid,))
    assert db.um("select status from public.solicitacoes where id = %s", (sid,)) == "em_analise"

    with db.como("u_rita"):
        db.q("select public.enviar_mensagem(%s, 'Valor será estornado na próxima folha.')", (sid,))
    assert db.um("select status from public.solicitacoes where id = %s", (sid,)) == "respondida"

    with db.como("u_ana"):
        db.q("select public.encerrar_minha_solicitacao(%s)", (sid,))
        tipos = [r[0] for r in db.q("select tipo from public.notificacoes where referencia_id = %s order by criado_em", (sid,))]
    assert "solicitacao_aguardando" in tipos and "solicitacao_respondida" in tipos and "solicitacao_finalizada" in tipos
    assert db.um("select finalizada_em is not null from public.solicitacoes where id = %s", (sid,))

    with pytest.raises(psycopg.errors.CheckViolation):
        with db.como("u_ana"):
            db.q("select public.enviar_mensagem(%s, 'Mais uma coisa')", (sid,))


def test_colaborador_nao_cria_nota_interna_nem_muda_status(db):
    sid, _ = abrir(db)
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("select public.enviar_mensagem(%s, 'x', true)", (sid,))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("select public.atualizar_solicitacao(%s, 'finalizada')", (sid,))


def test_rh_nao_atende_a_propria_solicitacao(db):
    sid, _ = abrir(db, "u_rita")
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_rita"):
            db.q("select public.atualizar_solicitacao(%s, 'finalizada')", (sid,))
    with db.como("u_rita"):  # escreve como colaboradora
        db.q("select public.enviar_mensagem(%s, 'complemento', false)", (sid,))
        assert db.um("select autor_tipo from public.mensagens where solicitacao_id = %s", (sid,)) == "colaborador"


def test_atribuicao_somente_para_equipe_de_atendimento(db):
    sid, _ = abrir(db)
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.como("u_rita"):
            db.q("select public.atualizar_solicitacao(%s, null, %s)", (sid, IDS["u_bruno"]))
    with db.como("u_rita"):
        db.q("select public.atualizar_solicitacao(%s, 'em_analise', %s)", (sid, IDS["u_marcos"]))
    assert str(db.um("select responsavel_id from public.solicitacoes where id = %s", (sid,))) == IDS["u_marcos"]


# ------------------------------------------------------------ validação/publicação
def novo_doc(db, ordem, status="identificado", colab=None, motivos="{}"):
    return db.um("""insert into public.documentos_processados (importacao_id, ordem, pagina_inicial, pagina_final,
                        colaborador_id, status, motivos, storage_path)
                    values (%s, %s, %s, %s, %s, %s, %s, %s) returning id""",
                 (IDS["imp"], ordem, ordem, ordem, IDS[colab] if colab else None, status, motivos, f"x/{ordem}.pdf"))


def test_publicacao_nunca_publica_pendentes(db):
    d_ok = novo_doc(db, 10, "identificado", "c_paula_novo")
    with db.como("u_rita"):
        assert db.um("select public.publicar_importacao(%s)", (IDS["imp"],)) == 1
    assert db.um("select status from public.documentos_processados where id = %s", (d_ok,)) == "publicado"
    assert db.um("select status from public.documentos_processados where id = %s", (IDS["doc_pend"],)) == "pendente"
    status, pend, publ = db.q("select status, qtd_pendencias, qtd_publicados from public.importacoes where id = %s",
                              (IDS["imp"],))[0]
    assert (status, pend, publ) == ("em_revisao", 1, 4)
    with db.como("u_paula"):
        assert db.um("select count(*) from public.notificacoes where tipo = 'contracheque_disponivel'") == 1


def test_colaborador_nao_publica_nem_valida(db):
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("select public.publicar_importacao(%s)", (IDS["imp"],))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("select public.validar_documento(%s, %s, 'conferido')", (IDS["doc_pend"], IDS["c_ana"]))


def test_validacao_exige_justificativa(db):
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.como("u_rita"):
            db.q("select public.validar_documento(%s, %s, 'ok')", (IDS["doc_pend"], IDS["c_sem_usuario"]))


def test_validacao_bloqueia_duplicidade_na_mesma_importacao(db):
    with pytest.raises(psycopg.errors.UniqueViolation):
        with db.como("u_rita"):
            # Ana já tem documento publicado nesta importação
            db.q("select public.validar_documento(%s, %s, 'conferido manualmente', true)", (IDS["doc_pend"], IDS["c_ana"]))


def test_validacao_e_publicacao_de_pendencia(db):
    with db.como("u_rita"):
        db.q("select public.validar_documento(%s, %s, 'matrícula com dígito trocado no PDF')",
             (IDS["doc_pend"], IDS["c_sem_usuario"]))
        assert db.um("select public.publicar_importacao(%s)", (IDS["imp"],)) == 1
    assert db.um("select status from public.importacoes where id = %s", (IDS["imp"],)) == "publicada"


def test_pagina_com_varios_colaboradores_nao_pode_ser_validada(db):
    d = novo_doc(db, 11, "pendente", None, "{multiplos_colaboradores}")
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.como("u_rita"):
            db.q("select public.validar_documento(%s, %s, 'tentativa')", (d, IDS["c_sem_usuario"]))


def test_substituicao_de_contracheque_preserva_historico(db):
    # nova importação da mesma competência, com documento para Ana
    imp2 = db.um("""insert into public.importacoes (tipo, competencia, tipo_folha, arquivo_nome, arquivo_path,
                        arquivo_sha256, arquivo_bytes, status, criado_por)
                    values ('contracheques', '2026-10-01', 'mensal', 'retificada.pdf', 'p/r.pdf', %s, 10, 'em_revisao', %s)
                    returning id""", (h("retificada"), IDS["u_rita"]))
    d = db.um("""insert into public.documentos_processados (importacao_id, ordem, pagina_inicial, pagina_final,
                     status, motivos, storage_path, matricula_extraida)
                 values (%s, 1, 1, 1, 'pendente', '{ja_publicado}', 'r/1.pdf', '1001') returning id""", (imp2,))
    with pytest.raises(psycopg.errors.UniqueViolation):
        with db.como("u_rita"):
            db.q("select public.validar_documento(%s, %s, 'folha retificada')", (d, IDS["c_ana"]))
    with db.como("u_rita"):
        db.q("select public.validar_documento(%s, %s, 'folha retificada', true)", (d, IDS["c_ana"]))
        assert db.um("select public.publicar_importacao(%s)", (imp2,)) == 1
    rows = db.q("select status from public.contracheques where colaborador_id = %s order by publicado_em", (IDS["c_ana"],))
    assert sorted(r[0] for r in rows) == ["publicado", "substituido"]
    with db.como("u_ana"):
        assert db.um("select count(*) from public.contracheques") == 1


def test_reprocessamento_bloqueado_apos_publicacao(db):
    with pytest.raises(psycopg.errors.CheckViolation):
        with db.como("u_rita"):
            db.q("select public.reprocessar_importacao(%s)", (IDS["imp"],))


# ------------------------------------------------------------ autenticação (service_role)
def test_bloqueio_progressivo_por_forca_bruta(db):
    chave = h("cpf-ana-login")
    resultados = [db.um("select public.tentativa_registrar_falha('cpf', %s, 5, interval '15 minutes', interval '15 minutes')",
                        (chave,)) for _ in range(5)]
    assert resultados[:4] == [None] * 4 and resultados[4] is not None
    assert db.um("select public.tentativa_bloqueada_ate('cpf', %s)", (chave,)) is not None
    minutos = db.um("select extract(epoch from bloqueado_ate - now()) / 60 from public.tentativas_login where chave = %s", (chave,))
    assert 14 <= minutos <= 15
    for _ in range(5):
        db.um("select public.tentativa_registrar_falha('cpf', %s, 5, interval '15 minutes', interval '15 minutes')", (chave,))
    minutos = db.um("select extract(epoch from bloqueado_ate - now()) / 60 from public.tentativas_login where chave = %s", (chave,))
    assert 29 <= minutos <= 30  # segundo bloqueio dobra


def test_codigo_de_ativacao_uso_unico_e_limite_de_tentativas(db):
    cpf = h("cpf-sergio")
    db.um("select public.codigo_emitir(%s, %s, 'rh', 'primeiro_acesso', %s, interval '72 hours', %s)",
          (cpf, IDS["c_sem_usuario"], h("CODIGO-CERTO"), IDS["u_rita"]))
    conferir = "select * from public.codigo_conferir(%s, array['rh'], array['primeiro_acesso','redefinicao'], %s)"
    assert db.q(conferir, (cpf, h("ERRADO"))) == []
    assert len(db.q(conferir, (cpf, h("CODIGO-CERTO")))) == 1
    assert db.q(conferir, (cpf, h("CODIGO-CERTO"))) == []  # uso único

    db.um("select public.codigo_emitir(%s, %s, 'rh', 'primeiro_acesso', %s, interval '72 hours')",
          (cpf, IDS["c_sem_usuario"], h("NOVO")))
    for _ in range(5):
        assert db.q(conferir, (cpf, h("CHUTE"))) == []
    assert db.q(conferir, (cpf, h("NOVO"))) == []  # invalidado após 5 erros


def test_novo_codigo_invalida_o_anterior(db):
    cpf = h("cpf-sergio")
    db.um("select public.codigo_emitir(%s, null, 'rh', 'primeiro_acesso', %s, interval '1 hour')", (cpf, h("A1")))
    db.um("select public.codigo_emitir(%s, null, 'rh', 'primeiro_acesso', %s, interval '1 hour')", (cpf, h("B2")))
    assert db.q("select * from public.codigo_conferir(%s, array['rh'], array['primeiro_acesso'], %s)", (cpf, h("A1"))) == []


def test_codigo_expirado_nao_vale(db):
    cpf = h("cpf-sergio")
    db.um("select public.codigo_emitir(%s, null, 'rh', 'primeiro_acesso', %s, interval '-1 minute')", (cpf, h("VELHO")))
    assert db.q("select * from public.codigo_conferir(%s, array['rh'], array['primeiro_acesso'], %s)", (cpf, h("VELHO"))) == []


def test_token_de_definicao_de_senha_uso_unico(db):
    db.q("select public.token_emitir(%s, %s, %s, 'rh')", (h("cpf-sergio"), IDS["c_sem_usuario"], h("token")))
    assert len(db.q("select * from public.token_consultar(%s)", (h("token"),))) == 1
    assert db.um("select public.token_consumir(%s)", (h("token"),)) is True
    assert db.um("select public.token_consumir(%s)", (h("token"),)) is False


def test_elegibilidade_de_acesso_de_desligados(db):
    def elegivel(cpf):
        return db.q("select elegivel from public.acesso_localizar(%s)", (h(cpf),))[0][0]
    assert elegivel("cpf-ana") is True
    assert elegivel("cpf-dora") is True      # desligada há 10 dias (< 90)
    assert elegivel("cpf-diego") is False    # desligado em 2020
    assert elegivel("cpf-paula") is True     # vínculo novo ativo
    assert db.q("select * from public.acesso_localizar(%s)", (h("inexistente"),)) == []


def test_conferencia_de_matricula_normalizada(db):
    assert str(db.um("select public.acesso_conferir_matricula(%s, '00-1001')", (h("cpf-ana"),))) == IDS["c_ana"]
    assert db.um("select public.acesso_conferir_matricula(%s, '1002')", (h("cpf-ana"),)) is None


def test_normalizacao_de_matricula(db):
    assert db.um("select public.normalizar_matricula('000123')") == "123"
    assert db.um("select public.normalizar_matricula(' 12.3 ')") == "123"
    assert db.um("select public.normalizar_matricula('ab-01')") == "AB01"
    assert db.um("select public.normalizar_matricula('0000')") == "0"


# ------------------------------------------------------------ auditoria
def test_auditoria_registra_alteracao_e_mascara_dados_sensiveis(db):
    with db.como("u_rita"):
        db.q("update public.colaboradores set cargo = 'Motorista' where id = %s returning id", (IDS["c_bruno"],))
    usuario, antes, depois = db.q("""select usuario_id, dados_anteriores, dados_novos from public.auditoria
                                     where tabela = 'colaboradores' and registro_id = %s and acao = 'UPDATE'
                                     order by id desc limit 1""", (IDS["c_bruno"],))[0]
    assert str(usuario) == IDS["u_rita"] and depois == {"cargo": "Motorista"} and antes == {"cargo": "Ajudante"}

    db.conn.execute("update public.colaboradores set cpf_hash = %s where id = %s", (h("novo"), IDS["c_bruno"]))
    depois = db.um("""select dados_novos from public.auditoria where tabela = 'colaboradores' and registro_id = %s
                      order by id desc limit 1""", (IDS["c_bruno"],))
    assert depois == {"cpf_hash": "[protegido]"}


def test_auditoria_e_imutavel(db):
    db.conn.execute("update public.colaboradores set cargo = 'X' where id = %s", (IDS["c_bruno"],))
    with pytest.raises(ERRO_PERMISSAO):
        db.conn.execute("savepoint s")
        try:
            db.conn.execute("delete from public.auditoria")
        finally:
            db.conn.execute("rollback to savepoint s")


def test_progresso_de_importacao_nao_polui_auditoria(db):
    antes = db.um("select count(*) from public.auditoria")
    db.conn.execute("update public.importacoes set progresso = 50, etapa = 'x', heartbeat_em = now() where id = %s", (IDS["imp"],))
    assert db.um("select count(*) from public.auditoria") == antes
