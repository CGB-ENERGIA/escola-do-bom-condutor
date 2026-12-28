import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AderenciaRes, ImportacaoExcessosRes, AusentesAcao, BaseColaboradoresRes, CoberturaRes, Colaborador, CruzamentoRes, DashboardPraticaRes, DashboardTeoricaRes, DetalheTeoricaRes, ImportacaoRes, ImportacaoSinistrosRes, InsightsRes, LoginInstrutorRes, MapaCalorRes, PapelUsuario, Usuario, UsuariosRes,
} from "@ebc/shared";

/** Campos do formulário de usuário (a senha só é enviada quando preenchida). */
export type UsuarioForm = { nome: string; usuario: string; papel: PapelUsuario; ativo: boolean; senha?: string };

async function json<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { erro?: string }).erro ?? "Erro inesperado. Tente novamente.");
  return body as T;
}

const TOKEN = "ebc:dash";
/** O token traz a validade (12 h) no próprio conteúdo; vencido ou ilegível, a pessoa entra de novo. */
const vencido = (token: string) => {
  try { return !(JSON.parse(atob(token.split(".")[0]!.replace(/-/g, "+").replace(/_/g, "/"))).exp > Date.now()); } catch { return true; }
};
/** Fica no localStorage para o login valer em todas as abas do navegador, até vencer ou a pessoa sair. */
export const sessao = {
  get(): { token: string; nome: string; papel?: PapelUsuario } | null {
    try {
      const r = localStorage.getItem(TOKEN);
      const s = r ? JSON.parse(r) : null;
      return s && !vencido(s.token) ? s : null;
    } catch { return null; }
  },
  set(v: LoginInstrutorRes) { try { localStorage.setItem(TOKEN, JSON.stringify(v)); } catch { /* ignora */ } },
  limpar() { try { localStorage.removeItem(TOKEN); } catch { /* ignora */ } },
};

const auth = (): Record<string, string> => {
  const s = sessao.get();
  return s ? { Authorization: `Bearer ${s.token}` } : {};
};

