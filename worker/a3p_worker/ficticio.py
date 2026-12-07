"""Gerador de DADOS FICTÍCIOS para desenvolvimento e testes.

Produz uma planilha cadastral e um PDF consolidado de folha com casos de borda
(nome truncado, matrícula inexistente, página digitalizada, duplicidade,
contracheque de duas páginas, duas pessoas na mesma página etc.).
Nenhum dado real é utilizado; os CPFs são gerados aleatoriamente com dígitos
verificadores válidos a partir de uma semente fixa.
"""
from __future__ import annotations

import io
import random
from dataclasses import dataclass
from datetime import date

NOMES = ["ANA", "BRUNO", "CARLA", "DANIEL", "EDUARDA", "FABIO", "GABRIELA", "HUGO", "ISABELA", "JOAO",
         "KARINA", "LUCAS", "MARIANA", "NATAN", "OLIVIA", "PEDRO", "QUEILA", "RAFAEL", "SABRINA", "TIAGO"]
SOBRENOMES = ["SILVA", "SOUZA", "OLIVEIRA", "SANTOS", "LIMA", "PEREIRA", "COSTA", "ALMEIDA", "RIBEIRO",
              "CARVALHO", "GOMES", "MARTINS", "ROCHA", "BARBOSA", "MOREIRA"]
CARGOS = ["Ajudante de Entrega", "Motorista", "Conferente", "Operador de Empilhadeira", "Vendedor", "Analista"]
UNIDADES = ["CD Norte", "CD Sul", "Matriz"]


def gerar_cpf(rng: random.Random) -> str:
    base = [rng.randint(0, 9) for _ in range(9)]
    while len(set(base)) == 1:
        base = [rng.randint(0, 9) for _ in range(9)]
    for tamanho in (9, 10):
        soma = sum(d * (tamanho + 1 - i) for i, d in enumerate(base))
        base.append((soma * 10) % 11 % 10)
    return "".join(map(str, base))


@dataclass
class PessoaFicticia:
    matricula: str
    nome: str
    cpf: str
    cargo: str
    unidade: str
    situacao: str = "Ativo"


def gerar_pessoas(qtd: int = 12, semente: int = 42) -> list[PessoaFicticia]:
    rng = random.Random(semente)
    pessoas = []
    for i in range(qtd):
        nome = f"{rng.choice(NOMES)} {rng.choice(SOBRENOMES)} {rng.choice(SOBRENOMES)}"
        pessoas.append(PessoaFicticia(
            matricula=f"{1001 + i:06d}", nome=nome, cpf=gerar_cpf(rng),
            cargo=rng.choice(CARGOS), unidade=rng.choice(UNIDADES)))
    # nome longo para testar truncamento no PDF
    if len(pessoas) > 3:
        pessoas[3].nome = "MARIA APARECIDA DOS SANTOS FERREIRA DE ALBUQUERQUE"
    pessoas[-1].situacao = "Desligado"
    return pessoas


def gerar_planilha(pessoas: list[PessoaFicticia], linhas_invalidas: bool = True) -> bytes:
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Colaboradores"
    ws.append(["Relatório de colaboradores — DADOS FICTÍCIOS"])
    ws.append([])
    ws.append(["Matrícula", "Nome Completo", "CPF", "Cargo", "Unidade", "Situação Cadastral", "Data de Admissão"])
    for p in pessoas:
        # CPF como número (como o Excel costuma gravar), perdendo zeros à esquerda
        ws.append([p.matricula, p.nome, int(p.cpf), p.cargo, p.unidade, p.situacao, date(2022, 3, 1)])
    if linhas_invalidas:
        ws.append(["009999", "CPF INVALIDO DA SILVA", "123.456.789-00", "Ajudante", "CD Norte", "Ativo", None])
        ws.append([pessoas[0].matricula, "MATRICULA REPETIDA", gerar_cpf(random.Random(7)), "Ajudante", "CD Sul", "Ativo", None])
        ws.append(["009998", "SITUACAO ESTRANHA", gerar_cpf(random.Random(8)), "Ajudante", "CD Sul", "Viajando", None])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _cabecalho(c, y, competencia: date, matricula: str | None, nome: str | None):
    c.setFont("Helvetica-Bold", 12)
    c.drawString(40, y, "DEMONSTRATIVO DE PAGAMENTO DE SALÁRIO — DADOS FICTÍCIOS")
    c.setFont("Helvetica", 10)
    c.drawString(40, y - 18, f"Competência: {competencia.month:02d}/{competencia.year}")
    linha = ""
    if matricula:
        linha += f"Matrícula: {matricula}"
    if nome:
        linha += f"    Nome: {nome}"
    c.drawString(40, y - 34, linha + "    Cargo: Ajudante")


