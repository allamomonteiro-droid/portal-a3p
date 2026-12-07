import { useQuery } from "@tanstack/react-query";
import { ChevronRight, FileText, LayoutDashboard, MessageSquarePlus, MessagesSquare, Smartphone, UserRound, type LucideIcon } from "lucide-react";
import { Link, useLocation } from "react-router";
import { Alerta, Botao, Cartao } from "../../componentes/ui";
import { abrirDocumento, chamarFuncao, mensagemErro } from "../../lib/api";
import { data as fmtData, primeiroNome, rotuloCompetencia, saudacao, TIPOS_FOLHA } from "../../lib/formatos";
import { useSessao } from "../../lib/sessao";
import { supabase } from "../../lib/supabase";
import { useState } from "react";

function Atalho({ para, icone: Icone, titulo, texto, destaque }: { para: string; icone: LucideIcon; titulo: string; texto: string; destaque?: string }) {
  return (
    <Link to={para} className="flex min-h-24 items-center gap-4 rounded-cartao bg-white p-4 shadow-cartao transition hover:ring-marca-500 active:bg-marca-50">
      <span className="rounded-painel bg-marca-50 p-3"><Icone className="size-7 text-marca-700" aria-hidden /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-bold text-marca-700">{titulo}</span>
        <span className="block text-sm text-suave">{texto}</span>
      </span>
      {destaque ? <span className="rounded-full bg-destaque-500 px-2.5 py-0.5 text-sm font-bold text-noite">{destaque}</span> : null}
      <ChevronRight className="size-5 text-sinal" aria-hidden />
    </Link>
  );
}

export function Inicio() {
  const { perfil, tem } = useSessao();
  const local = useLocation();
  const [erro, setErro] = useState<string | null>(null);
  const boasVindas = (local.state as { boasVindas?: boolean } | null)?.boasVindas;

  const ultimo = useQuery({
    queryKey: ["contracheques", "ultimo"],
    queryFn: async () => {
      const { data, error } = await supabase.from("contracheques")
        .select("id, competencia, tipo_folha, publicado_em, primeira_visualizacao_em")
        .order("competencia", { ascending: false }).order("publicado_em", { ascending: false }).limit(1);
      if (error) throw error;
      return data[0] ?? null;
    },
  });
  const pendentes = useQuery({
    queryKey: ["solicitacoes", "aguardando-mim"],
    queryFn: async () => {
      const { count } = await supabase.from("solicitacoes").select("id", { count: "exact", head: true }).eq("status", "aguardando_colaborador");
      return count ?? 0;
    },
  });
  const config = useQuery({
    queryKey: ["config-acesso"],
    queryFn: () => chamarFuncao<{ sms_habilitado: boolean }>("acesso", { acao: "config" }),
    staleTime: 5 * 60_000,
  });
  const c = perfil?.colaborador;

  return (
    <div className="space-y-5">
      {boasVindas ? <Alerta tipo="sucesso" titulo="Tudo certo!">Sua senha foi criada. Da próxima vez, entre com CPF e senha.</Alerta> : null}
      <div>
        <p className="text-suave">{saudacao()},</p>
        <h1 className="text-3xl font-bold text-marca-700">{c ? primeiroNome(c.nome) : ""}</h1>
        <p className="mt-1 text-suave">Matrícula {c?.matricula}{c?.unidade ? ` · ${c.unidade}` : ""}</p>
      </div>

      {ultimo.data ? (
        <Cartao className="superficie-escura bg-noite-2 text-white">
          <p className="text-sm font-medium text-sinal">Último contracheque</p>
          <p className="mt-1 text-2xl font-bold">{rotuloCompetencia(ultimo.data.competencia)}</p>
          <p className="text-sinal">
            {TIPOS_FOLHA[ultimo.data.tipo_folha]} · disponível desde {fmtData(ultimo.data.publicado_em)}
            {!ultimo.data.primeira_visualizacao_em ? <span className="ml-2 rounded-full bg-destaque-500 px-2 py-0.5 text-xs font-bold text-noite">NOVO</span> : null}
          </p>
          {erro ? <p className="mt-2 rounded-lg bg-white/10 p-2 text-sm">{erro}</p> : null}
          <div className="mt-4">
            <Botao variante="destaque" grande largo icone={FileText}
              onClick={() => abrirDocumento("contracheque", ultimo.data!.id, "visualizar").then(() => ultimo.refetch()).catch((e) => setErro(mensagemErro(e)))}>
              Ver contracheque
            </Botao>
          </div>
        </Cartao>
      ) : null}

      <div className="grid gap-3">
        <Atalho para="/contracheques" icone={FileText} titulo="Meus contracheques" texto="Consulte e baixe todos os meses" />
        <Atalho para="/solicitacoes/nova" icone={MessageSquarePlus} titulo="Falar com o RH" texto="Dúvida sobre desconto, valor, férias..." />
        <Atalho para="/solicitacoes" icone={MessagesSquare} titulo="Minhas solicitações" texto="Acompanhe suas respostas"
          destaque={pendentes.data ? `${pendentes.data} aguardando você` : undefined} />
        <Atalho para="/meus-dados" icone={UserRound} titulo="Meus dados" texto="Cadastro, celular e senha" />
        {tem("painel_rh") ? <Atalho para="/rh" icone={LayoutDashboard} titulo="Painel do RH" texto="Gestão de documentos e atendimentos" /> : null}
      </div>

      {config.data?.sms_habilitado && perfil && !perfil.telefoneValidado ? (
        <Link to="/meus-dados#celular" className="flex items-center gap-3 rounded-cartao bg-amber-50 p-4 text-amber-900 ring-1 ring-amber-200">
          <Smartphone className="size-6 shrink-0" aria-hidden />
          <span><strong>Confirme seu celular.</strong> Assim você recupera a senha sozinho, sem precisar do RH.</span>
        </Link>
      ) : null}
    </div>
  );
}
