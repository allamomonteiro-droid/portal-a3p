"""Regras críticas de AUTORIZAÇÃO e DISTRIBUIÇÃO DE DOCUMENTOS (RLS)."""
import psycopg
import pytest

from conftest import IDS, h

ERRO_PERMISSAO = psycopg.errors.InsufficientPrivilege


def ids(rows):
    return {str(r[0]) for r in rows}


# ---------------------------------------------------------------- colaborador
def test_colaborador_ve_somente_o_proprio_cadastro(db):
    with db.como("u_ana"):
        assert ids(db.q("select id from public.colaboradores")) == {IDS["c_ana"]}


def test_colaborador_nao_le_cpf_hash_nem_cifrado(db):
    for coluna in ("cpf_hash", "cpf_cifrado"):
        with pytest.raises(ERRO_PERMISSAO):
            with db.como("u_ana"):
                db.q(f"select {coluna} from public.colaboradores")


def test_colaborador_ve_apenas_proprios_contracheques(db):
    with db.como("u_ana"):
        assert ids(db.q("select id from public.contracheques")) == {IDS["cc_ana"]}
    with db.como("u_bruno"):
        assert ids(db.q("select id from public.contracheques")) == {IDS["cc_bruno"]}


def test_colaborador_nao_acessa_contracheque_de_terceiro_mesmo_pelo_id(db):
    with db.como("u_ana"):
        assert db.q("select id from public.contracheques where id = %s", (IDS["cc_bruno"],)) == []


def test_pessoa_com_dois_vinculos_ve_documentos_de_ambos(db):
    with db.como("u_paula"):
        assert ids(db.q("select id from public.colaboradores")) == {IDS["c_paula_antigo"], IDS["c_paula_novo"]}
        assert ids(db.q("select id from public.contracheques")) == {IDS["cc_paula_antigo"]}
        assert str(db.um("select public.meu_colaborador_principal()")) == IDS["c_paula_novo"]


def test_contracheque_substituido_nao_aparece_para_colaborador(db):
    db.conn.execute("update public.contracheques set status = 'substituido' where id = %s", (IDS["cc_ana"],))
    with db.como("u_ana"):
        assert db.q("select id from public.contracheques") == []


def test_usuario_desativado_nao_ve_nada_mesmo_com_token_valido(db):
    with db.como("u_inativo"):
        assert db.q("select id from public.colaboradores") == []
        assert db.q("select id from public.contracheques") == []
        assert db.um("select public.tem_permissao('painel_rh')") is False


def test_desativacao_de_rh_revoga_permissoes_imediatamente(db):
    db.conn.execute("update public.usuarios set ativo = false where id = %s", (IDS["u_rita"],))
    with db.como("u_rita"):
        assert db.q("select id from public.contracheques") == []
        assert db.q("select id from public.importacoes") == []


def test_usuario_autenticado_sem_cadastro_nao_ve_nada(db):
    with db.como("u_semvinculo"):
        assert db.q("select id from public.colaboradores") == []
        assert db.q("select id from public.solicitacoes") == []


def test_colaborador_nao_escreve_em_contracheques(db):
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("update public.contracheques set colaborador_id = %s returning id", (IDS["c_ana"],))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("""insert into public.contracheques (colaborador_id, competencia, documento_id, importacao_id, storage_path)
                    values (%s, '2026-09-01', %s, %s, 'x') returning id""",
                 (IDS["c_ana"], IDS["doc_pend"], IDS["imp"]))


def test_colaborador_nao_le_importacoes_documentos_nem_auditoria(db):
    with db.como("u_ana"):
        assert db.q("select id from public.importacoes") == []
        assert db.q("select id from public.documentos_processados") == []
        assert db.q("select id from public.auditoria") == []


def test_tabelas_internas_inacessiveis_a_clientes(db):
    for tabela in ("codigos_verificacao", "tentativas_login", "protocolos_contador", "notificacao_envios"):
        with pytest.raises(ERRO_PERMISSAO):
            with db.como("u_marcos"):
                db.q(f"select * from public.{tabela}")


