import { CATEGORIAS, CRITERIOS_PRATICOS, VEICULOS, type RegistroPratico, type RegistroTeorico } from "@ebc/shared";
import type { Row } from "write-excel-file/browser";

/* ── Exportação do Banco de dados para Excel (.xlsx) ─────────────────────────── */

type Valor = string | number | Date | null;
type Coluna<T> = { titulo: string; largura: number; valor: (r: T) => Valor };

/** O Excel não guarda fuso: desloca a data para aparecer no horário local, como na tela. */
const data = (iso: string | null | undefined) => {
  if (!iso) return null;
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000);
};

type Pessoa = Pick<RegistroTeorico, "colaboradorId" | "nome" | "matricula" | "base" | "gerencia" | "coordenador" | "situacaoColab">;
const pessoa = <T extends Pessoa>(): Coluna<T>[] => [
  { titulo: "Chapa", largura: 10, valor: (r) => r.matricula ?? r.colaboradorId },
  { titulo: "Colaborador", largura: 42, valor: (r) => r.nome },
  { titulo: "Base", largura: 9, valor: (r) => r.base },
  { titulo: "Gerência", largura: 14, valor: (r) => r.gerencia },
  { titulo: "Coordenador", largura: 28, valor: (r) => r.coordenador ?? null },
  { titulo: "Situação do colaborador", largura: 22, valor: (r) => r.situacaoColab ?? null },
];

const TEORICA: Coluna<RegistroTeorico>[] = [
  { titulo: "Data e hora", largura: 17, valor: (r) => data(r.finalizadaEm) },
  ...pessoa<RegistroTeorico>(),
  { titulo: "Categoria", largura: 22, valor: (r) => CATEGORIAS[r.categoria] },
  { titulo: "Pontos", largura: 8, valor: (r) => r.pontos },
  { titulo: "Máximo", largura: 8, valor: (r) => r.pontosMaximos },
  { titulo: "Resultado", largura: 12, valor: (r) => (r.aprovado ? "Aprovado" : "Reprovado") },
  { titulo: "Tempo esgotado", largura: 16, valor: (r) => (r.tempoEsgotado ? "Sim" : "Não") },
  { titulo: "Selfie", largura: 8, valor: (r) => (r.selfieUrl ? "Sim" : "Não") },
  { titulo: "Selfie tirada em", largura: 17, valor: (r) => data(r.selfieEm) },
];

const criterio = new Map<string, string>(CRITERIOS_PRATICOS.map((c) => [c.id, c.descricao]));

const PRATICA: Coluna<RegistroPratico>[] = [
  { titulo: "Data e hora", largura: 17, valor: (r) => data(r.realizadaEm) },
  ...pessoa<RegistroPratico>(),
  { titulo: "Programa", largura: 24, valor: (r) => r.programa },
  { titulo: "Tipo", largura: 10, valor: (r) => (r.tipo === "reteste" ? "Reteste" : "Primeira") },
  { titulo: "Veículo", largura: 18, valor: (r) => (r.veiculo ? VEICULOS[r.veiculo] : null) },
  { titulo: "Qtd. de infrações", largura: 17, valor: (r) => r.ocorrencias.reduce((s, o) => s + o.quantidade, 0) },
  { titulo: "Pontos", largura: 8, valor: (r) => r.pontos },
  { titulo: "Resultado", largura: 10, valor: (r) => (r.apto ? "Apto" : "Inapto") },
  { titulo: "Infrações cometidas", largura: 60, valor: (r) => r.ocorrencias.map((o) => `${criterio.get(o.criterioId) ?? o.criterioId} (${o.quantidade}x)`).join("; ") },
  { titulo: "Observações do instrutor", largura: 50, valor: (r) => r.descricao },
  { titulo: "Avaliador", largura: 28, valor: (r) => r.avaliador },
];

export function montarPlanilha<T>(colunas: Coluna<T>[], registros: T[]): Row[] {
  const titulos: Row = colunas.map((c) => ({ value: c.titulo, fontWeight: "bold" as const, backgroundColor: "#0f5c45", textColor: "#ffffff" }));
  const linhas: Row[] = registros.map((r) => colunas.map((c) => {
    const v = c.valor(r);
    if (v === null || v === "") return null;
    if (v instanceof Date) return { value: v, type: Date, format: "dd/mm/yyyy hh:mm" };
    if (typeof v === "number") return { value: v, type: Number };
    return { value: v, type: String };
  }));
  return [titulos, ...linhas];
}

/* Banco completo: as duas provas numa tabela só (para filtro e tabela dinâmica) + o detalhe de cada uma. */
type Linha = Pessoa & {
  quando: string | null; prova: "Teórica" | "Prática"; programa: string; tipo: string | null; categoria: string | null;
  acertos: number | null; infracoes: number | null; resultado: string; avaliador: string | null;
};

const COMPLETO: Coluna<Linha>[] = [
  { titulo: "Data e hora", largura: 17, valor: (r) => data(r.quando) },
  { titulo: "Prova", largura: 9, valor: (r) => r.prova },
  ...pessoa<Linha>(),
  { titulo: "Programa", largura: 24, valor: (r) => r.programa },
  { titulo: "Tipo", largura: 10, valor: (r) => r.tipo },
  { titulo: "Categoria / veículo", largura: 22, valor: (r) => r.categoria },
  { titulo: "Acertos (teórica)", largura: 17, valor: (r) => r.acertos },
  { titulo: "Pontos de infração (prática)", largura: 28, valor: (r) => r.infracoes },
  { titulo: "Resultado", largura: 12, valor: (r) => r.resultado },
  { titulo: "Avaliador", largura: 28, valor: (r) => r.avaliador },
];

