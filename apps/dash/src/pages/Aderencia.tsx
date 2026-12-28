import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { PROGRAMAS, type ImportacaoExcessosRes, type Programa, type RegistroAderencia } from "@ebc/shared";
import { CabecalhoPagina } from "../components/Layout";
import { Painel, fmt } from "../components/Graficos";
import { api, sessao, useAtualizacao } from "../lib/api";
import { BotaoFotografia, type FotoPainel } from "../lib/fotografia";
import { Modal } from "./Configuracao";
import { Indicadores, SEM, ordenarStatus, rotuloStatus, siglaBase } from "../lib/filtros";

type Modo = "total" | "igual";
type Resultado = "melhorou" | "manteve" | "piorou" | "sem";
type Linha = RegistroAderencia & {
  /** Data da primeira participação no programa filtrado. */
  marco: string;
  baseK: string; gerK: string; coordK: string; statusK: string;
  /** false = sem janela de comparação (modo "janela igual"). */
  valida: boolean;
  sinA: number; sinD: number; excA: number; excD: number; antes: number; depois: number; noDia: number; resultado: Resultado;
  /** Desvios contados (dentro do período comparado), cada um de um lado do marco. */
  eventos: Evento[];
};
type Evento = RegistroAderencia["detalhes"][number] & { lado: "antes" | "depois" };

