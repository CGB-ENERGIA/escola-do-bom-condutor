import {
  CRITERIOS_PRATICOS, NATUREZAS,
  type AvaliacaoPratica, type Colaborador, type InsightGrupo, type InsightPessoa, type InsightRecomendacao, type InsightsRes, type InsightTaxa,
  type Questao, type Sinistro, type Tentativa,
} from "@ebc/shared";

const ESCOLA = "Escola do Bom Condutor";
const SEM = "(sem informação)";
const INATIVOS = new Set(["DESLIGADO", "FORA DA BASE", "TESTE"]);
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/\s+/g, " ").trim();
const mesBr = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 7);
const idx = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const deIdx = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const fmt = (n: number, d = 1) => n.toLocaleString("pt-BR", { maximumFractionDigits: d });

type Pessoa = {
  key: string; id: string | null; nome: string; base: string | null; gerencia: string | null; coord: string | null; funcao: string | null; situacao: string | null;
  escola: Set<string>; sin: Sinistro[]; teoricas: Tentativa[]; praticas: AvaliacaoPratica[];
};

/** Classificação automática (palavras-chave da definição do sinistro): quem provavelmente deu causa e qual tema da Escola se aplica. */
export function classificar(definicao: string | null): { classe: "interna" | "externa" | "indefinida"; tema: string } {
  const d = norm(definicao ?? "");
  if (/MARCHA RE/.test(d)) return { classe: "interna", tema: "Manobras de ré e espaço de manobra" };
  if (/PERCA DE CONTROLE|PERDA DE CONTROLE|RODA SACOU|TOMBAMENTO|GALHO/.test(d)) return { classe: "interna", tema: "Controle do veículo, carga e estrada" };
  if (/EM TERCEIROS|TRASEIRA DE TERCEIROS|LATERAL DE TERCEIROS|ATINGIU TERCEIROS/.test(d)) return { classe: "interna", tema: "Distância de seguimento e atenção" };
  if (/ANIMAL/.test(d)) return { classe: "indefinida", tema: "Direção defensiva em estrada rural" };
  if (/COLISAO DE TERCEIROS|TERCEIROS COLID|CONTATO ENTRE MOTO DE TERCEIRO/.test(d)) return { classe: "externa", tema: "Direção defensiva: antecipar condutas de terceiros" };
  return { classe: "indefinida", tema: "Outros / a investigar" };
}

export type InsightsEntrada = {
  colabs: Colaborador[]; tentativas: Tentativa[]; praticas: AvaliacaoPratica[]; sinistros: Sinistro[];
  questoes: { carro: Questao[]; moto: Questao[] };
  filtro: { base?: string; gerencia?: string; coordenador?: string };
  hoje?: Date;
};

