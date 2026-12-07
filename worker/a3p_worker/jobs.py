"""Orquestração das importações: fila, planilha cadastral e PDF consolidado.

Logs contêm apenas identificadores e contagens — nunca nome, CPF ou valores.
"""
from __future__ import annotations

import hashlib
import logging
import uuid
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from . import cpf as cpfmod
from .matching import ColaboradorBase, classificar
from .parser import ConfigParser, analisar_pagina, ler_textos, segmentar, separar_pdf
from .planilha import ler_planilha
from .storage import Armazenamento

log = logging.getLogger("a3p.worker")

BUCKET_IMPORTACOES = "importacoes"
BUCKET_CONTRACHEQUES = "contracheques"


class ErroNegocio(Exception):
    """Falha esperada, com mensagem segura para exibir ao RH."""


@dataclass
class Contexto:
    conn: psycopg.Connection
    storage: Armazenamento
    cpf_pepper: str
    cpf_enc_key: str
    parser: ConfigParser


# --------------------------------------------------------------------- fila
def preparar_conexao(conn: psycopg.Connection, papel: str | None) -> None:
    # autocommit: cada bloco "with conn.transaction()" é uma transação real.
    conn.autocommit = True
    conn.row_factory = dict_row
    if papel:
        conn.execute(sql.SQL("set role {}").format(sql.Identifier(papel)))
    conn.execute("select set_config('app.ator', 'worker', false)")


def recuperar_travados(conn: psycopg.Connection, timeout_min: int, max_tentativas: int) -> int:
    """Importações 'processando' sem sinal de vida voltam para a fila (ou falham)."""
    with conn.transaction():
        cur = conn.execute(
            """update public.importacoes
                  set status = case when tentativas >= %(max)s then 'falhou'::public.status_importacao
                                    else 'na_fila'::public.status_importacao end,
                      erro = case when tentativas >= %(max)s then 'Processamento interrompido repetidamente.' else erro end,
                      etapa = 'Retomando após interrupção'
                where status = 'processando'
                  and coalesce(heartbeat_em, iniciado_em) < now() - make_interval(mins => %(min)s)
            returning id""",
            {"max": max_tentativas, "min": timeout_min},
        )
        return len(cur.fetchall())


def reivindicar(conn: psycopg.Connection) -> dict | None:
    with conn.transaction():
        return conn.execute(
            """update public.importacoes i
                  set status = 'processando', iniciado_em = now(), heartbeat_em = now(),
                      tentativas = tentativas + 1, etapa = 'Iniciando', progresso = 1, erro = null
                where i.id = (select id from public.importacoes where status = 'na_fila'
                               order by criado_em for update skip locked limit 1)
            returning i.*"""
        ).fetchone()


def progresso(conn: psycopg.Connection, imp_id, pct: int, etapa: str) -> None:
    with conn.transaction():
        conn.execute(
            "update public.importacoes set progresso = %s, etapa = %s, heartbeat_em = now() where id = %s",
            (max(1, min(99, pct)), etapa, imp_id),
        )


def falhar(conn: psycopg.Connection, imp_id, mensagem: str) -> None:
    with conn.transaction():
        conn.execute(
            "update public.importacoes set status = 'falhou', erro = %s, etapa = 'Falhou', concluido_em = now() where id = %s",
            (mensagem[:500], imp_id),
        )


def processar(ctx: Contexto, imp: dict) -> None:
    imp_id = imp["id"]
    try:
        dados = ctx.storage.baixar(BUCKET_IMPORTACOES, imp["arquivo_path"])
        if hashlib.sha256(dados).hexdigest() != imp["arquivo_sha256"]:
            raise ErroNegocio("O arquivo armazenado não corresponde ao arquivo enviado (verificação de integridade).")
        if imp["tipo"] == "cadastro":
            processar_planilha(ctx, imp, dados)
        else:
            processar_pdf(ctx, imp, dados)
    except ErroNegocio as exc:
        log.warning("importacao %s falhou: %s", imp_id, exc)
        falhar(ctx.conn, imp_id, str(exc))
    except Exception as exc:  # noqa: BLE001
        log.exception("importacao %s erro inesperado (%s)", imp_id, type(exc).__name__)
        falhar(ctx.conn, imp_id, f"Erro inesperado no processamento ({type(exc).__name__}). A equipe técnica foi registrada no log.")


