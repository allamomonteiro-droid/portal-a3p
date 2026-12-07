import { createClient, type SupportedStorage } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const chave = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabaseConfigurado = Boolean(url && chave);
export const SUPABASE_URL = url ?? "http://localhost:54321";
export const SUPABASE_CHAVE_PUBLICA = chave ?? "chave-publica-ausente";

const CHAVE_LEMBRAR = "a3p-lembrar-aparelho";

export function lembrarAparelho(): boolean {
  try {
    return localStorage.getItem(CHAVE_LEMBRAR) === "1";
  } catch {
    return false;
  }
}

export function definirLembrarAparelho(lembrar: boolean): void {
  try {
    if (lembrar) localStorage.setItem(CHAVE_LEMBRAR, "1");
    else localStorage.removeItem(CHAVE_LEMBRAR);
  } catch {
    /* navegação privada */
  }
}

/**
 * Por padrão a sessão fica só nesta aba (sessionStorage): fechar o navegador
 * encerra o acesso — importante em aparelhos compartilhados. Com "manter
 * conectado neste aparelho", usa localStorage.
 */
const armazenamento: SupportedStorage = {
  getItem: (k) => (lembrarAparelho() ? localStorage : sessionStorage).getItem(k),
  setItem: (k, v) => (lembrarAparelho() ? localStorage : sessionStorage).setItem(k, v),
  removeItem: (k) => {
    sessionStorage.removeItem(k);
    localStorage.removeItem(k);
  },
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_CHAVE_PUBLICA, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "a3p-sessao", storage: armazenamento },
});
