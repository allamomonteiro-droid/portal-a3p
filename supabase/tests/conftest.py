"""Infraestrutura dos testes do banco.

Cada teste roda dentro de uma transação desfeita ao final (rollback), sobre uma
massa de dados FICTÍCIA criada uma única vez por sessão.
"""
from __future__ import annotations

import contextlib
import hashlib
import json
import os
import uuid

import psycopg
import pytest

DSN = os.environ.get("A3P_TEST_DSN")


def h(texto: str) -> str:
    """Hash fictício estável (os testes não dependem do pepper real)."""
    return hashlib.sha256(texto.encode()).hexdigest()


IDS = {nome: str(uuid.uuid5(uuid.NAMESPACE_URL, f"a3p-teste/{nome}")) for nome in [
    "u_ana", "u_bruno", "u_rita", "u_marcos", "u_paula", "u_inativo", "u_semvinculo",
    "c_ana", "c_bruno", "c_rita", "c_marcos", "c_paula_antigo", "c_paula_novo", "c_inativo",
    "c_deslig_recente", "c_deslig_antigo", "c_sem_usuario",
    "un_norte", "un_sul", "imp", "doc_ana", "doc_bruno", "doc_pend", "doc_paula_antigo",
    "cc_ana", "cc_bruno", "cc_paula_antigo",
]}


@pytest.fixture(scope="session")
def conn_base():
    if not DSN:
        pytest.skip("A3P_TEST_DSN não definido: use supabase/tests/run_db_tests.sh")
    with psycopg.connect(DSN, autocommit=True) as c:
        _criar_massa(c)
        yield DSN