const sel = "inp !py-2.5 !text-sm";
const PASSO = 100;
const COR_ANTES = "var(--w)", COR_DEPOIS = "var(--p)";
const ROTULO: Record<Resultado, string> = { melhorou: "Melhorou", manteve: "Manteve", piorou: "Piorou", sem: "Sem ocorrências" };
const COR: Record<Resultado, string> = { melhorou: "var(--p)", manteve: "var(--w)", piorou: "var(--d)", sem: "var(--surface-3)" };
const CHIP: Record<Resultado, string> = { melhorou: "chip-ok", manteve: "chip-warn", piorou: "chip-bad", sem: "" };
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const dia = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
const brData = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const MES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const rotuloMes = (m: string) => `${MES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;

/** Conta os desvios de cada lado do marco (data da primeira participação no programa). */
function comparar(r: RegistroAderencia & { marco: string }, modo: Modo, inicio: string | null, fim: string): Omit<Linha, keyof RegistroAderencia | "marco" | "baseK" | "gerK" | "coordK" | "statusK"> {
  const m = dia(r.marco);
  let de = -Infinity, ate = Infinity, valida = true;
  if (modo === "igual") {
    const w = Math.min(inicio ? m - dia(inicio) : 0, dia(fim) - m);
    valida = w > 0; de = m - w; ate = m + w;
  }
  const conta = (xs: string[]) => {
    let a = 0, d = 0, n = 0;
    for (const x of xs) { const v = dia(x); if (v < m) { if (v >= de) a++; } else if (v > m) { if (v <= ate) d++; } else n++; }
    return [a, d, n] as const;
  };
  const [sinA, sinD, n1] = conta(r.sinistros), [excA, excD, n2] = conta(r.excessos);
  const antes = valida ? sinA + excA : 0, depois = valida ? sinD + excD : 0;
  const resultado: Resultado = antes === 0 && depois === 0 ? "sem" : depois < antes ? "melhorou" : depois > antes ? "piorou" : "manteve";
  const eventos: Evento[] = valida ? r.detalhes.flatMap((e): Evento[] => {
    const v = dia(e.data);
    return v < m && v >= de ? [{ ...e, lado: "antes" }] : v > m && v <= ate ? [{ ...e, lado: "depois" }] : [];
  }) : [];
  return { eventos, valida, sinA: valida ? sinA : 0, sinD: valida ? sinD : 0, excA: valida ? excA : 0, excD: valida ? excD : 0, antes, depois, noDia: n1 + n2, resultado };
}

const reducao = (antes: number, depois: number) => (antes > 0 ? ((antes - depois) / antes) * 100 : null);

/** "▼ 68%" em verde quando caiu, "▲ 20%" em vermelho quando subiu. */
function Variacao({ antes, depois }: { antes: number; depois: number }) {
  const r = reducao(antes, depois);
  if (r === null) return <span className="faint text-xs">{depois > 0 ? "novos" : "—"}</span>;
  if (r === 0) return <span className="muted text-xs font-bold">= 0%</span>;
  return <span className="text-xs font-bold" style={{ color: r > 0 ? "var(--p)" : "var(--d)", fontVariantNumeric: "tabular-nums" }}>{r > 0 ? "▼" : "▲"} {fmt(Math.abs(r), 0)}%</span>;
}

type Detalhe = { titulo: string; alvo: string; pessoas: { nome: string; base: string; marco: string; eventos: Evento[] }[] };
type Lado = Evento["lado"];
const LADOS: Lado[] = ["antes", "depois"];
const LARGURA_COLUNA = 300;
const doLado = (pessoas: Detalhe["pessoas"], lado: Lado) =>
  pessoas.map((p) => ({ ...p, eventos: p.eventos.filter((e) => e.lado === lado) })).filter((p) => p.eventos.length);

/** Desvios lado a lado: antes da Escola à esquerda, depois à direita. `colunas` = subcolunas de cada lado. */
function ListaDesvios({ pessoas, colunas, alvo }: { pessoas: Detalhe["pessoas"]; colunas: Record<Lado, number>; alvo: string }) {
  return (
    <div className="grid gap-x-5 gap-y-3" style={{ gridTemplateColumns: window.innerWidth >= 640 ? `minmax(0,${colunas.antes}fr) minmax(0,${colunas.depois}fr)` : "minmax(0,1fr)" }}>
      {LADOS.map((lado, i) => {
        const lista = doLado(pessoas, lado), total = lista.reduce((s, p) => s + p.eventos.length, 0);
        const cor = lado === "antes" ? COR_ANTES : COR_DEPOIS;
        return (
          <div key={lado} className={i ? "sm:border-l sm:pl-5" : ""} style={{ borderColor: "var(--border-2)" }}>
            <p className="mb-2 flex items-center gap-2 pb-1 text-xs font-extrabold" style={{ borderBottom: `2px solid ${cor}` }}>
              {lado === "antes" ? "Antes" : "Depois"} {alvo} <span className="faint font-semibold">{total} desvio{total === 1 ? "" : "s"}</span>
            </p>
            {!lista.length ? <p className="faint text-xs">Nenhum desvio.</p> : (
              <ul style={{ columnCount: colunas[lado], columnGap: "1.25rem" }}>
                {lista.map((p) => (
                  <li key={p.nome} className="mb-2 text-[0.72rem] leading-snug" style={{ breakInside: "avoid" }}>
                    <p className="font-bold">{p.nome}</p>
                    <p className="faint">{p.base} · participou em {brData(p.marco)}</p>
                    {p.eventos.map((e, n) => (
                      <p key={n} className="mt-0.5"><strong>{brData(e.data)}</strong> — {e.tipo === "sinistro" ? "Sinistro: " : "Excesso de velocidade: "}{e.texto.replace("envolvidos: ", "").replace("gravidade: ", "")}</p>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Quantas subcolunas cada lado precisa para o cartão mostrar tudo sem rolagem, respeitando a largura da tela. */
function colunasPara(pessoas: Detalhe["pessoas"]): Record<Lado, number> {
  const alvo = Math.max(200, window.innerHeight - 140), cabem = Math.max(2, Math.floor((window.innerWidth - 48) / LARGURA_COLUNA));
  const precisa = (lado: Lado) => {
    const lista = doLado(pessoas, lado);
    const linhas = lista.reduce((s, p) => s + 2 + p.eventos.length * 2, 0);
    return Math.max(1, Math.min(Math.ceil((linhas * 16) / alvo), lista.length || 1));
  };
  const c = { antes: precisa("antes"), depois: precisa("depois") };
  while (c.antes + c.depois > cabem && (c.antes > 1 || c.depois > 1)) c[c.antes >= c.depois ? "antes" : "depois"]--;
  return c;
}

/** Cartão ao passar o mouse: quais foram os desvios e de quem. Cresce em colunas e, se ainda assim não couber, reduz a escala. */
function CartaoDesvios({ x, y, titulo, pessoas, alvo }: Detalhe & { x: number; y: number }) {
  const ref = useRef<HTMLDivElement>(null), miolo = useRef<HTMLDivElement>(null);
  const colunas = colunasPara(pessoas), largura = (colunas.antes + colunas.depois) * LARGURA_COLUNA;
  useLayoutEffect(() => {
    const c = ref.current!, m = miolo.current!;
    m.style.zoom = "1";
    const escala = Math.min(1, (window.innerHeight - 48) / m.offsetHeight);
    m.style.zoom = String(escala);
    const { width: w, height: h } = c.getBoundingClientRect();
    const direita = x + 16 + w <= window.innerWidth - 8, esquerda = x - 16 - w >= 8;
    c.style.left = `${direita ? x + 16 : esquerda ? x - 16 - w : Math.max(8, (window.innerWidth - w) / 2)}px`;
    c.style.top = `${Math.max(8, Math.min(y + 16, window.innerHeight - 8 - h))}px`;
    c.style.visibility = "visible";
  }, [x, y, titulo, largura]);
  return createPortal(
    <div ref={ref} className="tip" style={{ left: 0, top: 0, visibility: "hidden", maxWidth: "none", background: "var(--surface)" }} role="tooltip">
      <div ref={miolo} style={{ width: largura }}>
        <p className="tip-t"><span>{titulo}</span></p>
        <ListaDesvios pessoas={pessoas} colunas={colunas} alvo={alvo} />
      </div>
    </div>,
    document.body,
  );
}

/** "1 sinistro · 2 excessos de velocidade" (o título do cartão na lista). */
function resumoDesvios(l: Linha) {
  const n = (t: Evento["tipo"]) => l.eventos.filter((e) => e.tipo === t).length;
  const s = n("sinistro"), x = n("excesso");
  return [s && `${s} sinistro${s === 1 ? "" : "s"}`, x && `${x} excesso${x === 1 ? "" : "s"} de velocidade`].filter(Boolean).join(" · ") || "Sem desvios";
}

/** Junta, por colaborador, os desvios do tipo pedido; quem teve desvio depois da Escola vem primeiro. */
function envolvidos(linhas: Linha[], tipo?: Evento["tipo"]): Detalhe["pessoas"] {
  return linhas.map((l) => ({
    nome: l.nome, base: l.baseK, marco: l.marco,
    eventos: l.eventos.filter((e) => !tipo || e.tipo === tipo).sort((a, b) => b.data.localeCompare(a.data)),
  })).filter((p) => p.eventos.length)
    .sort((a, b) => Number(b.eventos.some((e) => e.lado === "depois")) - Number(a.eventos.some((e) => e.lado === "depois")) || b.eventos.length - a.eventos.length || a.nome.localeCompare(b.nome));
}

/** Duas barras: antes e depois, na mesma escala. */
function Par({ antes, depois, max, rotulo, sub, colunaRot = "9rem", ...mouse }: { antes: number; depois: number; max: number; rotulo: string; sub?: string; colunaRot?: string } & React.HTMLAttributes<HTMLDivElement>) {
  const barra = (v: number, cor: string, txt: string) => (
    <div className="flex items-center gap-2">
      <span className="block h-3.5 rounded-sm" style={{ width: `${(v / Math.max(max, 1)) * 100}%`, minWidth: v ? 3 : 0, background: cor }} />
      <span className="text-xs" style={{ fontVariantNumeric: "tabular-nums" }}><strong>{v}</strong> <span className="faint">{txt}</span></span>
    </div>
  );
  return (
    <div {...mouse} tabIndex={0} className="grid cursor-help items-center gap-3 rounded-md py-1.5" style={{ gridTemplateColumns: `${colunaRot} minmax(0,1fr) 4.5rem` }}>
      <div className="text-sm font-semibold">{rotulo}{sub && <span className="faint block text-[0.7rem] font-normal">{sub}</span>}</div>
      <div className="space-y-1">{barra(antes, COR_ANTES, "antes")}{barra(depois, COR_DEPOIS, "depois")}</div>
      <div className="text-right"><Variacao antes={antes} depois={depois} /></div>
    </div>
  );
}

const Legenda = ({ alvo }: { alvo: string }) => (
  <div className="mb-2 flex items-center gap-4 text-xs">
    <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm" style={{ background: COR_ANTES }} />Antes {alvo}</span>
    <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm" style={{ background: COR_DEPOIS }} />Depois {alvo}</span>
  </div>
);

/** Importa a aba "Banco" da planilha de excesso de velocidade: primeiro a prévia, depois a confirmação. */
function ImportarExcessos({ onFechar }: { onFechar: () => void }) {
  const [arquivo, setArquivo] = useState<File>();
  const [previa, setPrevia] = useState<ImportacaoExcessosRes>();
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string>();
  async function rodar(aplicar: boolean) {
    if (!arquivo) return;
    setErro(undefined); setOcupado(true);
    try { setPrevia(await api.importarExcessos(arquivo, aplicar)); }
    catch (e) { setErro((e as Error).message); }
    finally { setOcupado(false); }
  }
  const lista = (titulo: string, itens: string[]) => itens.length > 0 && (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold">{titulo} ({itens.length})</summary>
      <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto pl-1 text-xs">{itens.map((t) => <li key={t} className="muted">{t}</li>)}</ul>
    </details>
  );
  return (
    <Modal titulo="Importar excessos de velocidade" onFechar={onFechar} largo>
      <div className="space-y-4">
        <p className="muted text-sm">Envie a planilha <strong>.xlsx</strong> com a aba <strong>Banco</strong> (colunas DATA, PLACA, CONDUTOR…). Ela <strong>substitui</strong> os excessos atuais. Nada muda até você confirmar.</p>
        <div className="flex flex-wrap items-center gap-3">
          <input type="file" accept=".xlsx" onChange={(e) => { setArquivo(e.target.files?.[0]); setPrevia(undefined); setErro(undefined); }} className="text-sm" />
          <button className="btn btn-g !py-2 !text-sm" onClick={() => rodar(false)} disabled={!arquivo || ocupado}>Analisar planilha</button>
        </div>
        {erro && <p className="alert af" role="alert">{erro}</p>}
        {previa && (
          <div className="af space-y-3">
            <p className="text-sm"><strong>{previa.eventos}</strong> excessos na planilha, <strong>{previa.registros}</strong> registros por condutor ({previa.compartilhados} com dois condutores).</p>
            <p className="text-sm">Ligados ao cadastro: <strong>{previa.vinculados.exato}</strong> exatos, <strong>{previa.vinculados.aproximado}</strong> aproximados e <strong>{previa.vinculados.nenhum}</strong> sem cadastro.</p>
            {lista("Nomes ligados por aproximação: confira", previa.aproximados.map((a) => `${a.nome} → ${a.colaborador}`))}
            {lista("Sem cadastro na base (não entram)", previa.semVinculo)}
            {lista("Linhas ignoradas", previa.ignorados)}
            {previa.aplicada ? (
              <p className="chip chip-ok" role="status" style={{ padding: ".6rem .9rem" }}>Importação concluída.</p>
            ) : (
              <div className="flex justify-end gap-3">
                <button className="btn btn-g" onClick={onFechar} disabled={ocupado}>Cancelar</button>
                <button className="btn btn-p" onClick={() => rodar(true)} disabled={ocupado}>Importar {previa.registros} registros</button>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Desvios antes x depois da Escola do Bom Condutor, só para quem já passou por ela. */
export default function Aderencia() {
  const { dados, erro, atualizadoEm } = useAtualizacao(() => api.aderencia(), "aderencia");
  const [base, setBase] = useState("");
  const [gerencia, setGerencia] = useState("");
  const [coord, setCoord] = useState("");
  const [status, setStatus] = useState("");
  const [modo, setModo] = useState<Modo>("total");
  const [programa, setPrograma] = useState<Programa>(PROGRAMAS[0]);
  const ehEscola = programa === PROGRAMAS[0];
  const alvo = ehEscola ? "da Escola" : "da ação";
  const [res, setRes] = useState<Resultado | "">("");
  const [busca, setBusca] = useState("");
  const [mostrar, setMostrar] = useState(PASSO);
  useEffect(() => { setMostrar(PASSO); }, [base, gerencia, coord, status, programa, modo, res, busca]);
  const [tip, setTip] = useState<(Detalhe & { x: number; y: number }) | null>(null);
  const [aberto, setAberto] = useState<Detalhe | null>(null);
  const [importando, setImportando] = useState(false);
  const papel = sessao.get()?.papel;
  const ehAdmin = !papel || papel === "admin";
  /** Eventos de mouse, toque e teclado que abrem o cartão de uma barra. */
  const dica = (titulo: string, linhas: () => Linha[], tipo?: Evento["tipo"]) => {
    const abrir = (x: number, y: number) => setTip({ titulo, alvo, pessoas: envolvidos(linhas(), tipo), x, y });
    const mouse = (e: MouseEvent) => abrir(e.clientX, e.clientY);
    return {
      onMouseEnter: mouse, onMouseMove: mouse, onMouseLeave: () => setTip(null),
      // clique ou toque: a mesma lista numa janela com rolagem (telas pequenas)
      onClick: () => { setTip(null); setAberto({ titulo, alvo, pessoas: envolvidos(linhas(), tipo) }); },
      onKeyDown: (e: { key: string }) => { if (e.key === "Enter") { setTip(null); setAberto({ titulo, alvo, pessoas: envolvidos(linhas(), tipo) }); } },
      onFocus: (e: { currentTarget: HTMLElement }) => { const r = e.currentTarget.getBoundingClientRect(); abrir(r.left + 24, r.bottom - 8); },
      onBlur: () => setTip(null),
    };
  };

  const todas: Linha[] = useMemo(() => {
    if (!dados) return [];
    // nas janelas iguais só vale o período em que todas as fontes (sinistros e excessos) têm dados
    const inicio = dados.periodo.inicioComum ? `${dados.periodo.inicioComum.slice(0, 7)}-01` : null;
    return dados.registros.flatMap((x) => (x.marcos[programa] ? [{ ...x, marco: x.marcos[programa] }] : [])).map((r) => ({
      ...r, baseK: siglaBase(r.base), gerK: r.gerencia ?? SEM, coordK: r.coordenador ?? SEM, statusK: r.situacaoColab ?? "ATIVO",
      ...comparar(r, modo, inicio, dados.periodo.fim),
    }));
  }, [dados, modo, programa]);

  const bases = [...new Set(todas.map((l) => l.baseK))].sort();
  const gerencias = [...new Set(todas.map((l) => l.gerK))].sort();
  const coords = [...new Set(todas.map((l) => l.coordK))].sort();
  const situacoes = ordenarStatus([...new Set(todas.map((l) => l.statusK))]);

  const filtradas = todas.filter((l) => (!base || l.baseK === base) && (!gerencia || l.gerK === gerencia) && (!coord || l.coordK === coord) && (!status || l.statusK === status));
  const analisadas = filtradas.filter((l) => l.valida);
  const semJanela = filtradas.length - analisadas.length;
  const soma = (f: (l: Linha) => number) => analisadas.reduce((s, l) => s + f(l), 0);
  const tot = { sinA: soma((l) => l.sinA), sinD: soma((l) => l.sinD), excA: soma((l) => l.excA), excD: soma((l) => l.excD), antes: soma((l) => l.antes), depois: soma((l) => l.depois), noDia: soma((l) => l.noDia) };
  const contagem = (x: Resultado) => analisadas.filter((l) => l.resultado === x).length;
  const comOcorr = analisadas.length - contagem("sem");

  const porMes = useMemo(() => {
    const m = new Map<string, { colabs: number; antes: number; depois: number }>();
    for (const l of analisadas) {
      const k = l.marco.slice(0, 7), x = m.get(k) ?? m.set(k, { colabs: 0, antes: 0, depois: 0 }).get(k)!;
      x.colabs++; x.antes += l.antes; x.depois += l.depois;
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [analisadas]); // eslint-disable-line react-hooks/exhaustive-deps

  const visiveis = analisadas.filter((l) => (res ? l.resultado === res : true) && (!busca || norm(`${l.nome} ${l.matricula ?? ""}`).includes(norm(busca))))
    .sort((a, b) => (b.antes + b.depois) - (a.antes + a.depois) || a.nome.localeCompare(b.nome));

  const temExc = !!dados?.temExcessos;
  const maxGlobal = Math.max(tot.sinA, tot.sinD, tot.excA, tot.excD, tot.antes, tot.depois, 1);
  const maxMes = Math.max(...porMes.flatMap(([, v]) => [v.antes, v.depois]), 1);
  const filtrando = !!(base || gerencia || coord || status || !ehEscola || modo !== "total");
  const red = (a: number, d: number) => { const r = reducao(a, d); return r === null ? "—" : r >= 0 ? `${fmt(r, 0)}%` : `+${fmt(-r, 0)}%`; };
  const corRed = (a: number, d: number) => { const r = reducao(a, d); return r === null ? "var(--fg-muted)" : r > 0 ? "var(--p)" : r < 0 ? "var(--d)" : "var(--w)"; };

  const corFoto = (a: number, d: number) => ((reducao(a, d) ?? 0) >= 0 ? "verde" : "vermelho") as "verde" | "vermelho";
  /** Uma única imagem 16:9, em três colunas: global, resultado por colaborador e desvios por mês. */
  const montarFoto = () => {
    const partes = [base && `Base ${base}`, gerencia && `Gerência ${gerencia}`, coord && `Coordenador ${coord}`, status && `Colaborador ${rotuloStatus(status).toLowerCase()}`].filter(Boolean) as string[];
    partes.push(modo === "igual" ? "Janelas iguais antes e depois" : "Todo o período registrado");
    const global: FotoPainel = { titulo: `Antes x depois ${alvo} — global`, tipo: "pares", itens: [
      { rotulo: "Sinistros", sub: "de trânsito", antes: tot.sinA, depois: tot.sinD },
      ...(temExc ? [{ rotulo: "Excesso de velocidade", antes: tot.excA, depois: tot.excD }] : []),
      { rotulo: "Total", sub: temExc ? "todos os desvios" : "só sinistros", antes: tot.antes, depois: tot.depois },
    ] };
    const resultado: FotoPainel = { titulo: "Resultado por colaborador", tipo: "empilhada", partes: [
      { rotulo: "Melhorou", valor: contagem("melhorou"), cor: "verde" }, { rotulo: "Manteve", valor: contagem("manteve"), cor: "ambar" },
      { rotulo: "Piorou", valor: contagem("piorou"), cor: "vermelho" }, { rotulo: "Sem ocorrências", valor: contagem("sem"), cor: "neutro" },
    ] };
    const meses: FotoPainel = { titulo: "Desvios por mês de participação", tipo: "pares",
      itens: porMes.map(([m, v]) => ({ rotulo: rotuloMes(m), sub: `${v.colabs} colaborador${v.colabs === 1 ? "" : "es"}`, antes: v.antes, depois: v.depois })) };
    return {
      titulo: "Indicadores de", destaque: "aderência", filtros: `${programa} · ${partes.join(" · ")}`,
      kpis: [
        { rot: "Colaboradores analisados", val: String(analisadas.length), cor: "azul" as const },
        { rot: `Sinistros — redução (${tot.sinA} → ${tot.sinD})`, val: red(tot.sinA, tot.sinD), cor: corFoto(tot.sinA, tot.sinD) },
        { rot: "Excesso de velocidade", val: temExc ? red(tot.excA, tot.excD) : "Aguardando", cor: "suave" as const },
        { rot: `Redução global (${tot.antes} → ${tot.depois})`, val: red(tot.antes, tot.depois), cor: corFoto(tot.antes, tot.depois) },
      ],
      paginas: [[global, resultado, meses]], arquivo: "fotografia-aderencia",
    };
  };

  return (
    <section className="space-y-5">
      <CabecalhoPagina titulo="Indicadores de" destaque="aderência" sub={`Desvios antes x depois: ${programa}, só de quem participou.`} atualizadoEm={atualizadoEm}>
        {dados && dados.temSinistros && analisadas.length > 0 && <BotaoFotografia montar={montarFoto} />}
        {ehAdmin && <button type="button" className="btn btn-g !px-3.5 !py-2 !text-sm" onClick={() => setImportando(true)}>Importar excessos</button>}
      </CabecalhoPagina>

      <div className="card au d1 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <label className="text-xs font-semibold">Programa
            <select value={programa} onChange={(e) => setPrograma(e.target.value as Programa)} className={`${sel} mt-1`}>{PROGRAMAS.map((p) => <option key={p}>{p}</option>)}</select>
          </label>
          <label className="text-xs font-semibold">Base
            <select value={base} onChange={(e) => setBase(e.target.value)} className={`${sel} mt-1`}><option value="">Todas</option>{bases.map((b) => <option key={b}>{b}</option>)}</select>
          </label>
          <label className="text-xs font-semibold">Gerência
            <select value={gerencia} onChange={(e) => setGerencia(e.target.value)} className={`${sel} mt-1`}><option value="">Todas</option>{gerencias.map((g) => <option key={g}>{g}</option>)}</select>
          </label>
          <label className="text-xs font-semibold">Coordenador
            <select value={coord} onChange={(e) => setCoord(e.target.value)} className={`${sel} mt-1`}><option value="">Todos</option>{coords.map((g) => <option key={g}>{g}</option>)}</select>
          </label>
          <label className="text-xs font-semibold">Situação do colab.
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${sel} mt-1`}><option value="">Todas</option>{situacoes.map((s) => <option key={s} value={s}>{rotuloStatus(s)}</option>)}</select>
          </label>
          <label className="text-xs font-semibold">Período comparado
            <select value={modo} onChange={(e) => setModo(e.target.value as Modo)} className={`${sel} mt-1`}>
              <option value="total">Todo o período registrado</option><option value="igual">Janelas iguais (antes = depois)</option>
            </select>
          </label>
        </div>
        {filtrando && (
          <div className="af mt-3 flex items-center gap-3 text-xs">
            <span className="muted">Mostrando <strong style={{ color: "var(--fg)" }}>{filtradas.length}</strong> colaboradores</span>
            <button className="link" onClick={() => { setBase(""); setGerencia(""); setCoord(""); setStatus(""); setPrograma(PROGRAMAS[0]); setModo("total"); }}>Voltar ao padrão</button>
          </div>
        )}
      </div>

      {erro && <p className="alert af" role="alert">{erro}</p>}
      {!dados && !erro && <div className="grid gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((n) => <div key={n} className="skel" style={{ height: 96 }} />)}</div>}

      {dados && !dados.temSinistros && (
        <p className="alert af" role="status">Ainda não há sinistros de trânsito importados. Importe a planilha de registros de acidente na aba Mapa de calor para ver o antes x depois.</p>
      )}

      {dados && (
        <>
          <Indicadores itens={[
            { rot: `Colaboradores analisados · ${comOcorr} com ocorrência`, val: fmt(analisadas.length, 0), cor: "var(--i)" },
            { rot: `Sinistros — redução (${tot.sinA} antes → ${tot.sinD} depois)`, val: red(tot.sinA, tot.sinD), cor: corRed(tot.sinA, tot.sinD) },
            { rot: temExc ? `Excesso de velocidade — redução (${tot.excA} → ${tot.excD})` : "Excesso de velocidade", val: temExc ? red(tot.excA, tot.excD) : "Aguardando", cor: temExc ? corRed(tot.excA, tot.excD) : "var(--surface-3)" },
            { rot: `Redução global (${tot.antes} antes → ${tot.depois} depois)`, val: red(tot.antes, tot.depois), cor: corRed(tot.antes, tot.depois) },
          ]} />

          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Painel titulo={`Antes x depois ${alvo} — global`}>
              <Legenda alvo={alvo} />
              <Par {...dica("Sinistros de trânsito", () => analisadas, "sinistro")} rotulo="Sinistros de trânsito" antes={tot.sinA} depois={tot.sinD} max={maxGlobal} />
              {temExc
                ? <Par {...dica("Excesso de velocidade", () => analisadas, "excesso")} rotulo="Excesso de velocidade" antes={tot.excA} depois={tot.excD} max={maxGlobal} />
                : <p className="faint py-2 text-xs">Excesso de velocidade: aguardando a planilha (entra aqui e no total assim que for importada).</p>}
              <div className="mt-1 border-t pt-1" style={{ borderColor: "var(--border)" }}>
                <Par {...dica("Total de desvios", () => analisadas)} rotulo="Total de desvios" sub={temExc ? "sinistros + excesso" : "só sinistros, por enquanto"} antes={tot.antes} depois={tot.depois} max={maxGlobal} />
              </div>
            </Painel>

            <Painel titulo="Resultado por colaborador">
              {analisadas.length === 0 ? <p className="faint grid min-h-[8rem] place-items-center text-sm">Nenhum colaborador no filtro.</p> : (
                <>
                  <div className="flex h-7 overflow-hidden rounded-md" role="img" aria-label="Resultado por colaborador">
                    {(["melhorou", "manteve", "piorou", "sem"] as Resultado[]).map((x) => contagem(x) > 0 && (
                      <span key={x} className="grid place-items-center text-xs font-bold" title={`${ROTULO[x]}: ${contagem(x)}`}
                        style={{ width: `${(contagem(x) / analisadas.length) * 100}%`, background: COR[x], color: x === "sem" ? "var(--fg-muted)" : "var(--p-fg)", minWidth: 2 }}>
                        {contagem(x) / analisadas.length > 0.06 ? contagem(x) : ""}
                      </span>
                    ))}
                  </div>
                  <ul className="mt-3 divide-y text-sm" style={{ borderColor: "var(--border)" }}>
                    {(["melhorou", "manteve", "piorou", "sem"] as Resultado[]).map((x) => (
                      <li key={x}>
                        <button type="button" onClick={() => setRes(res === x ? "" : x)} aria-pressed={res === x}
                          className="flex w-full items-center gap-2 px-1 py-1.5 text-left" style={{ border: 0, background: res === x ? "var(--surface-2)" : "transparent", color: "inherit", font: "inherit", cursor: "pointer" }}>
                          <span className="inline-block h-3 w-3 rounded-sm" style={{ background: COR[x], border: x === "sem" ? "1px solid var(--border)" : 0 }} />
                          <span className="flex-1">{ROTULO[x]}</span>
                          <strong style={{ fontVariantNumeric: "tabular-nums" }}>{contagem(x)}</strong>
                          <span className="faint w-14 text-right text-xs">{fmt(analisadas.length ? (contagem(x) / analisadas.length) * 100 : 0)}%</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="faint mt-2 text-xs">Clique numa linha para filtrar a lista abaixo.</p>
                </>
              )}
            </Painel>
          </div>

          <Painel titulo="Desvios antes x depois, por mês de participação">
            {porMes.length === 0 ? <p className="faint grid min-h-[6rem] place-items-center text-sm">Sem dados para os filtros.</p> : (
              <>
                <Legenda alvo={alvo} />
                {porMes.map(([m, v]) => <Par key={m} {...dica(`Participaram em ${rotuloMes(m)}`, () => analisadas.filter((l) => l.marco.startsWith(m)))} rotulo={rotuloMes(m)} sub={`${v.colabs} colaborador${v.colabs === 1 ? "" : "es"}`} antes={v.antes} depois={v.depois} max={maxMes} colunaRot="7.5rem" />)}
              </>
            )}
          </Painel>

          <section className="card au p-4 sm:p-5">
            <div className="mb-4 grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
              <p className="text-sm font-semibold">Colaboradores {res ? <>· <span className={`chip ${CHIP[res]} !py-0.5`}>{ROTULO[res]}</span> <button className="link text-xs" onClick={() => setRes("")}>limpar</button></> : null}</p>
              <label className="text-xs font-semibold">Buscar
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou matrícula" className={`${sel} mt-1`} />
              </label>
            </div>
            {visiveis.length === 0 ? (
              <p className="faint grid min-h-[8rem] place-items-center text-sm">Nenhum colaborador nesta lista.</p>
            ) : (
              <div className="tabela-wrap">
                <table className="tabela">
                  <thead><tr><th>Colaborador</th><th>Base</th><th>Gerência</th><th>Coordenador</th><th>Participou em</th><th className="text-right">Antes</th><th className="text-right">Depois</th><th>Resultado</th></tr></thead>
                  <tbody>
                    {visiveis.slice(0, mostrar).map((l) => (
                      <tr key={l.colaboradorId} {...dica(resumoDesvios(l), () => [l])} tabIndex={0} className="cursor-help">
                        <td style={{ minWidth: "14rem" }}><span className="font-semibold">{l.nome}</span><span className="faint block text-xs">Mat. {l.matricula ?? l.colaboradorId}</span></td>
                        <td className="whitespace-nowrap font-semibold">{l.baseK}</td>
                        <td className="whitespace-nowrap">{l.gerK}</td>
                        <td className="whitespace-nowrap">{l.coordK}</td>
                        <td className="whitespace-nowrap">{brData(l.marco)}</td>
                        <td className="text-right font-semibold" style={{ fontVariantNumeric: "tabular-nums" }}>{l.antes}</td>
                        <td className="text-right font-semibold" style={{ fontVariantNumeric: "tabular-nums" }}>{l.depois}</td>
                        <td className="whitespace-nowrap"><span className={`chip ${CHIP[l.resultado]} !py-0.5`}>{ROTULO[l.resultado]}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {visiveis.length > mostrar && (
              <div className="mt-4 flex items-center justify-center gap-3 text-sm">
                <span className="muted">Mostrando {mostrar} de {visiveis.length}</span>
                <button className="btn btn-g !px-3 !py-1.5 !text-sm" onClick={() => setMostrar((m) => m + PASSO)}>Mostrar mais</button>
              </div>
            )}
          </section>

          <p className="faint text-xs">
            Só entram colaboradores que {ehEscola ? "já fizeram a prova teórica ou a prática da Escola do Bom Condutor" : `já tiveram avaliação de ${programa}`}; a referência é a data da primeira participação. "Antes" = desvios anteriores a essa data; "depois" = posteriores.
            {modo === "total"
              ? " Neste modo conta todo o período registrado, então quem participou há pouco tempo tem pouco “depois” para comparar; use “Janelas iguais” para comparar períodos do mesmo tamanho."
              : ` No modo janelas iguais cada colaborador é comparado em períodos de mesma duração antes e depois da data${semJanela ? ` (${semJanela} sem período suficiente ficaram de fora)` : ""}.`}
            {" "}Sinistros ligados a nomes que não estão na base não entram.
            {tot.noDia > 0 ? ` ${tot.noDia} desvio(s) ocorreram no mesmo dia da participação e não foram contados.` : ""}
            {dados.periodo.inicio ? ` Período observado: ${brData(dados.periodo.inicio)} a ${brData(dados.periodo.fim)}.` : ""}
          </p>
        </>
      )}
      {importando && createPortal(<ImportarExcessos onFechar={() => setImportando(false)} />, document.body)}
      {tip && !aberto && <CartaoDesvios {...tip} />}
      {aberto && createPortal(
        <Modal titulo={aberto.titulo} largo onFechar={() => setAberto(null)}>
          <ListaDesvios pessoas={aberto.pessoas} colunas={{ antes: 1, depois: 1 }} alvo={aberto.alvo} />
        </Modal>,
        document.body,
      )}
    </section>
  );
}