export function calcularInsights(e: InsightsEntrada): InsightsRes {
  const hoje = e.hoje ?? new Date();
  const f = e.filtro;
  const passa = (b: string | null, g: string | null, c: string | null) =>
    (!f.base || b === f.base) && (!f.gerencia || g === f.gerencia) && (!f.coordenador || c === f.coordenador);

  /* ── pessoas ── */
  const pessoas = new Map<string, Pessoa>();
  const reais = e.colabs.filter((c) => c.situacao !== "TESTE");
  for (const c of reais) {
    if (!passa(c.base, c.gerencia, c.gerente ?? null)) continue;
    pessoas.set(c.id, { key: c.id, id: c.id, nome: c.nome, base: c.base, gerencia: c.gerencia, coord: c.gerente ?? null, funcao: c.funcao, situacao: c.situacao ?? "ATIVO", escola: new Set(), sin: [], teoricas: [], praticas: [] });
  }
  for (const t of e.tentativas) {
    const p = pessoas.get(t.colaboradorId);
    if (!p || !t.finalizadaEm || !t.resultado) continue;
    p.teoricas.push(t); p.escola.add(mesBr(t.finalizadaEm));
  }
  for (const a of e.praticas) {
    if ((a.programa ?? ESCOLA) !== ESCOLA || !a.realizadaEm) continue;
    const p = pessoas.get(a.colaboradorId);
    if (!p) continue;
    p.praticas.push(a); p.escola.add(mesBr(a.realizadaEm));
  }
  for (const s of e.sinistros) {
    if (s.colaboradorId) { pessoas.get(s.colaboradorId)?.sin.push(s); continue; }
    if (!passa(s.base, s.gerencia, s.coordenador)) continue;
    const key = `n:${s.nome}`;
    const p = pessoas.get(key) ?? { key, id: null, nome: s.nome, base: s.base, gerencia: s.gerencia, coord: s.coordenador, funcao: null, situacao: null, escola: new Set<string>(), sin: [], teoricas: [], praticas: [] };
    p.sin.push(s); pessoas.set(key, p);
  }
  const todas = [...pessoas.values()];
  const ativas = todas.filter((p) => p.id && !INATIVOS.has(p.situacao ?? "ATIVO"));
  const partic = todas.filter((p) => p.id && p.escola.size > 0);
  const particAtivos = ativas.filter((p) => p.escola.size > 0);
  const sinistros = todas.flatMap((p) => p.sin);
  const primeira = (p: Pessoa) => [...p.escola].sort()[0]!;

  /* ── janela de observação ── */
  const mesesEv = [...sinistros.map((s) => s.data.slice(0, 7)), ...todas.flatMap((p) => [...p.escola])].sort();
  const inicio = sinistros.length ? sinistros.map((s) => s.data.slice(0, 7)).sort()[0]! : mesesEv[0] ?? mesBr(hoje.toISOString());
  const fim = mesesEv.length ? mesesEv[mesesEv.length - 1]! : inicio;
  const iIni = idx(inicio), iFim = idx(fim);

  /* ── antes x depois (por pessoa-mês) ── */
  const taxa = (n: number, pm: number): InsightTaxa => ({ sinistros: n, pessoasMes: pm, taxaAno: pm > 0 ? r1((n / (pm / 12)) * 100) : null });
  let nAntes = 0, nDepois = 0, nMesmo = 0, pmAntes = 0, pmDepois = 0;
  let comAntes = 0, voltaram = 0;
  const reincidentes: InsightPessoa[] = [];
  for (const p of partic) {
    const E = idx(primeira(p));
    pmAntes += Math.max(0, E - iIni); pmDepois += Math.max(0, iFim - E);
    let teveAntes = false, depois: string[] = [];
    for (const s of p.sin) {
      const i = idx(s.data.slice(0, 7));
      if (i < E) { nAntes++; teveAntes = true; } else if (i === E) { nMesmo++; teveAntes = true; } else { nDepois++; depois.push(s.data); }
    }
    if (teveAntes) { comAntes++; if (depois.length) voltaram++; }
    if (depois.length) {
      const ult = [...p.sin].sort((a, b) => b.data.localeCompare(a.data))[0]!;
      reincidentes.push({ nome: p.nome, colaboradorId: p.id, base: p.base, gerencia: p.gerencia, coordenador: p.coord, funcao: p.funcao, situacao: p.situacao, sinistros: p.sin.length, ultimoSinistro: ult.data, definicao: ult.definicao, escolaEm: primeira(p), depois: depois.sort() });
    }
  }
  const naoPart = ativas.filter((p) => p.escola.size === 0);
  const meses = iFim - iIni + 1;
  const nNao = naoPart.reduce((s, p) => s + p.sin.length, 0);
  const antes = taxa(nAntes, pmAntes), depoisT = taxa(nDepois, pmDepois), nao = taxa(nNao, naoPart.length * meses);
  const variacao = antes.taxaAno && depoisT.taxaAno !== null ? r1(((depoisT.taxaAno - antes.taxaAno) / antes.taxaAno) * 100) : null;
  const confianca: "baixa" | "media" | "alta" = nDepois < 5 ? "baixa" : nAntes + nDepois < 25 ? "media" : "alta";

  /* ── série mensal ── */
  const serie: InsightsRes["serie"] = [];
  for (let i = iIni; i <= iFim; i++) {
    const m = deIdx(i);
    serie.push({
      mes: m, sinistros: sinistros.filter((s) => s.data.startsWith(m)).length,
      participantes: partic.filter((p) => p.escola.has(m)).length, novos: partic.filter((p) => primeira(p) === m).length,
    });
  }

  /* ── cobertura x sinistros por grupo ── */
  const grupos = (dim: (p: Pessoa) => string | null): InsightGrupo[] => {
    const m = new Map<string, Pessoa[]>();
    for (const p of todas) { const k = dim(p) ?? SEM; (m.get(k) ?? m.set(k, []).get(k)!).push(p); }
    return [...m.entries()].map(([grupo, ps]) => {
      const at = ps.filter((p) => p.id && !INATIVOS.has(p.situacao ?? "ATIVO"));
      const pa = at.filter((p) => p.escola.size > 0).length;
      const sn = ps.reduce((s, p) => s + p.sin.length, 0);
      const semEscola = ps.filter((p) => p.sin.length > 0 && p.escola.size === 0).length;
      const cob = pct(pa, at.length);
      return {
        grupo, ativos: at.length, participantes: pa, cobertura: r1(cob), sinistros: sn, sinistrosPor100: r1(pct(sn, at.length)), semEscola,
        prioridade: semEscola >= 3 ? "alta" as const : semEscola >= 1 && (cob ?? 0) < 10 ? "media" as const : "baixa" as const,
      };
    }).filter((g) => g.ativos > 0 || g.sinistros > 0).sort((a, b) => b.semEscola - a.semEscola || b.sinistros - a.sinistros || a.grupo.localeCompare(b.grupo));
  };
  const porBase = grupos((p) => p.base), porGerencia = grupos((p) => p.gerencia), porCoordenador = grupos((p) => p.coord);

  /* ── fila de prioridade: sinistro e nenhuma participação na Escola ── */
  const prioridade: InsightPessoa[] = todas.filter((p) => p.sin.length > 0 && p.escola.size === 0).map((p) => {
    const ult = [...p.sin].sort((a, b) => b.data.localeCompare(a.data))[0]!;
    return { nome: p.nome, colaboradorId: p.id, base: p.base, gerencia: p.gerencia, coordenador: p.coord, funcao: p.funcao, situacao: p.situacao, sinistros: p.sin.length, ultimoSinistro: ult.data, definicao: ult.definicao };
  }).sort((a, b) => b.sinistros - a.sinistros || b.ultimoSinistro.localeCompare(a.ultimoSinistro));
  reincidentes.sort((a, b) => (b.depois?.length ?? 0) - (a.depois?.length ?? 0) || b.ultimoSinistro.localeCompare(a.ultimoSinistro));

  /* ── causas ── */
  const classes = { interna: 0, externa: 0, indefinida: 0 };
  const temas = new Map<string, number>(), defs = new Map<string, number>();
  for (const s of sinistros) {
    const c = classificar(s.definicao);
    classes[c.classe]++; temas.set(c.tema, (temas.get(c.tema) ?? 0) + 1);
    const rot = norm(s.definicao ?? "SEM DEFINIÇÃO"); defs.set(rot, (defs.get(rot) ?? 0) + 1);
  }
  const lista = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);

  /* ── dificuldades na Escola ── */
  const grupoDe = (cat: string): "carro" | "moto" => (cat === "moto" ? "moto" : "carro");
  const acerto = new Map<string, { provas: number; ok: number; q: Questao; grupo: "carro" | "moto" }>();
  for (const p of todas) for (const t of p.teoricas) {
    const r = t.respostas; if (!r || Object.keys(r).length === 0) continue;
    const g = grupoDe(t.categoria);
    for (const q of e.questoes[g]) {
      const a = acerto.get(q.id) ?? acerto.set(q.id, { provas: 0, ok: 0, q, grupo: g }).get(q.id)!;
      a.provas++; if (r[q.id] === q.correta) a.ok++;
    }
  }
  const questoes = [...acerto.values()].filter((a) => a.provas >= 5).map((a) => ({ grupo: a.grupo, numero: a.q.numero, enunciado: a.q.enunciado, pctAcerto: r1(pct(a.ok, a.provas))!, provas: a.provas }))
    .sort((a, b) => a.pctAcerto - b.pctAcerto || a.numero - b.numero).slice(0, 5);
  const praticasEscola = todas.flatMap((p) => p.praticas);
  const porCriterio = new Map<string, number>();
  for (const a of praticasEscola) for (const o of new Set(a.ocorrencias.filter((x) => x.quantidade > 0).map((x) => x.criterioId))) porCriterio.set(o, (porCriterio.get(o) ?? 0) + 1);
  const infracoes = lista(porCriterio).slice(0, 5).map(([id, n]) => {
    const c = CRITERIOS_PRATICOS.find((x) => x.id === id);
    return { descricao: c?.descricao ?? id, natureza: c ? NATUREZAS[c.natureza].rotulo : "", avaliacoes: n, pct: r1(pct(n, praticasEscola.length))! };
  });

  /* ── resumo ── */
  const teor = todas.flatMap((p) => p.teoricas);
  const aprov = teor.filter((t) => t.resultado!.aprovado).length;
  const aptas = praticasEscola.filter((a) => a.resultado.apto).length;
  const prim = praticasEscola.filter((a) => a.tipo === "primeira");
  const teoricaSemPratica = todas.filter((p) => p.teoricas.length > 0 && p.praticas.length === 0).length;
  const inaptosSemReteste = todas.filter((p) => {
    const u = [...p.praticas].sort((a, b) => (b.realizadaEm ?? "").localeCompare(a.realizadaEm ?? ""))[0];
    return !!u && !u.resultado.apto;
  }).length;
  const pessoasComSin = todas.filter((p) => p.sin.length > 0);

  /* ── ritmo e recomendações ── */
  const mesAtual = mesBr(hoje.toISOString());
  const ultimosNovos = serie.filter((s) => s.mes < mesAtual).slice(-3).map((s) => s.novos);
  const ritmo = ultimosNovos.length ? ultimosNovos.reduce((a, b) => a + b, 0) / ultimosNovos.length : 0;
  const rec: InsightRecomendacao[] = [];
  if (prioridade.length) {
    const topB = porBase.filter((g) => g.semEscola > 0).slice(0, 3).map((g) => `${g.grupo} (${g.semEscola})`).join(", ");
    const meses = ritmo > 0 ? Math.ceil(prioridade.length / ritmo) : null;
    rec.push({ nivel: "alta", titulo: `Treinar primeiro os ${prioridade.length} colaboradores que tiveram sinistro e ainda não passaram pela Escola`,
      detalhe: `Concentração por base: ${topB || "—"}. ${meses ? `No ritmo atual (${fmt(ritmo)} novos participantes por mês), atender toda a fila leva cerca de ${meses} mês(es).` : "Ainda não há ritmo mensal para estimar o prazo."} A lista completa está em “Fila de prioridade”.` });
  }
  if (reincidentes.length) {
    rec.push({ nivel: "alta", titulo: `Acompanhar individualmente os ${reincidentes.length} que tiveram sinistro depois da Escola`,
      detalhe: `${reincidentes.map((r) => r.nome.split(" ")[0] + " " + (r.nome.split(" ").slice(-1)[0] ?? "")).join(", ")}. Reavaliar a prática e conversar com o coordenador sobre a causa.` });
  }
  const criticas = porBase.filter((g) => g.sinistros > 0).sort((a, b) => b.sinistros - a.sinistros)[0];
  if (comAntes >= 5 && voltaram === 0) {
    rec.push({ nivel: "ok", titulo: `Dos ${comAntes} que já tinham sinistro até o mês da Escola, nenhum teve novo sinistro depois`,
      detalhe: "Sinal favorável, mas o período depois da Escola ainda é curto. Os sinistros posteriores à Escola foram de pessoas sem sinistro anterior." });
  } else if (comAntes >= 5) {
    rec.push({ nivel: "alta", titulo: `${voltaram} dos ${comAntes} que já tinham sinistro tiveram novo sinistro depois da Escola`, detalhe: "Reavaliar a prática e o acompanhamento dessas pessoas." });
  }
  if (criticas && sinistros.length >= 5) {
    rec.push({ nivel: "media", titulo: `${criticas.grupo} concentra ${criticas.sinistros} dos ${sinistros.length} sinistros (${fmt((criticas.sinistros / sinistros.length) * 100, 0)}%)`,
      detalhe: `Cobertura da Escola nessa base: ${criticas.cobertura === null ? "—" : fmt(criticas.cobertura) + "%"}, com ${criticas.semEscola} pessoa(s) com sinistro e sem Escola. Vale priorizar as próximas turmas aqui.` });
  }
  const cob = pct(particAtivos.length, ativas.length);
  if (cob !== null && cob < 50) {
    rec.push({ nivel: "media", titulo: `Cobertura de ${fmt(cob)}% dos colaboradores ativos`,
      detalhe: `${particAtivos.length} de ${ativas.length} ativos já passaram pela Escola. Definir a meta e o público-alvo (por exemplo, motoristas e equipes de campo) para planejar as turmas.` });
  }
  const totalClasse = classes.interna + classes.externa + classes.indefinida;
  if (totalClasse >= 5) {
    const top = lista(temas).filter(([t]) => !t.startsWith("Outros"))[0];
    rec.push({ nivel: "info", titulo: `${fmt((classes.interna / totalClasse) * 100, 0)}% dos sinistros têm indício de causa no condutor da CGB`,
      detalhe: `Pela definição registrada (colisão em terceiros, perda de controle, marcha à ré). ${top ? `Tema mais frequente: ${top[0]} (${top[1]}).` : ""} Reforçar esses temas na prática. A classificação é automática: confira os casos.` });
  }
  if (questoes[0] && questoes[0].pctAcerto < 70) {
    rec.push({ nivel: "info", titulo: `Questão com ${fmt(questoes[0].pctAcerto, 0)}% de acerto: revisar o conteúdo`,
      detalhe: `Q${questoes[0].numero} (${questoes[0].grupo === "moto" ? "moto" : "carro/caminhão"}): ${questoes[0].enunciado}` });
  }
  if (teoricaSemPratica > 0) rec.push({ nivel: "media", titulo: `${teoricaSemPratica} colaborador(es) fizeram a teórica e ainda não fizeram a prática`, detalhe: "Agendar a avaliação prática para fechar o ciclo da Escola (veja o Detalhamento, aba Teórica x Prática)." });
  const pAptoPrim = pct(prim.filter((a) => a.resultado.apto).length, prim.length);
  if (inaptosSemReteste > 0) rec.push({ nivel: inaptosSemReteste >= 10 ? "alta" : "media", titulo: `${inaptosSemReteste} colaborador(es) estão inaptos na prática e ainda sem reteste`,
    detalhe: `${pAptoPrim === null ? "" : `Só ${fmt(pAptoPrim, 0)}% são aptos na 1ª avaliação prática. `}Agendar o reteste após a orientação do instrutor: é o maior gargalo do programa hoje.` });
  const pAprov = pct(aprov, teor.length);
  if (pAprov !== null && pAprov >= 90 && pAptoPrim !== null && pAptoPrim < 60 && teor.length >= 20) {
    rec.push({ nivel: "info", titulo: `A prova teórica aprova ${fmt(pAprov, 0)}%, mas a prática só ${fmt(pAptoPrim, 0)}% na 1ª vez`,
      detalhe: "A teórica quase não separa quem dirige bem de quem não dirige. Avaliar tornar a prova mais exigente ou reforçar o conteúdo que a prática cobra." });
  }
  const topInf = infracoes[0];
  if (topInf && topInf.pct >= 25) {
    rec.push({ nivel: "media", titulo: `Infração mais comum na prática: ${topInf.descricao.toLowerCase()} (${fmt(topInf.pct, 0)}% das avaliações)`,
      detalhe: "Incluir esse ponto como foco da orientação do instrutor e do conteúdo da teórica." });
  }
  if (confianca === "baixa") {
    rec.push({ nivel: "info", titulo: "Evidência ainda insuficiente para afirmar que a Escola reduz sinistros",
      detalhe: `Só ${nDepois} sinistro(s) ocorreram depois da Escola, num período curto (a Escola começou em ${[...todas.flatMap((p) => [...p.escola])].sort()[0] ?? "—"}). Manter a coleta e reavaliar em 3 a 6 meses.` });
  } else if (variacao !== null) {
    rec.push({ nivel: variacao < 0 ? "ok" : "alta", titulo: variacao < 0 ? `Taxa de sinistros caiu ${fmt(Math.abs(variacao), 0)}% depois da Escola` : `Taxa de sinistros subiu ${fmt(variacao, 0)}% depois da Escola`, detalhe: "Comparação das mesmas pessoas antes e depois de participar." });
  }
  const semCadastro = todas.filter((p) => !p.id).length;
  if (semCadastro > 0) rec.push({ nivel: "info", titulo: `${semCadastro} nome(s) de sinistro sem cadastro na base de colaboradores`, detalhe: "Eles entram na fila de prioridade, mas não nos indicadores de cobertura. Cadastrar ou corrigir o nome na planilha de acidentes." });
  if (!rec.length) rec.push({ nivel: "ok", titulo: "Sem alertas para este recorte", detalhe: "Não há sinistros sem Escola nem reincidência nos filtros escolhidos." });

  const opc = (f: (c: Colaborador) => string | null | undefined) => [...new Set(reais.filter((c) => !INATIVOS.has(c.situacao ?? "ATIVO")).map(f).filter((x): x is string => !!x))].sort();

  return {
    geradoEm: hoje.toISOString(),
    filtros: { base: f.base ?? "", gerencia: f.gerencia ?? "", coordenador: f.coordenador ?? "" },
    opcoes: { bases: opc((c) => c.base), gerencias: opc((c) => c.gerencia), coordenadores: opc((c) => c.gerente) },
    resumo: {
      ativos: ativas.length, participantes: partic.length, participantesAtivos: particAtivos.length, cobertura: r1(cob),
      teorica: { provas: teor.length, aprovadas: aprov, pctAprovacao: r1(pct(aprov, teor.length)), media: teor.length ? r1(teor.reduce((s, t) => s + t.resultado!.pontos, 0) / teor.length) : null },
      pratica: { avaliacoes: praticasEscola.length, aptas, pctApto: r1(pct(aptas, praticasEscola.length)), pctAptoPrimeira: r1(pct(prim.filter((a) => a.resultado.apto).length, prim.length)), retestes: praticasEscola.length - prim.length },
      sinistros: { total: sinistros.length, pessoas: pessoasComSin.length, semEscola: prioridade.length, reincidentes: reincidentes.length, mediaMes: meses > 0 ? r1(sinistros.length / meses) : null },
      pendencias: { teoricaSemPratica, inaptosSemReteste },
    },
    eficacia: {
      janela: { inicio, fim }, antes, depois: depoisT, mesmoMes: nMesmo, naoParticipantes: nao, variacaoPct: variacao, confianca,
      reincidencia: { comSinistroAntes: comAntes, voltaram, pct: r1(pct(voltaram, comAntes)) },
    },
    serie, porBase, porGerencia, porCoordenador, prioridade, reincidentes,
    causas: { classes, temas: lista(temas).map(([tema, qtd]) => ({ tema, qtd })), definicoes: lista(defs).slice(0, 8).map(([rotulo, qtd]) => ({ rotulo, qtd })) },
    dificuldades: { questoes, infracoes },
    recomendacoes: rec,
    notas: [
      "Sinistros: só os registros do tipo “SINIS. TRÂNSITO” da planilha de acidentes.",
      "Passou pela Escola = fez a prova teórica ou a avaliação prática do programa Escola do Bom Condutor. O mês da Escola é o da primeira participação.",
      "Antes x depois compara as mesmas pessoas: sinistros por 100 colaboradores por ano, em meses de observação (de janeiro até o último mês com dados). O mês da Escola não entra em nenhum dos lados.",
      "Quem passou pela Escola tende a ser quem já teve sinistro (seleção de risco): por isso não se compara participante com não participante, só antes com depois.",
      "Muita gente é enviada à Escola logo depois de um sinistro; parte da queda que vem depois pode ser só o retorno ao normal (regressão à média), sem efeito do treinamento.",
      "Com poucos meses e poucos eventos, as diferenças podem ser acaso. A confiança só sobe quando há mais sinistros depois da Escola.",
      "A classificação de causa e tema é automática, por palavras-chave da definição do sinistro, e serve como pista, não como laudo.",
      "Nomes de sinistro sem chapa são ligados ao cadastro por nome; os que não encontram ninguém aparecem como “sem cadastro”.",
    ],
  };
}
