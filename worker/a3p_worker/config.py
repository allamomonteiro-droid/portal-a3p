"""Configuração do worker por variáveis de ambiente (nunca no código)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass


def _obrigatoria(nome: str) -> str:
    valor = os.environ.get(nome)
    if not valor:
        raise RuntimeError(f"Variável de ambiente obrigatória ausente: {nome}")
    return valor


def _chave_secreta() -> str:
    # Novas chaves do Supabase (sb_secret_...) ou chave legada service_role.
    chave = os.environ.get("SUPABASE_SECRET_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not chave:
        raise RuntimeError("Defina SUPABASE_SECRET_KEY (ou SUPABASE_SERVICE_ROLE_KEY).")
    return chave


@dataclass(frozen=True)
class Config:
    db_url: str
    db_role: str | None
    supabase_url: str
    supabase_chave: str
    cpf_pepper: str
    cpf_enc_key: str
    parser_config_json: str | None
    intervalo_fila_s: float
    timeout_travado_min: int
    max_tentativas: int

    @classmethod
    def do_ambiente(cls) -> "Config":
        parser_json = os.environ.get("PARSER_CONFIG_JSON")
        if parser_json:
            json.loads(parser_json)  # falha cedo se inválido
        return cls(
            db_url=_obrigatoria("WORKER_DATABASE_URL"),
            db_role=os.environ.get("WORKER_DB_ROLE") or None,
            supabase_url=_obrigatoria("SUPABASE_URL").rstrip("/"),
            supabase_chave=_chave_secreta(),
            cpf_pepper=_obrigatoria("CPF_PEPPER"),
            cpf_enc_key=_obrigatoria("CPF_ENC_KEY"),
            parser_config_json=parser_json,
            intervalo_fila_s=float(os.environ.get("WORKER_INTERVALO_S", "3")),
            timeout_travado_min=int(os.environ.get("WORKER_TIMEOUT_TRAVADO_MIN", "15")),
            max_tentativas=int(os.environ.get("WORKER_MAX_TENTATIVAS", "3")),
        )
