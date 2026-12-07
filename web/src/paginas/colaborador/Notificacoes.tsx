import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronRight } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router";
import { Carregando, EstadoVazio, TituloPagina } from "../../componentes/ui";
import { tempoRelativo } from "../../lib/formatos";
import { supabase } from "../../lib/supabase";

export function Notificacoes() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["notificacoes", "lista"],
    queryFn: async () => {
      const { data, error } = await supabase.from("notificacoes").select("id, titulo, mensagem, link, lida_em, criado_em")
        .order("criado_em", { ascending: false }).limit(50);
      if (error) throw error;
      return data;
    },
  });
  // Ao abrir a lista, marca as não lidas como lidas (o destaque visual permanece nesta visita).
  useEffect(() => {
    if (!q.data?.some((n) => !n.lida_em)) return;
    const ids = q.data.filter((n) => !n.lida_em).map((n) => n.id);
    supabase.from("notificacoes").update({ lida_em: new Date().toISOString() }).in("id", ids)
      .then(() => qc.invalidateQueries({ queryKey: ["notificacoes", "nao-lidas"] }));
  }, [q.data, qc]);

  return (
    <div>
      <TituloPagina titulo="Avisos" />
      {q.isLoading ? <Carregando /> : !q.data?.length ? (
        <EstadoVazio icone={Bell} titulo="Nenhum aviso por enquanto">Você será avisado aqui quando sair um contracheque novo ou o RH responder.</EstadoVazio>
      ) : (
        <ul className="space-y-2">
          {q.data.map((n) => (
            <li key={n.id}>
              <Link to={n.link ?? "/"} className={`flex items-center gap-3 rounded-cartao p-4 ring-1 ${n.lida_em ? "bg-white ring-marca-200" : "bg-marca-50 ring-marca-200"}`}>
                {!n.lida_em ? <span className="size-2.5 shrink-0 rounded-full bg-destaque-500" aria-label="Não lido" /> : null}
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-marca-700">{n.titulo}</span>
                  <span className="block text-sm text-suave">{n.mensagem}</span>
                  <span className="block text-xs text-suave">{tempoRelativo(n.criado_em)}</span>
                </span>
                <ChevronRight className="size-5 text-sinal" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
