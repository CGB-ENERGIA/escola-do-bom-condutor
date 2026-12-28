import type { AvaliacaoPratica, Categoria, Colaborador, Evidencia, Sinistro, ExcessoVelocidade, Tentativa } from "@ebc/shared";
import { converterRegistros, type RegistroGestao } from "./sinistros";
import { MemoryRepository, buscarEm, type Repository, type UsuarioReg } from "./repository";
import { avaliacoesPraticasHistorico, colaboradores } from "./seed";

const chaveEquipe = (p: string) => p.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
const PAGINA = 1000; // limite padrão de linhas por resposta do Supabase

/**
 * Repositório que usa a API REST do Supabase (PostgREST) com a chave service_role, sem conexão direta ao Postgres.
 * As tabelas vêm de scripts/supabase.sql. A base de colaboradores e o histórico prático são carregados uma única vez.
 */
export class SupabaseRepository implements Repository {
  readonly persistente = true;
  private base = new MemoryRepository(); // questões (dados estáticos)
  private pronto?: Promise<void>;
  private cache?: { em: number; lista: Colaborador[] };
  private cacheSin?: { em: number; lista: Sinistro[] };
  private url: string;

  constructor(url: string, private chave: string) {
    this.url = url.replace(/\/+$/, "") + "/rest/v1";
  }