# --------------------------------------------------------------------- planilha
def _unidade_id(conn: psycopg.Connection, nome: str | None, cache: dict[str, Any]) -> Any:
    if not nome:
        return None
    chave = " ".join(nome.upper().split())
    if chave not in cache:
        row = conn.execute("select id from public.unidades where nome_chave = %s", (chave,)).fetchone()
        if row is None:
            row = conn.execute("insert into public.unidades (nome) values (%s) returning id", (nome.strip(),)).fetchone()
        cache[chave] = row["id"]
    return cache[chave]


def processar_planilha(ctx: Contexto, imp: dict, dados: bytes) -> None:
    conn, imp_id = ctx.conn, imp["id"]
    progresso(conn, imp_id, 10, "Lendo planilha")
    try:
        res = ler_planilha(dados)
    except ValueError as exc:
        raise ErroNegocio(str(exc)) from exc

    progresso(conn, imp_id, 30, f"Aplicando {len(res.linhas)} linhas")
    erros = list(res.erros)
    inseridos = atualizados = 0
    unidades: dict[str, Any] = {}
    # Desligamentos primeiro: liberam o CPF para um novo vínculo ativo (recontratação).
    linhas = sorted(res.linhas, key=lambda l: (l.situacao != "desligado", l.linha))

    for n, linha in enumerate(linhas, start=1):
        cpf_hash = cpfmod.hash_cpf(linha.cpf, ctx.cpf_pepper)
        try:
            with conn.transaction():
                unidade = _unidade_id(conn, linha.unidade, unidades)
                atual = conn.execute(
                    "select id, cpf_hash from public.colaboradores where matricula_chave = %s for update",
                    (linha.matricula_chave,),
                ).fetchone()
                campos = {
                    "nome": linha.nome, "cargo": linha.cargo, "unidade_id": unidade, "situacao": linha.situacao,
                    "data_admissao": linha.data_admissao, "data_desligamento": linha.data_desligamento,
                    "imp": imp_id,
                }
                if atual:
                    if atual["cpf_hash"] != cpf_hash:
                        # Nunca reatribuir a identidade de uma matrícula: evita que um
                        # erro de planilha entregue documentos de uma pessoa a outra.
                        raise ErroNegocio("CPF diverge do cadastro existente para esta matrícula (corrija manualmente)")
                    conn.execute(
                        """update public.colaboradores
                              set nome = %(nome)s, cargo = %(cargo)s, unidade_id = coalesce(%(unidade_id)s, unidade_id),
                                  situacao = %(situacao)s, data_admissao = coalesce(%(data_admissao)s, data_admissao),
                                  data_desligamento = %(data_desligamento)s, ultima_importacao_id = %(imp)s
                            where id = %(id)s""",
                        {**campos, "id": atual["id"]},
                    )
                    atualizados += 1
                else:
                    conn.execute(
                        """insert into public.colaboradores (matricula, nome, cpf_hash, cpf_cifrado, cpf_mascarado, cargo,
                                  unidade_id, situacao, data_admissao, data_desligamento, ultima_importacao_id)
                           values (%(matricula)s, %(nome)s, %(cpf_hash)s, %(cpf_cifrado)s, %(cpf_mascarado)s, %(cargo)s,
                                   %(unidade_id)s, %(situacao)s, %(data_admissao)s, %(data_desligamento)s, %(imp)s)""",
                        {**campos, "matricula": linha.matricula, "cpf_hash": cpf_hash,
                         "cpf_cifrado": cpfmod.cifrar(linha.cpf, ctx.cpf_enc_key),
                         "cpf_mascarado": cpfmod.mascarar(linha.cpf)},
                    )
                    inseridos += 1
        except ErroNegocio as exc:
            erros.append({"linha": linha.linha, "matricula": linha.matricula, "mensagem": str(exc)})
        except psycopg.errors.UniqueViolation:
            erros.append({"linha": linha.linha, "matricula": linha.matricula,
                          "mensagem": "CPF já possui outro vínculo ativo com matrícula diferente"})
        if n % 50 == 0:
            progresso(conn, imp_id, 30 + int(65 * n / max(1, len(linhas))), f"Aplicando linhas ({n}/{len(linhas)})")

    with conn.transaction():
        ausentes = conn.execute(
            """select count(*) as n from public.colaboradores
                where situacao <> 'desligado' and (ultima_importacao_id is distinct from %s)""",
            (imp_id,),
        ).fetchone()["n"]
        erros.sort(key=lambda e: e["linha"])
        conn.execute(
            """update public.importacoes
                  set status = 'concluida', progresso = 100, concluido_em = now(),
                      etapa = %s, qtd_linhas = %s, qtd_inseridos = %s, qtd_atualizados = %s, qtd_erros = %s,
                      relatorio = %s
                where id = %s""",
            (f"Concluída: {inseridos} novos, {atualizados} atualizados, {len(erros)} com erro",
             res.total_linhas, inseridos, atualizados, len(erros),
             Jsonb({"erros": erros[:2000], "ativos_ausentes_na_planilha": ausentes}), imp_id),
        )
    log.info("cadastro %s: %s novos, %s atualizados, %s erros", imp_id, inseridos, atualizados, len(erros))


