import { useEffect, useMemo, useState } from "react";
import type { RegistroCobertura } from "@ebc/shared";
import { CabecalhoPagina } from "../components/Layout";
import { Painel, fmt } from "../components/Graficos";
import { api, useAtualizacao } from "../lib/api";
import { Indicadores, SEM, ordenarStatus, rotuloStatus, siglaBase } from "../lib/filtros";
import { exportarCobertura, type LinhaPessoaCobertura, type LinhaResumoCobertura } from "../lib/planilha";

/** Situação do colaborador em relação à Escola do Bom Condutor. */
type Etapa = "completo" | "parcial" | "complementar" | "sem";
type Linha = RegistroCobertura & { baseK: string; gerK: string; coordK: string; statusK: string; etapa: Etapa };
type Regra = "qualquer" | "escola";
type Lista = "faltam" | "participaram" | "todos";

const ROTULO: Record<Etapa, string> = { completo: "Completo", parcial: "Parcial", complementar: "Só ação complementar", sem: "Sem registro" };
const COR: Record<Etapa, string> = { completo: "var(--p)", parcial: "var(--i)", complementar: "var(--w)", sem: "var(--surface-3)" };
const sel = "inp !py-2.5 !text-sm";
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const PASSO = 100;

/** Completo = teórica + prática da Escola; Parcial = só uma delas; Só complementar = De Olho / Checagem; Sem registro = nada. */
function etapaDe(r: RegistroCobertura): Etapa {
  const t = !!r.teorica, p = !!r.praticaEscola;
  if (t && p) return "completo";
  if (t || p) return "parcial";
  return r.praticaOlho || r.praticaChecagem ? "complementar" : "sem";
}
const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);
const resTeorica = (x: RegistroCobertura["teorica"]) => (x ? (x.ok ? "Aprovado" : "Reprovado") : "—");
const resPratica = (x: RegistroCobertura["praticaEscola"]) => (x ? (x.ok ? "Apto" : "Inapto") : "—");

