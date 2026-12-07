#!/usr/bin/env python3
"""Cria o PRIMEIRO administrador do portal (resolve o "ovo e a galinha": o RH
precisa entrar no portal para importar a planilha de colaboradores).

Uso (com a conexão do dono do banco, ex.: string "Direct connection" do Supabase):

  export DATABASE_URL='postgresql://postgres:...@db.<ref>.supabase.co:5432/postgres'
  export CPF_PEPPER=... CPF_ENC_KEY=...        # os MESMOS valores da Edge e do worker
  python scripts/bootstrap_admin.py cadastrar   # pede CPF/matrícula/nome e emite código
  # -> a pessoa faz "Primeiro acesso" no portal com CPF + matrícula + código
  python scripts/bootstrap_admin.py promover    # pede o CPF e torna o usuário administrador

O CPF é digitado de forma oculta (não fica no histórico do shell) e nunca é impresso.
"""
from __future__ import annotations

import getpass
import hashlib
import hmac
import os
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "worker"))

import psycopg  # noqa: E402

from a3p_worker import cpf as cpfmod  # noqa: E402

ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"  # igual a supabase/functions/_shared/seguranca.ts


def gerar_codigo() -> str:
    c = "".join(secrets.choice(ALFABETO) for _ in range(8))
    return f"{c[:4]}-{c[4:]}"


def hash_codigo(codigo: str, pepper: str) -> str:
    normal = "".join(ch for ch in codigo.upper() if ch.isalnum())
    return hmac.new(pepper.encode(), f"codigo:{normal}".encode(), hashlib.sha256).hexdigest()


def ambiente(nome: str) -> str:
    v = os.environ.get(nome)
    if not v:
        sys.exit(f"Defina a variável de ambiente {nome}.")
    return v


def ler_cpf() -> str:
    cpf = cpfmod.normalizar(getpass.getpass("CPF (não aparece na tela): "))
    if not cpf or not cpfmod.valido(cpf):
        sys.exit("CPF inválido.")
    return cpf


def cadastrar(conn: psycopg.Connection, pepper: str, chave: str) -> None:
    cpf = ler_cpf()
    matricula = input("Matrícula: ").strip()
    nome = input("Nome completo: ").strip().upper()
    if not matricula or len(nome) < 2:
        sys.exit("Matrícula e nome são obrigatórios.")
    h = cpfmod.hash_cpf(cpf, pepper)
    with conn.transaction():
        conn.execute("select set_config('app.ator', 'sistema', true)")
        linha = conn.execute(
            "select id, cpf_hash from public.colaboradores where matricula_chave = public.normalizar_matricula(%s)",
            (matricula,)).fetchone()
        if linha and linha[1] != h:
            sys.exit("Esta matrícula já existe com outro CPF. Nada foi alterado.")
        if linha:
            colab_id = linha[0]
        else:
            colab_id = conn.execute(
                """insert into public.colaboradores (matricula, nome, cpf_hash, cpf_cifrado, cpf_mascarado, situacao)
                   values (%s, %s, %s, %s, %s, 'ativo') returning id""",
                (matricula, nome, h, cpfmod.cifrar(cpf, chave), cpfmod.mascarar(cpf))).fetchone()[0]
        codigo = gerar_codigo()
        conn.execute(
            "select public.codigo_emitir(%s, %s, 'rh', 'primeiro_acesso', %s, interval '24 hours')",
            (h, colab_id, hash_codigo(codigo, pepper)))
        conn.execute("select public.registrar_auditoria('bootstrap.cadastrar_admin', 'colaboradores', %s, '{}'::jsonb)",
                     (str(colab_id),))
    print(f"\nCódigo de primeiro acesso (válido por 24 h, uso único): {codigo}")
    print("Faça o primeiro acesso no portal e depois rode:  python scripts/bootstrap_admin.py promover")


def promover(conn: psycopg.Connection, pepper: str) -> None:
    h = cpfmod.hash_cpf(ler_cpf(), pepper)
    with conn.transaction():
        conn.execute("select set_config('app.ator', 'sistema', true)")
        r = conn.execute("update public.usuarios set perfil = 'admin' where cpf_hash = %s returning id", (h,)).fetchone()
        if not r:
            sys.exit("Nenhum usuário com esse CPF. A pessoa já concluiu o primeiro acesso?")
        conn.execute("select public.registrar_auditoria('bootstrap.promover_admin', 'usuarios', %s, '{}'::jsonb)", (str(r[0]),))
    print("Usuário promovido a administrador. Ele deve sair e entrar novamente no portal.")


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in {"cadastrar", "promover"}:
        sys.exit(__doc__)
    pepper, chave = ambiente("CPF_PEPPER"), ambiente("CPF_ENC_KEY")
    with psycopg.connect(ambiente("DATABASE_URL"), autocommit=True) as conn:
        cadastrar(conn, pepper, chave) if sys.argv[1] == "cadastrar" else promover(conn, pepper)


if __name__ == "__main__":
    main()
