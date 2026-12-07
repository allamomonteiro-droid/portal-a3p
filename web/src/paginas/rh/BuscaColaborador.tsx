import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

export interface ColaboradorEncontrado { id: string; nome: string; matricula: string; situacao?: string }

/** Busca de colaborador por nome ou matrícula (usada na validação manual de documentos). */
export function BuscaColaborador({ selecionado, aoSelecionar }: { selecionado: ColaboradorEncontrado | null; aoSelecionar: (c: ColaboradorEncontrado | null) => void }) {
  const [termo, setTermo] = useState("");
  const [atrasado, setAtrasado] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setAtrasado(termo.trim()), 300);
    return () => window.clearTimeout(t);
  }, [termo]);

  const busca = useQuery({
    queryKey: ["busca-colaborador", atrasado],
    enabled: atrasado.length >= 2,
    queryFn: async () => {
      const seguro = atrasado.replace(/[%_,()]/g, " ");
      const { data, error } = await supabase.from("colaboradores").select("id, nome, matricula, situacao")
        .or(`nome.ilike.%${seguro}%,matricula.ilike.${seguro}%`).order("nome").limit(8);
      if (error) throw error;
      return data as ColaboradorEncontrado[];
    },
  });

  if (selecionado) {
    return (
      <div>
        <p className="mb-1.5 font-semibold">Colaborador</p>
        <div className="flex items-center justify-between gap-3 rounded-cartao bg-marca-50 p-3 ring-1 ring-marca-200">
          <div><p className="font-semibold">{selecionado.nome}</p><p className="text-sm text-suave">Matrícula {selecionado.matricula}</p></div>
          <button type="button" className="inline-flex size-11 items-center justify-center rounded-full hover:bg-white" aria-label="Trocar colaborador" onClick={() => aoSelecionar(null)}>
            <X className="size-5" />
          </button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <label htmlFor="busca-colab" className="mb-1.5 block font-semibold">Colaborador</label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-suave" aria-hidden />
        <input id="busca-colab" value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Nome ou matrícula" autoComplete="off"
          className="block min-h-12 w-full rounded-cartao border-2 border-borda-campo bg-white pr-3 pl-10 outline-none focus:border-marca-500" />
      </div>
      {atrasado.length >= 2 ? (
        <ul className="mt-2 max-h-64 overflow-y-auto rounded-cartao ring-1 ring-marca-200" aria-label="Resultados">
          {busca.isLoading ? <li className="p-3 text-suave">Buscando...</li>
            : (busca.data ?? []).length === 0 ? <li className="p-3 text-suave">Nenhum colaborador encontrado.</li>
            : busca.data!.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => aoSelecionar(c)} className="flex min-h-12 w-full items-center justify-between gap-2 border-b px-3 py-2 text-left last:border-0 hover:bg-marca-50">
                  <span><span className="font-semibold">{c.nome}</span><span className="block text-sm text-suave">Matrícula {c.matricula}</span></span>
                  {c.situacao === "desligado" ? <span className="text-xs text-suave">desligado</span> : null}
                </button>
              </li>
            ))}
        </ul>
      ) : null}
    </div>
  );
}
