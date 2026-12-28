import type { Colaborador, ExcessoVelocidade, ImportacaoExcessosRes } from "@ebc/shared";
import { ErroPlanilha, normNome, siglaBase } from "./importacao";
import { lerXlsx, type Tabela } from "./planilha";
import { vincular } from "./sinistros";

const chave = (s: string) => normNome(s).replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const texto = (v: string | number | null | undefined) => (v === null || v === undefined ? null : String(v).trim() || null);
const dataIso = (v: string | number | null) => {
  if (typeof v === "number") return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  const m = String(v ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? String(v).slice(0, 10) : null;
};
/** Duração do Excel (fração do dia) como h:mm:ss. */
const duracao = (v: string | number | null) => {
  if (typeof v !== "number") return texto(v);
  const s = Math.round(v * 86400);
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Lê a aba "Banco" da planilha de excesso de velocidade. Cada condutor vira um registro: quando a célula traz dois nomes
 * separados por "/", o excesso conta para os dois. Lista entre parênteses é equipe sem condutor identificado e não entra.
 */
export function converterExcessos(tabela: Tabela, base: Colaborador[]) {
  const iCab = tabela.findIndex((l) => l.some((c) => chave(String(c ?? "")) === "DATA") && l.some((c) => chave(String(c ?? "")) === "CONDUTOR"));
  if (iCab < 0) throw new ErroPlanilha("Não encontrei a aba “Banco” com as colunas DATA e CONDUTOR.");
  const cab = tabela[iCab]!.map((c) => chave(String(c ?? "")));
  const ix = (n: string) => cab.indexOf(chave(n));
  const col = { data: ix("DATA"), placa: ix("PLACA"), base: ix("BASE"), prefixo: ix("PREFIXO"), processo: ix("PROCESSO"), vel: ix("VELOCIDADE MAXIMA"), tempo: ix("TEMPO ACIMA DA VELOCIDADE"), condutor: ix("CONDUTOR") };
  const lista: ExcessoVelocidade[] = [];
  const ignorados: string[] = [];
  const vistos = new Set<string>();
  let eventos = 0, compartilhados = 0;
  tabela.slice(iCab + 1).forEach((l, i) => {
    const data = dataIso(l[col.data] ?? null);
    if (!data) return;
    eventos++;
    const linha = iCab + i + 2, condutor = texto(l[col.condutor]), placa = texto(l[col.placa]);
    if (!condutor) { ignorados.push(`Linha ${linha} (${placa ?? "sem placa"}): sem condutor`); return; }
    if (condutor.startsWith("(")) { ignorados.push(`Linha ${linha} (${placa ?? "sem placa"}): equipe sem condutor identificado`); return; }
    const nomes = condutor.split("/").map((n) => n.trim()).filter(Boolean);
    if (nomes.length > 1) compartilhados++;
    const b = siglaBase(texto(l[col.base])), g = texto(l[col.processo])?.toUpperCase() ?? null;
    for (const nome of nomes) {
      let id = `exc-${data}-${chave(placa ?? "").replace(/ /g, "")}-${chave(nome).replace(/ /g, "").slice(0, 24)}`;
      for (let n = 2; vistos.has(id); n++) id = `${id.replace(/-r\d+$/, "")}-r${n}`;
      vistos.add(id);
      let v = vincular(base, nome, b, g);
      // Excesso é apontado contra uma pessoa: se nem o primeiro nome bate exatamente, não arrisca (ex.: AIRTON x LAIRTON).
      if (v.vinculo === "aproximado" && chave(base.find((x) => x.id === v.id)?.nome ?? "").split(" ")[0] !== chave(nome).split(" ")[0]) v = { id: null, vinculo: "nenhum" };
      lista.push({
        id, data, condutor: normNome(nome), colaboradorId: v.id, vinculo: v.vinculo, placa, prefixo: texto(l[col.prefixo]), base: b,
        velocidade: typeof l[col.vel] === "number" ? (l[col.vel] as number) : Number(l[col.vel]) || null, tempo: duracao(l[col.tempo] ?? null),
      });
    }
  });
  return { lista, ignorados, eventos, compartilhados };
}

/** Prévia/aplicação: a planilha passa a ser a lista de excessos. */
export async function importarExcessos(opts: { bytes: Uint8Array; nomeArquivo: string; base: Colaborador[]; aplicar: boolean; substituir: (l: ExcessoVelocidade[]) => Promise<void> }): Promise<ImportacaoExcessosRes> {
  let tabela: Tabela;
  try { tabela = lerXlsx(opts.bytes, "Banco"); } catch (e) { throw new ErroPlanilha(e instanceof Error ? e.message : "Não foi possível ler o arquivo."); }
  const { lista, ignorados, eventos, compartilhados } = converterExcessos(tabela, opts.base);
  if (!lista.length) throw new ErroPlanilha("A aba Banco não tem nenhum excesso com condutor.");
  if (opts.aplicar) await opts.substituir(lista);
  return {
    aplicada: opts.aplicar, arquivo: opts.nomeArquivo, eventos, registros: lista.length, compartilhados, ignorados,
    vinculados: { exato: lista.filter((x) => x.vinculo === "exato").length, aproximado: lista.filter((x) => x.vinculo === "aproximado").length, nenhum: lista.filter((x) => x.vinculo === "nenhum").length },
    aproximados: [...new Map(lista.filter((x) => x.vinculo === "aproximado").map((x) => [x.condutor, { nome: x.condutor, colaborador: opts.base.find((c) => c.id === x.colaboradorId)?.nome ?? "" }])).values()],
    semVinculo: [...new Set(lista.filter((x) => x.vinculo === "nenhum").map((x) => x.condutor))].sort(),
  };
}
