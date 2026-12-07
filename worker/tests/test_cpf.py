import pytest

from a3p_worker import cpf

CHAVE = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="
# Vetor compartilhado com supabase/functions/_shared/cpf.test.ts (paridade Python x TypeScript)
VETOR_HMAC = ("52998224725", "pepper-de-teste", "52c9d5293ca5aaa3322752dc140a1e022176e80436c86bc5b626677415236726")


@pytest.mark.parametrize("valor,esperado", [
    ("529.982.247-25", "52998224725"),
    (52998224725, "52998224725"),
    ("1234567891", None),           # 10 dígitos: completa com zero e ainda é inválido
    ("111.111.111-11", None),
    ("529.982.247-24", None),
    ("", None), (None, None), ("123456789012", None),
])
def test_normalizacao(valor, esperado):
    assert cpf.normalizar(valor) == esperado


def test_zero_a_esquerda_perdido_no_excel():
    assert cpf.normalizar(int("01234567890")) == "01234567890"
    assert cpf.normalizar(1234567890.0) == "01234567890"


def test_hmac_estavel():
    numero, pepper, esperado = VETOR_HMAC
    assert cpf.hash_cpf(numero, pepper) == esperado
    assert cpf.hash_cpf(numero, "outro") != esperado


def test_cifra_ida_e_volta_com_iv_aleatorio():
    a, b = cpf.cifrar("52998224725", CHAVE), cpf.cifrar("52998224725", CHAVE)
    assert a != b
    assert cpf.decifrar(a, CHAVE) == "52998224725"


def test_mascara():
    assert cpf.mascarar("52998224725") == "***.982.247-**"
