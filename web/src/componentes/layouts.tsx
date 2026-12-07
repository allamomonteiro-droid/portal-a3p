import { useQuery } from "@tanstack/react-query";
import { Bell, BriefcaseBusiness, ClipboardList, FileText, FileUp, Home, LayoutDashboard, LogOut, MessagesSquare, ScrollText, Settings, ShieldCheck, UserRound, Users } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router";
import { useSessao } from "../lib/sessao";
import { supabase } from "../lib/supabase";
import { Carregando, Marca } from "./ui";

export function RotaProtegida({ permissao, children }: { permissao?: string; children: ReactNode }) {
  const { carregando, sessao, perfil, tem } = useSessao();
  const local = useLocation();
  if (carregando) return <Carregando />;
  if (!sessao || !perfil) return <Navigate to="/entrar" replace state={{ de: local.pathname }} />;
  if (permissao && !tem(permissao)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function useNaoLidas() {
  const { sessao } = useSessao();
  return useQuery({
    queryKey: ["notificacoes", "nao-lidas"],
    enabled: !!sessao,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { count } = await supabase.from("notificacoes").select("id", { count: "exact", head: true }).is("lida_em", null);
      return count ?? 0;
    },
  });
}

function SinoNotificacoes({ claro = false }: { claro?: boolean }) {
  const { data: n = 0 } = useNaoLidas();
  return (
    <Link to="/notificacoes" className={`relative inline-flex size-12 items-center justify-center rounded-full ${claro ? "text-white hover:bg-white/10" : "text-marca-700 hover:bg-marca-50"}`}
      aria-label={n ? `Notificações: ${n} não lidas` : "Notificações"}>
      <Bell className="size-6" aria-hidden />
      {n > 0 ? (
        <span className="absolute top-1.5 right-1.5 flex min-w-5 items-center justify-center rounded-full bg-destaque-500 px-1 text-xs font-bold text-noite">
          {n > 9 ? "9+" : n}
        </span>
      ) : null}
    </Link>
  );
}

const ITENS_COLABORADOR = [
  { para: "/", rotulo: "Início", icone: Home, fim: true },
  { para: "/contracheques", rotulo: "Contracheques", icone: FileText },
  { para: "/solicitacoes", rotulo: "Solicitações", icone: MessagesSquare },
  { para: "/meus-dados", rotulo: "Meus dados", icone: UserRound },
];

export function LayoutColaborador() {
  const { tem, perfil } = useSessao();
  return (
    <div className="min-h-dvh">
      <header className="superficie-escura sticky top-0 z-20 bg-noite nao-imprimir">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2">
          <Link to="/" aria-label="Início"><Marca compacta clara /></Link>
          <div className="flex items-center gap-1">
            {tem("painel_rh") ? (
              <Link to="/rh" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/30 px-3 text-sm font-semibold text-white hover:bg-white/10">
                <LayoutDashboard className="size-4" aria-hidden />{perfil?.perfil === "admin" ? "Administração" : "Painel do RH"}
              </Link>
            ) : null}
            <SinoNotificacoes claro />
          </div>
        </div>
      </header>
      <main className="pb-seguro mx-auto max-w-3xl px-4 pt-5 md:pb-10">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-marca-200 bg-white pb-[env(safe-area-inset-bottom)] nao-imprimir" aria-label="Navegação principal">
        <ul className="mx-auto grid max-w-3xl grid-cols-4">
          {ITENS_COLABORADOR.map(({ para, rotulo, icone: Icone, fim }) => (
            <li key={para}>
              <NavLink to={para} end={fim}
                className={({ isActive }) => `flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold ${isActive ? "text-marca-700" : "text-suave"}`}>
                {({ isActive }) => (
                  <>
                    <span className={`rounded-full px-4 py-1 ${isActive ? "bg-marca-100" : ""}`}><Icone className="size-6" aria-hidden /></span>
                    {rotulo}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

const ITENS_RH = [
  { para: "/rh", rotulo: "Painel", icone: LayoutDashboard, fim: true },
  { para: "/rh/solicitacoes", rotulo: "Solicitações", icone: ClipboardList, permissao: "solicitacoes.ler" },
  { para: "/rh/importacoes", rotulo: "Importações", icone: FileUp, permissao: "importacoes.gerenciar" },
  { para: "/rh/colaboradores", rotulo: "Colaboradores", icone: Users, permissao: "colaboradores.ler" },
  { para: "/admin/configuracoes", rotulo: "Configurações", icone: Settings, permissao: "configuracoes.gerenciar", admin: true },
  { para: "/admin/usuarios", rotulo: "Usuários e perfis", icone: ShieldCheck, permissao: "usuarios.gerenciar", admin: true },
  { para: "/admin/auditoria", rotulo: "Auditoria", icone: ScrollText, permissao: "auditoria.ler", admin: true },
];

export function LayoutRH() {
  const { tem, perfil, sair } = useSessao();
  const itens = ITENS_RH.filter((i) => !i.permissao || tem(i.permissao));
  return (
    <div className="min-h-dvh lg:flex">
      <aside className="superficie-escura bg-noite text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col nao-imprimir">
        <div className="flex items-center justify-between px-4 py-3 lg:py-5">
          <Link to="/rh"><Marca compacta clara /></Link>
          <div className="lg:hidden"><SinoNotificacoes claro /></div>
        </div>
        <nav aria-label="Menu do RH" className="overflow-x-auto lg:flex-1 lg:overflow-visible">
          <ul className="flex gap-1 px-2 pb-2 lg:flex-col lg:px-3">
            {itens.map(({ para, rotulo, icone: Icone, fim, admin }, i) => (
              <Fragment key={para}>
              {admin && !itens[i - 1]?.admin ? (
                <li aria-hidden className="flex shrink-0 items-center px-1 lg:block lg:px-3 lg:pt-5 lg:pb-1">
                  <span className="hidden text-xs font-semibold text-sinal lg:inline">Administração</span>
                  <span className="h-6 w-px bg-white/20 lg:hidden" />
                </li>
              ) : null}
              <li className="shrink-0">
                <NavLink to={para} end={fim}
                  className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold whitespace-nowrap ${isActive ? "bg-white text-marca-700" : "text-marca-100 hover:bg-white/10"}`}>
                  <Icone className="size-5" aria-hidden />{rotulo}
                </NavLink>
              </li>
              </Fragment>
            ))}
          </ul>
        </nav>
        <div className="hidden border-t border-white/10 p-4 text-sm lg:block">
          <p className="truncate font-semibold">{perfil?.colaborador?.nome}</p>
          <p className="text-sinal">{perfil?.perfil === "admin" ? "Administrador" : "Gente e Gestão"}</p>
          <div className="mt-3 flex flex-col gap-1">
            <Link to="/" className="flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-white/10"><BriefcaseBusiness className="size-4" />Área do colaborador</Link>
            <button type="button" onClick={() => sair()} className="flex items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-white/10"><LogOut className="size-4" />Sair</button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 lg:px-8">
        <div className="mx-auto max-w-6xl"><Outlet /></div>
        <div className="mt-10 flex gap-4 border-t pt-4 text-sm lg:hidden">
          <Link to="/" className="font-semibold text-marca-700">Área do colaborador</Link>
          <button type="button" onClick={() => sair()} className="font-semibold text-marca-700">Sair</button>
        </div>
      </main>
    </div>
  );
}

/** Traçado decorativo original (órbitas de uma rede de distribuição), puramente visual. */
function Orbitas() {
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-80 w-full" viewBox="0 0 400 320" preserveAspectRatio="xMidYMin slice" fill="none">
      <ellipse cx="200" cy="70" rx="250" ry="120" stroke="#8bb3da" strokeOpacity=".18" />
      <ellipse cx="200" cy="70" rx="180" ry="82" stroke="#8bb3da" strokeOpacity=".22" />
      <ellipse cx="200" cy="70" rx="110" ry="46" stroke="#8bb3da" strokeOpacity=".26" strokeDasharray="3 6" />
      <circle cx="378" cy="118" r="5" fill="#fd8d32" />
      <circle cx="54" cy="36" r="3" fill="#8bb3da" fillOpacity=".7" />
      <circle cx="312" cy="20" r="2" fill="#ffffff" fillOpacity=".6" />
      <circle cx="96" cy="140" r="2" fill="#ffffff" fillOpacity=".5" />
    </svg>
  );
}

export function LayoutPublico({ children }: { children: ReactNode }) {
  return (
    <div className="superficie-escura relative flex min-h-dvh flex-col overflow-hidden bg-noite">
      <Orbitas />
      <div className="relative mx-auto w-full max-w-md flex-1 px-4 pt-8 pb-6">
        <div className="mb-6 flex justify-center"><Marca clara /></div>
        <div className="superficie-clara rounded-painel bg-white p-6 shadow-cartao">{children}</div>
      </div>
      <p className="relative pb-6 text-center text-xs text-sinal">Seus dados são protegidos conforme a LGPD.</p>
    </div>
  );
}
