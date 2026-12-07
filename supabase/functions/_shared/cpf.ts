// CPF: validação e HMAC-SHA256 (mesmo algoritmo de worker/a3p_worker/cpf.py).
// Arquivo sem dependências: testado em Deno e reutilizável no frontend.

export function somenteDigitos(valor: unknown): string {
  return String(valor ?? "").replace(/\D/g, "");
}

export function cpfValido(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  for (const tamanho of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < tamanho; i++) soma += Number(cpf[i]) * (tamanho + 1 - i);
    const digito = ((soma * 10) % 11) % 10;
    if (digito !== Number(cpf[tamanho])) return false;
  }
  return true;
}

/** CPF com 11 dígitos se válido; caso contrário null. */
export function normalizarCpf(valor: unknown): string | null {
  const dig = somenteDigitos(valor);
  if (dig.length !== 11) return null;
  return cpfValido(dig) ? dig : null;
}

const enc = new TextEncoder();

export async function hmacHex(chave: string, mensagem: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(chave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const assinatura = await crypto.subtle.sign("HMAC", k, enc.encode(mensagem));
  return Array.from(new Uint8Array(assinatura)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function hashCpf(cpf: string, pepper: string): Promise<string> {
  return hmacHex(pepper, cpf);
}
