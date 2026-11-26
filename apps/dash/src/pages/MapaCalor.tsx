import { useMemo, useState } from "react";
import type { ImportacaoSinistrosRes, LinhaMapaCalor } from "@ebc/shared";
import { CabecalhoPagina } from "../components/Layout";
import { useTip } from "../components/Graficos";
import { api, useAtualizacao } from "../lib/api";
import { MESES, SEM, ordenarStatus, rotuloStatus, siglaBase } from "../lib/filtros";
import { Modal } from "./Configuracao";

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const sel = "inp !py-2.5 !text-sm";

/**
 * Situação do colaborador no mapa. Cores (psicologia das cores):
 * verde = segurança/aprendizado, vermelho = perigo, laranja = atenção, azul = reforço/calma, violeta = lacuna.
 */
type Situacao = "depois" | "mesmo" | "antes" | "semEscola" | "semSinistro";
const SIT: Record<Situacao, { rot: string; dica: string; cor: string; chip: string }> = {
  depois: { rot: "Sinistro após a Escola", dica: "Teve sinistro de trânsito depois de passar pela Escola", cor: "var(--d)", chip: "chip-bad" },
  mesmo: { rot: "Sinistro no mês da Escola", dica: "Sinistro e Escola no mesmo mês", cor: "var(--w)", chip: "chip-warn" },
  antes: { rot: "Sinistro antes da Escola", dica: "Teve o sinistro e passou pela Escola depois", cor: "var(--i)", chip: "chip-info" },
  semEscola: { rot: "Sinistro sem Escola", dica: "Teve sinistro de trânsito e não passou pela Escola", cor: "var(--v)", chip: "chip-vio" },
  semSinistro: { rot: "Escola, sem sinistro", dica: "Passou pela Escola e não teve sinistro de trânsito", cor: "var(--p)", chip: "chip-ok" },
};
const ORDEM: Situacao[] = ["depois", "mesmo", "semEscola", "antes", "semSinistro"];

function situacao(l: LinhaMapaCalor): Situacao {
  const esc = Object.keys(l.escola).sort(), sin = Object.keys(l.sinistros).sort();
  if (esc.length === 0) return "semEscola";
  if (sin.length === 0) return "semSinistro";
  const primeira = esc[0]!;
  if (sin.some((m) => m > primeira)) return "depois";
  if (sin.some((m) => m === primeira)) return "mesmo";
  return "antes";
}

/** Filtro de situação: uma situação ou um dos grupos dos cartões (quem passou pela Escola / quem teve sinistro). */
type Grupo = Situacao | "escola" | "sinistro";
const GRUPOS: Record<"escola" | "sinistro", string> = { escola: "Passaram pela Escola", sinistro: "Com sinistro de trânsito" };
const casa = (s: Situacao, g: Grupo | "") => !g || (g === "escola" ? s !== "semEscola" : g === "sinistro" ? s !== "semSinistro" : s === g);

const rotuloMes = (k: string) => `${MESES[Number(k.slice(5)) - 1]}/${k.slice(2, 4)}`;
const rotuloMesLongo = (k: string) => `${MESES[Number(k.slice(5)) - 1]} de ${k.slice(0, 4)}`;
const dataBr = (iso: string) => iso.split("-").reverse().join("/");

/** Cor de fundo da célula: verde = Escola, vermelho = sinistro; os dois no mesmo mês = faixa diagonal verde/vermelha. */
function fundo(esc: number, sin: number) {
  const v = (n: number) => 22 + Math.min(n, 3) * 16; // intensidade cresce com a quantidade
  if (esc && sin) return `linear-gradient(135deg, color-mix(in srgb, var(--p) ${v(esc)}%, transparent) 50%, color-mix(in srgb, var(--d) ${v(sin)}%, transparent) 50%)`;
  if (esc) return `color-mix(in srgb, var(--p) ${v(esc)}%, transparent)`;
  if (sin) return `color-mix(in srgb, var(--d) ${v(sin)}%, transparent)`;
  return undefined;
}

