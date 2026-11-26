import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { InsightGrupo, InsightPessoa, InsightRecomendacao, InsightsRes } from "@ebc/shared";
import { CabecalhoPagina } from "../components/Layout";
import { fmt } from "../components/Graficos";
import { api, useAtualizacao } from "../lib/api";
import { baixarCsv } from "../lib/csv";
import { MESES } from "../lib/filtros";

const sel = "inp !py-2.5 !text-sm";
const rotuloMes = (k: string) => `${MESES[Number(k.slice(5)) - 1]}/${k.slice(2, 4)}`;
const dataBr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const num = (n: number | null | undefined, d = 1, suf = "") => (n === null || n === undefined ? "—" : `${fmt(n, d)}${suf}`);

/** Níveis das recomendações: vermelho = agir já, laranja = atenção, azul = informação, verde = bom sinal. */
const NIVEL: Record<InsightRecomendacao["nivel"], { rot: string; cor: string; chip: string }> = {
  alta: { rot: "Prioridade alta", cor: "var(--d)", chip: "chip-bad" },
  media: { rot: "Atenção", cor: "var(--w)", chip: "chip-warn" },
  info: { rot: "Para avaliar", cor: "var(--i)", chip: "chip-info" },
  ok: { rot: "Bom sinal", cor: "var(--p)", chip: "chip-ok" },
};
const PRIORIDADE: Record<InsightGrupo["prioridade"], { rot: string; chip: string }> = {
  alta: { rot: "Alta", chip: "chip-bad" }, media: { rot: "Média", chip: "chip-warn" }, baixa: { rot: "Baixa", chip: "chip-ok" },
};

/** Texto de apoio de cada bloco: o que é, como ler e por que importa. */
type Guia = { oque: string; leitura: string; importa: string };
/** `abrir` + `n`: quando o usuário aperta "Mostrar todos / Ocultar todos", cada guia acompanha. */
const GuiaCtx = createContext({ abrir: false, n: 0 });

function useGuia() {
  const { abrir, n } = useContext(GuiaCtx);
  const [aberto, setAberto] = useState(false);
  useEffect(() => { if (n > 0) setAberto(abrir); }, [abrir, n]);
  return [aberto, setAberto] as const;
}

function PainelGuia({ guia }: { guia: Guia }) {
  return (
    <div className="af mb-4 grid gap-3 rounded-[var(--r)] p-3.5 text-xs leading-relaxed md:grid-cols-3" style={{ background: "var(--surface-2)", border: "1px solid color-mix(in srgb, var(--i) 30%, var(--border))" }}>
      {([["O que é", guia.oque], ["Como ler", guia.leitura], ["Por que importa", guia.importa]] as const).map(([t, x]) => (
        <div key={t}>
          <p className="mb-0.5 text-[0.68rem] font-extrabold uppercase tracking-wider" style={{ color: "var(--i)" }}>{t}</p>
          <p style={{ color: "var(--fg)" }}>{x}</p>
        </div>
      ))}
    </div>
  );
}

function BotaoGuia({ aberto, onClick }: { aberto: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={aberto} className="chip chip-info" style={{ border: 0, cursor: "pointer", font: "inherit", fontSize: ".72rem", fontWeight: 700 }}
      title="O que é, como ler e por que importa">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
      {aberto ? "Ocultar guia" : "Como ler"}
    </button>
  );
}

