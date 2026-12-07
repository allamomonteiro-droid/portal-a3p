// Componentes de interface. Mobile-first: alvos de toque >= 48px, alto contraste,
// rótulos sempre visíveis (nunca só placeholder) e mensagens de erro anunciadas.
import { AlertTriangle, CheckCircle2, Info, Loader2, XCircle, type LucideIcon } from "lucide-react";
import {
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes,
  type TextareaHTMLAttributes, useEffect, useId, useRef,
} from "react";
import { Link, type LinkProps } from "react-router";

type Variante = "primario" | "secundario" | "perigo" | "fantasma" | "destaque";

const VARIANTES: Record<Variante, string> = {
  primario: "bg-marca-700 text-white hover:bg-noite-2 active:bg-noite disabled:bg-marca-200 disabled:text-marca-700",
  destaque: "gradiente-coral text-noite hover:brightness-105 active:brightness-95 disabled:opacity-50",
  secundario: "bg-white text-marca-700 border-2 border-marca-200 hover:border-marca-700 disabled:opacity-50",
  perigo: "bg-red-700 text-white hover:bg-red-800 disabled:opacity-50",
  fantasma: "bg-transparent text-marca-700 hover:bg-marca-50 disabled:opacity-50",
};

function classesBotao(variante: Variante, grande: boolean, largo: boolean) {
  return [
    "inline-flex items-center justify-center gap-2 rounded-botao font-medium transition-[color,background-color,border-color,filter] select-none",
    "disabled:cursor-not-allowed",
    grande ? "min-h-14 px-6 text-lg" : "min-h-12 px-4 text-base",
    largo ? "w-full" : "",
    VARIANTES[variante],
  ].join(" ");
}

interface PropsBotao extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: Variante;
  grande?: boolean;
  largo?: boolean;
  carregando?: boolean;
  icone?: LucideIcon;
}

export function Botao({ variante = "primario", grande = false, largo = false, carregando = false, icone: Icone, children, disabled, ...resto }: PropsBotao) {
  return (
    <button type="button" className={classesBotao(variante, grande, largo)} disabled={disabled || carregando} aria-busy={carregando} {...resto}>
      {carregando ? <Loader2 className="size-5 animate-spin" aria-hidden /> : Icone ? <Icone className="size-5" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function BotaoLink({ variante = "primario", grande = false, largo = false, icone: Icone, children, ...resto }: LinkProps & { variante?: Variante; grande?: boolean; largo?: boolean; icone?: LucideIcon }) {
  return (
    <Link className={classesBotao(variante, grande, largo)} {...resto}>
      {Icone ? <Icone className="size-5" aria-hidden /> : null}
      {children}
    </Link>
  );
}

interface PropsCampo extends InputHTMLAttributes<HTMLInputElement> {
  rotulo: string;
  erro?: string | null;
  ajuda?: ReactNode;
}

export function Campo({ rotulo, erro, ajuda, id, className, ...resto }: PropsCampo) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <div className={className}>
      <label htmlFor={idCampo} className="mb-1.5 block font-semibold">{rotulo}</label>
      <input
        id={idCampo}
        className={`block min-h-14 w-full rounded-botao border-2 bg-white px-4 text-lg outline-none transition-colors focus:border-marca-700 ${erro ? "border-red-600" : "border-borda-campo"}`}
        aria-invalid={!!erro}
        aria-describedby={erro ? `${idCampo}-erro` : ajuda ? `${idCampo}-ajuda` : undefined}
        {...resto}
      />
      {erro ? <p id={`${idCampo}-erro`} className="mt-1.5 text-sm font-medium text-red-700" role="alert">{erro}</p>
        : ajuda ? <p id={`${idCampo}-ajuda`} className="mt-1.5 text-sm text-suave">{ajuda}</p> : null}
    </div>
  );
}

export function AreaTexto({ rotulo, erro, ajuda, id, ...resto }: TextareaHTMLAttributes<HTMLTextAreaElement> & { rotulo: string; erro?: string | null; ajuda?: ReactNode }) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <div>
      <label htmlFor={idCampo} className="mb-1.5 block font-semibold">{rotulo}</label>
      <textarea
        id={idCampo}
        className={`block min-h-32 w-full rounded-botao border-2 bg-white p-4 text-base outline-none focus:border-marca-700 ${erro ? "border-red-600" : "border-borda-campo"}`}
        aria-invalid={!!erro}
        {...resto}
      />
      {erro ? <p className="mt-1.5 text-sm font-medium text-red-700" role="alert">{erro}</p>
        : ajuda ? <p className="mt-1.5 text-sm text-suave">{ajuda}</p> : null}
    </div>
  );
}