export const api = {
  login: (usuario: string, senha: string) =>
    fetch("/api/dashboard/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ usuario, senha }),
    }).then(json<LoginInstrutorRes>),
  teorica: (demo: boolean) =>
    fetch(`/api/dashboard/teorica${demo ? "?demo=1" : ""}`, { headers: auth(), cache: "no-store" }).then(json<DashboardTeoricaRes>),
  teoricaDetalhe: (demo: boolean) =>
    fetch(`/api/dashboard/teorica-detalhe${demo ? "?demo=1" : ""}`, { headers: auth(), cache: "no-store" }).then(json<DetalheTeoricaRes>),
  /* ---- Configuração: base de colaboradores (administrador) ---- */
  base: () => fetch("/api/dashboard/base", { headers: auth(), cache: "no-store" }).then(json<BaseColaboradoresRes>),
  criarColaborador: (c: Partial<Colaborador> & { chapa: string }) =>
    fetch("/api/dashboard/base", { method: "POST", headers: { ...auth(), "Content-Type": "application/json" }, body: JSON.stringify(c) }).then(json<Colaborador>),
  editarColaborador: (id: string, c: Partial<Colaborador>) =>
    fetch(`/api/dashboard/base/${encodeURIComponent(id)}`, { method: "PUT", headers: { ...auth(), "Content-Type": "application/json" }, body: JSON.stringify(c) }).then(json<Colaborador>),
  excluirColaborador: (id: string) =>
    fetch(`/api/dashboard/base/${encodeURIComponent(id)}`, { method: "DELETE", headers: auth() }).then(json<{ ok: boolean }>),
  gerenteEmLote: (gerencia: string, base: string, gerente: string) =>
    fetch("/api/dashboard/base/gerente", { method: "POST", headers: { ...auth(), "Content-Type": "application/json" }, body: JSON.stringify({ gerencia, base, gerente }) }).then(json<{ atualizados: number }>),
  importarBase: (arquivo: File, aplicar: boolean, ausentes: AusentesAcao) =>
    fetch(`/api/dashboard/base/importar?aplicar=${aplicar ? 1 : 0}&ausentes=${ausentes}&nome=${encodeURIComponent(arquivo.name)}`,
      { method: "POST", headers: auth(), body: arquivo }).then(json<ImportacaoRes>),
  /* ---- Insights: eficácia da Escola x sinistros ---- */
  insights: (f: { base: string; gerencia: string; coordenador: string }) => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    return fetch(`/api/dashboard/insights${q.size ? `?${q}` : ""}`, { headers: auth(), cache: "no-store" }).then(json<InsightsRes>);
  },
  /* ---- Usuários: credenciais de acesso (administrador) ---- */
  usuarios: () => fetch("/api/dashboard/usuarios", { headers: auth(), cache: "no-store" }).then(json<UsuariosRes>),
  criarUsuario: (u: UsuarioForm) =>
    fetch("/api/dashboard/usuarios", { method: "POST", headers: { ...auth(), "Content-Type": "application/json" }, body: JSON.stringify(u) }).then(json<Usuario>),
  editarUsuario: (id: string, u: UsuarioForm) =>
    fetch(`/api/dashboard/usuarios/${encodeURIComponent(id)}`, { method: "PUT", headers: { ...auth(), "Content-Type": "application/json" }, body: JSON.stringify(u) }).then(json<Usuario>),
  excluirUsuario: (id: string) =>
    fetch(`/api/dashboard/usuarios/${encodeURIComponent(id)}`, { method: "DELETE", headers: auth() }).then(json<{ ok: boolean }>),
  /* ---- Mapa de calor: Escola x sinistros de trânsito ---- */
  mapaCalor: () => fetch("/api/dashboard/mapa-calor", { headers: auth(), cache: "no-store" }).then(json<MapaCalorRes>),
  importarExcessos: (arquivo: File, aplicar: boolean) =>
    fetch(`/api/dashboard/excessos/importar?aplicar=${aplicar ? 1 : 0}&nome=${encodeURIComponent(arquivo.name)}`,
      { method: "POST", headers: auth(), body: arquivo }).then(json<ImportacaoExcessosRes>),
  importarSinistros: (arquivo: File, aplicar: boolean) =>
    fetch(`/api/dashboard/sinistros/importar?aplicar=${aplicar ? 1 : 0}&nome=${encodeURIComponent(arquivo.name)}`,
      { method: "POST", headers: auth(), body: arquivo }).then(json<ImportacaoSinistrosRes>),
  /* ---- Banco de dados das provas: editar / excluir (administrador) ---- */
  editarProva: (tipo: "teorica" | "pratica", id: string, corpo: object) =>
    fetch(`/api/dashboard/provas/${tipo}/${encodeURIComponent(id)}`, { method: "PUT", headers: { ...auth(), "Content-Type": "application/json" }, body: JSON.stringify(corpo) }).then(json<{ ok: boolean }>),
  excluirProva: (tipo: "teorica" | "pratica", id: string) =>
    fetch(`/api/dashboard/provas/${tipo}/${encodeURIComponent(id)}`, { method: "DELETE", headers: auth() }).then(json<{ ok: boolean }>),
  cruzamento: (demo: boolean) =>
    fetch(`/api/dashboard/cruzamento${demo ? "?demo=1" : ""}`, { headers: auth(), cache: "no-store" }).then(json<CruzamentoRes>),
  aderencia: () => fetch("/api/dashboard/aderencia", { headers: auth(), cache: "no-store" }).then(json<AderenciaRes>),
  cobertura: () => fetch("/api/dashboard/cobertura", { headers: auth(), cache: "no-store" }).then(json<CoberturaRes>),
  pratica: (demo: boolean) =>
    fetch(`/api/dashboard/pratica${demo ? "?demo=1" : ""}`, { headers: auth(), cache: "no-store" }).then(json<DashboardPraticaRes>),
};

/** Intervalo de atualização automática dos relatórios (ms). */
export const INTERVALO_MS = 5000;

/**
 * Busca os dados e os atualiza sozinho: a cada poucos segundos e quando a aba volta ao foco.
 * Só troca o estado quando algo mudou, para os gráficos não "piscarem".
 */
export function useAtualizacao<T>(buscar: () => Promise<T>, chave: string) {
  const [dados, setDados] = useState<T>();
  const [erro, setErro] = useState<string>();
  const [atualizadoEm, setAtualizadoEm] = useState<Date>();
  const ultimo = useRef("");
  const buscarRef = useRef(buscar);
  buscarRef.current = buscar;

  const carregar = useCallback(async () => {
    try {
      const novo = await buscarRef.current();
      const txt = JSON.stringify(novo);
      if (txt !== ultimo.current) { ultimo.current = txt; setDados(novo); }
      setErro(undefined);
      setAtualizadoEm(new Date());
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Sessão")) { sessao.limpar(); window.location.assign(`${import.meta.env.BASE_URL}login`); return; }
      setErro(msg);
    }
  }, []);

  useEffect(() => {
    ultimo.current = ""; setDados(undefined); setErro(undefined);
    void carregar();
    const t = window.setInterval(() => { if (!document.hidden) void carregar(); }, INTERVALO_MS);
    const vis = () => { if (!document.hidden) void carregar(); };
    document.addEventListener("visibilitychange", vis);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [chave, carregar]);

  return { dados, erro, atualizadoEm };
}