/** Mapa de calor: colaboradores (linhas) x meses (colunas), cruzando a Escola do Bom Condutor com os sinistros de trânsito. */
export default function MapaCalor() {
  const { dados, erro, atualizadoEm } = useAtualizacao(() => api.mapaCalor(), "mapa");
  const [base, setBase] = useState("");
  const [gerencia, setGerencia] = useState("");
  const [coord, setCoord] = useState("");
  const [status, setStatus] = useState("");
  const [sit, setSit] = useState<Grupo | "">("");
  const [busca, setBusca] = useState("");
  const [importar, setImportar] = useState(false);
  const tip = useTip();

  const todas = useMemo(() => (dados?.linhas ?? []).map((l) => ({ ...l, sit: situacao(l), baseK: siglaBase(l.base), gerK: l.gerencia ?? SEM, coordK: l.coordenador ?? SEM, statusK: l.situacaoColab ?? SEM })), [dados]);
  const opcoes = (f: (l: (typeof todas)[number]) => string) => [...new Set(todas.map(f))].sort();
  const passa = (l: (typeof todas)[number], ign?: "sit") => {
    const t = norm(busca);
    return (!base || l.baseK === base) && (!gerencia || l.gerK === gerencia) && (!coord || l.coordK === coord) && (!status || l.statusK === status) &&
      (ign === "sit" || casa(l.sit, sit)) && (!t || t.split(/\s+/).every((p) => norm(`${l.nome} ${l.matricula ?? ""}`).includes(p)));
  };
  const linhas = todas.filter((l) => passa(l)).sort((a, b) => ORDEM.indexOf(a.sit) - ORDEM.indexOf(b.sit) || a.nome.localeCompare(b.nome));
  const conta = (s: Situacao) => todas.filter((l) => passa(l, "sit") && l.sit === s).length;
  const base1 = todas.filter((l) => passa(l, "sit"));
  const escola = base1.filter((l) => casa(l.sit, "escola")).length;
  const comSin = base1.filter((l) => casa(l.sit, "sinistro")).length;
  const filtrando = !!(base || gerencia || coord || status || sit || busca);
  const meses = dados?.meses ?? [];

  return (
    <section className="space-y-5">
      <CabecalhoPagina titulo="Mapa de" destaque="calor" sub="Quem passou pela Escola do Bom Condutor x quem se envolveu em sinistro de trânsito, mês a mês." atualizadoEm={atualizadoEm}>
        <button className="btn btn-g !py-2 !text-sm" onClick={() => setImportar(true)}>Importar sinistros</button>
      </CabecalhoPagina>

      {erro && <p className="alert af" role="alert">{erro}</p>}
      {!dados && !erro && <div className="skel" style={{ height: 110 }} />}

      {dados && (
        <>
          <div className="card au d1 p-4 sm:p-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <label className="text-xs font-semibold">Base
                <select value={base} onChange={(e) => setBase(e.target.value)} className={`${sel} mt-1`}><option value="">Todas</option>{opcoes((l) => l.baseK).map((b) => <option key={b}>{b}</option>)}</select>
              </label>
              <label className="text-xs font-semibold">Gerência
                <select value={gerencia} onChange={(e) => setGerencia(e.target.value)} className={`${sel} mt-1`}><option value="">Todas</option>{opcoes((l) => l.gerK).map((b) => <option key={b}>{b}</option>)}</select>
              </label>
              <label className="text-xs font-semibold">Coordenador
                <select value={coord} onChange={(e) => setCoord(e.target.value)} className={`${sel} mt-1`}><option value="">Todos</option>{opcoes((l) => l.coordK).map((b) => <option key={b}>{b}</option>)}</select>
              </label>
              <label className="text-xs font-semibold">Situação do colab.
                <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${sel} mt-1`}>
                  <option value="">Todas</option>{ordenarStatus(opcoes((l) => l.statusK)).map((s) => <option key={s} value={s}>{s === SEM ? s : rotuloStatus(s)}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold">Resultado no mapa
                <select value={sit} onChange={(e) => setSit(e.target.value as Grupo | "")} className={`${sel} mt-1`}>
                  <option value="">Todas</option>
                  <option value="escola">{GRUPOS.escola}</option><option value="sinistro">{GRUPOS.sinistro}</option>
                  {ORDEM.map((s) => <option key={s} value={s}>{SIT[s].rot}</option>)}
                </select>
              </label>
              <label className="col-span-2 text-xs font-semibold md:col-span-1">Colaborador
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou matrícula" className={`${sel} mt-1`} />
              </label>
            </div>
            {filtrando && (
              <div className="af mt-3 flex items-center gap-3 text-xs">
                <span className="muted">Mostrando <strong style={{ color: "var(--fg)" }}>{linhas.length}</strong> de {todas.length}</span>
                <button className="link" onClick={() => { setBase(""); setGerencia(""); setCoord(""); setStatus(""); setSit(""); setBusca(""); }}>Limpar filtros</button>
              </div>
            )}
          </div>

          {dados.semSinistros && (
            <div className="card au p-6 text-center">
              <p className="font-bold">Ainda não há sinistros cadastrados</p>
              <p className="muted mx-auto mt-1 max-w-md text-sm">Clique em “Importar sinistros” e envie a planilha de registros de acidente. Até lá o mapa mostra só quem passou pela Escola.</p>
            </div>
          )}

          {/* Cartões que filtram o mapa: clicar de novo remove o filtro */}
          <div className="au d2 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([
              ["escola", GRUPOS.escola, escola, "var(--p)"],
              ["sinistro", GRUPOS.sinistro, comSin, "var(--d)"],
              ["depois", SIT.depois.rot, conta("depois"), "var(--d)"],
              ["semEscola", SIT.semEscola.rot, conta("semEscola"), "var(--v)"],
            ] as const).map(([g, rot, n, cor]) => {
              const ativo = sit === g;
              return (
                <button key={g} type="button" aria-pressed={ativo} onClick={() => setSit(ativo ? "" : g)}
                  className="card relative overflow-hidden p-4 text-left transition-all"
                  style={{ borderRadius: "var(--r)", cursor: "pointer", font: "inherit", color: "inherit", opacity: sit && !ativo ? 0.55 : 1,
                    borderColor: ativo ? cor : undefined, boxShadow: ativo ? `0 0 0 1px ${cor}` : undefined }}>
                  <span className="absolute inset-y-0 left-0" style={{ width: 4, background: cor }} />
                  <span className="muted block pl-2 text-xs font-semibold">{rot}</span>
                  <span className="block pl-2 text-4xl font-extrabold leading-tight" style={{ fontVariantNumeric: "tabular-nums" }}>{n}</span>
                  <span className="faint block pl-2 text-[0.68rem]">{ativo ? "Filtro ativo · clique para remover" : "Clique para filtrar o mapa"}</span>
                </button>
              );
            })}
          </div>

          <div className="card au d2 flex flex-wrap items-center gap-x-5 gap-y-2 p-4">
            <span className="mapa-leg"><i style={{ background: "color-mix(in srgb, var(--p) 54%, transparent)" }} /> E · Passou pela Escola</span>
            <span className="mapa-leg"><i style={{ background: "color-mix(in srgb, var(--d) 54%, transparent)" }} /> S · Sinistro de trânsito</span>
            <span className="mapa-leg"><i style={{ background: fundo(1, 1) }} /> E·S · Escola e sinistro no mesmo mês</span>
            <span className="faint text-xs">Cor mais forte = mais ocorrências no mês.</span>
          </div>

          <section className="card au p-4 sm:p-5">
            {linhas.length === 0 ? (
              <p className="faint grid min-h-[8rem] place-items-center text-sm">Nenhum colaborador encontrado.</p>
            ) : (
              <div className="mapa-wrap">
                <table className="mapa">
                  <thead>
                    <tr>
                      <th className="nome">Colaborador · {linhas.length}</th>
                      {meses.map((m) => <th key={m}>{rotuloMes(m)}</th>)}
                      <th style={{ textAlign: "left", paddingLeft: ".8rem" }}>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhas.map((l) => (
                      <tr key={l.chave}>
                        <td className="nome">
                          <span className="block font-semibold leading-tight">{l.nome}</span>
                          <span className="faint block text-[0.68rem]">{[l.baseK === SEM ? null : l.baseK, l.gerencia, l.coordenador].filter(Boolean).join(" · ")}{l.vinculo === "nenhum" ? " · sem cadastro" : l.vinculo === "aproximado" ? " · nome aproximado" : ""}</span>
                        </td>
                        {meses.map((m) => {
                          const e = l.escola[m] ?? 0, s = l.sinistros[m] ?? 0;
                          const ds = l.detalhes.filter((d) => d.mes === m);
                          const linhasTip = [
                            ...(e ? [{ rot: "Escola do Bom Condutor", val: `${e} participação(ões)`, cor: "var(--p)" }] : []),
                            ...ds.map((d) => ({ rot: `Sinistro · ${dataBr(d.data)}`, val: [d.definicao, d.gravidade].filter(Boolean).join(" · ") || "Trânsito", cor: "var(--d)" })),
                          ];
                          return (
                            <td key={m} className="cel" style={{ background: fundo(e, s) }}
                              {...(e || s ? tip.props({ titulo: `${l.nome} · ${rotuloMesLongo(m)}`, cor: s ? "var(--d)" : "var(--p)", linhas: linhasTip }) : {})}>
                              {(e || s) ? <span style={{ color: s && !e ? "var(--d)" : e && !s ? "var(--p)" : "var(--fg)" }}>{e ? "E" : ""}{e && s ? "·" : ""}{s ? "S" : ""}{e + s > 1 && !(e === 1 && s === 1) ? ` ${e + s}` : ""}</span> : null}
                            </td>
                          );
                        })}
                        <td className="sit"><span className={`chip ${SIT[l.sit].chip} !py-0.5`} title={SIT[l.sit].dica}>{SIT[l.sit].rot}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="faint mt-3 text-xs">
              A Escola conta a prova teórica e a avaliação prática do programa Escola do Bom Condutor. Os sinistros são os registros do tipo “SINIS. TRÂNSITO” ({dados.totalSinistros} no total).
              Como a planilha de acidentes não traz a chapa, o nome é ligado ao cadastro; quando é só aproximado, aparece o aviso “nome aproximado”.
            </p>
          </section>
        </>
      )}
      {tip.node}
      {importar && <ImportarSinistros onFechar={() => setImportar(false)} />}
    </section>
  );
}

/* ───────────────────────── importar planilha de acidentes ───────────────────────── */

function ImportarSinistros({ onFechar }: { onFechar: () => void }) {
  const [arquivo, setArquivo] = useState<File>();
  const [previa, setPrevia] = useState<ImportacaoSinistrosRes>();
  const [feito, setFeito] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string>();

  const escolher = (f?: File) => { setArquivo(f); setPrevia(undefined); setErro(undefined); setFeito(false); };
  async function rodar(aplicar: boolean) {
    if (!arquivo) return;
    setErro(undefined); setOcupado(true);
    try { const r = await api.importarSinistros(arquivo, aplicar); setPrevia(r); setFeito(aplicar); }
    catch (e) { setErro((e as Error).message); }
    finally { setOcupado(false); }
  }

  return (
    <Modal titulo="Importar registros de acidente" onFechar={onFechar} largo>
      <div className="space-y-4">
        <p className="muted text-sm">Envie a planilha <strong>.xlsx</strong> de registros de acidente (colunas DATA, COLABORADOR, TIPO, BASE, GERÊNCIA…). Ela <strong>substitui</strong> a lista de sinistros atual: use sempre a exportação completa mais recente. Nada muda até você confirmar.</p>
        <div className="flex flex-wrap items-center gap-3">
          <input type="file" accept=".xlsx,.csv" onChange={(e) => escolher(e.target.files?.[0])} className="text-sm" />
          <button className="btn btn-g !py-2 !text-sm" onClick={() => rodar(false)} disabled={!arquivo || ocupado}>
            {ocupado && !previa ? <><span className="spinner" /> Analisando…</> : "Analisar planilha"}
          </button>
        </div>
        {erro && <p className="alert af" role="alert">{erro}</p>}

        {previa && (
          <div className="af space-y-4">
            <p className="muted text-xs">{previa.arquivo.nome}: {previa.arquivo.validos} registro(s) válido(s) de {previa.arquivo.linhas} linha(s){previa.arquivo.ignorados.length ? `, ${previa.arquivo.ignorados.length} ignorada(s)` : ""}.</p>
            <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
              {([["Sinistros de trânsito", previa.transito, "var(--d)"], ["Outros (não entram)", previa.outros, "var(--fg-muted)"], ["Novos", previa.novos, "var(--p)"], ["Removidos", previa.removidos, "var(--w)"]] as const).map(([rot, n, cor]) => (
                <div key={rot} className="card p-3" style={{ borderRadius: "var(--r)" }}>
                  <p className="text-2xl font-extrabold" style={{ color: cor, fontVariantNumeric: "tabular-nums" }}>{n}</p>
                  <p className="muted text-xs font-semibold">{rot}</p>
                </div>
              ))}
            </div>
            <p className="text-sm">Nomes ligados ao cadastro: <strong>{previa.vinculados.exato}</strong> exatos, <strong>{previa.vinculados.aproximado}</strong> aproximados e <strong style={{ color: previa.vinculados.nenhum ? "var(--d)" : undefined }}>{previa.vinculados.nenhum}</strong> sem cadastro.</p>
            {previa.aproximados.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-semibold">Nomes ligados por aproximação ({previa.aproximados.length}): confira</summary>
                <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto pl-1 text-xs" style={{ scrollbarWidth: "thin" }}>
                  {previa.aproximados.map((a) => <li key={a.nome + a.chapa} className="muted">{a.nome} → <strong>{a.colaborador}</strong> (chapa {a.chapa})</li>)}
                </ul>
              </details>
            )}
            {previa.semVinculo.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-semibold">Sem cadastro na base ({previa.semVinculo.length})</summary>
                <ul className="mt-2 space-y-0.5 pl-1 text-xs">{previa.semVinculo.map((n) => <li key={n} className="muted">{n}</li>)}</ul>
                <p className="faint mt-1 text-xs">Aparecem no mapa pelo nome da planilha, sem Escola.</p>
              </details>
            )}
            {feito ? (
              <p className="chip chip-ok" role="status" style={{ padding: ".6rem .9rem", fontSize: ".8rem" }}>Importação concluída. O mapa já foi atualizado.</p>
            ) : (
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button className="btn btn-g" onClick={onFechar} disabled={ocupado}>Cancelar</button>
                <button className="btn btn-p" onClick={() => rodar(true)} disabled={ocupado}>{ocupado ? <><span className="spinner" /> Importando…</> : `Importar ${previa.arquivo.validos} registros`}</button>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
