import { Printer, X } from "lucide-react";
import { useEffect } from "react";
import { Alerta, Botao, Cartao } from "../../componentes/ui";
import { dataHora } from "../../lib/formatos";

export interface CodigoEmitido {
  colaborador_id: string; nome?: string; matricula?: string; codigo?: string; finalidade?: string; expira_em?: string; erro?: string;
}

/**
 * Exibe códigos de ativação recém-emitidos. Os códigos existem apenas na memória
 * desta tela (o banco guarda só o hash): ao fechar, não é possível recuperá-los.
 */
export function FolhaCodigos({ codigos, aoFechar }: { codigos: CodigoEmitido[]; aoFechar: () => void }) {
  const emitidos = codigos.filter((c) => c.codigo);
  const falhas = codigos.filter((c) => !c.codigo);
  const origem = typeof window !== "undefined" ? `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}` : "";

  useEffect(() => () => document.body.classList.remove("imprimindo-codigos"), []);
  function imprimir() {
    document.body.classList.add("imprimindo-codigos");
    window.print();
    document.body.classList.remove("imprimindo-codigos");
  }

  return (
    <>
      <Cartao className="border-2 border-destaque-400">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-marca-700">{emitidos.length} código(s) emitido(s)</h2>
          <div className="flex gap-2">
            <Botao icone={Printer} onClick={imprimir} disabled={!emitidos.length}>Imprimir</Botao>
            <Botao variante="fantasma" icone={X} onClick={aoFechar}>Fechar</Botao>
          </div>
        </div>
        <Alerta tipo="aviso">Os códigos aparecem somente agora. Entregue cada um pessoalmente ao colaborador (nunca em grupo ou mural).
          Ao fechar, será necessário emitir um novo código. Emitir um novo código invalida o anterior.</Alerta>
        {falhas.length ? <div className="mt-3"><Alerta tipo="erro">{falhas.length} código(s) não emitido(s): {falhas.map((f) => `${f.nome ?? "colaborador"} (${f.erro})`).join("; ")}</Alerta></div> : null}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-sm text-suave"><tr><th className="p-2">Colaborador</th><th className="p-2">Matrícula</th><th className="p-2">Código</th><th className="p-2">Válido até</th></tr></thead>
            <tbody>{emitidos.map((c) => (
              <tr key={c.colaborador_id} className="border-t">
                <td className="p-2">{c.nome}</td><td className="p-2">{c.matricula}</td>
                <td className="p-2 font-mono text-lg font-bold tracking-wider">{c.codigo}</td><td className="p-2 text-sm">{dataHora(c.expira_em)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Cartao>
      {/* Versão para impressão: um recorte por colaborador */}
      <div className="so-imprimir">
        <div className="grid grid-cols-2 gap-4">
          {emitidos.map((c) => (
            <div key={c.colaborador_id} className="cartao-codigo rounded-lg border-2 border-dashed border-slate-400 p-4 text-black">
              <p className="text-sm font-bold">Portal A3P — Gente e Gestão</p>
              <p className="mt-2 text-base font-semibold">{c.nome}</p>
              <p className="text-sm">Matrícula: {c.matricula}</p>
              <p className="mt-3 text-xs">Código de {c.finalidade === "redefinicao" ? "redefinição de senha" : "primeiro acesso"}:</p>
              <p className="font-mono text-2xl font-bold tracking-widest">{c.codigo}</p>
              <p className="text-xs">Válido até {dataHora(c.expira_em)} · uso único</p>
              <p className="mt-2 text-xs">Acesse {origem}/primeiro-acesso e informe seu CPF, sua matrícula e este código. Não compartilhe este papel.</p>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
