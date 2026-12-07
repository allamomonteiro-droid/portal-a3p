// Geração e verificação de códigos, política de senha e utilidades de segurança.
import { hmacHex } from "./cpf.ts";

// Alfabeto sem caracteres ambíguos (0/O, 1/I/L) — fácil de ler em papel.
const ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function aleatorio(n: number): Uint8Array {
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return buf;
}

/** Código de ativação no formato XXXX-XXXX (~39 bits, uso único, expira). */
export function gerarCodigoAtivacao(): string {
  const chars: string[] = [];
  while (chars.length < 8) {
    for (const b of aleatorio(16)) {
      // rejeição para evitar viés de módulo
      if (b < 248 && chars.length < 8) chars.push(ALFABETO[b % ALFABETO.length]);
    }
  }
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

/** OTP numérico de 6 dígitos sem viés. */
export function gerarOtp(): string {
  const buf = new Uint32Array(1);
  let n: number;
  do {
    crypto.getRandomValues(buf);
    n = buf[0];
  } while (n >= 4_294_000_000);
  return String(n % 1_000_000).padStart(6, "0");
}

export function gerarToken(): string {
  return Array.from(aleatorio(32)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function normalizarCodigo(codigo: string): string {
  return codigo.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Hash de código/token com pepper do servidor (nunca armazenamos o valor). */
export function hashCodigo(codigo: string, pepper: string): Promise<string> {
  return hmacHex(pepper, `codigo:${normalizarCodigo(codigo)}`);
}

const SENHAS_COMUNS = new Set([
  "123456", "1234567", "12345678", "123456789", "654321", "111111", "000000", "123123", "112233",
  "121212", "senha123", "senha1234", "a3p123", "a3p1234", "abc123", "qwerty", "102030", "147258",
  "159753", "987654", "246810",
]);

function sequencial(s: string): boolean {
  if (!/^\d+$/.test(s)) return false;
  let sobe = true, desce = true;
  for (let i = 1; i < s.length; i++) {
    const d = Number(s[i]) - Number(s[i - 1]);
    if (d !== 1 && d !== -9) sobe = false;
    if (d !== -1 && d !== 9) desce = false;
  }
  return sobe || desce;
}

/**
 * Política de senha pensada para o público operacional:
 * - aceita PIN numérico de 6+ dígitos (fácil de digitar no celular), com o
 *   bloqueio progressivo de tentativas compensando a entropia menor;
 * - recusa senhas triviais, sequências, repetições e trechos do CPF/matrícula.
 */
export function validarSenha(senha: string, ctx: { cpf?: string; matricula?: string } = {}): string[] {
  const erros: string[] = [];
  if (senha.length < 6) erros.push("A senha precisa ter pelo menos 6 caracteres.");
  if (senha.length > 72) erros.push("A senha pode ter no máximo 72 caracteres.");
  if (/^(.)\1+$/.test(senha)) erros.push("Não use o mesmo caractere repetido.");
  if (sequencial(senha)) erros.push("Não use sequências como 123456.");
  if (SENHAS_COMUNS.has(senha.toLowerCase())) erros.push("Essa senha é muito comum. Escolha outra.");
  const digitos = senha.replace(/\D/g, "");
  if (ctx.cpf && digitos.length >= 4 && (ctx.cpf.includes(digitos) || digitos.includes(ctx.cpf.slice(0, 6)))) {
    erros.push("Não use números do seu CPF.");
  }
  if (ctx.matricula) {
    const mat = ctx.matricula.replace(/\D/g, "").replace(/^0+/, "");
    if (mat.length >= 3 && digitos.includes(mat)) erros.push("Não use sua matrícula na senha.");
  }
  return erros;
}

/** Telefone brasileiro para E.164 (+55DDNNNNNNNNN) ou null. */
export function normalizarTelefoneBR(valor: string): string | null {
  let d = valor.replace(/\D/g, "");
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  if (d.length === 11 && d[2] !== "9") return null;
  if (Number(d.slice(0, 2)) < 11) return null;
  return `+55${d}`;
}

export function mascararTelefone(e164: string): string {
  return `(••) •••••-${e164.slice(-4)}`;
}
