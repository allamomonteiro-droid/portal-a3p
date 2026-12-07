"""CPF: validação, normalização, HMAC (busca) e cifragem AES-256-GCM.

O mesmo algoritmo é implementado em TypeScript nas Edge Functions
(supabase/functions/_shared/cpf.ts). Os vetores de teste garantem paridade.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def somente_digitos(valor: object) -> str:
    if valor is None:
        return ""
    if isinstance(valor, float) and valor.is_integer():  # Excel converte CPF em número
        valor = int(valor)
    return re.sub(r"\D", "", str(valor))


def normalizar(valor: object) -> str | None:
    """Devolve o CPF com 11 dígitos (repõe zeros à esquerda perdidos no Excel) ou None."""
    dig = somente_digitos(valor)
    if not dig or len(dig) > 11:
        return None
    dig = dig.zfill(11)
    return dig if valido(dig) else None


def valido(cpf: str) -> bool:
    if not re.fullmatch(r"\d{11}", cpf) or cpf == cpf[0] * 11:
        return False
    for tamanho in (9, 10):
        soma = sum(int(cpf[i]) * (tamanho + 1 - i) for i in range(tamanho))
        digito = (soma * 10) % 11 % 10
        if digito != int(cpf[tamanho]):
            return False
    return True


def mascarar(cpf: str) -> str:
    """Formato '***.456.789-**' (padrão de mascaramento de órgãos públicos)."""
    return f"***.{cpf[3:6]}.{cpf[6:9]}-**"


def hash_cpf(cpf: str, pepper: str) -> str:
    return hmac.new(pepper.encode(), cpf.encode(), hashlib.sha256).hexdigest()


def _chave(chave_b64: str) -> bytes:
    chave = base64.b64decode(chave_b64)
    if len(chave) != 32:
        raise ValueError("CPF_ENC_KEY deve ter 32 bytes em base64")
    return chave


def cifrar(cpf: str, chave_b64: str) -> str:
    iv = os.urandom(12)
    dados = AESGCM(_chave(chave_b64)).encrypt(iv, cpf.encode(), None)  # ciphertext || tag
    return base64.b64encode(iv + dados).decode()


def decifrar(token: str, chave_b64: str) -> str:
    bruto = base64.b64decode(token)
    return AESGCM(_chave(chave_b64)).decrypt(bruto[:12], bruto[12:], None).decode()
