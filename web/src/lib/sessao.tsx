import type { Session } from "@supabase/supabase-js";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { definirLembrarAparelho, supabase } from "./supabase";

export interface PerfilUsuario {
  usuarioId: string;
  perfil: string;
  permissoes: string[];
  telefoneValidado: boolean;
  colaborador: {
    id: string;
    nome: string;
    matricula: string;
    cargo: string | null;
    unidade: string | null;
    situacao: string;
    cpfMascarado: string;
  } | null;
}

export interface SessaoBruta {
  access_token: string;
  refresh_token: string;
}

interface ContextoSessao {
  carregando: boolean;
  sessao: Session | null;
  perfil: PerfilUsuario | null;
  avisoSaida: string | null;
  entrar: (s: SessaoBruta, lembrar: boolean) => Promise<void>;
  sair: (motivo?: string) => Promise<void>;
  tem: (permissao: string) => boolean;
  recarregarPerfil: () => Promise<void>;
}

const Contexto = createContext<ContextoSessao | null>(null);
const INATIVIDADE_MS = Number(import.meta.env.VITE_INATIVIDADE_MIN ?? 15) * 60_000;

async function carregarPerfil(usuarioId: string): Promise<PerfilUsuario | null> {
  const { data: u } = await supabase
    .from("usuarios")
    .select("id, perfil, ativo, telefone_validado_em")
    .eq("id", usuarioId)
    .maybeSingle();
  if (!u || !u.ativo) return null;
  const [{ data: p }, { data: colabId }] = await Promise.all([
    supabase.from("perfis_acesso").select("permissoes").eq("codigo", u.perfil).maybeSingle(),
    supabase.rpc("meu_colaborador_principal"),
  ]);
  let colaborador: PerfilUsuario["colaborador"] = null;
  if (colabId) {
    const { data: c } = await supabase
      .from("colaboradores")
      .select("id, nome, matricula, cargo, situacao, cpf_mascarado, unidades(nome)")
      .eq("id", colabId as string)
      .maybeSingle();
    if (c) {
      const unidade = c.unidades as unknown as { nome: string } | null;
      colaborador = {
        id: c.id, nome: c.nome, matricula: c.matricula, cargo: c.cargo, situacao: c.situacao,
        cpfMascarado: c.cpf_mascarado, unidade: unidade?.nome ?? null,
      };
    }
  }
  return {
    usuarioId: u.id,
    perfil: u.perfil,
    permissoes: (p?.permissoes as string[] | undefined) ?? [],
    telefoneValidado: !!u.telefone_validado_em,
    colaborador,
  };
}

export function ProvedorSessao({ children }: { children: ReactNode }) {
  const [carregando, setCarregando] = useState(true);
  const [sessao, setSessao] = useState<Session | null>(null);
  const [perfil, setPerfil] = useState<PerfilUsuario | null>(null);
  const [avisoSaida, setAvisoSaida] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const sair = useCallback(async (motivo?: string) => {
    setAvisoSaida(motivo ?? null);
    await supabase.auth.signOut({ scope: "local" });
    setPerfil(null);
    setSessao(null);
  }, []);

  const aplicarSessao = useCallback(async (s: Session | null) => {
    setSessao(s);
    if (!s) {
      setPerfil(null);
      setCarregando(false);
      return;
    }
    const p = await carregarPerfil(s.user.id);
    if (!p) {
      await supabase.auth.signOut({ scope: "local" });
      setSessao(null);
      setAvisoSaida("Seu acesso não está ativo. Procure o RH.");
    }
    setPerfil(p);
    setCarregando(false);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => aplicarSessao(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((evento, s) => {
      if (evento === "SIGNED_OUT") {
        setSessao(null);
        setPerfil(null);
      } else if (evento === "TOKEN_REFRESHED") {
        setSessao(s);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [aplicarSessao]);

  // Encerramento automático por inatividade.
  useEffect(() => {
    if (!sessao) return;
    const reiniciar = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => sair("Sua sessão foi encerrada por inatividade."), INATIVIDADE_MS);
    };
    const eventos = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    eventos.forEach((e) => window.addEventListener(e, reiniciar, { passive: true }));
    reiniciar();
    return () => {
      window.clearTimeout(timer.current);
      eventos.forEach((e) => window.removeEventListener(e, reiniciar));
    };
  }, [sessao, sair]);

  const entrar = useCallback(async (s: SessaoBruta, lembrar: boolean) => {
    definirLembrarAparelho(lembrar);
    setAvisoSaida(null);
    setCarregando(true);
    const { data, error } = await supabase.auth.setSession(s);
    if (error) {
      setCarregando(false);
      throw error;
    }
    await aplicarSessao(data.session);
  }, [aplicarSessao]);

  const recarregarPerfil = useCallback(async () => {
    if (sessao) setPerfil(await carregarPerfil(sessao.user.id));
  }, [sessao]);

  const valor = useMemo<ContextoSessao>(() => ({
    carregando, sessao, perfil, avisoSaida, entrar, sair, recarregarPerfil,
    tem: (permissao) => !!perfil?.permissoes.includes(permissao),
  }), [carregando, sessao, perfil, avisoSaida, entrar, sair, recarregarPerfil]);

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useSessao(): ContextoSessao {
  const c = useContext(Contexto);
  if (!c) throw new Error("useSessao fora do ProvedorSessao");
  return c;
}
