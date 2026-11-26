import { useMemo, useState } from "react";
import type { QuestaoCatalogo } from "@ebc/shared";
import { CabecalhoPagina } from "../components/Layout";
import { fmt } from "../components/Graficos";
import { api, useAtualizacao } from "../lib/api";
import { baixarCsv } from "../lib/csv";

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const sel = "inp !py-2.5 !text-sm";
type Grupo = "carro" | "moto";
const GRUPOS: Record<Grupo, string> = { carro: "Carro / Caminhão", moto: "Motocicleta" };
type Ordem = "prova" | "erradas" | "acertadas";

/** Questões da Avaliação Teórica com o gabarito e, para cada alternativa, quantas vezes foi marcada nas provas já feitas. */
export default function Questoes() {
  const { dados, erro, atualizadoEm } = useAtualizacao(() => api.teoricaDetalhe(false), "questoes");
  const [grupo, setGrupo] = useState<Grupo>("carro");
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<Ordem>("prova");
  const [soErradas, setSoErradas] = useState(false);

  const stats = useMemo(() => {
    const provas: Record<Grupo, number> = { carro: 0, moto: 0 };
    // questão -> alternativa marcada errada (ou "") -> quantidade
    const erradas = new Map<string, Map<string, number>>();
    for (const r of dados?.registros ?? []) {
      const g: Grupo = r.categoria === "moto" ? "moto" : "carro";
      provas[g]++;
      for (const [q, alt] of r.erros) {
        const m = erradas.get(q) ?? erradas.set(q, new Map()).get(q)!;
        m.set(alt ?? "", (m.get(alt ?? "") ?? 0) + 1);
      }
    }
    return { provas, erradas };
  }, [dados]);

  const linhas = useMemo(() => {
    const t = norm(busca);
    return (dados?.questoes ?? []).filter((q) => q.grupo === grupo).map((q) => {
      const total = stats.provas[grupo];
      const m = stats.erradas.get(q.id);
      const erros = m ? [...m.values()].reduce((a, b) => a + b, 0) : 0;
      return { q, total, erros, acertos: total - erros, pctAcerto: total ? ((total - erros) / total) * 100 : null, marcadas: m };
    }).filter((x) => (!t || norm(`${x.q.enunciado} ${x.q.alternativas.map((a) => a.texto).join(" ")}`).includes(t)) && (!soErradas || x.erros > 0))
      .sort((a, b) => ordem === "prova" ? a.q.numero - b.q.numero
        : ordem === "erradas" ? (a.pctAcerto ?? 101) - (b.pctAcerto ?? 101) || a.q.numero - b.q.numero
        : (b.pctAcerto ?? -1) - (a.pctAcerto ?? -1) || a.q.numero - b.q.numero);
  }, [dados, stats, grupo, busca, ordem, soErradas]);

  const exportar = () => baixarCsv(`questoes-${grupo}`,
    ["PROVA", "Nº", "QUESTÃO", "ALTERNATIVAS", "RESPOSTA CORRETA", "PROVAS FEITAS", "ERROS", "% ACERTO"],
    linhas.map(({ q, total, erros, pctAcerto }) => [GRUPOS[grupo], q.numero, q.enunciado,
      q.alternativas.map((a) => `${a.id}) ${a.texto}`).join(" | "), `${q.correta}) ${q.alternativas.find((a) => a.id === q.correta)?.texto ?? ""}`,
      total, erros, pctAcerto === null ? "" : fmt(pctAcerto)]));

  const totalProvas = stats.provas[grupo];

  return (
    <section className="space-y-5">
      <CabecalhoPagina titulo="Questões e" destaque="respostas" sub="Banco de questões da Avaliação Teórica, com a resposta correta e como os colaboradores responderam." atualizadoEm={atualizadoEm} />

      {erro && <p className="alert af" role="alert">{erro}</p>}
      {!dados && !erro && <div className="skel" style={{ height: 110 }} />}

      {dados && (
        <>
          <div className="au d1 grid gap-3 sm:grid-cols-2">
            {(Object.keys(GRUPOS) as Grupo[]).map((g) => (
              <button key={g} type="button" aria-pressed={grupo === g} onClick={() => setGrupo(g)} className="card p-4 text-left transition-all"
                style={{ cursor: "pointer", font: "inherit", color: "inherit", borderColor: grupo === g ? "var(--p)" : undefined, boxShadow: grupo === g ? "0 0 0 1px var(--p)" : undefined }}>
                <span className="flex items-center justify-between gap-2">
                  <span className="font-extrabold">{GRUPOS[g]}</span>
                  <span className="chip chip-ok !py-0.5">{dados.questoes.filter((q) => q.grupo === g).length} questões</span>
                </span>
                <span className="muted mt-1 block text-xs">{stats.provas[g]} prova(s) já realizadas{g === "carro" ? " (carro e caminhão usam as mesmas questões)" : ""}</span>
              </button>
            ))}
          </div>

          <div className="card au d2 p-4 sm:p-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <label className="col-span-2 text-xs font-semibold">Buscar na questão ou nas alternativas
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: ofuscamento, cinto, pedestre…" className={`${sel} mt-1`} />
              </label>
              <label className="text-xs font-semibold">Ordenar por
                <select value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)} className={`${sel} mt-1`}>
                  <option value="prova">Ordem da prova</option><option value="erradas">Mais erradas primeiro</option><option value="acertadas">Mais acertadas primeiro</option>
                </select>
              </label>
              <div className="flex items-end gap-3">
                <label className="flex cursor-pointer items-center gap-2 pb-2.5 text-xs font-semibold">
                  <input type="checkbox" checked={soErradas} onChange={(e) => setSoErradas(e.target.checked)} /> Só com erros
                </label>
                <button className="btn btn-g !py-2.5 !text-sm ml-auto" onClick={exportar} disabled={linhas.length === 0}>Exportar CSV</button>
              </div>
            </div>
            <p className="muted mt-3 text-xs">Mostrando <strong style={{ color: "var(--fg)" }}>{linhas.length}</strong> questão(ões). “% de acerto” considera as {totalProvas} prova(s) de {GRUPOS[grupo]} já feitas.</p>
          </div>

          {linhas.length === 0 ? (
            <p className="faint card grid min-h-[8rem] place-items-center text-sm">Nenhuma questão encontrada.</p>
          ) : (
            <div className="space-y-3">
              {linhas.map(({ q, total, erros, pctAcerto, marcadas }) => <CartaoQuestao key={q.id} q={q} total={total} erros={erros} pctAcerto={pctAcerto} marcadas={marcadas} />)}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CartaoQuestao({ q, total, erros, pctAcerto, marcadas }: { q: QuestaoCatalogo; total: number; erros: number; pctAcerto: number | null; marcadas?: Map<string, number> }) {
  // cor do % de acerto: vermelho = muito errada (perigo), laranja = atenção, verde = bem respondida
  const cor = pctAcerto === null ? "var(--fg-muted)" : pctAcerto < 60 ? "var(--d)" : pctAcerto < 80 ? "var(--w)" : "var(--p)";
  const vezes = (altId: string) => (altId === q.correta ? total - erros : marcadas?.get(altId) ?? 0);
  const brancos = marcadas?.get("") ?? 0;
  return (
    <article className="card au p-4 sm:p-5">
      <header className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-extrabold leading-snug sm:text-base"><span className="mr-2 rounded-lg px-2 py-0.5 text-xs" style={{ background: "var(--surface-3)" }}>Q{q.numero}</span>{q.enunciado}</h3>
        <span className="chip shrink-0 !py-0.5" style={{ background: `color-mix(in srgb, ${cor} 14%, transparent)`, color: cor }} title={total ? `${total - erros} acertos em ${total} provas` : "Sem provas ainda"}>
          {pctAcerto === null ? "sem provas" : `${fmt(pctAcerto)}% de acerto`}
        </span>
      </header>
      <ul className="mt-3 space-y-1.5">
        {q.alternativas.map((a) => {
          const certa = a.id === q.correta, n = vezes(a.id), pct = total ? (n / total) * 100 : 0;
          return (
            <li key={a.id} className="relative overflow-hidden rounded-[var(--r)] px-3 py-2 text-sm"
              style={{ border: `1px solid ${certa ? "var(--p)" : "var(--border)"}`, background: certa ? "var(--p-tint)" : "var(--surface-2)" }}>
              <span aria-hidden className="absolute inset-y-0 left-0" style={{ width: `${pct}%`, background: `color-mix(in srgb, ${certa ? "var(--p)" : "var(--d)"} 16%, transparent)` }} />
              <span className="relative flex items-start justify-between gap-3">
                <span><strong className="mr-1.5 uppercase">{a.id})</strong>{a.texto}{certa && <span className="chip chip-ok ml-2 !py-0 !text-[0.65rem]">✓ Resposta correta</span>}</span>
                {total > 0 && <span className="muted shrink-0 text-xs font-semibold" style={{ fontVariantNumeric: "tabular-nums" }}>{n} · {fmt(pct, 0)}%</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {brancos > 0 && <p className="faint mt-2 text-xs">{brancos} prova(s) deixaram esta questão em branco.</p>}
    </article>
  );
}