def test_anonimo_nao_le_nada(db):
    for tabela in ("colaboradores", "contracheques", "usuarios", "solicitacoes", "categorias_solicitacao"):
        with pytest.raises(ERRO_PERMISSAO):
            with db.como(None, papel="anon"):
                db.q(f"select 1 from public.{tabela}")


def test_anonimo_nao_executa_rpcs(db):
    with pytest.raises(ERRO_PERMISSAO):
        with db.como(None, papel="anon"):
            db.q("select public.acesso_localizar(%s)", (h("cpf-ana"),))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_marcos"):
            db.q("select public.acesso_localizar(%s)", (h("cpf-ana"),))


# ---------------------------------------------------------------- RH / admin
def test_rh_ve_todos_colaboradores_e_contracheques(db):
    with db.como("u_rita"):
        assert db.um("select count(*) from public.colaboradores") == 10
        assert db.um("select count(*) from public.contracheques") == 3


def test_rh_le_importacoes_mas_nao_auditoria(db):
    with db.como("u_rita"):
        assert db.um("select count(*) from public.importacoes") == 1
        assert db.q("select id from public.auditoria") == []
    with db.como("u_marcos"):
        db.q("select id from public.auditoria")


def test_rh_altera_somente_colunas_permitidas_do_colaborador(db):
    with db.como("u_rita"):
        db.q("update public.colaboradores set cargo = 'Conferente' where id = %s returning id", (IDS["c_ana"],))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_rita"):
            db.q("update public.colaboradores set matricula = '9' where id = %s returning id", (IDS["c_ana"],))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_rita"):
            db.q("update public.colaboradores set cpf_hash = 'x' where id = %s returning id", (IDS["c_ana"],))


def test_colaborador_nao_altera_cadastro(db):
    with db.como("u_ana"):
        rows = db.q("update public.colaboradores set cargo = 'Gerente' where id = %s returning id", (IDS["c_ana"],))
    assert rows == []


def test_exclusao_de_colaborador_bloqueada_ate_para_dono_do_banco(db):
    with pytest.raises(ERRO_PERMISSAO):
        db.conn.execute("savepoint s")
        try:
            db.conn.execute("delete from public.colaboradores where id = %s", (IDS["c_deslig_antigo"],))
        finally:
            db.conn.execute("rollback to savepoint s")


def test_insercao_de_importacao_exige_permissao_e_autoria(db):
    sql = """insert into public.importacoes (tipo, competencia, tipo_folha, arquivo_nome, arquivo_path,
                    arquivo_sha256, arquivo_bytes, criado_por)
             values ('contracheques', '2026-11-01', 'mensal', 'nov.pdf', %s, %s, 10, %s) returning id"""
    caminho = "11111111-1111-1111-1111-111111111111/nov.pdf"
    with db.como("u_rita"):
        db.q(sql, (caminho, h("nov"), IDS["u_rita"]))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_rita"):  # autoria falsificada
            db.q(sql, (caminho, h("nov2"), IDS["u_marcos"]))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q(sql, (caminho, h("nov3"), IDS["u_ana"]))


def test_importacao_duplicada_do_mesmo_arquivo_e_bloqueada(db):
    sql = """insert into public.importacoes (tipo, competencia, tipo_folha, arquivo_nome, arquivo_path,
                    arquivo_sha256, arquivo_bytes, criado_por)
             values ('contracheques', '2026-10-01', 'mensal', 'copia.pdf', %s, %s, 10, %s) returning id"""
    with pytest.raises(psycopg.errors.UniqueViolation):
        with db.como("u_rita"):
            db.q(sql, ("22222222-2222-2222-2222-222222222222/copia.pdf", h("arquivo-1"), IDS["u_rita"]))


def test_admin_altera_perfil_mas_nao_o_proprio_e_rh_nao_altera(db):
    with db.como("u_marcos"):
        db.q("select public.admin_definir_perfil(%s, 'rh')", (IDS["u_bruno"],))
    assert db.um("select perfil from public.usuarios where id = %s", (IDS["u_bruno"],)) == "rh"
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_marcos"):
            db.q("select public.admin_definir_perfil(%s, 'colaborador')", (IDS["u_marcos"],))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_rita"):
            db.q("select public.admin_definir_perfil(%s, 'admin')", (IDS["u_rita"],))