# --------------------------------------------------------------------- PDF
def layout_vigente(conn: psycopg.Connection, base: ConfigParser) -> ConfigParser:
    """Layout de leitura: o salvo no painel de configurações, sobre o do ambiente.

    Lido a cada importação, para que uma alteração no painel valha no próximo
    processamento (ou reprocessamento) sem reiniciar o worker.
    """
    row = conn.execute("select valor from public.configuracoes where chave = 'layout_contracheque'").fetchone()
    try:
        return ConfigParser.de_dict(row["valor"] if row else None, base)
    except ValueError as exc:
        raise ErroNegocio(f"O layout de leitura salvo em Configurações é inválido: {exc}. "
                          "Corrija-o (ou restaure o padrão) e reprocesse a importação.") from exc


def processar_pdf(ctx: Contexto, imp: dict, dados: bytes) -> None:
    conn, imp_id = ctx.conn, imp["id"]
    progresso(conn, imp_id, 5, "Lendo o PDF")

    ultimo = {"pct": 0}

    def ao_ler(i: int, total: int) -> None:
        pct = 5 + int(45 * i / max(1, total))
        if pct - ultimo["pct"] >= 5:
            ultimo["pct"] = pct
            progresso(conn, imp_id, pct, f"Lendo página {i} de {total}")

    try:
        textos = ler_textos(dados, ao_ler)
    except ValueError as exc:
        raise ErroNegocio(str(exc)) from exc
    if not textos:
        raise ErroNegocio("O PDF não possui páginas.")

    parser = layout_vigente(conn, ctx.parser)
    paginas = [analisar_pagina(i, t, parser) for i, t in enumerate(textos, start=1)]
    if not any(p.legivel for p in paginas):
        raise ErroNegocio("Nenhuma página com texto legível. O PDF parece ser digitalizado (imagem); "
                          "gere o arquivo diretamente do sistema de folha.")
    docs = segmentar(paginas, parser)
    progresso(conn, imp_id, 55, f"{len(docs)} documentos localizados; cruzando com o cadastro")

    with conn.transaction():
        base = {
            r["matricula_chave"]: ColaboradorBase(str(r["id"]), r["nome"], r["situacao"])
            for r in conn.execute("select id, matricula_chave, nome, situacao from public.colaboradores")
        }
        ja_publicados = {
            str(r["colaborador_id"]) for r in conn.execute(
                """select colaborador_id from public.contracheques
                    where competencia = %s and tipo_folha = %s and status = 'publicado'""",
                (imp["competencia"], imp["tipo_folha"]),
            )
        }
    resultados = classificar(docs, base, imp["competencia"], ja_publicados)

    # Idempotência: reprocessamentos recomeçam do zero.
    ctx.storage.remover_prefixo(BUCKET_CONTRACHEQUES, f"{imp_id}/")
    with conn.transaction():
        conn.execute("delete from public.documentos_processados where importacao_id = %s", (imp_id,))
        conn.execute("update public.importacoes set total_paginas = %s where id = %s", (len(textos), imp_id))

    por_ordem = {r.doc.ordem: r for r in resultados}
    total = len(resultados)
    for n, (ordem, pdf_doc) in enumerate(separar_pdf(dados, docs), start=1):
        r = por_ordem[ordem]
        doc_id = uuid.uuid4()
        caminho = f"{imp_id}/{doc_id}.pdf"
        ctx.storage.enviar(BUCKET_CONTRACHEQUES, caminho, pdf_doc, "application/pdf")
        with conn.transaction():
            conn.execute(
                """insert into public.documentos_processados
                      (id, importacao_id, ordem, pagina_inicial, pagina_final, matricula_extraida, nome_extraido,
                       competencia_extraida, colaborador_id, status, motivos, similaridade_nome, storage_path, sha256)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (doc_id, imp_id, ordem, r.doc.pagina_inicial, r.doc.pagina_final, r.doc.matricula,
                 r.doc.nome, r.doc.competencia,
                 # Sugestão de colaborador só quando a matrícula conferiu; a publicação
                 # de pendentes exige validação humana explícita.
                 r.colaborador_id, r.status, r.motivos, r.similaridade, caminho,
                 hashlib.sha256(pdf_doc).hexdigest()),
            )
        if n % 25 == 0 or n == total:
            progresso(conn, imp_id, 60 + int(38 * n / max(1, total)), f"Separando documentos ({n}/{total})")

    with conn.transaction():
        conn.execute("select public.recontar_importacao(%s)", (imp_id,))
        row = conn.execute(
            """update public.importacoes
                  set status = 'em_revisao', progresso = 100, concluido_em = now(),
                      etapa = 'Pronto para conferência'
                where id = %s returning qtd_identificados, qtd_processados, qtd_pendencias""",
            (imp_id,),
        ).fetchone()
    log.info("pdf %s: %s documentos, %s ok, %s pendentes", imp_id, row["qtd_identificados"],
             row["qtd_processados"], row["qtd_pendencias"])


# --------------------------------------------------------------------- limpeza
def limpar_canceladas(ctx: Contexto) -> int:
    """Remove arquivos de importações canceladas/falhas há mais de 1 dia."""
    with ctx.conn.transaction():
        alvos = ctx.conn.execute(
            """select id, arquivo_path from public.importacoes
                where status in ('cancelada', 'falhou') and atualizado_em < now() - interval '1 day'
                  and etapa is distinct from 'Arquivos removidos'
                limit 20"""
        ).fetchall()
    for alvo in alvos:
        ctx.storage.remover_prefixo(BUCKET_CONTRACHEQUES, f"{alvo['id']}/")
        ctx.storage.remover_prefixo(BUCKET_IMPORTACOES, alvo["arquivo_path"].split("/")[0] + "/")
        with ctx.conn.transaction():
            ctx.conn.execute("update public.importacoes set etapa = 'Arquivos removidos' where id = %s", (alvo["id"],))
    return len(alvos)


def limpar_originais(ctx: Contexto) -> int:
    """Retenção (LGPD — necessidade): apaga o ARQUIVO ORIGINAL enviado pelo RH depois do prazo.

    - PDF consolidado: `retencao_consolidado_dias` após a publicação (os contracheques
      individuais publicados continuam guardados);
    - planilha cadastral (contém CPFs em claro): `retencao_planilha_dias` após o processamento.
    Importações ainda em conferência nunca são tocadas (podem precisar de reprocessamento).
    """
    with ctx.conn.transaction():
        alvos = ctx.conn.execute(
            """with cfg as (
                 select coalesce((select valor::text::int from public.configuracoes where chave = 'retencao_consolidado_dias'), 180) as pdf,
                        coalesce((select valor::text::int from public.configuracoes where chave = 'retencao_planilha_dias'), 7) as planilha)
               select i.id, i.arquivo_path from public.importacoes i, cfg
                where i.etapa is distinct from 'Arquivo original removido'
                  and ((i.tipo = 'contracheques' and i.status = 'publicada'
                        and i.publicado_em < now() - make_interval(days => cfg.pdf))
                    or (i.tipo = 'cadastro' and i.status = 'concluida'
                        and i.concluido_em < now() - make_interval(days => cfg.planilha)))
                limit 50"""
        ).fetchall()
    for alvo in alvos:
        ctx.storage.remover_prefixo(BUCKET_IMPORTACOES, alvo["arquivo_path"].split("/")[0] + "/")
        with ctx.conn.transaction():
            ctx.conn.execute("update public.importacoes set etapa = 'Arquivo original removido' where id = %s", (alvo["id"],))
    if alvos:
        log.info("retenção: %s arquivo(s) original(is) removido(s)", len(alvos))
    return len(alvos)