def _itens(c, y, rng: random.Random, n: int = 6) -> float:
    c.setFont("Helvetica", 9)
    c.drawString(40, y, "Cód.  Descrição                         Ref.      Vencimentos     Descontos")
    for i in range(n):
        y -= 14
        c.drawString(40, y, f"{100 + i:<5} Rubrica fictícia {i + 1:<17} 30,00     {rng.randint(100, 3000)},00")
    return y


def _rodape(c, y, rng: random.Random):
    c.setFont("Helvetica-Bold", 10)
    c.drawString(40, y, f"Líquido a Receber: {rng.randint(1000, 5000)},{rng.randint(10, 99)}")


def gerar_pdf_consolidado(pessoas: list[PessoaFicticia], competencia: date, semente: int = 1) -> tuple[bytes, dict]:
    """Retorna (pdf, gabarito). O gabarito descreve o resultado esperado por página."""
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    rng = random.Random(semente)
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    _, altura = A4
    topo = altura - 60
    gabarito: dict[str, object] = {"paginas": 0, "casos": []}

    def pagina_simples(matricula, nome, comp=competencia, rodape=True, caso="ok"):
        _cabecalho(c, topo, comp, matricula, nome)
        y = _itens(c, topo - 70, rng)
        if rodape:
            _rodape(c, y - 30, rng)
        c.showPage()
        gabarito["casos"].append(caso)

    normais = pessoas[:3]
    for p in normais:
        pagina_simples(p.matricula, p.nome)
    # nome truncado em 30 caracteres (comum em sistemas de folha)
    pagina_simples(pessoas[3].matricula, pessoas[3].nome[:30], caso="truncado")
    # contracheque de duas páginas (2ª sem cabeçalho)
    _cabecalho(c, topo, competencia, pessoas[4].matricula, pessoas[4].nome)
    _itens(c, topo - 70, rng, n=30)
    c.showPage()
    c.setFont("Helvetica", 9)
    c.drawString(40, topo, "Continuação — rubricas adicionais do demonstrativo de pagamento")
    y = _itens(c, topo - 20, rng, n=4)
    _rodape(c, y - 30, rng)
    c.showPage()
    gabarito["casos"].append("duas_paginas")
    # matrícula inexistente
    pagina_simples("777777", "FULANO INEXISTENTE", caso="matricula_nao_encontrada")
    # nome divergente da base
    pagina_simples(pessoas[5].matricula, "OUTRA PESSOA QUALQUER", caso="divergencia_nome")
    # página digitalizada (sem texto)
    c.rect(40, 300, 500, 400)
    c.showPage()
    gabarito["casos"].append("falha_leitura")
    # duplicidade
    pagina_simples(pessoas[6].matricula, pessoas[6].nome, caso="duplicidade")
    pagina_simples(pessoas[6].matricula, pessoas[6].nome, caso="duplicidade")
    # competência divergente
    outra = date(competencia.year - 1, competencia.month, 1)
    pagina_simples(pessoas[7].matricula, pessoas[7].nome, comp=outra, caso="divergencia_competencia")
    # duas pessoas na mesma página
    _cabecalho(c, topo, competencia, pessoas[8].matricula, pessoas[8].nome)
    _rodape(c, topo - 60, rng)
    _cabecalho(c, topo - 380, competencia, pessoas[9].matricula, pessoas[9].nome)
    _rodape(c, topo - 440, rng)
    c.showPage()
    gabarito["casos"].append("multiplos_colaboradores")
    # sem fechamento (líquido)
    pagina_simples(pessoas[10].matricula, pessoas[10].nome, rodape=False, caso="pagina_incompleta")

    c.save()
    gabarito["paginas"] = c.getPageNumber() - 1
    return buf.getvalue(), gabarito