def test_notificacao_colaborador_marca_lida_mas_nao_altera_conteudo(db):
    nid = db.um("select public.notificar(%s, 'solicitacao_recebida', 't', 'm', '/x', null)", (IDS["c_ana"],))
    with db.como("u_ana"):
        assert db.q("update public.notificacoes set lida_em = now() where id = %s returning id", (nid,))
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("update public.notificacoes set titulo = 'x' where id = %s returning id", (nid,))
    with db.como("u_bruno"):
        assert db.q("select id from public.notificacoes where id = %s", (nid,)) == []


def test_dashboard_somente_para_rh(db):
    with db.como("u_rita"):
        dados = db.um("select public.dashboard_rh()")
        assert dados["contracheques_publicados"] == 3
        assert dados["ultima_competencia"]["publicados"] == 3
    with pytest.raises(ERRO_PERMISSAO):
        with db.como("u_ana"):
            db.q("select public.dashboard_rh()")


# ---------------------------------------------------------------- storage
def _obj(db, usuario, bucket, nome):
    with db.como(usuario):
        db.conn.execute("insert into storage.objects (bucket_id, name) values (%s, %s)", (bucket, nome))


def test_storage_contracheques_sem_acesso_direto_de_clientes(db):
    db.conn.execute("insert into storage.objects (bucket_id, name) values ('contracheques', %s)",
                    (f"{IDS['imp']}/{IDS['doc_ana']}.pdf",))
    for usuario in ("u_ana", "u_rita", "u_marcos"):
        with db.como(usuario):
            assert db.q("select id from storage.objects where bucket_id = 'contracheques'") == []
        with pytest.raises(ERRO_PERMISSAO):
            _obj(db, usuario, "contracheques", "x/y.pdf")


def test_storage_importacoes_somente_rh(db):
    _obj(db, "u_rita", "importacoes", "33333333-3333-3333-3333-333333333333/folha.pdf")
    with pytest.raises(ERRO_PERMISSAO):
        _obj(db, "u_ana", "importacoes", "44444444-4444-4444-4444-444444444444/folha.pdf")
    with db.como("u_ana"):
        assert db.q("select id from storage.objects where bucket_id = 'importacoes'") == []


def test_storage_anexos_somente_na_propria_solicitacao(db):
    with db.como("u_ana"):
        sol_ana = db.q("select id from public.abrir_solicitacao(%s, 'Desconto VT', 'Descontaram duas vezes o VT', '2026-10-01')",
                       (db.um("select id from public.categorias_solicitacao where slug = 'folha-desconto'"),))[0][0]
    _obj(db, "u_ana", "anexos", f"{sol_ana}/c/arquivo.pdf")
    with pytest.raises(ERRO_PERMISSAO):
        _obj(db, "u_bruno", "anexos", f"{sol_ana}/c/intruso.pdf")
    with pytest.raises(ERRO_PERMISSAO):
        _obj(db, "u_ana", "anexos", f"{sol_ana}/interno/x.pdf")
    with pytest.raises(ERRO_PERMISSAO):
        _obj(db, "u_ana", "anexos", "nao-e-uuid/c/x.pdf")
    _obj(db, "u_rita", "anexos", f"{sol_ana}/interno/nota.pdf")


# ---------------------------------------------------------------- listagem RH
def test_listar_colaboradores_filtra_acesso_e_exige_permissao(db):
    with db.como("u_rita"):
        todos = db.q("select id, acesso, total from public.listar_colaboradores()")
        assert len(todos) == todos[0][2]
        sem = db.q("select id from public.listar_colaboradores(p_acesso => 'sem_acesso')")
        assert str(IDS["c_sem_usuario"]) in ids(sem)
        com = db.q("select id from public.listar_colaboradores(p_acesso => 'com_acesso')")
        assert str(IDS["c_ana"]) in ids(com) and str(IDS["c_sem_usuario"]) not in ids(com)
        pagina = db.q("select id from public.listar_colaboradores(p_limite => 2, p_deslocamento => 0)")
        assert len(pagina) == 2
    with db.como("u_ana"):
        assert db.q("select id from public.listar_colaboradores()") == []