export function Selecao({ rotulo, children, id, ...resto }: SelectHTMLAttributes<HTMLSelectElement> & { rotulo: string }) {
  const gerado = useId();
  const idCampo = id ?? gerado;
  return (
    <div>
      <label htmlFor={idCampo} className="mb-1.5 block font-semibold">{rotulo}</label>
      <select id={idCampo} className="block min-h-12 w-full rounded-botao border-2 border-borda-campo bg-white px-3 text-base outline-none focus:border-marca-700" {...resto}>
        {children}
      </select>
    </div>
  );
}

export function Cartao({ children, className = "" }: { children: ReactNode; className?: string }) {
  // Fundo padrão só quando o chamador não define os seus (evita conflito de classes do Tailwind).
  const fundo = /(^|\s)bg-/.test(className) ? "" : "bg-white";
  return <section className={`rounded-cartao p-5 shadow-cartao md:p-6 ${fundo} ${className}`}>{children}</section>;
}

const ALERTAS = {
  info: { icone: Info, cor: "bg-marca-50 text-marca-700 ring-marca-200" },
  sucesso: { icone: CheckCircle2, cor: "bg-emerald-50 text-emerald-900 ring-emerald-200" },
  aviso: { icone: AlertTriangle, cor: "bg-amber-50 text-amber-900 ring-amber-200" },
  erro: { icone: XCircle, cor: "bg-red-50 text-red-900 ring-red-200" },
};

export function Alerta({ tipo = "info", children, titulo }: { tipo?: keyof typeof ALERTAS; children: ReactNode; titulo?: string }) {
  const { icone: Icone, cor } = ALERTAS[tipo];
  return (
    <div className={`flex gap-3 rounded-cartao p-4 ring-1 ${cor}`} role={tipo === "erro" ? "alert" : "status"}>
      <Icone className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        {titulo ? <p className="font-semibold">{titulo}</p> : null}
        <div className="text-[0.95rem]">{children}</div>
      </div>
    </div>
  );
}

export function Carregando({ texto = "Carregando..." }: { texto?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-12 text-suave" role="status">
      <Loader2 className="size-6 animate-spin" aria-hidden />
      <span>{texto}</span>
    </div>
  );
}

export function EstadoVazio({ icone: Icone, titulo, children }: { icone: LucideIcon; titulo: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-12 text-center">
      <div className="mb-4 rounded-full bg-marca-50 p-4"><Icone className="size-8 text-marca-600" aria-hidden /></div>
      <p className="text-lg font-semibold">{titulo}</p>
      {children ? <div className="mt-2 max-w-sm text-suave">{children}</div> : null}
    </div>
  );
}

export function Selo({ texto, cor }: { texto: string; cor: string }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap ${cor}`}>{texto}</span>;
}

export function TituloPagina({ titulo, subtitulo, acoes }: { titulo: string; subtitulo?: ReactNode; acoes?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold text-marca-700">{titulo}</h1>
        {subtitulo ? <p className="mt-1 text-suave">{subtitulo}</p> : null}
      </div>
      {acoes ? <div className="flex flex-wrap gap-2">{acoes}</div> : null}
    </div>
  );
}

/** Diálogo modal acessível (elemento <dialog> nativo). */
export function Modal({ aberto, aoFechar, titulo, children }: { aberto: boolean; aoFechar: () => void; titulo: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) d.showModal?.();
    if (!aberto && d.open) d.close?.();
  }, [aberto]);
  return (
    <dialog
      ref={ref}
      onClose={aoFechar}
      onCancel={aoFechar}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-painel p-0 shadow-xl backdrop:bg-noite/60"
      aria-label={titulo}
    >
      {aberto ? (
        <div className="p-6">
          <h2 className="mb-4 text-xl font-bold text-marca-700">{titulo}</h2>
          {children}
        </div>
      ) : null}
    </dialog>
  );
}

export function Marca({ compacta = false, clara = false }: { compacta?: boolean; clara?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src={`${import.meta.env.BASE_URL}icone.svg`} alt="" className={compacta ? "size-9" : "size-12"} />
      <div className="leading-tight">
        <p className={`font-bold ${compacta ? "text-lg" : "text-2xl"} ${clara ? "text-white" : "text-marca-700"}`}>Portal A3P</p>
        <p className={`text-sm font-medium ${clara ? "text-sinal" : "text-suave"}`}>Gente e Gestão</p>
      </div>
    </div>
  );
}
