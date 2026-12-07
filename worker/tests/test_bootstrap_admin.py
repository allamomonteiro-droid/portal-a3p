"""Script de criação do primeiro administrador (scripts/bootstrap_admin.py)."""
import importlib.util
import os
import re
from pathlib import Path

import psycopg
import pytest

from a3p_worker import cpf as cpfmod

DSN = os.environ.get("A3P_TEST_DSN")
RAIZ = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("bootstrap_admin", RAIZ / "scripts" / "bootstrap_admin.py")
bootstrap = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bootstrap)

PEPPER = "pepper-de-teste"
CHAVE = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="  # 32 bytes, só para teste


def test_hash_do_codigo_igual_ao_da_edge():
    # Mesmo cálculo de supabase/functions/_shared/seguranca.ts: HMAC(pepper, "codigo:" + normalizado)
    assert bootstrap.hash_codigo("abcd-2345", PEPPER) == bootstrap.hash_codigo("ABCD2345", PEPPER)
    c = bootstrap.gerar_codigo()
    assert len(c) == 9 and c[4] == "-" and all(ch in bootstrap.ALFABETO for ch in c.replace("-", ""))


@pytest.mark.skipif(not DSN, reason="requer A3P_TEST_DSN (run_db_tests.sh)")
def test_cadastrar_emite_codigo_e_nao_sobrescreve_cpf(monkeypatch, capsys):
    cpf = "39053344705"
    respostas = iter(["BOOT-001", "Fulana Administradora"])
    monkeypatch.setattr(bootstrap.getpass, "getpass", lambda _p: cpf)
    monkeypatch.setattr("builtins.input", lambda _p: next(respostas))
    with psycopg.connect(DSN, autocommit=True) as conn:
        bootstrap.cadastrar(conn, PEPPER, CHAVE)
        saida = capsys.readouterr().out
        codigo = re.search(r"\b([2-9A-Z]{4}-[2-9A-Z]{4})\b", saida).group(1)
        assert cpf not in saida
        h = cpfmod.hash_cpf(cpf, PEPPER)
        cifrado, mascara = conn.execute(
            "select cpf_cifrado, cpf_mascarado from public.colaboradores where cpf_hash = %s", (h,)).fetchone()
        assert cpfmod.decifrar(cifrado, CHAVE) == cpf and mascara == "***.533.447-**"
        assert conn.execute(
            "select count(*) from public.codigos_verificacao where cpf_hash = %s and codigo_hash = %s and usado_em is null",
            (h, bootstrap.hash_codigo(codigo, PEPPER))).fetchone()[0] == 1
        # Mesma matrícula com outro CPF: recusa sem alterar nada.
        respostas2 = iter(["BOOT-001", "Outra Pessoa"])
        monkeypatch.setattr(bootstrap.getpass, "getpass", lambda _p: "52998224725")
        monkeypatch.setattr("builtins.input", lambda _p: next(respostas2))
        with pytest.raises(SystemExit, match="outro CPF"):
            bootstrap.cadastrar(conn, PEPPER, CHAVE)
        # Promover sem usuário criado ainda: mensagem clara.
        monkeypatch.setattr(bootstrap.getpass, "getpass", lambda _p: cpf)
        with pytest.raises(SystemExit, match="primeiro acesso"):
            bootstrap.promover(conn, PEPPER)
