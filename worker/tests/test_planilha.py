from a3p_worker.ficticio import gerar_pessoas, gerar_planilha
from a3p_worker.planilha import ler_planilha


def test_le_planilha_com_cabecalho_deslocado_e_valida_linhas():
    pessoas = gerar_pessoas()
    res = ler_planilha(gerar_planilha(pessoas))
    assert res.total_linhas == len(pessoas) + 3
    assert len(res.linhas) == len(pessoas)
    mensagens = {e["matricula"]: e["mensagem"] for e in res.erros}
    assert "CPF ausente ou inválido" in mensagens["009999"]
    assert "matrícula repetida" in mensagens[pessoas[0].matricula]
    assert "situação não reconhecida" in mensagens["009998"]
    # nenhuma mensagem de erro contém CPF
    for e in res.erros:
        assert not any(ch.isdigit() for ch in e["mensagem"].replace("linha", "").split("(")[0])


def test_mapeia_situacoes_e_cpf_numerico():
    pessoas = gerar_pessoas()
    res = ler_planilha(gerar_planilha(pessoas, linhas_invalidas=False))
    por_mat = {l.matricula: l for l in res.linhas}
    assert por_mat[pessoas[-1].matricula].situacao == "desligado"
    assert por_mat[pessoas[0].matricula].situacao == "ativo"
    assert all(len(l.cpf) == 11 for l in res.linhas)
    assert por_mat[pessoas[0].matricula].matricula_chave == str(int(pessoas[0].matricula))


def test_planilha_sem_colunas_obrigatorias():
    from openpyxl import Workbook
    import io
    import pytest

    wb = Workbook()
    wb.active.append(["Nome", "Cargo"])
    buf = io.BytesIO()
    wb.save(buf)
    with pytest.raises(ValueError, match="Cabeçalho"):
        ler_planilha(buf.getvalue())