  private async req(caminho: string, init: RequestInit & { prefer?: string } = {}) {
    const { prefer, ...resto } = init;
    const r = await fetch(`${this.url}/${caminho}`, {
      ...resto,
      headers: { apikey: this.chave, Authorization: `Bearer ${this.chave}`, "Content-Type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
    });
    if (!r.ok) {
      const txt = await r.text().catch(() => "");
      throw new Error(r.status === 404 ? `Tabela não encontrada no Supabase (rode scripts/supabase.sql): ${caminho.split("?")[0]}` : `Supabase ${r.status}: ${txt.slice(0, 200)}`);
    }
    return r;
  }

  /** Lê todas as linhas, página a página. */
  private async ler<T>(tabela: string, colunas: string, filtro = ""): Promise<T[]> {
    const todas: T[] = [];
    for (let de = 0; ; de += PAGINA) {
      const r = await this.req(`${tabela}?select=${colunas}${filtro}&order=id&limit=${PAGINA}&offset=${de}`);
      const lote = (await r.json()) as T[];
      todas.push(...lote);
      if (lote.length < PAGINA) return todas;
    }
  }

  private async gravar(tabela: string, linhas: object[]) {
    if (!linhas.length) return;
    await this.req(tabela, { method: "POST", body: JSON.stringify(linhas), prefer: "resolution=merge-duplicates,return=minimal" });
  }

  private iniciar() {
    return (this.pronto ??= (async () => {
      const existe = async (t: string) => ((await (await this.req(`${t}?select=id&limit=1`)).json()) as unknown[]).length > 0;
      if (!(await existe("colaboradores"))) {
        for (let i = 0; i < colaboradores.length; i += 200)
          await this.req("colaboradores", {
            method: "POST", prefer: "resolution=ignore-duplicates,return=minimal",
            body: JSON.stringify(colaboradores.slice(i, i + 200).map((x) => ({ id: x.id, dados: x }))),
          });
      }
      if (!(await existe("avaliacoes_praticas"))) {
        for (let i = 0; i < avaliacoesPraticasHistorico.length; i += 200)
          await this.req("avaliacoes_praticas", {
            method: "POST", prefer: "resolution=ignore-duplicates,return=minimal",
            body: JSON.stringify(avaliacoesPraticasHistorico.slice(i, i + 200).map((a) => ({ id: a.id, realizada_em: a.realizadaEm, dados: a }))),
          });
      }
    })().catch((e) => { this.pronto = undefined; throw e; }));
  }

  private async todos(): Promise<Colaborador[]> {
    if (this.cache && Date.now() - this.cache.em < 10_000) return this.cache.lista;
    await this.iniciar();
    const lista = (await this.ler<{ dados: Colaborador }>("colaboradores", "dados")).map((r) => r.dados)
      .sort((a, b) => a.nome.localeCompare(b.nome));
    this.cache = { em: Date.now(), lista };
    return lista;
  }
  async buscarColaboradores(termo: string, limite?: number) { return buscarEm(await this.todos(), termo, limite); }
  async getColaborador(id: string) { return (await this.todos()).find((c) => c.id === id); }
  async listarColaboradores() { return this.todos(); }
  async salvarColaborador(c: Colaborador) {
    await this.iniciar();
    await this.gravar("colaboradores", [{ id: c.id, dados: c, atualizado_em: new Date().toISOString() }]);
    this.cache = undefined;
  }
  async excluirColaborador(id: string) {
    await this.iniciar();
    const r = await this.req(`colaboradores?id=eq.${encodeURIComponent(id)}&select=id`, { method: "DELETE", prefer: "return=representation" });
    this.cache = undefined;
    return ((await r.json()) as unknown[]).length > 0;
  }
  getQuestoes(categoria: Categoria) { return this.base.getQuestoes(categoria); }

  async salvarTentativa(t: Tentativa) {
    await this.iniciar();
    await this.gravar("tentativas", [{ id: t.id, colaborador_id: t.colaboradorId, categoria: t.categoria, iniciada_em: t.iniciadaEm, finalizada_em: t.finalizadaEm ?? null, dados: t }]);
  }
  async getTentativa(id: string) {
    await this.iniciar();
    const r = await this.req(`tentativas?select=dados&id=eq.${encodeURIComponent(id)}`);
    return ((await r.json()) as { dados: Tentativa }[])[0]?.dados;
  }
  async listarTentativas() {
    await this.iniciar();
    return (await this.ler<{ dados: Tentativa }>("tentativas", "dados")).map((r) => r.dados)
      .sort((a, b) => a.iniciadaEm.localeCompare(b.iniciadaEm));
  }

  private async apagar(tabela: string, id: string) {
    await this.iniciar();
    const r = await this.req(`${tabela}?id=eq.${encodeURIComponent(id)}&select=id`, { method: "DELETE", prefer: "return=representation" });
    return ((await r.json()) as unknown[]).length > 0;
  }
  excluirTentativa(id: string) { return this.apagar("tentativas", id); }
  excluirAvaliacaoPratica(id: string) { return this.apagar("avaliacoes_praticas", id); }

  async salvarAvaliacaoPratica(a: AvaliacaoPratica) {
    await this.iniciar();
    await this.gravar("avaliacoes_praticas", [{ id: a.id, realizada_em: a.realizadaEm, dados: a }]);
  }
  async listarAvaliacoesPraticas() {
    await this.iniciar();
    return (await this.ler<{ dados: AvaliacaoPratica }>("avaliacoes_praticas", "dados")).map((r) => r.dados)
      .sort((a, b) => (b.realizadaEm ?? "").localeCompare(a.realizadaEm ?? ""));
  }

  async listarUsuarios() {
    return (await this.ler<{ dados: UsuarioReg }>("usuarios", "dados")).map((r) => r.dados);
  }
  async salvarUsuario(u: UsuarioReg) { await this.gravar("usuarios", [{ id: u.id, dados: u }]); }
  excluirUsuario(id: string) { return this.apagar("usuarios", id); }

  /**
   * Sinistros vêm do sistema Gestão de Sinistro (tabela `registros`, mesmo projeto Supabase): cada novo registro lá entra aqui sozinho,
   * com atraso de no máximo 1 minuto (cache). Sem a tabela ou sem registros, cai para a planilha importada (tabela `sinistros`).
   */
  async listarSinistros() {
    if (this.cacheSin && Date.now() - this.cacheSin.em < 60_000) return this.cacheSin.lista;
    let lista: Sinistro[] | undefined;
    try {
      const regs = await this.ler<RegistroGestao>("registros",
        "id,categoria,data,hora,colaborador,prefixo,processo,base,cidade,supervisor,tipo,caracteristica,definicao,envolvidos,gravidade,lesao", "&categoria=eq.acidente");
      if (regs.length) {
        const coord = new Map<string, string>();
        try { for (const e of await this.ler<{ prefixo: string; coordenador: string }>("equipes", "prefixo,coordenador", "")) if (e.coordenador) coord.set(chaveEquipe(e.prefixo), e.coordenador); }
        catch { /* sem cadastro de equipes: usa o supervisor do registro */ }
        lista = converterRegistros(regs, await this.todos(), coord);
      }
    } catch (e) { console.warn("Gestão de Sinistro indisponível, usando a planilha importada:", e instanceof Error ? e.message : e); }
    lista ??= (await this.ler<{ dados: Sinistro }>("sinistros", "dados", "&id=not.like.exc-*")).map((r) => r.dados);
    this.cacheSin = { em: Date.now(), lista };
    return lista;
  }
  async substituirSinistros(lista: Sinistro[]) {
    const antes = await this.ler<{ id: string }>("sinistros", "id", "&id=not.like.exc-*");
    for (let i = 0; i < lista.length; i += 200) await this.gravar("sinistros", lista.slice(i, i + 200).map((s) => ({ id: s.id, dados: s })));
    this.cacheSin = undefined;
    const nova = new Set(lista.map((s) => s.id));
    const sobrando = antes.map((x) => x.id).filter((id) => !nova.has(id));
    for (let i = 0; i < sobrando.length; i += 50)
      await this.req(`sinistros?id=in.(${sobrando.slice(i, i + 50).map((id) => `"${id}"`).join(",")})`, { method: "DELETE", prefer: "return=minimal" });
  }

  // Os excessos ficam na mesma tabela dos eventos de trânsito, com id "exc-…" (dispensa criar tabela nova).
  async listarExcessos() {
    return (await this.ler<{ dados: ExcessoVelocidade }>("sinistros", "dados", "&id=like.exc-*")).map((r) => r.dados);
  }
  async substituirExcessos(lista: ExcessoVelocidade[]) {
    const antes = await this.ler<{ id: string }>("sinistros", "id", "&id=like.exc-*");
    for (let i = 0; i < lista.length; i += 200) await this.gravar("sinistros", lista.slice(i, i + 200).map((s) => ({ id: s.id, dados: s })));
    const nova = new Set(lista.map((s) => s.id));
    const sobrando = antes.map((x) => x.id).filter((id) => !nova.has(id));
    for (let i = 0; i < sobrando.length; i += 50)
      await this.req(`sinistros?id=in.(${sobrando.slice(i, i + 50).map((id) => `"${id}"`).join(",")})`, { method: "DELETE", prefer: "return=minimal" });
  }

  async salvarEvidencia(meta: Evidencia, imagem: Uint8Array) {
    await this.iniciar();
    await this.gravar("evidencias", [{ id: meta.id, meta, imagem: Buffer.from(imagem).toString("base64") }]);
  }
  async getEvidencia(id: string) {
    await this.iniciar();
    const r = await this.req(`evidencias?select=meta&id=eq.${encodeURIComponent(id)}`);
    return ((await r.json()) as { meta: Evidencia }[])[0]?.meta ?? null;
  }
  async getEvidenciaImagem(id: string) {
    await this.iniciar();
    const r = await this.req(`evidencias?select=imagem&id=eq.${encodeURIComponent(id)}`);
    const linha = ((await r.json()) as { imagem: string }[])[0];
    return linha ? new Uint8Array(Buffer.from(linha.imagem, "base64")) : null;
  }
}
