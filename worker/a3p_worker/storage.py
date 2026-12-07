"""Acesso ao Supabase Storage (API REST) com a chave secreta do servidor."""
from __future__ import annotations

from typing import Protocol
from urllib.parse import quote

import httpx


class Armazenamento(Protocol):
    def baixar(self, bucket: str, caminho: str) -> bytes: ...
    def enviar(self, bucket: str, caminho: str, dados: bytes, tipo: str) -> None: ...
    def remover_prefixo(self, bucket: str, prefixo: str) -> int: ...


class SupabaseStorage:
    def __init__(self, url: str, chave: str, timeout: float = 120.0):
        self._base = f"{url}/storage/v1"
        self._http = httpx.Client(
            timeout=timeout,
            headers={"apikey": chave, "Authorization": f"Bearer {chave}"},
        )

    @staticmethod
    def _p(caminho: str) -> str:
        return quote(caminho, safe="/")

    def baixar(self, bucket: str, caminho: str) -> bytes:
        r = self._http.get(f"{self._base}/object/{bucket}/{self._p(caminho)}")
        r.raise_for_status()
        return r.content

    def enviar(self, bucket: str, caminho: str, dados: bytes, tipo: str) -> None:
        r = self._http.post(
            f"{self._base}/object/{bucket}/{self._p(caminho)}",
            content=dados,
            headers={"Content-Type": tipo, "x-upsert": "true", "Cache-Control": "no-store"},
        )
        r.raise_for_status()

    def remover_prefixo(self, bucket: str, prefixo: str) -> int:
        removidos = 0
        while True:
            r = self._http.post(f"{self._base}/object/list/{bucket}",
                                json={"prefix": prefixo, "limit": 1000, "offset": 0})
            r.raise_for_status()
            nomes = [f"{prefixo.rstrip('/')}/{item['name']}" for item in r.json() if item.get("id")]
            if not nomes:
                return removidos
            d = self._http.request("DELETE", f"{self._base}/object/{bucket}", json={"prefixes": nomes})
            d.raise_for_status()
            removidos += len(nomes)


class MemoriaStorage:
    """Implementação em memória para testes."""

    def __init__(self):
        self.objetos: dict[tuple[str, str], tuple[bytes, str]] = {}

    def baixar(self, bucket, caminho):
        return self.objetos[(bucket, caminho)][0]

    def enviar(self, bucket, caminho, dados, tipo):
        self.objetos[(bucket, caminho)] = (dados, tipo)

    def remover_prefixo(self, bucket, prefixo):
        chaves = [k for k in self.objetos if k[0] == bucket and k[1].startswith(prefixo)]
        for k in chaves:
            del self.objetos[k]
        return len(chaves)
