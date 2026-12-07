#!/usr/bin/env python3
"""Gera arquivos FICTÍCIOS para homologação (nenhum dado real):
  - colaboradores-ficticios.xlsx  (planilha cadastral, com 3 linhas inválidas de propósito)
  - contracheques-ficticios.pdf   (PDF consolidado com casos de teste: ok, nome truncado,
                                   2 páginas, matrícula inexistente, divergência, duplicidade...)
  - gabarito.json                 (o que o processamento deve concluir para cada página)

Uso: python scripts/gerar_ficticios.py [pasta_saida] [AAAA-MM]
"""
import json
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "worker"))
from a3p_worker import ficticio  # noqa: E402

saida = Path(sys.argv[1] if len(sys.argv) > 1 else "amostras")
ano, mes = map(int, (sys.argv[2] if len(sys.argv) > 2 else "2026-11").split("-"))
saida.mkdir(parents=True, exist_ok=True)
pessoas = ficticio.gerar_pessoas()
(saida / "colaboradores-ficticios.xlsx").write_bytes(ficticio.gerar_planilha(pessoas))
pdf, gabarito = ficticio.gerar_pdf_consolidado(pessoas, date(ano, mes, 1))
(saida / "contracheques-ficticios.pdf").write_bytes(pdf)
(saida / "gabarito.json").write_text(json.dumps(gabarito, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
print(f"Arquivos fictícios gerados em {saida.resolve()}")