def _criar_massa(c: psycopg.Connection) -> None:
    i = IDS
    ex = c.execute
    ex("insert into public.unidades (id, codigo, nome) values (%s,'CDN','CD Norte'), (%s,'CDS','CD Sul')",
       (i["un_norte"], i["un_sul"]))
    colabs = [
        ("c_ana", "1001", "ANA SOUZA LIMA", "cpf-ana", "un_norte", "ativo", None),
        ("c_bruno", "1002", "BRUNO COSTA", "cpf-bruno", "un_sul", "ativo", None),
        ("c_rita", "2001", "RITA ALMEIDA", "cpf-rita", "un_norte", "ativo", None),
        ("c_marcos", "3001", "MARCOS PEREIRA", "cpf-marcos", "un_norte", "ativo", None),
        ("c_paula_antigo", "0500", "PAULA DIAS", "cpf-paula", "un_sul", "desligado", "2023-01-31"),
        ("c_paula_novo", "1500", "PAULA DIAS", "cpf-paula", "un_norte", "ativo", None),
        ("c_inativo", "1700", "IVO INATIVO", "cpf-ivo", "un_sul", "ativo", None),
        ("c_deslig_recente", "1800", "DORA RECENTE", "cpf-dora", "un_sul", "desligado", "today-10"),
        ("c_deslig_antigo", "1900", "DIEGO ANTIGO", "cpf-diego", "un_sul", "desligado", "2020-01-31"),
        ("c_sem_usuario", "1950", "SERGIO SEM USUARIO", "cpf-sergio", "un_sul", "ativo", None),
    ]
    for chave, mat, nome, cpf, un, sit, deslig in colabs:
        if deslig == "today-10":
            deslig_sql = "current_date - 10"
        elif deslig:
            deslig_sql = f"date '{deslig}'"
        else:
            deslig_sql = "null"
        ex(f"""insert into public.colaboradores (id, matricula, nome, cpf_hash, cpf_cifrado, cpf_mascarado,
                   unidade_id, situacao, data_desligamento, cargo)
               values (%s, %s, %s, %s, 'cifrado-ficticio', '***.123.456-**', %s, %s, {deslig_sql}, 'Ajudante')""",
           (i[chave], mat, nome, h(cpf), i[un], sit))

    usuarios = [
        ("u_ana", "cpf-ana", "colaborador", True),
        ("u_bruno", "cpf-bruno", "colaborador", True),
        ("u_rita", "cpf-rita", "rh", True),
        ("u_marcos", "cpf-marcos", "admin", True),
        ("u_paula", "cpf-paula", "colaborador", True),
        ("u_inativo", "cpf-ivo", "colaborador", False),
    ]
    for chave, cpf, perfil, ativo in usuarios:
        ex("insert into auth.users (id, email) values (%s, %s)", (i[chave], f"{chave}@teste.invalid"))
        ex("insert into public.usuarios (id, cpf_hash, perfil, ativo) values (%s, %s, %s, %s)",
           (i[chave], h(cpf), perfil, ativo))
    ex("insert into auth.users (id, email) values (%s, 'sem@teste.invalid')", (i["u_semvinculo"],))

    ex("""insert into public.importacoes (id, tipo, competencia, tipo_folha, arquivo_nome, arquivo_path,
               arquivo_sha256, arquivo_bytes, status, criado_por)
          values (%s, 'contracheques', '2026-10-01', 'mensal', 'folha.pdf', %s, %s, 1000, 'em_revisao', %s)""",
       (i["imp"], f"{i['imp']}/folha.pdf", h("arquivo-1"), i["u_rita"]))
    docs = [
        ("doc_ana", 1, "c_ana", "publicado"),
        ("doc_bruno", 2, "c_bruno", "publicado"),
        ("doc_paula_antigo", 3, "c_paula_antigo", "publicado"),
    ]
    for chave, ordem, colab, status in docs:
        ex("""insert into public.documentos_processados (id, importacao_id, ordem, pagina_inicial, pagina_final,
                   colaborador_id, status, storage_path) values (%s, %s, %s, %s, %s, %s, %s, %s)""",
           (i[chave], i["imp"], ordem, ordem, ordem, i[colab], status, f"{i['imp']}/{i[chave]}.pdf"))
    ex("""insert into public.documentos_processados (id, importacao_id, ordem, pagina_inicial, pagina_final,
               status, motivos, storage_path, matricula_extraida)
          values (%s, %s, 4, 4, 4, 'pendente', '{matricula_nao_encontrada}', %s, '9999')""",
       (i["doc_pend"], i["imp"], f"{i['imp']}/pend.pdf"))
    for cc, colab, doc in [("cc_ana", "c_ana", "doc_ana"), ("cc_bruno", "c_bruno", "doc_bruno"),
                           ("cc_paula_antigo", "c_paula_antigo", "doc_paula_antigo")]:
        ex("""insert into public.contracheques (id, colaborador_id, competencia, tipo_folha, documento_id,
                   importacao_id, storage_path) values (%s, %s, '2026-10-01', 'mensal', %s, %s, %s)""",
           (i[cc], i[colab], i[doc], i["imp"], f"{i['imp']}/{i[doc]}.pdf"))


@pytest.fixture()
def db(conn_base):
    """Conexão em transação; tudo é desfeito ao final do teste."""
    with psycopg.connect(conn_base) as c:
        c.autocommit = False
        try:
            yield Banco(c)
        finally:
            c.rollback()


class Banco:
    def __init__(self, conn: psycopg.Connection):
        self.conn = conn

    @contextlib.contextmanager
    def como(self, usuario: str | None, papel: str = "authenticated"):
        """Executa como um papel do Supabase com o JWT de um usuário fictício.

        Usa SAVEPOINT para que um erro esperado não aborte a transação do teste.
        """
        self.conn.execute("savepoint como")
        claims = json.dumps({"sub": IDS[usuario], "role": papel}) if usuario else ""
        self.conn.execute("select set_config('request.jwt.claims', %s, true)", (claims,))
        self.conn.execute(f"set local role {papel}")
        try:
            yield self
            self.conn.execute("reset role")
            self.conn.execute("release savepoint como")
        except Exception:
            self.conn.execute("rollback to savepoint como")
            self.conn.execute("reset role")
            raise

    def q(self, sql: str, params=None):
        return self.conn.execute(sql, params).fetchall()

    def um(self, sql: str, params=None):
        row = self.conn.execute(sql, params).fetchone()
        return None if row is None else (row[0] if len(row) == 1 else row)