/** Junta teóricas e práticas, da mais recente para a mais antiga (sem data no fim). */
export function juntar(teoricas: RegistroTeorico[], praticas: RegistroPratico[]): Linha[] {
  return [
    ...teoricas.map((r): Linha => ({
      ...r, quando: r.finalizadaEm, prova: "Teórica", programa: "Escola do Bom Condutor", tipo: null, categoria: CATEGORIAS[r.categoria],
      acertos: r.pontos, infracoes: null, resultado: r.aprovado ? "Aprovado" : "Reprovado", avaliador: null,
    })),
    ...praticas.map((r): Linha => ({
      ...r, quando: r.realizadaEm, prova: "Prática", programa: r.programa, tipo: r.tipo === "reteste" ? "Reteste" : "Primeira",
      categoria: r.veiculo ? VEICULOS[r.veiculo] : null, acertos: null, infracoes: r.pontos, resultado: r.apto ? "Apto" : "Inapto", avaliador: r.avaliador,
    })),
  ].sort((a, b) => (b.quando ?? "").localeCompare(a.quando ?? ""));
}

const folha = <T>(aba: string, colunas: Coluna<T>[], registros: T[]) => ({
  sheet: aba,
  data: montarPlanilha(colunas, registros),
  columns: colunas.map((c) => ({ width: c.largura })),
  stickyRowsCount: 1,
});

export const folhasCompletas = (teoricas: RegistroTeorico[], praticas: RegistroPratico[]) => [
  folha("Banco completo", COMPLETO, juntar(teoricas, praticas)),
  folha("Avaliações teóricas", TEORICA, teoricas),
  folha("Avaliações práticas", PRATICA, praticas),
];

async function gravar(arquivo: string, folhas: ReturnType<typeof folha>[]) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  await writeXlsxFile(folhas).toFile(`${arquivo}-${new Date().toLocaleDateString("sv-SE")}.xlsx`);
}

export const exportarTeoricas = (r: RegistroTeorico[]) => gravar("Avaliacoes-Teoricas", [folha("Avaliações teóricas", TEORICA, r)]);
export const exportarPraticas = (r: RegistroPratico[]) => gravar("Avaliacoes-Praticas", [folha("Avaliações práticas", PRATICA, r)]);
export const exportarBanco = (t: RegistroTeorico[], p: RegistroPratico[]) => gravar("Banco-de-Avaliacoes", folhasCompletas(t, p));

/* Cobertura por base: resumo + quem falta + quem já participou. */
export type LinhaResumoCobertura = { base: string; quadro: number; participaram: number; pct: number; faltam: number; completo: number; parcial: number; complementar: number };
export type LinhaPessoaCobertura = {
  matricula: string; nome: string; funcao: string | null; base: string; gerencia: string; coordenador: string; situacao: string; status: string;
  teorica: string; praticaEscola: string; deOlho: string; checagem: string;
};

const RESUMO: Coluna<LinhaResumoCobertura>[] = [
  { titulo: "Base", largura: 10, valor: (r) => r.base },
  { titulo: "Colaboradores no quadro", largura: 24, valor: (r) => r.quadro },
  { titulo: "Já participaram", largura: 16, valor: (r) => r.participaram },
  { titulo: "% que participou", largura: 17, valor: (r) => Math.round(r.pct * 10) / 10 },
  { titulo: "Ainda faltam", largura: 13, valor: (r) => r.faltam },
  { titulo: "Completo (teórica + prática)", largura: 28, valor: (r) => r.completo },
  { titulo: "Parcial (uma etapa da Escola)", largura: 29, valor: (r) => r.parcial },
  { titulo: "Só ação complementar", largura: 21, valor: (r) => r.complementar },
];
const PESSOAS: Coluna<LinhaPessoaCobertura>[] = [
  { titulo: "Matrícula", largura: 11, valor: (r) => r.matricula },
  { titulo: "Colaborador", largura: 42, valor: (r) => r.nome },
  { titulo: "Função", largura: 32, valor: (r) => r.funcao },
  { titulo: "Base", largura: 9, valor: (r) => r.base },
  { titulo: "Gerência", largura: 14, valor: (r) => r.gerencia },
  { titulo: "Coordenador", largura: 28, valor: (r) => r.coordenador },
  { titulo: "Situação do colaborador", largura: 22, valor: (r) => r.situacao },
  { titulo: "Situação na Escola", largura: 22, valor: (r) => r.status },
  { titulo: "Teórica", largura: 12, valor: (r) => r.teorica },
  { titulo: "Prática Escola", largura: 15, valor: (r) => r.praticaEscola },
  { titulo: "De Olho na Condução", largura: 21, valor: (r) => r.deOlho },
  { titulo: "Checagem in loco", largura: 17, valor: (r) => r.checagem },
];

export const exportarCobertura = (resumo: LinhaResumoCobertura[], faltam: LinhaPessoaCobertura[], participaram: LinhaPessoaCobertura[]) =>
  gravar("Cobertura-Escola-do-Bom-Condutor", [
    folha("Resumo por base", RESUMO, resumo),
    folha("Ainda faltam", PESSOAS, faltam),
    folha("Já participaram", PESSOAS, participaram),
  ]);
