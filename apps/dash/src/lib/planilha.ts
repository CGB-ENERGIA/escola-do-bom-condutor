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

async function gravar<T>(aba: string, arquivo: string, colunas: Coluna<T>[], registros: T[]) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  await writeXlsxFile(montarPlanilha(colunas, registros), {
    sheet: aba,
    columns: colunas.map((c) => ({ width: c.largura })),
    stickyRowsCount: 1,
  }).toFile(`${arquivo}-${new Date().toLocaleDateString("sv-SE")}.xlsx`);
}

export const exportarTeoricas = (r: RegistroTeorico[]) => gravar("Avaliações teóricas", "Avaliacoes-Teoricas", TEORICA, r);
export const exportarPraticas = (r: RegistroPratico[]) => gravar("Avaliações práticas", "Avaliacoes-Praticas", PRATICA, r);
