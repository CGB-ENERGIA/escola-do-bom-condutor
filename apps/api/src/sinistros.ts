import type { Colaborador, Sinistro, ImportacaoSinistrosRes } from "@ebc/shared";
import { lerPlanilha, type Tabela } from "./planilha";
import { ErroPlanilha, normNome, siglaBase } from "./importacao";

const chave = (s: string) => normNome(s).replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const texto = (v: string | number | null | undefined) => (v === null || v === undefined ? null : String(v).trim() || null);

function lev(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}
/** Palavras iguais, ou quase (1 ou 2 letras de diferença em palavras longas): cobre erros de digitação. */
const mesmaPalavra = (a: string, b: string) => a === b || (a.length >= 5 && b.length >= 5 && lev(a, b) <= (a.length >= 8 ? 2 : 1));
const LIGACAO = new Set(["DA", "DE", "DO", "DAS", "DOS", "E"]);

/**
 * Descobre qual colaborador da base é o do sinistro (a planilha só traz o nome, às vezes abreviado ou com erro de digitação).
 * Nome igual (sem acento/maiúscula) = exato; senão compara palavra a palavra, usando base e gerência para desempatar = aproximado.
 */
export function vincular(base: Colaborador[], nome: string, siglaB: string | null, gerencia: string | null): { id: string | null; vinculo: Sinistro["vinculo"] } {
  const k = chave(nome);
  const reais = base.filter((c) => c.situacao !== "TESTE");
  const exatos = reais.filter((c) => chave(c.nome) === k);
  if (exatos.length) {
    const melhor = exatos.find((c) => c.base === siglaB && c.gerencia === gerencia) ?? exatos.find((c) => c.base === siglaB) ?? exatos[0]!;
    return { id: melhor.id, vinculo: "exato" };
  }
  const toks = k.split(" ").filter((t) => !LIGACAO.has(t));
  if (toks.length < 2) return { id: null, vinculo: "nenhum" };
  const cands = reais.map((c) => {
    const bt = chave(c.nome).split(" ").filter((t) => !LIGACAO.has(t));
    const livres = [...bt];
    let ok = 0;
    for (const t of toks) { const i = livres.findIndex((b) => mesmaPalavra(t, b)); if (i >= 0) { ok++; livres.splice(i, 1); } }
    const cobertura = ok / toks.length;
    const primeiro = mesmaPalavra(toks[0]!, bt[0] ?? "");
    const bonus = (c.base === siglaB ? 2 : 0) + (c.gerencia === gerencia ? 1 : 0);
    return { c, cobertura, primeiro, bonus, extra: bt.length - ok };
  }).filter((x) => x.cobertura >= 0.75 && x.primeiro && x.bonus >= 2 || x.cobertura === 1 && x.primeiro)
    .sort((a, b) => b.cobertura - a.cobertura || b.bonus - a.bonus || a.extra - b.extra);
  if (cands.length === 0) return { id: null, vinculo: "nenhum" };
  const [a, b] = cands;
  // duas pessoas igualmente prováveis: não arrisca
  if (b && a!.cobertura === b.cobertura && a!.bonus === b.bonus && a!.extra === b.extra) return { id: null, vinculo: "nenhum" };
  return { id: a!.c.id, vinculo: "aproximado" };
}

