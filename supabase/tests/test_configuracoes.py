"""Painel de configurações: quem pode alterar e quais valores o banco aceita."""
import json

import psycopg
import pytest

from conftest import IDS

LAYOUT_OK = {
    "padroes_matricula": [r"Cadastro\s*:\s*(?P<matricula>\d+)"],
    "padroes_nome": [r"Empregado\s*:\s*(?P<nome>[A-Z ]+)"],
    "padroes_competencia": [r"Ref\.?\s*(?P<mes>\d{2})/(?P<ano>\d{4})"],
    "marcadores_fim": [r"Liquido"],
    "min_caracteres_pagina": 20,
}


def alterar(db, usuario, chave, valor):
    with db.como(usuario):
        return db.q("update public.configuracoes set valor = %s::jsonb where chave = %s returning chave",
                    (json.dumps(valor), chave))


def test_admin_altera_parametro_e_fica_registrado_quem_alterou(db):
    assert alterar(db, "u_marcos", "limite_solicitacoes_abertas", 5) == [("limite_solicitacoes_abertas",)]
    valor, por = db.um("select valor, atualizado_por from public.configuracoes where chave = 'limite_solicitacoes_abertas'")
    assert valor == 5 and str(por) == IDS["u_marcos"]
    assert db.um("select count(*) from public.auditoria where tabela = 'configuracoes' and registro_id = 'limite_solicitacoes_abertas' and acao = 'UPDATE'") == 1


def test_rh_e_colaborador_nao_alteram_nem_leem_configuracoes_restritas(db):
    assert alterar(db, "u_rita", "limite_solicitacoes_abertas", 50) == []
    assert alterar(db, "u_ana", "limite_solicitacoes_abertas", 50) == []
    with db.como("u_ana"):
        chaves = {r[0] for r in db.q("select chave from public.configuracoes")}
    assert chaves == {"mensagem_login"}  # só as públicas
    assert db.um("select valor from public.configuracoes where chave = 'limite_solicitacoes_abertas'") == 10


def test_admin_nao_cria_nem_apaga_chaves(db):
    with pytest.raises(psycopg.errors.InsufficientPrivilege), db.como("u_marcos"):
        db.q("insert into public.configuracoes (chave, valor) values ('nova', '1') returning chave")
    with pytest.raises(psycopg.errors.InsufficientPrivilege), db.como("u_marcos"):
        db.q("delete from public.configuracoes where chave = 'mensagem_login' returning chave")


@pytest.mark.parametrize("chave, valor", [
    ("limite_solicitacoes_abertas", 0),
    ("limite_solicitacoes_abertas", 2.5),
    ("limite_solicitacoes_abertas", "10"),
    ("retencao_planilha_dias", 365),  # planilha tem CPFs: no máximo 90 dias
    ("codigo_ativacao_validade_horas", 10000),
    ("mensagem_login", ""),
    ("mensagem_login", "x" * 301),
    ("canais_notificacao_ativos", ["portal", "whatsapp"]),
])
def test_valores_fora_da_regra_sao_recusados(db, chave, valor):
    with pytest.raises(psycopg.errors.RaiseException):
        alterar(db, "u_marcos", chave, valor)


def test_layout_valido_e_gravado_e_vazio_volta_ao_padrao(db):
    assert alterar(db, "u_marcos", "layout_contracheque", LAYOUT_OK)
    assert db.um("select valor from public.configuracoes where chave = 'layout_contracheque'") == LAYOUT_OK
    assert alterar(db, "u_marcos", "layout_contracheque", {})
    assert db.um("select valor from public.configuracoes where chave = 'layout_contracheque'") == {}


@pytest.mark.parametrize("layout, trecho", [
    ({"padroes_matricula": [r"Matricula (\d+)"]}, "(?P<matricula>"),
    ({"padroes_nome": [r"Nome: (.+)"]}, "(?P<nome>"),
    ({"padroes_competencia": [r"(?P<mes>\d{2})/\d{4}"]}, "(?P<ano>"),
    ({"padroes_competencia": [r"(?P<ano>\d{4})"]}, "(?P<mes>"),
    ({"marcadores_fim": []}, "1 a 10"),
    ({"marcadores_fim": ["x"] * 11}, "1 a 10"),
    ({"padroes_nome": "Nome"}, "1 a 10"),
    ({"outra_coisa": 1}, "desconhecido"),
    ({"min_caracteres_pagina": -1}, "0 e 2000"),
])
def test_layout_invalido_e_recusado_com_mensagem_clara(db, layout, trecho):
    with pytest.raises(psycopg.errors.RaiseException) as erro:
        alterar(db, "u_marcos", "layout_contracheque", layout)
    assert trecho in str(erro.value)


def test_categoria_so_com_permissao_de_configuracoes(db):
    with pytest.raises(psycopg.errors.InsufficientPrivilege), db.como("u_rita"):
        db.q("insert into public.categorias_solicitacao (grupo, nome, slug) values ('Outros', 'Uniforme', 'outros-uniforme') returning id")
    with db.como("u_marcos"):
        db.q("insert into public.categorias_solicitacao (grupo, nome, slug, sla_horas) values ('Outros', 'Uniforme', 'outros-uniforme', 24) returning id")
        db.q("update public.categorias_solicitacao set ativo = false where slug = 'outros-uniforme' returning id")
    with db.como("u_ana"):
        assert db.q("select 1 from public.categorias_solicitacao where slug = 'outros-uniforme'") == []


def test_categoria_com_prazo_ou_nome_invalido_e_recusada(db):
    with pytest.raises(psycopg.errors.CheckViolation), db.como("u_marcos"):
        db.q("insert into public.categorias_solicitacao (grupo, nome, slug, sla_horas) values ('Outros', 'X', 'outros-x', 24) returning id")
    with pytest.raises(psycopg.errors.CheckViolation), db.como("u_marcos"):
        db.q("insert into public.categorias_solicitacao (grupo, nome, slug, sla_horas) values ('Outros', 'Prazo', 'outros-prazo', 5000) returning id")


def test_unidade_cadastrada_e_renomeada_por_quem_gerencia_colaboradores(db):
    with db.como("u_rita"):
        uid = db.um("insert into public.unidades (nome) values ('CD Leste') returning id")
        assert db.q("update public.unidades set nome = 'CD Leste II', ativo = false where id = %s returning id", (uid,))
    with pytest.raises(psycopg.errors.InsufficientPrivilege), db.como("u_ana"):
        db.q("insert into public.unidades (nome) values ('CD Oeste') returning id")
    with pytest.raises(psycopg.errors.UniqueViolation), db.como("u_marcos"):
        db.q("insert into public.unidades (nome) values ('cd  norte') returning id")