/** Cobertura por base: quantos colaboradores já passaram pela Escola do Bom Condutor e quantos ainda faltam. */
export default function Cobertura() {
  const { dados, erro, atualizadoEm } = useAtualizacao(() => api.cobertura(), "cobertura");
  const [base, setBase] = useState("");
  const [gerencia, setGerencia] = useState("");
  const [coord, setCoord] = useState("");
  const [status, setStatus] = useState("ATIVO"); // o quadro de referência é o dos colaboradores ativos
  const [regra, setRegra] = useState<Regra>("qualquer");
  const [lista, setLista] = useState<Lista>("faltam");
  const [busca, setBusca] = useState("");
  const [mostrar, setMostrar] = useState(PASSO);
  const [exportando, setExportando] = useState(false);
  const [erroExp, setErroExp] = useState<string>();
  useEffect(() => { setMostrar(PASSO); }, [base, gerencia, coord, status, regra, lista, busca]);

  const todas: Linha[] = useMemo(() => (dados?.registros ?? []).map((r) => ({
    ...r, baseK: siglaBase(r.base), gerK: r.gerencia ?? SEM, coordK: r.coordenador ?? SEM, statusK: r.situacaoColab ?? "ATIVO", etapa: etapaDe(r),
  })), [dados]);

  const gerencias = [...new Set(todas.map((l) => l.gerK))].sort();
  const bases = [...new Set(todas.map((l) => l.baseK))].sort();
  const coords = [...new Set(todas.map((l) => l.coordK))].sort();
  const situacoes = ordenarStatus([...new Set(todas.map((l) => l.statusK))]);

  const semBase = todas.filter((l) => (!gerencia || l.gerK === gerencia) && (!coord || l.coordK === coord) && (!status || l.statusK === status));
  const noQuadro = semBase.filter((l) => !base || l.baseK === base);
  const participou = (l: Linha) => (regra === "qualquer" ? l.etapa !== "sem" : l.etapa === "completo" || l.etapa === "parcial");

  const resumir = (xs: Linha[]) => {
    const por = (e: Etapa) => xs.filter((l) => l.etapa === e).length;
    const participaram = xs.filter(participou).length;
    return { quadro: xs.length, participaram, faltam: xs.length - participaram, pct: pct(participaram, xs.length), completo: por("completo"), parcial: por("parcial"), complementar: por("complementar"), sem: por("sem") };
  };
  const porBase = useMemo(() => {
    const m = new Map<string, Linha[]>();
    for (const l of semBase) (m.get(l.baseK) ?? m.set(l.baseK, []).get(l.baseK)!).push(l);
    return [...m.entries()].map(([b, xs]) => ({ base: b, ...resumir(xs) })).sort((a, b) => b.quadro - a.quadro || a.base.localeCompare(b.base));
  }, [semBase, regra]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = resumir(noQuadro);
  const totalGeral = resumir(semBase);

  const visiveis = noQuadro.filter((l) => (lista === "todos" || (lista === "faltam") === !participou(l)) && (!busca || norm(`${l.nome} ${l.matricula ?? ""} ${l.funcao ?? ""}`).includes(norm(busca))))
    .sort((a, b) => a.nome.localeCompare(b.nome));

  const rotuloEtapa = (l: Linha) => (regra === "escola" && l.etapa === "complementar" ? "Só ação complementar (não conta)" : ROTULO[l.etapa]);
  const pessoa = (l: Linha): LinhaPessoaCobertura => ({
    matricula: l.matricula ?? l.colaboradorId, nome: l.nome, funcao: l.funcao, base: l.baseK, gerencia: l.gerK, coordenador: l.coordK, situacao: rotuloStatus(l.statusK), status: rotuloEtapa(l),
    teorica: resTeorica(l.teorica), praticaEscola: resPratica(l.praticaEscola), deOlho: resPratica(l.praticaOlho), checagem: resPratica(l.praticaChecagem),
  });
  async function exportar() {
    setErroExp(undefined); setExportando(true);
    try {
      const resumo: LinhaResumoCobertura[] = [...porBase.filter((b) => !base || b.base === base), ...(porBase.length > 1 && !base ? [{ base: "TOTAL", ...totalGeral }] : [])]
        .map((b) => ({ base: b.base, quadro: b.quadro, participaram: b.participaram, pct: b.pct, faltam: b.faltam, completo: b.completo, parcial: b.parcial, complementar: b.complementar }));
      const ordenado = [...noQuadro].sort((a, b) => a.baseK.localeCompare(b.baseK) || a.nome.localeCompare(b.nome));
      await exportarCobertura(resumo, ordenado.filter((l) => !participou(l)).map(pessoa), ordenado.filter(participou).map(pessoa));
    } catch (e) { setErroExp(`Não foi possível gerar o Excel: ${(e as Error).message}`); }
    finally { setExportando(false); }
  }

  const filtrando = !!(base || gerencia || coord || status !== "ATIVO" || regra !== "qualquer");
  const maxQuadro = Math.max(...porBase.map((b) => b.quadro), 1);
  const nomeRegra = regra === "qualquer" ? "qualquer ação (Escola, De Olho na Condução ou Checagem in loco)" : "etapas da Escola (teórica ou prática)";

  return (
    <section className="space-y-5">
      <CabecalhoPagina titulo="Cobertura" destaque="por base" sub="Quantos colaboradores já passaram pela Escola do Bom Condutor e quantos ainda faltam." atualizadoEm={atualizadoEm}>
        {dados && (
          <button type="button" className="btn btn-g !px-3.5 !py-2 !text-sm" onClick={exportar} disabled={exportando || noQuadro.length === 0}
            title="Resumo por base + lista de quem falta + lista de quem já participou, com os filtros aplicados">
            {exportando ? <><span className="spinner" /> Gerando…</> : "Exportar Excel (.xlsx)"}
          </button>
        )}
      </CabecalhoPagina>

      <div className="card au d1 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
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
          <label className="col-span-2 text-xs font-semibold md:col-span-3 lg:col-span-1">Conta como participação
            <select value={regra} onChange={(e) => setRegra(e.target.value as Regra)} className={`${sel} mt-1`}>
              <option value="qualquer">Qualquer ação</option><option value="escola">Só etapas da Escola</option>
            </select>
          </label>
        </div>
        {filtrando && (
          <div className="af mt-3 flex items-center gap-3 text-xs">
            <span className="muted">Mostrando <strong style={{ color: "var(--fg)" }}>{noQuadro.length}</strong> colaboradores</span>
            <button className="link" onClick={() => { setBase(""); setGerencia(""); setCoord(""); setStatus("ATIVO"); setRegra("qualquer"); }}>Voltar ao padrão</button>
          </div>
        )}
      </div>

      {erro && <p className="alert af" role="alert">{erro}</p>}
      {erroExp && <p className="alert af" role="alert">{erroExp}</p>}
      {!dados && !erro && <div className="grid gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((n) => <div key={n} className="skel" style={{ height: 96 }} />)}</div>}

      {dados && (
        <>
          <Indicadores itens={[
            { rot: "Colaboradores no quadro", val: fmt(total.quadro, 0), cor: "var(--i)" },
            { rot: `Já participaram (${fmt(total.pct)}%)`, val: fmt(total.participaram, 0), cor: "var(--p)" },
            { rot: `Ainda faltam (${fmt(100 - total.pct)}%)`, val: fmt(total.faltam, 0), cor: "var(--d)" },
            { rot: "Completos (teórica + prática)", val: fmt(total.completo, 0), cor: "var(--p-h)" },
          ]} />

          <Painel titulo="Participação por base" className="">
            <ul className="space-y-2.5" aria-label="Participação por base">
              {porBase.map((b) => {
                const faltam = regra === "escola" ? b.sem + b.complementar : b.sem;
                const seg: [Etapa, number][] = [["completo", b.completo], ["parcial", b.parcial], ...(regra === "qualquer" ? [["complementar", b.complementar] as [Etapa, number]] : []), ["sem", faltam]];
                const ativo = !base || base === b.base;
                return (
                  <li key={b.base}>
                    <button type="button" onClick={() => setBase(base === b.base ? "" : b.base)} aria-pressed={base === b.base}
                      className="grid w-full items-center gap-3 rounded-md px-1 py-1 text-left"
                      style={{ gridTemplateColumns: "3.2rem minmax(0,1fr) 9.5rem", border: 0, background: "transparent", color: "inherit", font: "inherit", cursor: "pointer", opacity: ativo ? 1 : 0.4 }}>
                      <span className="font-extrabold">{b.base}</span>
                      <span className="flex h-6 overflow-hidden rounded-md" style={{ width: `${Math.max(8, (b.quadro / maxQuadro) * 100)}%`, background: "var(--surface-3)" }}
                        title={`${b.base}: ${b.quadro} no quadro · ${b.participaram} participaram · ${b.faltam} faltam`}>
                        {seg.map(([e, n]) => n > 0 && (
                          <span key={e} className="grid place-items-center text-[0.7rem] font-bold" style={{ width: `${(n / b.quadro) * 100}%`, background: COR[e], color: e === "sem" ? "var(--fg-muted)" : "var(--p-fg)", minWidth: n ? 2 : 0 }}>
                            {n / b.quadro > 0.07 ? n : ""}
                          </span>
                        ))}
                      </span>
                      <span className="text-right text-xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                        <strong>{b.participaram}</strong> de {b.quadro} · <strong>{fmt(b.pct)}%</strong>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {(["completo", "parcial", ...(regra === "qualquer" ? ["complementar"] : []), "sem"] as Etapa[]).map((e) => (
                <span key={e} className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm" style={{ background: COR[e], border: e === "sem" ? "1px solid var(--border)" : 0 }} />
                  {e === "sem" ? (regra === "escola" ? "Faltam (inclui só ação complementar)" : "Sem registro (faltam)") : ROTULO[e]}</span>
              ))}
              <span className="faint">· clique numa base para ver os nomes</span>
            </div>
          </Painel>

          <section className="card au p-4 sm:p-5">
            <div className="mb-4 grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-end">
              <div className="grid grid-cols-3 gap-1 rounded-[var(--r)] p-1" style={{ background: "var(--surface-3)" }} role="radiogroup" aria-label="Lista">
                {([["faltam", `Faltam (${total.faltam})`], ["participaram", `Participaram (${total.participaram})`], ["todos", `Todos (${total.quadro})`]] as const).map(([v, r]) => (
                  <button key={v} type="button" role="radio" aria-checked={lista === v} onClick={() => setLista(v)} className="rounded-[calc(var(--r)-4px)] px-3 py-2 transition-all"
                    style={{ border: 0, cursor: "pointer", font: "inherit", fontSize: ".78rem", fontWeight: 700, background: lista === v ? (v === "faltam" ? "var(--d)" : "var(--p)") : "transparent", color: lista === v ? "var(--p-fg)" : "var(--fg-muted)" }}>{r}</button>
                ))}
              </div>
              <label className="text-xs font-semibold">Buscar
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, matrícula ou função" className={`${sel} mt-1`} />
              </label>
            </div>
            {visiveis.length === 0 ? (
              <p className="faint grid min-h-[8rem] place-items-center text-sm">Nenhum colaborador nesta lista.</p>
            ) : (
              <div className="tabela-wrap">
                <table className="tabela">
                  <thead><tr><th>Colaborador</th><th>Função</th><th>Base</th><th>Gerência</th><th>Coordenador</th><th>Situação na Escola</th></tr></thead>
                  <tbody>
                    {visiveis.slice(0, mostrar).map((l) => (
                      <tr key={l.colaboradorId}>
                        <td style={{ minWidth: "14rem" }}><span className="font-semibold">{l.nome}</span><span className="faint block text-xs">Mat. {l.matricula ?? l.colaboradorId}</span></td>
                        <td style={{ minWidth: "10rem" }}>{l.funcao ?? "—"}</td>
                        <td className="whitespace-nowrap font-semibold">{l.baseK}</td>
                        <td className="whitespace-nowrap">{l.gerK}</td>
                        <td className="whitespace-nowrap">{l.coordK}</td>
                        <td className="whitespace-nowrap">
                          <span className={`chip ${participou(l) ? "chip-ok" : l.etapa === "complementar" ? "chip-warn" : "chip-bad"} !py-0.5`}>{rotuloEtapa(l)}</span>
                          {l.etapa !== "sem" && (
                            <span className="faint ml-2 text-xs">{[l.teorica && `Teórica ${resTeorica(l.teorica).toLowerCase()}`, l.praticaEscola && `Prática ${resPratica(l.praticaEscola).toLowerCase()}`, l.praticaOlho && "De Olho", l.praticaChecagem && "Checagem"].filter(Boolean).join(" · ")}</span>
                          )}
                        </td>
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
            Participação = {nomeRegra}. "Completo" = fez a teórica e a prática da Escola (não indica aprovação); "Parcial" = fez só uma delas; "Só ação complementar" = fez apenas De Olho na Condução ou Checagem in loco.
            O quadro vem da aba Colaboradores{status ? ` (situação: ${rotuloStatus(status).toLowerCase()})` : ""}; quem não aparece nas provas conta como sem registro.
          </p>
        </>
      )}
    </section>
  );
}
