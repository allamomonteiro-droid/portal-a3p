"""Ponto de entrada do worker.

  python -m a3p_worker.main            # contínuo: fica aguardando a fila (servidor/contêiner)
  python -m a3p_worker.main --uma-vez  # esvazia a fila, faz a limpeza e termina (GitHub Actions/cron)
"""
from __future__ import annotations

import logging
import signal
import sys
import time

import psycopg

from .config import Config
from .jobs import Contexto, limpar_canceladas, limpar_originais, preparar_conexao, processar, recuperar_travados, reivindicar
from .parser import ConfigParser
from .storage import SupabaseStorage

log = logging.getLogger("a3p.worker")
_parar = False


def _sinal(*_):
    global _parar
    _parar = True
    log.info("encerrando após a tarefa atual")


def esvaziar_fila(ctx: Contexto, cfg: Config) -> int:
    """Processa importações até a fila ficar vazia; devolve quantas processou."""
    feitas = 0
    recuperar_travados(ctx.conn, cfg.timeout_travado_min, cfg.max_tentativas)
    while not _parar:
        imp = reivindicar(ctx.conn)
        if not imp:
            break
        log.info("processando importacao %s (%s)", imp["id"], imp["tipo"])
        processar(ctx, imp)
        feitas += 1
    return feitas


def executar_uma_vez() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    cfg = Config.do_ambiente()
    signal.signal(signal.SIGTERM, _sinal)
    storage = SupabaseStorage(cfg.supabase_url, cfg.supabase_chave)
    parser = ConfigParser.de_json(cfg.parser_config_json)
    try:
        with psycopg.connect(cfg.db_url, application_name="a3p-worker", connect_timeout=20) as conn:
            preparar_conexao(conn, cfg.db_role)
            ctx = Contexto(conn, storage, cfg.cpf_pepper, cfg.cpf_enc_key, parser)
            feitas = esvaziar_fila(ctx, cfg)
            limpar_canceladas(ctx)
            limpar_originais(ctx)
    except psycopg.OperationalError as exc:
        log.error("não foi possível conectar ao banco (%s)", type(exc).__name__)
        return 1
    log.info("fila vazia; %d importação(ões) processada(s)", feitas)
    return 0


def executar() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    cfg = Config.do_ambiente()
    signal.signal(signal.SIGTERM, _sinal)
    signal.signal(signal.SIGINT, _sinal)
    storage = SupabaseStorage(cfg.supabase_url, cfg.supabase_chave)
    parser = ConfigParser.de_json(cfg.parser_config_json)
    ultima_limpeza = 0.0

    while not _parar:
        try:
            with psycopg.connect(cfg.db_url, application_name="a3p-worker") as conn:
                preparar_conexao(conn, cfg.db_role)
                ctx = Contexto(conn, storage, cfg.cpf_pepper, cfg.cpf_enc_key, parser)
                log.info("worker conectado; aguardando importações")
                while not _parar:
                    recuperar_travados(conn, cfg.timeout_travado_min, cfg.max_tentativas)
                    imp = reivindicar(conn)
                    if imp:
                        log.info("processando importacao %s (%s)", imp["id"], imp["tipo"])
                        processar(ctx, imp)
                        continue
                    if time.monotonic() - ultima_limpeza > 3600:
                        limpar_canceladas(ctx)
                        limpar_originais(ctx)
                        ultima_limpeza = time.monotonic()
                    time.sleep(cfg.intervalo_fila_s)
        except psycopg.OperationalError as exc:
            log.error("conexão com o banco perdida (%s); nova tentativa em 10s", type(exc).__name__)
            time.sleep(10)


if __name__ == "__main__":
    if "--uma-vez" in sys.argv[1:]:
        sys.exit(executar_uma_vez())
    executar()