const dataIso = (v: string | number | null) => {
  if (typeof v === "number") return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  const m = String(v ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null;
};

/** Lê a planilha de registros de acidente e vincula cada nome a um colaborador da base. */
export function converterSinistros(tabela: Tabela, base: Colaborador[]) {
  const cab = (tabela[0] ?? []).map((c) => chave(String(c ?? "")));
  const ix = (n: string) => cab.indexOf(chave(n));
  const col = { data: ix("DATA"), hora: ix("HORA"), nome: ix("COLABORADOR"), prefixo: ix("PREFIXO"), gerencia: ix("GERENCIA"), base: ix("BASE"), cidade: ix("CIDADE"),
    coord: ix("COORDENADOR"), tipo: ix("TIPO"), carac: ix("CARACTERISTICA"), def: ix("DEFINICAO"), env: ix("ENVOLVIDOS"), grav: ix("GRAVIDADE"), lesao: ix("LESAO") };
  if (col.data < 0 || col.nome < 0 || col.tipo < 0) throw new ErroPlanilha("Não encontrei as colunas DATA, COLABORADOR e TIPO. Envie a planilha de registros de acidente.");
  const ignorados: string[] = [];
  const lista: Sinistro[] = [];
  const vistos = new Set<string>();
  tabela.slice(1).forEach((l, i) => {
    if (l.every((c) => c === null || c === "")) return;
    const nome = texto(l[col.nome]); const data = dataIso(l[col.data] ?? null);
    if (!nome || !data) { ignorados.push(`Linha ${i + 2}: ${!nome ? "sem colaborador" : "data inválida"}`); return; }
    const hora = texto(l[col.hora]) ?? "";
    const b = siglaBase(texto(l[col.base])); const g = texto(l[col.gerencia])?.toUpperCase() ?? null;
    let id = `s-${data}-${hora.replace(":", "")}-${chave(nome).replace(/ /g, "").slice(0, 24)}`;
    for (let n = 2; vistos.has(id); n++) id = `${id.replace(/-\d+$/, "")}-${n}`;
    vistos.add(id);
    const v = vincular(base, nome, b, g);
    lista.push({
      id, data, hora, nome: normNome(nome), colaboradorId: v.id, vinculo: v.vinculo, base: b, gerencia: g, cidade: texto(l[col.cidade]),
      coordenador: texto(l[col.coord]), prefixo: texto(l[col.prefixo]), tipo: texto(l[col.tipo]) ?? "", caracteristica: texto(l[col.carac]), definicao: texto(l[col.def]),
      envolvidos: texto(l[col.env]), gravidade: texto(l[col.grav]), lesao: texto(l[col.lesao]),
    });
  });
  return { lista, ignorados, linhas: tabela.length - 1 };
}

/** Linha da tabela `registros` do sistema Gestão de Sinistro (mesmo projeto Supabase). */
export type RegistroGestao = {
  id: string; categoria: string; data: string; hora: string | null; colaborador: string; prefixo: string | null; processo: string | null; base: string | null;
  cidade: string | null; supervisor: string | null; tipo: string | null; caracteristica: string | null; definicao: string | null; envolvidos: string | null;
  gravidade: string | null; lesao: string | null;
};

/**
 * Converte os registros de acidente do Gestão de Sinistro no formato de sinistro do painel, ligando cada nome a um colaborador da base.
 * Gerência = "processo" do registro; coordenador vem do cadastro de equipes (pelo prefixo) ou, na falta, do supervisor.
 */
export function converterRegistros(regs: RegistroGestao[], base: Colaborador[], coordPorPrefixo: Map<string, string>): Sinistro[] {
  return regs.filter((r) => r.categoria === "acidente" && r.colaborador?.trim() && /^\d{4}-\d{2}-\d{2}/.test(r.data)).map((r) => {
    const b = siglaBase(texto(r.base)); const g = texto(r.processo)?.toUpperCase() ?? null;
    const v = vincular(base, r.colaborador, b, g);
    const prefixo = texto(r.prefixo);
    return {
      id: `g-${r.id}`, data: r.data.slice(0, 10), hora: texto(r.hora)?.slice(0, 5) ?? "", nome: normNome(r.colaborador), colaboradorId: v.id, vinculo: v.vinculo,
      base: b, gerencia: g, cidade: texto(r.cidade), coordenador: (prefixo && coordPorPrefixo.get(chave(prefixo))) || texto(r.supervisor), prefixo,
      tipo: texto(r.tipo) ?? "", caracteristica: texto(r.caracteristica), definicao: texto(r.definicao), envolvidos: texto(r.envolvidos), gravidade: texto(r.gravidade), lesao: texto(r.lesao),
    } satisfies Sinistro;
  });
}

export const ehTransito = (s: Sinistro) => /TRANSITO/.test(chave(s.tipo));

/** Prévia/aplicação da importação: a planilha passa a ser a lista de sinistros (cada exportação traz o ano todo). */
export async function importarSinistros(opts: {
  bytes: Uint8Array; nomeArquivo: string; base: Colaborador[]; atuais: Sinistro[]; aplicar: boolean;
  substituir: (lista: Sinistro[]) => Promise<void>;
}): Promise<ImportacaoSinistrosRes> {
  let tabela: Tabela;
  try { tabela = lerPlanilha(opts.bytes); } catch (e) { throw new ErroPlanilha(e instanceof Error ? e.message : "Não foi possível ler o arquivo."); }
  const { lista, ignorados, linhas } = converterSinistros(tabela, opts.base);
  if (lista.length === 0) throw new ErroPlanilha("A planilha não tem nenhum registro válido.");
  const antes = new Set(opts.atuais.map((s) => s.id));
  const nova = new Set(lista.map((s) => s.id));
  if (opts.aplicar) await opts.substituir(lista);
  const transito = lista.filter(ehTransito);
  return {
    aplicada: opts.aplicar, arquivo: { nome: opts.nomeArquivo, linhas, validos: lista.length, ignorados },
    transito: transito.length, outros: lista.length - transito.length,
    novos: lista.filter((s) => !antes.has(s.id)).length, removidos: opts.atuais.filter((s) => !nova.has(s.id)).length,
    vinculados: { exato: transito.filter((s) => s.vinculo === "exato").length, aproximado: transito.filter((s) => s.vinculo === "aproximado").length, nenhum: transito.filter((s) => s.vinculo === "nenhum").length },
    aproximados: transito.filter((s) => s.vinculo === "aproximado").map((s) => ({ nome: s.nome, colaborador: opts.base.find((c) => c.id === s.colaboradorId)?.nome ?? "", chapa: s.colaboradorId ?? "" })),
    semVinculo: transito.filter((s) => s.vinculo === "nenhum").map((s) => `${s.nome} (${s.base ?? "—"}/${s.gerencia ?? "—"})`),
  };
}