function Secao({ titulo, sub, children, acao, id, guia }: { titulo: string; sub?: string; children: ReactNode; acao?: ReactNode; id?: string; guia?: Guia }) {
  const [aberto, setAberto] = useGuia();
  return (
    <section id={id} className="card au p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-extrabold tracking-tight sm:text-lg">{titulo}</h2>
          {sub && <p className="muted mt-0.5 text-xs">{sub}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {acao}
          {guia && <BotaoGuia aberto={aberto} onClick={() => setAberto((v) => !v)} />}
        </div>
      </div>
      {guia && aberto && <PainelGuia guia={guia} />}
      {children}
    </section>
  );
}

/* ── textos dos guias ── */
const G: Record<string, Guia> = {
  decisoes: {
    oque: "Lista de ações sugeridas, geradas automaticamente por regras aplicadas aos dados atuais (cobertura, sinistros, resultados da teórica e da prática).",
    leitura: "Comece pelo vermelho (prioridade alta), depois laranja (atenção), azul (para avaliar) e verde (bom sinal). Cada cartão traz o número que justifica a sugestão.",
    importa: "Transforma os números em decisão: diz onde agir primeiro sem precisar cruzar as tabelas abaixo. Muda sozinha quando os dados mudam ou quando você aplica filtros.",
  },
  eficacia: {
    oque: "Compara a taxa de sinistros de trânsito das mesmas pessoas antes e depois de passarem pela Escola, e de quem ainda não passou. A taxa é “sinistros por 100 colaboradores por ano”, calculada pelo tempo em que cada pessoa esteve exposta (colaborador-mês).",
    leitura: "Barra menor em “depois” do que em “antes” indica queda. O percentual grande é a variação depois x antes (negativo = melhorou). A confiança é baixa enquanto houver poucos sinistros depois da Escola: nesse caso é um indício, não uma prova. Sinistros no mesmo mês da Escola ficam de fora da comparação.",
    importa: "É a resposta direta à pergunta “a Escola funciona?”. Cuidado: quem é enviado à Escola costuma ter acabado de se envolver em sinistro, então parte da queda pode ser só retorno ao normal.",
  },
  tempo: {
    oque: "Mostra mês a mês quantos sinistros de trânsito ocorreram (barras vermelhas) e quantos colaboradores passaram pela Escola (linha verde). A linha pontilhada marca o início da Escola.",
    leitura: "Procure se os sinistros (barras) diminuem nos meses seguintes ao aumento de participantes (linha). Picos de sinistros sem participação mostram onde faltou treinamento. Passe o mouse num mês para ver os valores.",
    importa: "Mostra a tendência e o ritmo do programa no tempo. Um número isolado não diz se a situação está melhorando ou piorando; a evolução diz.",
  },
  onde: {
    oque: "Cobertura da Escola e sinistros por base, gerência ou coordenador (troque nos botões). Ativos = colaboradores ativos; Na Escola = quantos já passaram; Por 100 ativos = sinistros proporcionais ao tamanho do grupo; Sem Escola = pessoas com sinistro que ainda não passaram.",
    leitura: "Prioridade alta = 3 ou mais pessoas com sinistro sem Escola. Média = alguma pessoa com sinistro e cobertura abaixo de 10%. Use “Por 100 ativos” para comparar grupos de tamanhos diferentes.",
    importa: "Indica onde montar as próximas turmas para ter o maior efeito: grupos com muitos sinistros e pouca cobertura.",
  },
  fila: {
    oque: "Lista nominal de quem teve sinistro de trânsito e ainda não passou pela Escola, ordenada por quantidade de sinistros e pela data do último.",
    leitura: "Quem está no topo tem mais sinistros ou o mais recente. A coluna Definição é o que foi registrado na planilha de acidentes. “Sem cadastro na base” significa que o nome do sinistro não foi encontrado entre os colaboradores.",
    importa: "É a lista de trabalho para convocar para a Escola. Dá para exportar em CSV e entregar aos coordenadores.",
  },
  reinc: {
    oque: "Pessoas que passaram pela Escola e tiveram sinistro de trânsito em mês posterior ao da participação.",
    leitura: "Cada linha mostra o mês da Escola e a data do novo sinistro. Poucos casos é bom sinal, mas cada um merece análise: o sinistro pode ter sido causado por terceiros.",
    importa: "São os casos em que a Escola pode não ter surtido efeito. Acompanhar individualmente (reavaliar a prática e conversar com o coordenador) ajuda a evitar um novo sinistro.",
  },
  causas: {
    oque: "Classificação automática dos sinistros pela definição registrada: indício no condutor CGB (ex.: marcha à ré, perda de controle), causa em terceiros (ex.: colisão de terceiros) ou a investigar. Abaixo, os temas que a Escola deveria reforçar.",
    leitura: "A barra mostra a proporção de cada classe. A lista de temas ordena pela quantidade de sinistros relacionados. É uma pista baseada em palavras da definição, não um laudo: confira os casos.",
    importa: "Alinha o conteúdo da Escola às causas reais dos sinistros, para treinar o que de fato está acontecendo e não o que se supõe.",
  },
  dificuldades: {
    oque: "Duas listas: as questões da prova teórica com menor percentual de acerto (precisam de pelo menos 5 respostas) e as infrações mais marcadas nas avaliações práticas da Escola, em % das avaliações.",
    leitura: "Questão com acerto abaixo de 60% (vermelho) é candidata a revisão do conteúdo ou da redação. Em infrações, o percentual é a fatia das avaliações práticas em que ela ocorreu pelo menos uma vez.",
    importa: "Mostra onde os colaboradores mais erram. Orienta o que o instrutor deve enfatizar e quais temas reforçar na aula e na prova.",
  },
};
const GUIA_INDICADORES: [string, Guia][] = [
  ["Cobertura da Escola", { oque: "Percentual de colaboradores ativos que já passaram pela Escola (prova teórica finalizada ou prática do programa).", leitura: "Quanto menor, mais gente ainda sem treinamento. O texto abaixo do número mostra “quantos de quantos”.", importa: "Mede o alcance do programa. Sem cobertura não dá para a Escola reduzir os sinistros da frota." }],
  ["Aptos na 1ª prática", { oque: "Percentual de colaboradores aptos na primeira avaliação prática (apto = nenhuma infração ou só uma leve). Abaixo: aprovação da teórica e quantos inaptos ainda não fizeram reteste.", leitura: "Um número baixo aqui, com a teórica alta, indica que a prática é o gargalo. Inaptos sem reteste são orientações que não foram concluídas.", importa: "A prática é o que mais se parece com a direção real. Ela mostra se o colaborador está pronto." }],
  ["Sinistros de trânsito", { oque: "Total de registros do tipo “SINIS. TRÂNSITO” da planilha de acidentes, no recorte dos filtros, com a média por mês e o número de pessoas envolvidas.", leitura: "Compare com a linha do tempo: a média por mês ajuda a ver se o ritmo sobe ou desce.", importa: "É o resultado que o programa quer reduzir; serve de base para todos os outros indicadores." }],
  ["Sinistro após a Escola", { oque: "Quantos colaboradores que passaram pela Escola tiveram sinistro de trânsito em mês posterior ao da participação.", leitura: "Quanto menor, melhor. Cada caso deve ser analisado: pode ter sido causado por terceiros.", importa: "É o sinal mais direto de que o treinamento não bastou para alguém, pedindo acompanhamento individual." }],
  ["Sinistro sem Escola", { oque: "Quantos colaboradores tiveram sinistro de trânsito e ainda não passaram pela Escola.", leitura: "É o tamanho da fila de prioridade. Clique no cartão para ir direto à lista nominal.", importa: "São as pessoas com maior chance de se beneficiar do treinamento: já se envolveram em sinistro e ainda não foram treinadas." }],
];

function GuiaIndicadores() {
  const [aberto, setAberto] = useGuia();
  return (
    <section className="card au p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-extrabold tracking-tight sm:text-lg">Como ler os indicadores</h2>
          <p className="muted mt-0.5 text-xs">O que significa cada cartão do resumo acima e por que ele importa.</p>
        </div>
        <BotaoGuia aberto={aberto} onClick={() => setAberto((v) => !v)} />
      </div>
      {aberto && (
        <div className="af mt-4 space-y-4">
          {GUIA_INDICADORES.map(([t, g]) => (
            <div key={t}>
              <p className="mb-1.5 text-sm font-bold">{t}</p>
              <PainelGuia guia={g} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Kpi({ rot, val, sub, cor, onClick }: { rot: string; val: string; sub: string; cor: string; onClick?: () => void }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} onClick={onClick} className="card relative overflow-hidden p-4 text-left" style={{ borderRadius: "var(--r)", cursor: onClick ? "pointer" : undefined, font: "inherit", color: "inherit" }}>
      <span className="absolute inset-y-0 left-0" style={{ width: 4, background: cor }} />
      <span className="muted block pl-2 text-xs font-semibold">{rot}</span>
      <span className="block pl-2 text-3xl font-extrabold leading-tight sm:text-4xl" style={{ fontVariantNumeric: "tabular-nums" }}>{val}</span>
      <span className="faint block pl-2 text-[0.7rem] leading-snug">{sub}</span>
    </Tag>
  );
}

/** Barra horizontal simples (largura proporcional ao maior valor). */
function Barra({ valor, max, cor }: { valor: number; max: number; cor: string }) {
  return (
    <div className="h-3 w-full overflow-hidden rounded-full" style={{ background: "var(--surface-3)" }}>
      <div className="h-full rounded-full" style={{ width: `${max > 0 ? Math.max(2, (valor / max) * 100) : 0}%`, background: cor, transition: "width .4s" }} />
    </div>
  );
}

/** Linha do tempo: barras = sinistros do mês; linha = colaboradores que passaram pela Escola no mês. */
function LinhaDoTempo({ serie }: { serie: InsightsRes["serie"] }) {
  // desenha no tamanho real do cartão (sem esticar), com altura fixa: textos e pontos ficam sempre do mesmo tamanho
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => setW(Math.max(300, Math.floor(el.clientWidth)));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 210, mx = 28, mt = 22, mb = 28;
  const max = Math.max(4, ...serie.map((s) => Math.max(s.sinistros, s.participantes)));
  const larg = (W - mx * 2) / Math.max(1, serie.length);
  const barra = Math.min(34, larg * 0.5);
  const x = (i: number) => mx + larg * i + larg / 2;
  const y = (v: number) => mt + (H - mt - mb) * (1 - v / max);
  const inicio = serie.findIndex((s) => s.novos > 0);
  const compacto = larg < 46;
  const pontos = serie.map((s, i) => `${x(i)},${y(s.participantes)}`).join(" ");
  const halo = { stroke: "var(--surface)", strokeWidth: 3, paintOrder: "stroke" } as const;
  return (
    <div ref={ref} className="w-full">
      <svg width={W} height={H} role="img" aria-label="Sinistros por mês e participantes da Escola por mês" style={{ display: "block" }}>
        {[0, 0.5, 1].map((t) => <line key={t} x1={mx} x2={W - mx} y1={y(max * t)} y2={y(max * t)} stroke="var(--border)" strokeDasharray="3 4" />)}
        {inicio >= 0 && (
          <g>
            <line x1={x(inicio) - larg / 2} x2={x(inicio) - larg / 2} y1={mt - 8} y2={H - mb} stroke="var(--p)" strokeDasharray="5 4" opacity={0.7} />
            <text x={x(inicio) - larg / 2 - 6} y={mt - 10} textAnchor="end" fontSize="11" fontWeight="700" fill="var(--p)">Início da Escola</text>
          </g>
        )}
        {serie.map((s, i) => (
          <g key={s.mes}>
            <title>{`${rotuloMes(s.mes)}: ${s.sinistros} sinistro(s) · ${s.participantes} colaborador(es) na Escola`}</title>
            <rect x={x(i) - barra / 2} y={y(s.sinistros)} width={barra} height={Math.max(0, H - mb - y(s.sinistros))} rx="4" fill="var(--d)" opacity={0.85} />
            {s.sinistros > 0 && <text x={x(i)} y={y(s.sinistros) - 5} textAnchor="middle" fontSize="11" fontWeight="800" fill="var(--d)" {...halo}>{s.sinistros}</text>}
            <text x={x(i)} y={H - 9} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--fg-muted)">{compacto ? MESES[Number(s.mes.slice(5)) - 1] : rotuloMes(s.mes)}</text>
          </g>
        ))}
        <polyline points={pontos} fill="none" stroke="var(--p)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {serie.map((s, i) => (
          <g key={s.mes}>
            <circle cx={x(i)} cy={y(s.participantes)} r="4" fill="var(--surface)" stroke="var(--p)" strokeWidth="2" />
            {s.participantes > 0 && <text x={x(i)} y={y(s.participantes) - 9} textAnchor="middle" fontSize="11" fontWeight="800" fill="var(--p)" {...halo}>{s.participantes}</text>}
          </g>
        ))}
      </svg>
    </div>
  );
}

function TabelaPessoas({ itens, mostrarEscola }: { itens: InsightPessoa[]; mostrarEscola?: boolean }) {
  return (
    <div className="tabela-wrap">
      <table className="tabela">
        <thead><tr><th>Colaborador</th><th>Base</th><th>Gerência</th><th>Coordenador</th><th>Sinistros</th><th>{mostrarEscola ? "Escola em" : "Último sinistro"}</th><th>{mostrarEscola ? "Sinistro depois" : "Definição"}</th></tr></thead>
        <tbody>
          {itens.map((p) => (
            <tr key={p.nome + (p.colaboradorId ?? "")}>
              <td style={{ minWidth: "14rem" }}>
                <span className="font-semibold">{p.nome}</span>
                <span className="faint block text-[0.7rem]">{[p.funcao, p.colaboradorId ? `Chapa ${p.colaboradorId}` : "sem cadastro na base", p.situacao && p.situacao !== "ATIVO" ? p.situacao : null].filter(Boolean).join(" · ")}</span>
              </td>
              <td className="whitespace-nowrap font-semibold">{p.base ?? "—"}</td>
              <td className="whitespace-nowrap">{p.gerencia ?? "—"}</td>
              <td className="whitespace-nowrap">{p.coordenador ?? "—"}</td>
              <td className="font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>{p.sinistros}</td>
              <td className="whitespace-nowrap">{mostrarEscola ? rotuloMes(p.escolaEm ?? "") : dataBr(p.ultimoSinistro)}</td>
              <td style={{ minWidth: "10rem" }}>{mostrarEscola ? (p.depois ?? []).map(dataBr).join(", ") : (p.definicao ?? "—")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Insights: a Escola do Bom Condutor está funcionando? O que fazer a seguir? */
export default function Insights() {
  const [f, setF] = useState({ base: "", gerencia: "", coordenador: "" });
  const { dados: d, erro, atualizadoEm } = useAtualizacao(() => api.insights(f), `ins-${f.base}-${f.gerencia}-${f.coordenador}`);
  const [dim, setDim] = useState<"porBase" | "porGerencia" | "porCoordenador">("porBase");
  const [todas, setTodas] = useState(false);
  const filtrando = !!(f.base || f.gerencia || f.coordenador);
  const [guias, setGuias] = useState({ abrir: false, n: 0 });

  const exportarFila = () => d && baixarCsv("fila-prioridade-escola",
    ["COLABORADOR", "CHAPA", "FUNÇÃO", "BASE", "GERÊNCIA", "COORDENADOR", "SITUAÇÃO", "SINISTROS", "ÚLTIMO SINISTRO", "DEFINIÇÃO"],
    d.prioridade.map((p) => [p.nome, p.colaboradorId, p.funcao, p.base, p.gerencia, p.coordenador, p.situacao, p.sinistros, dataBr(p.ultimoSinistro), p.definicao]));

  return (
    <GuiaCtx.Provider value={guias}>
    <section className="space-y-5">
      <CabecalhoPagina titulo="Insights" destaque="do programa" sub="A Escola do Bom Condutor está funcionando? Onde agir primeiro para reduzir sinistros de trânsito." atualizadoEm={atualizadoEm}>
        <button type="button" className="btn btn-g !px-3.5 !py-2 !text-sm" aria-pressed={guias.abrir}
          onClick={() => setGuias((g) => ({ abrir: !g.abrir, n: g.n + 1 }))} title="Mostrar ou ocultar, em todos os blocos, o que é, como ler e por que importa">
          {guias.abrir ? "Ocultar todos os guias" : "Mostrar todos os guias"}
        </button>
      </CabecalhoPagina>

      {erro && <p className="alert af" role="alert">{erro}</p>}
      {!d && !erro && <div className="grid gap-4 lg:grid-cols-5">{[0, 1, 2, 3, 4].map((n) => <div key={n} className="skel" style={{ height: 110 }} />)}</div>}

      {d && (
        <>
          <div className="card au d1 p-4 sm:p-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {([["base", "Base", d.opcoes.bases], ["gerencia", "Gerência", d.opcoes.gerencias], ["coordenador", "Coordenador", d.opcoes.coordenadores]] as const).map(([k, rot, ops]) => (
                <label key={k} className="text-xs font-semibold">{rot}
                  <select value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} className={`${sel} mt-1`}>
                    <option value="">{k === "coordenador" ? "Todos" : "Todas"}</option>{ops.map((o) => <option key={o}>{o}</option>)}
                  </select>
                </label>
              ))}
              <div className="flex items-end pb-2 text-xs">{filtrando && <button className="link" onClick={() => setF({ base: "", gerencia: "", coordenador: "" })}>Limpar filtros</button>}</div>
            </div>
          </div>

          {/* ── resumo executivo ── */}
          <div className="au d2 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi rot="Cobertura da Escola" val={num(d.resumo.cobertura, 1, "%")} cor="var(--p)" sub={`${d.resumo.participantesAtivos} de ${fmt(d.resumo.ativos, 0)} colaboradores ativos já passaram`} />
            <Kpi rot="Aptos na 1ª prática" val={num(d.resumo.pratica.pctAptoPrimeira, 0, "%")} cor="var(--w)" sub={`Teórica: ${num(d.resumo.teorica.pctAprovacao, 0, "%")} aprovados · ${d.resumo.pendencias.inaptosSemReteste} inaptos sem reteste`} />
            <Kpi rot="Sinistros de trânsito" val={String(d.resumo.sinistros.total)} cor="var(--d)" sub={`${num(d.resumo.sinistros.mediaMes, 1)} por mês · ${d.resumo.sinistros.pessoas} pessoas`} />
            <Kpi rot="Sinistro após a Escola" val={String(d.resumo.sinistros.reincidentes)} cor="var(--i)" sub={`de ${d.resumo.participantes} que passaram pela Escola`} />
            <Kpi rot="Sinistro sem Escola" val={String(d.resumo.sinistros.semEscola)} cor="var(--v)" sub="fila de prioridade para treinar" onClick={() => document.getElementById("fila")?.scrollIntoView({ behavior: "smooth", block: "start" })} />
          </div>

          <GuiaIndicadores />

          {/* ── decisões ── */}
          <Secao titulo="Decisões recomendadas" guia={G.decisoes} sub="Geradas automaticamente a partir dos dados. Vermelho = agir já; laranja = atenção; azul = avaliar; verde = bom sinal.">
            <ul className="grid gap-2.5 lg:grid-cols-2">
              {d.recomendacoes.map((r) => (
                <li key={r.titulo} className="rounded-[var(--r)] p-3.5" style={{ border: `1px solid color-mix(in srgb, ${NIVEL[r.nivel].cor} 35%, var(--border))`, background: `color-mix(in srgb, ${NIVEL[r.nivel].cor} 7%, var(--surface))` }}>
                  <span className={`chip ${NIVEL[r.nivel].chip} !py-0.5`}>{NIVEL[r.nivel].rot}</span>
                  <p className="mt-1.5 text-sm font-bold leading-snug">{r.titulo}</p>
                  <p className="muted mt-1 text-xs leading-relaxed">{r.detalhe}</p>
                </li>
              ))}
            </ul>
          </Secao>

          {/* ── eficácia ── */}
          <Secao titulo="A Escola está reduzindo os sinistros?" guia={G.eficacia} sub={`Mesmas pessoas, antes x depois de participar · sinistros por 100 colaboradores por ano · janela ${rotuloMes(d.eficacia.janela.inicio)} a ${rotuloMes(d.eficacia.janela.fim)}`}
            acao={<span className={`chip ${d.eficacia.confianca === "baixa" ? "chip-warn" : d.eficacia.confianca === "media" ? "chip-info" : "chip-ok"}`} title="Depende de quantos sinistros ocorreram depois da Escola">Confiança {d.eficacia.confianca === "media" ? "média" : d.eficacia.confianca}</span>}>
            <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
              <div className="space-y-4">
                {([
                  ["Antes da Escola", d.eficacia.antes, "var(--w)", "quem passou pela Escola, nos meses antes de participar"],
                  ["Depois da Escola", d.eficacia.depois, "var(--p)", "as mesmas pessoas, nos meses depois de participar"],
                  ["Quem não passou pela Escola", d.eficacia.naoParticipantes, "var(--v)", "colaboradores ativos sem participação (referência)"],
                ] as const).map(([rot, t, cor, dica]) => {
                  const max = Math.max(d.eficacia.antes.taxaAno ?? 0, d.eficacia.depois.taxaAno ?? 0, d.eficacia.naoParticipantes.taxaAno ?? 0, 1);
                  return (
                    <div key={rot}>
                      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                        <span className="font-semibold">{rot} <span className="faint text-[0.7rem] font-normal">· {dica}</span></span>
                        <span className="text-lg font-extrabold" style={{ color: cor, fontVariantNumeric: "tabular-nums" }}>{num(t.taxaAno, 1)}</span>
                      </div>
                      <Barra valor={t.taxaAno ?? 0} max={max} cor={cor} />
                      <p className="faint mt-0.5 text-[0.7rem]">{t.sinistros} sinistro(s) em {fmt(t.pessoasMes, 0)} colaboradores-mês</p>
                    </div>
                  );
                })}
              </div>
              <div className="space-y-3 rounded-[var(--r)] p-4" style={{ background: "var(--surface-2)", border: "1px solid var(--border)" }}>
                <p className="muted text-xs font-bold uppercase tracking-wider">Leitura</p>
                {d.eficacia.variacaoPct !== null && (
                  <p className="text-3xl font-extrabold" style={{ color: d.eficacia.variacaoPct < 0 ? "var(--p)" : "var(--d)" }}>
                    {d.eficacia.variacaoPct > 0 ? "+" : ""}{fmt(d.eficacia.variacaoPct, 0)}%
                    <span className="muted ml-2 text-xs font-semibold">taxa depois x antes</span>
                  </p>
                )}
                <p className="text-sm leading-relaxed">
                  Dos <strong>{d.eficacia.reincidencia.comSinistroAntes}</strong> participantes que já tinham sinistro até o mês da Escola, <strong>{d.eficacia.reincidencia.voltaram}</strong> tiveram novo sinistro depois.
                  Outros <strong>{d.eficacia.mesmoMes}</strong> sinistros foram no mesmo mês da Escola.
                </p>
                <p className="faint text-xs leading-relaxed">
                  {d.eficacia.confianca === "baixa" ? `Só ${d.eficacia.depois.sinistros} sinistro(s) ocorreram depois da Escola: é um indício, não uma prova. ` : ""}
                  Quem passa pela Escola costuma ser quem acabou de ter um sinistro (por isso a taxa “antes” é tão maior que a de quem não passou). Parte da queda pode ser só o retorno ao normal.
                </p>
              </div>
            </div>
          </Secao>

          {/* ── linha do tempo ── */}
          <Secao titulo="Linha do tempo" guia={G.tempo} sub="Sinistros de trânsito por mês (barras vermelhas) e colaboradores que passaram pela Escola no mês (linha verde).">
            <LinhaDoTempo serie={d.serie} />
          </Secao>

          {/* ── onde agir ── */}
          <Secao titulo="Onde agir primeiro" guia={G.onde} sub="Cobertura da Escola x sinistros. Prioridade alta = 3 ou mais pessoas com sinistro sem Escola; média = alguma pessoa e cobertura abaixo de 10%."
            acao={
              <div className="flex gap-1 rounded-[var(--r)] p-1" style={{ background: "var(--surface-3)" }} role="radiogroup" aria-label="Agrupar por">
                {([["porBase", "Base"], ["porGerencia", "Gerência"], ["porCoordenador", "Coordenador"]] as const).map(([k, r]) => (
                  <button key={k} type="button" role="radio" aria-checked={dim === k} onClick={() => setDim(k)} className="rounded-[calc(var(--r)-4px)] px-3 py-1.5"
                    style={{ border: 0, cursor: "pointer", font: "inherit", fontSize: ".75rem", fontWeight: 700, background: dim === k ? "var(--p)" : "transparent", color: dim === k ? "var(--p-fg)" : "var(--fg-muted)" }}>{r}</button>
                ))}
              </div>
            }>
            <div className="tabela-wrap">
              <table className="tabela">
                <thead><tr><th>{dim === "porBase" ? "Base" : dim === "porGerencia" ? "Gerência" : "Coordenador"}</th><th>Ativos</th><th>Na Escola</th><th style={{ minWidth: "9rem" }}>Cobertura</th><th>Sinistros</th><th>Por 100 ativos</th><th>Sem Escola</th><th>Prioridade</th></tr></thead>
                <tbody>
                  {d[dim].map((g) => (
                    <tr key={g.grupo}>
                      <td className="whitespace-nowrap font-semibold">{g.grupo}</td>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>{g.ativos}</td>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>{g.participantes}</td>
                      <td><div className="flex items-center gap-2"><div className="w-20"><Barra valor={g.cobertura ?? 0} max={Math.max(25, ...d[dim].map((x) => x.cobertura ?? 0))} cor="var(--p)" /></div><span className="text-xs font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>{num(g.cobertura, 1, "%")}</span></div></td>
                      <td className="font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>{g.sinistros}</td>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>{num(g.sinistrosPor100, 1)}</td>
                      <td className="font-bold" style={{ fontVariantNumeric: "tabular-nums", color: g.semEscola ? "var(--v)" : undefined }}>{g.semEscola}</td>
                      <td><span className={`chip ${PRIORIDADE[g.prioridade].chip} !py-0.5`}>{PRIORIDADE[g.prioridade].rot}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Secao>

          {/* ── fila ── */}
          <Secao id="fila" guia={G.fila} titulo={`Fila de prioridade (${d.prioridade.length})`} sub="Tiveram sinistro de trânsito e ainda não passaram pela Escola. Ordenados por quantidade de sinistros e data do último."
            acao={<button className="btn btn-g !py-2 !text-sm" onClick={exportarFila} disabled={d.prioridade.length === 0}>Exportar CSV</button>}>
            {d.prioridade.length === 0 ? <p className="faint grid min-h-[5rem] place-items-center text-sm">Ninguém com sinistro e sem Escola neste recorte.</p> : (
              <>
                <TabelaPessoas itens={todas ? d.prioridade : d.prioridade.slice(0, 10)} />
                {d.prioridade.length > 10 && <button className="link mt-3 text-xs" onClick={() => setTodas((v) => !v)}>{todas ? "Mostrar só os 10 primeiros" : `Ver todos os ${d.prioridade.length}`}</button>}
              </>
            )}
          </Secao>

          {d.reincidentes.length > 0 && (
            <Secao titulo={`Sinistro depois da Escola (${d.reincidentes.length})`} guia={G.reinc} sub="Pessoas que passaram pela Escola e tiveram sinistro de trânsito em mês posterior. Acompanhar individualmente.">
              <TabelaPessoas itens={d.reincidentes} mostrarEscola />
            </Secao>
          )}

          {/* ── causas e dificuldades ── */}
          <div className="grid gap-5 lg:grid-cols-2">
            <Secao titulo="Causas dos sinistros e temas de reforço" guia={G.causas} sub="Classificação automática pela definição registrada. Serve de pista, não de laudo.">
              {(() => {
                const c = d.causas.classes, tot = Math.max(1, c.interna + c.externa + c.indefinida);
                const partes = [["Indício no condutor CGB", c.interna, "var(--d)"], ["Causa em terceiros", c.externa, "var(--i)"], ["A investigar", c.indefinida, "var(--fg-faint)"]] as const;
                return (
                  <>
                    <div className="flex h-4 w-full overflow-hidden rounded-full" role="img" aria-label="Distribuição das causas">
                      {partes.map(([r, n, cor]) => n > 0 && <div key={r} style={{ width: `${(n / tot) * 100}%`, background: cor }} title={`${r}: ${n}`} />)}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                      {partes.map(([r, n, cor]) => <span key={r} className="mapa-leg"><i style={{ background: cor }} />{r}: <strong style={{ color: "var(--fg)" }}>{n}</strong> ({fmt((n / tot) * 100, 0)}%)</span>)}
                    </div>
                  </>
                );
              })()}
              <p className="muted mb-2 mt-4 text-xs font-bold uppercase tracking-wider">Temas para reforçar na Escola</p>
              <ul className="space-y-2.5">
                {d.causas.temas.map((t) => (
                  <li key={t.tema}>
                    <div className="mb-1 flex justify-between gap-3 text-sm"><span className="font-semibold">{t.tema}</span><span className="font-extrabold" style={{ fontVariantNumeric: "tabular-nums" }}>{t.qtd}</span></div>
                    <Barra valor={t.qtd} max={d.causas.temas[0]?.qtd ?? 1} cor="var(--w)" />
                  </li>
                ))}
              </ul>
            </Secao>

            <Secao titulo="Onde o programa tem mais dificuldade" guia={G.dificuldades} sub="Questões da teórica com menos acerto e infrações mais cometidas na prática.">
              <p className="muted mb-2 text-xs font-bold uppercase tracking-wider">Teórica: menor % de acerto</p>
              <ul className="space-y-2.5">
                {d.dificuldades.questoes.map((q) => (
                  <li key={`${q.grupo}-${q.numero}`}>
                    <div className="mb-1 flex items-baseline justify-between gap-3 text-sm"><span className="leading-snug"><strong>Q{q.numero}</strong> <span className="faint text-xs">({q.grupo === "moto" ? "moto" : "carro/caminhão"})</span> {q.enunciado.length > 95 ? q.enunciado.slice(0, 92) + "…" : q.enunciado}</span><span className="shrink-0 font-extrabold" style={{ color: q.pctAcerto < 60 ? "var(--d)" : "var(--w)", fontVariantNumeric: "tabular-nums" }}>{fmt(q.pctAcerto, 0)}%</span></div>
                    <Barra valor={q.pctAcerto} max={100} cor={q.pctAcerto < 60 ? "var(--d)" : "var(--w)"} />
                  </li>
                ))}
                {d.dificuldades.questoes.length === 0 && <li className="faint text-sm">Ainda sem provas suficientes.</li>}
              </ul>
              <p className="muted mb-2 mt-4 text-xs font-bold uppercase tracking-wider">Prática: infrações mais cometidas</p>
              <ul className="space-y-2.5">
                {d.dificuldades.infracoes.map((i) => (
                  <li key={i.descricao}>
                    <div className="mb-1 flex items-baseline justify-between gap-3 text-sm"><span className="leading-snug">{i.descricao} <span className="faint text-xs">· {i.natureza}</span></span><span className="shrink-0 font-extrabold" style={{ fontVariantNumeric: "tabular-nums" }}>{fmt(i.pct, 0)}%</span></div>
                    <Barra valor={i.pct} max={Math.max(50, d.dificuldades.infracoes[0]?.pct ?? 50)} cor="var(--d)" />
                  </li>
                ))}
                {d.dificuldades.infracoes.length === 0 && <li className="faint text-sm">Ainda sem avaliações práticas.</li>}
              </ul>
            </Secao>
          </div>

          <details className="card au p-4 text-sm sm:p-5">
            <summary className="cursor-pointer font-bold">Como ler estes números</summary>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs leading-relaxed" style={{ color: "var(--fg-muted)" }}>{d.notas.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        </>
      )}
    </section>
    </GuiaCtx.Provider>
  );
}
