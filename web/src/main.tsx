import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";
import { ProvedorSessao } from "./lib/sessao";

const consultas = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (falhas, erro) => {
        // Não insiste em erros de permissão/validação; tenta de novo só em falhas transitórias.
        const codigo = (erro as { code?: string; status?: number })?.code ?? "";
        if (["42501", "PGRST301", "P0001", "22023"].includes(codigo)) return false;
        return falhas < 2;
      },
      refetchOnWindowFocus: true,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={consultas}>
      <ProvedorSessao>
        <App />
      </ProvedorSessao>
    </QueryClientProvider>
  </StrictMode>,
);
