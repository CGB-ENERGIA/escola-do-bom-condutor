import { Hono } from "hono";
import {
  CRITERIOS_PRATICOS, PROGRAMAS, REGRAS, avaliarPratica,
  type AderenciaRes, type Programa, type AusentesAcao, type AvaliacaoPratica, type BaseColaboradoresRes, type Colaborador, type Categoria, type CoberturaRes, type CruzamentoRes, type DashboardPraticaRes, type DashboardTeoricaRes, type DetalheTeoricaRes, type LoginInstrutorReq,
  type InsightsRes, type LinhaMapaCalor, type MapaCalorRes, type Ocorrencia, type PapelUsuario, type Sinistro, type Usuario, type UsuariosRes, type QuestaoCatalogo, type RegistroAderencia, type RegistroCruzamento, type RegistroPratico, type RegistroTeorico, type RegistroTeoricoDetalhe,
  type ResumoAvaliacao, type Tentativa,
} from "@ebc/shared";
import { chaveLogin, credenciaisFixas, exigirAdmin, exigirPainel, hashSenha, limparCacheUsuarios, loginPainel } from "../auth";
import { ErroPlanilha, gerentePadrao, importar, mesmoNome, normNome, siglaBase } from "../importacao";
import { ehTransito, importarSinistros } from "../sinistros";
import { calcularInsights } from "../insights";
import { importarExcessos } from "../excessos";
import type { Repository, UsuarioReg } from "../repository";
import { colaboradores } from "../seed";

/** PRNG determinístico (mulberry32): a demonstração sempre gera os mesmos dados. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Amostra de `n` colaboradores espalhados por toda a base (bases e gerências variadas), sempre a mesma. */
function amostraDemo(n: number) {
  const todos = colaboradores.filter((c) => c.base && c.gerencia && c.situacao !== "TESTE" && c.situacao !== "FORA DA BASE");
  const passo = Math.max(1, Math.floor(todos.length / n));
  return Array.from({ length: Math.min(n, todos.length) }, (_, i) => todos[i * passo]!);
}

/** Dados FICTÍCIOS só para visualizar o dashboard cheio (ligado por ?demo=1). */
function gerarDemo(): RegistroTeorico[] {
  const rand = rng(2026);
  const base = amostraDemo(72);
  const categorias: Categoria[] = ["carro", "carro", "carro", "caminhao", "moto"];
  const agora = new Date();
  return base.map((c, i) => {
    // mais provas nos meses recentes
    const voltar = Math.floor(Math.pow(rand(), 1.6) * 5);
    const d = new Date(agora.getFullYear(), agora.getMonth() - voltar, 1 + Math.floor(rand() * 27), 8 + Math.floor(rand() * 9), Math.floor(rand() * 60));
    const pontos = rand() < 0.12 ? 12 + Math.floor(rand() * 8) : 20 + Math.floor(rand() * 11);
    return {
      id: `demo-${i}`, colaboradorId: c.id, nome: c.nome, matricula: c.matricula, base: c.base, gerencia: c.gerencia, coordenador: c.gerente ?? null, situacaoColab: c.situacao ?? "ATIVO",
      categoria: categorias[Math.floor(rand() * categorias.length)]!,
      pontos, pontosMaximos: REGRAS.teorica.totalQuestoes,
      aprovado: pontos >= REGRAS.teorica.acertosMinimos, tempoEsgotado: false,
      finalizadaEm: (d > agora ? agora : d).toISOString(),
    };
  });
}

export function dashboardRoutes(repo: Repository) {
  const app = new Hono<{ Variables: { instrutor: string; papel: PapelUsuario; uid: string } }>();

  /** POST /api/dashboard/login { usuario, senha } -> acesso do administrador ao painel. */
  app.post("/login", async (c) => {
    const { usuario, senha } = (await c.req.json()) as LoginInstrutorReq;
    const r = await loginPainel(usuario ?? "", senha ?? "");
    return r ? c.json(r) : c.json({ erro: "Usuário ou senha incorretos" }, 401);
  });

  app.use("*", exigirPainel);

  /* ---------- Configuração: base de colaboradores (só administrador) ---------- */
  const PRODUCAO = process.env.NODE_ENV === "production" || !!process.env.VERCEL;
  /** Em produção sem banco de dados as alterações não ficariam guardadas; então a tela só consulta. */
  const editavel = () => repo.persistente || !PRODUCAO;
  const somenteLeitura = { erro: "O banco de dados ainda não está configurado: as alterações não seriam guardadas. Configure o DATABASE_URL e tente de novo." };
  const txt = (v: unknown) => (typeof v === "string" ? v.trim() || null : null);
  const campos = (b: Record<string, unknown>) => ({
    nome: txt(b.nome) ? normNome(txt(b.nome)!) : null,
    funcao: txt(b.funcao)?.toUpperCase() ?? null,
    base: siglaBase(txt(b.base)),
    gerencia: txt(b.gerencia)?.toUpperCase() ?? null,
    processo: txt(b.processo),
    gerente: txt(b.gerente),
    situacao: txt(b.situacao)?.toUpperCase() ?? "ATIVO",
  });
  app.use("/base", exigirAdmin);
  app.use("/base/*", exigirAdmin);

  /** GET /api/dashboard/base -> toda a base de colaboradores (inclusive desligados). */
  app.get("/base", async (c) =>
    c.json({ persistente: repo.persistente, editavel: editavel(), colaboradores: await repo.listarColaboradores() } satisfies BaseColaboradoresRes));

  /** POST /api/dashboard/base -> novo colaborador (a chapa não pode repetir). */
  app.post("/base", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const chapa = txt(b.chapa) ?? txt(b.matricula) ?? txt(b.id);
    const f = campos(b);
    if (!chapa || !/^[A-Za-z0-9._-]{1,20}$/.test(chapa)) return c.json({ erro: "Informe a chapa (letras e números, até 20 caracteres)." }, 400);
    if (!f.nome) return c.json({ erro: "Informe o nome do colaborador." }, 400);
    if (await repo.getColaborador(chapa)) return c.json({ erro: `Já existe um colaborador com a chapa ${chapa}.` }, 409);
    const todos = await repo.listarColaboradores();
    const dup = mesmoNome(todos, f.nome);
    if (dup && b.confirmar !== true) return c.json({ erro: `Já existe um colaborador com este nome (chapa ${dup.id}${dup.situacao && dup.situacao !== "ATIVO" ? `, ${dup.situacao}` : ""}). Acento e maiúsculas não diferenciam pessoas. Confirme se são pessoas diferentes.`, duplicado: true }, 409);
    // sem gerente informado: herda o da gerência/base
    const gerente = f.gerente ?? gerentePadrao(todos, f.gerencia, f.base);
    const novo: Colaborador = { id: chapa, matricula: chapa, ...f, gerente, nome: f.nome };
    await repo.salvarColaborador(novo);
    return c.json(novo, 201);
  });

  /** PUT /api/dashboard/base/:id -> edita os dados (a chapa não muda). */
  app.put("/base/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const atual = await repo.getColaborador(c.req.param("id"));
    if (!atual) return c.json({ erro: "Colaborador não encontrado." }, 404);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const f = campos(b);
    if (!f.nome) return c.json({ erro: "Informe o nome do colaborador." }, 400);
    const dup = mesmoNome(await repo.listarColaboradores(), f.nome, atual.id);
    if (dup && b.confirmar !== true) return c.json({ erro: `Já existe outro colaborador com este nome (chapa ${dup.id}). Acento e maiúsculas não diferenciam pessoas. Confirme se são pessoas diferentes.`, duplicado: true }, 409);
    const novo: Colaborador = { ...atual, ...f, nome: f.nome };
    await repo.salvarColaborador(novo);
    return c.json(novo);
  });

  /** DELETE /api/dashboard/base/:id -> exclui o colaborador (o histórico de avaliações passa a mostrar só a chapa). */
  app.delete("/base/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const id = c.req.param("id");
    if (id === "00000") return c.json({ erro: "O colaborador de testes não pode ser excluído." }, 400);
    return (await repo.excluirColaborador(id)) ? c.json({ ok: true }) : c.json({ erro: "Colaborador não encontrado." }, 404);
  });

  /** POST /api/dashboard/base/gerente { gerencia, base?, gerente } -> define o gerente de todos da gerência (e da base, se informada). */
  app.post("/base/gerente", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const gerencia = txt(b.gerencia)?.toUpperCase();
    if (!gerencia) return c.json({ erro: "Escolha a gerência." }, 400);
    const gerente = txt(b.gerente);
    const base = siglaBase(txt(b.base));
    let n = 0;
    for (const x of await repo.listarColaboradores()) {
      if (x.gerencia === gerencia && (!base || x.base === base) && x.situacao !== "TESTE") { await repo.salvarColaborador({ ...x, gerente }); n++; }
    }
    return c.json({ atualizados: n });
  });

  /**
   * POST /api/dashboard/base/importar?aplicar=0|1&ausentes=desligar|excluir|manter&nome=arquivo.xlsx
   * Corpo = o arquivo (.xlsx ou .csv). Com aplicar=0 só devolve a prévia (novos, alterados e ausentes).
   */
  app.post("/base/importar", async (c) => {
    const aplicar = c.req.query("aplicar") === "1";
    if (aplicar && !editavel()) return c.json(somenteLeitura, 409);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 4 * 1024 * 1024) return c.json({ erro: "Envie um arquivo de até 4 MB." }, 413);
    const a = c.req.query("ausentes");
    const ausentes: AusentesAcao = a === "excluir" || a === "manter" ? a : "desligar";
    try {
      return c.json(await importar({
        bytes, nomeArquivo: c.req.query("nome") ?? "planilha", atual: await repo.listarColaboradores(), aplicar, ausentes,
        salvar: (x) => repo.salvarColaborador(x), excluir: (id) => repo.excluirColaborador(id),
      }));
    } catch (e) {
      if (e instanceof ErroPlanilha) return c.json({ erro: e.message }, 400);
      throw e;
    }
  });

  /* ---------- Banco de dados das provas: editar e excluir avaliações já realizadas (só administrador) ---------- */
  app.use("/provas/*", exigirAdmin);
  const data = (v: unknown) => { const d = typeof v === "string" && v ? new Date(v) : null; return d && !isNaN(+d) ? d.toISOString() : null; };
  const corpo = async (c: { req: { json(): Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  const chaveColab = async (v: unknown, atual: string) => {
    const id = txt(v) ?? atual;
    return id === atual || (await repo.getColaborador(id)) ? id : null;
  };

  /** PUT /api/dashboard/provas/teorica/:id { colaboradorId, categoria, pontos, finalizadaEm } -> corrige a prova (resultado recalculado). */
  app.put("/provas/teorica/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const t = await repo.getTentativa(c.req.param("id"));
    if (!t || !t.resultado) return c.json({ erro: "Prova não encontrada." }, 404);
    const b = await corpo(c);
    const colaboradorId = await chaveColab(b.colaboradorId, t.colaboradorId);
    if (!colaboradorId) return c.json({ erro: "Colaborador não encontrado na base." }, 400);
    const categoria = (txt(b.categoria) ?? t.categoria) as Categoria;
    if (!["carro", "caminhao", "moto"].includes(categoria)) return c.json({ erro: "Categoria inválida." }, 400);
    const pontos = Number(b.pontos ?? t.resultado.pontos);
    if (!Number.isInteger(pontos) || pontos < 0 || pontos > t.resultado.pontosMaximos) return c.json({ erro: `A pontuação deve ficar entre 0 e ${t.resultado.pontosMaximos}.` }, 400);
    const finalizadaEm = data(b.finalizadaEm) ?? t.finalizadaEm;
    const aprovado = pontos >= REGRAS.teorica.acertosMinimos;
    const novo = { ...t, colaboradorId, categoria, finalizadaEm, resultado: { ...t.resultado, acertos: pontos, pontos, aprovado, status: aprovado ? "aprovado" as const : "reprovado" as const } };
    await repo.salvarTentativa(novo);
    return c.json({ ok: true });
  });

  /**
   * POST /api/dashboard/provas/teorica/lote { tentativas: Tentativa[] } -> grava provas teóricas já realizadas (ex.: Forms).
   * O id de cada prova é fornecido, então repetir o envio não duplica. Só entram provas de colaboradores existentes.
   */
  app.post("/provas/teorica/lote", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const lista = ((await corpo(c)).tentativas ?? []) as Tentativa[];
    if (!Array.isArray(lista) || lista.length === 0 || lista.length > 500) return c.json({ erro: "Envie de 1 a 500 provas." }, 400);
    const ids = new Set((await repo.listarTentativas()).map((t) => t.id));
    let novas = 0, atualizadas = 0;
    for (const t of lista) {
      const pts = t.resultado?.pontos;
      if (!t.id || typeof t.id !== "string" || !(await repo.getColaborador(String(t.colaboradorId))) || !["carro", "caminhao", "moto"].includes(t.categoria)
        || !data(t.finalizadaEm) || !Number.isInteger(pts) || (pts as number) < 0 || (pts as number) > REGRAS.teorica.totalQuestoes)
        return c.json({ erro: `Prova inválida no lote (${String(t.id)}).` }, 400);
      ids.has(t.id) ? atualizadas++ : novas++;
      await repo.salvarTentativa(t);
    }
    return c.json({ novas, atualizadas });
  });

  app.delete("/provas/teorica/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    return (await repo.excluirTentativa(c.req.param("id"))) ? c.json({ ok: true }) : c.json({ erro: "Prova não encontrada." }, 404);
  });

  /** PUT /api/dashboard/provas/pratica/:id -> corrige a avaliação prática (aptidão recalculada pelas infrações). */
  app.put("/provas/pratica/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const a = (await repo.listarAvaliacoesPraticas()).find((x) => x.id === c.req.param("id"));
    if (!a) return c.json({ erro: "Avaliação não encontrada." }, 404);
    const b = await corpo(c);
    const colaboradorId = await chaveColab(b.colaboradorId, a.colaboradorId);
    if (!colaboradorId) return c.json({ erro: "Colaborador não encontrado na base." }, 400);
    const tipo = b.tipo === "reteste" ? "reteste" : "primeira";
    const veiculo = txt(b.veiculo) as AvaliacaoPratica["veiculo"];
    if (veiculo && !["carro", "caminhao", "moto"].includes(veiculo)) return c.json({ erro: "Veículo inválido." }, 400);
    const programa = (PROGRAMAS as readonly string[]).find((p) => p === txt(b.programa)) ?? "Escola do Bom Condutor";
    const ocorrencias: Ocorrencia[] = (Array.isArray(b.ocorrencias) ? b.ocorrencias : [])
      .map((o) => ({ criterioId: String((o as Ocorrencia).criterioId), quantidade: Math.floor(Number((o as Ocorrencia).quantidade)) }))
      .filter((o) => o.quantidade > 0 && CRITERIOS_PRATICOS.some((x) => x.id === o.criterioId));
    const realizadaEm = data(b.realizadaEm) ?? a.realizadaEm;
    const novo: AvaliacaoPratica = {
      ...a, colaboradorId, tipo, veiculo: veiculo ?? a.veiculo, programa, ocorrencias, descricao: txt(b.descricao) ?? "",
      avaliador: txt(b.avaliador) ?? a.avaliador, realizadaEm, resultado: avaliarPratica(ocorrencias),
    };
    await repo.salvarAvaliacaoPratica(novo);
    return c.json({ ok: true });
  });

  app.delete("/provas/pratica/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    return (await repo.excluirAvaliacaoPratica(c.req.param("id"))) ? c.json({ ok: true }) : c.json({ erro: "Avaliação não encontrada." }, 404);
  });

  /* ---------- Usuários: credenciais de acesso (só administrador) ---------- */
  app.use("/usuarios", exigirAdmin);
  app.use("/usuarios/*", exigirAdmin);
  const PAPEIS: PapelUsuario[] = ["admin", "instrutor", "consulta"];
  const publico = ({ salt: _s, hash: _h, ...u }: UsuarioReg): Usuario => u;
  const semTabela = { erro: "A tabela de usuários ainda não existe no banco. Rode o script scripts/supabase.sql no SQL Editor do Supabase e recarregue." };
  const erroTabela = (e: unknown) => e instanceof Error && e.message.includes("Tabela não encontrada");

  app.get("/usuarios", async (c) => {
    try {
      const lista = (await repo.listarUsuarios()).map(publico).sort((a, b) => a.nome.localeCompare(b.nome));
      return c.json({ editavel: editavel(), usuarios: lista, fixos: credenciaisFixas() } satisfies UsuariosRes);
    } catch (e) { if (erroTabela(e)) return c.json(semTabela, 503); throw e; }
  });

  /** Valida e normaliza os campos de um usuário; devolve o erro em texto quando algo está errado. */
  const camposUsuario = (b: Record<string, unknown>) => {
    const nome = txt(b.nome), usuario = txt(b.usuario) ?? nome, papel = b.papel as PapelUsuario;
    if (!nome || nome.length < 3) return { erro: "Informe o nome completo (mínimo de 3 letras)." as string };
    if (!usuario || usuario.length < 3) return { erro: "Informe o usuário de acesso (mínimo de 3 letras)." };
    if (!PAPEIS.includes(papel)) return { erro: "Escolha o perfil do usuário." };
    return { nome, usuario, papel };
  };
  const loginEmUso = async (usuario: string, ignorarId?: string) => {
    const k = chaveLogin(usuario);
    if (process.env.PAINEL_USUARIO && chaveLogin(process.env.PAINEL_USUARIO) === k) return true;
    return (await repo.listarUsuarios()).some((u) => u.id !== ignorarId && chaveLogin(u.usuario) === k);
  };

  app.post("/usuarios", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const f = camposUsuario(b);
    if ("erro" in f) return c.json({ erro: f.erro }, 400);
    const senha = typeof b.senha === "string" ? b.senha : "";
    if (senha.length < 6) return c.json({ erro: "A senha precisa ter pelo menos 6 caracteres." }, 400);
    try {
      if (await loginEmUso(f.usuario)) return c.json({ erro: `O usuário “${f.usuario}” já existe. Escolha outro.` }, 409);
      const u: UsuarioReg = { id: `u-${crypto.randomUUID().slice(0, 8)}`, ...f, ativo: b.ativo !== false, criadoEm: new Date().toISOString(), ultimoAcesso: null, ...(await hashSenha(senha)) };
      await repo.salvarUsuario(u);
      limparCacheUsuarios();
      return c.json(publico(u), 201);
    } catch (e) { if (erroTabela(e)) return c.json(semTabela, 503); throw e; }
  });

  app.put("/usuarios/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const id = c.req.param("id");
    try {
      const atual = (await repo.listarUsuarios()).find((u) => u.id === id);
      if (!atual) return c.json({ erro: "Usuário não encontrado." }, 404);
      const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
      const f = camposUsuario(b);
      if ("erro" in f) return c.json({ erro: f.erro }, 400);
      const ativo = b.ativo !== false;
      if (c.get("uid") === id && (!ativo || f.papel !== atual.papel)) return c.json({ erro: "Você não pode desativar nem mudar o perfil do próprio usuário." }, 400);
      if (await loginEmUso(f.usuario, id)) return c.json({ erro: `O usuário “${f.usuario}” já existe. Escolha outro.` }, 409);
      let novo: UsuarioReg = { ...atual, ...f, ativo, ...(b.zerarAcesso === true ? { ultimoAcesso: null } : {}) };
      const senha = typeof b.senha === "string" ? b.senha : "";
      if (senha) {
        if (senha.length < 6) return c.json({ erro: "A senha precisa ter pelo menos 6 caracteres." }, 400);
        novo = { ...novo, ...(await hashSenha(senha)) }; // trocar a senha encerra as sessões abertas
      }
      await repo.salvarUsuario(novo);
      limparCacheUsuarios();
      return c.json(publico(novo));
    } catch (e) { if (erroTabela(e)) return c.json(semTabela, 503); throw e; }
  });

  app.delete("/usuarios/:id", async (c) => {
    if (!editavel()) return c.json(somenteLeitura, 409);
    const id = c.req.param("id");
    if (c.get("uid") === id) return c.json({ erro: "Você não pode excluir o próprio usuário." }, 400);
    try {
      const ok = await repo.excluirUsuario(id);
      limparCacheUsuarios();
      return ok ? c.json({ ok: true }) : c.json({ erro: "Usuário não encontrado." }, 404);
    } catch (e) { if (erroTabela(e)) return c.json(semTabela, 503); throw e; }
  });

  /** GET /api/dashboard/insights?base=&gerencia=&coordenador= -> eficácia da Escola e indicadores para decisão. */
  app.get("/insights", async (c) => {
    const q = c.req.query();
    let sinistros: Sinistro[] = [];
    try { sinistros = (await repo.listarSinistros()).filter(ehTransito); }
    catch (e) { if (!(e instanceof Error && e.message.includes("Tabela não encontrada"))) throw e; }
    const res = calcularInsights({
      colabs: await repo.listarColaboradores(), tentativas: await repo.listarTentativas(), praticas: await repo.listarAvaliacoesPraticas(), sinistros,
      questoes: { carro: await repo.getQuestoes("carro"), moto: await repo.getQuestoes("moto") },
      filtro: { base: q.base || undefined, gerencia: q.gerencia || undefined, coordenador: q.coordenador || undefined },
    });
    return c.json(res satisfies InsightsRes);
  });

  app.use("/excessos/*", exigirAdmin);

  /** POST /api/dashboard/excessos/importar?aplicar=0|1&nome=arquivo.xlsx -> corpo = planilha com a aba "Banco". */
  app.post("/excessos/importar", async (c) => {
    const aplicar = c.req.query("aplicar") === "1";
    if (aplicar && !editavel()) return c.json(somenteLeitura, 409);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 4 * 1024 * 1024) return c.json({ erro: "Envie um arquivo de até 4 MB." }, 413);
    try {
      return c.json(await importarExcessos({ bytes, nomeArquivo: c.req.query("nome") ?? "planilha", base: await repo.listarColaboradores(), aplicar, substituir: (l) => repo.substituirExcessos(l) }));
    } catch (e) {
      if (e instanceof ErroPlanilha) return c.json({ erro: e.message }, 400);
      throw e;
    }
  });

  /* ---------- Mapa de calor: Escola do Bom Condutor x sinistros de trânsito ---------- */
  app.use("/sinistros/*", exigirAdmin);

  /** POST /api/dashboard/sinistros/importar?aplicar=0|1&nome=arquivo.xlsx -> corpo = planilha de registros de acidente. */
  app.post("/sinistros/importar", async (c) => {
    const aplicar = c.req.query("aplicar") === "1";
    if (aplicar && !editavel()) return c.json(somenteLeitura, 409);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 4 * 1024 * 1024) return c.json({ erro: "Envie um arquivo de até 4 MB." }, 413);
    try {
      return c.json(await importarSinistros({
        bytes, nomeArquivo: c.req.query("nome") ?? "planilha", base: await repo.listarColaboradores(), atuais: await repo.listarSinistros(),
        aplicar, substituir: (l) => repo.substituirSinistros(l),
      }));
    } catch (e) {
      if (e instanceof ErroPlanilha) return c.json({ erro: e.message }, 400);
      throw e;
    }
  });

  /** GET /api/dashboard/mapa-calor -> uma linha por colaborador: meses na Escola e meses de sinistro de trânsito. */
  app.get("/mapa-calor", async (c) => {
    const mesBr = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 7);
    const linhas = new Map<string, LinhaMapaCalor>();
    const nova = (chave: string, p: Partial<LinhaMapaCalor>): LinhaMapaCalor => {
      const l = linhas.get(chave) ?? { chave, colaboradorId: null, nome: "", matricula: null, base: null, gerencia: null, coordenador: null, situacaoColab: null, escola: {}, sinistros: {}, detalhes: [], vinculo: null };
      Object.assign(l, p); linhas.set(chave, l); return l;
    };
    const colabs = new Map((await repo.listarColaboradores()).map((x) => [x.id, x]));
    const doColab = (id: string) => { const x = colabs.get(id); return { colaboradorId: id, nome: x?.nome ?? id, matricula: x?.matricula ?? null, base: x?.base ?? null, gerencia: x?.gerencia ?? null, coordenador: x?.gerente ?? null, situacaoColab: x?.situacao ?? "ATIVO" }; };

    // Escola do Bom Condutor: prova teórica e avaliação prática do programa
    for (const t of await repo.listarTentativas()) {
      if (!t.finalizadaEm || !t.resultado) continue;
      const l = nova(t.colaboradorId, doColab(t.colaboradorId)); const m = mesBr(t.finalizadaEm);
      l.escola[m] = (l.escola[m] ?? 0) + 1;
    }
    for (const a of await repo.listarAvaliacoesPraticas()) {
      if ((a.programa ?? "Escola do Bom Condutor") !== "Escola do Bom Condutor" || !a.realizadaEm) continue;
      const l = nova(a.colaboradorId, doColab(a.colaboradorId)); const m = mesBr(a.realizadaEm);
      l.escola[m] = (l.escola[m] ?? 0) + 1;
    }
    // Sinistros de trânsito (quem não foi ligado a nenhum colaborador aparece pelo nome da planilha)
    let todos: Awaited<ReturnType<Repository["listarSinistros"]>>;
    try { todos = await repo.listarSinistros(); }
    catch (e) {
      if (e instanceof Error && e.message.includes("Tabela não encontrada")) return c.json({ erro: "A tabela de sinistros ainda não existe no banco. Rode o script scripts/supabase.sql no SQL Editor do Supabase e recarregue." }, 503);
      throw e;
    }
    const transito = todos.filter(ehTransito);
    for (const s of transito) {
      const l = s.colaboradorId ? nova(s.colaboradorId, doColab(s.colaboradorId))
        : nova(`n:${s.nome}`, { nome: s.nome, base: s.base, gerencia: s.gerencia, coordenador: s.coordenador, situacaoColab: null, vinculo: "nenhum" });
      const m = s.data.slice(0, 7);
      l.sinistros[m] = (l.sinistros[m] ?? 0) + 1;
      l.detalhes.push({ mes: m, data: s.data, definicao: s.definicao, envolvidos: s.envolvidos, gravidade: s.gravidade });
      if (s.colaboradorId) l.vinculo = l.vinculo === "exato" ? "exato" : s.vinculo;
    }
    const meses = new Set<string>();
    for (const l of linhas.values()) { for (const m of Object.keys(l.escola)) meses.add(m); for (const m of Object.keys(l.sinistros)) meses.add(m); }
    const ord = [...meses].sort();
    const lista: string[] = [];
    if (ord.length) {
      let [a, m] = ord[0]!.split("-").map(Number) as [number, number];
      const fim = ord[ord.length - 1]!;
      for (;;) { const k = `${a}-${String(m).padStart(2, "0")}`; lista.push(k); if (k >= fim) break; if (++m > 12) { m = 1; a++; } }
    }
    return c.json({ demo: false, linhas: [...linhas.values()].sort((x, y) => x.nome.localeCompare(y.nome)), meses: lista, totalSinistros: transito.length, semSinistros: todos.length === 0 } satisfies MapaCalorRes);
  });

  /** GET /api/dashboard/teorica[?demo=1] -> provas teóricas finalizadas (os filtros são aplicados no navegador). */
  app.get("/teorica", async (c) => {
    if (c.req.query("demo") === "1") {
      const res: DashboardTeoricaRes = { demo: true, registros: gerarDemo() };
      return c.json(res);
    }
    const finalizadas = (await repo.listarTentativas()).filter((t) => t.finalizadaEm && t.resultado);
    const registros: RegistroTeorico[] = [];
    for (const t of finalizadas) {
      const col = await repo.getColaborador(t.colaboradorId);
      registros.push({
        id: t.id, colaboradorId: t.colaboradorId, nome: col?.nome ?? t.colaboradorId,
        matricula: col?.matricula ?? null, base: col?.base ?? null, gerencia: col?.gerencia ?? null, coordenador: col?.gerente ?? null, situacaoColab: col?.situacao ?? "ATIVO",
        categoria: t.categoria, pontos: t.resultado!.pontos, pontosMaximos: t.resultado!.pontosMaximos,
        aprovado: t.resultado!.aprovado, tempoEsgotado: !!t.resultado!.tempoEsgotado,
        finalizadaEm: t.finalizadaEm!, selfieUrl: t.selfie?.url ?? null, selfieEm: t.selfie?.tiradaEm ?? null,
      });
    }
    const res: DashboardTeoricaRes = { demo: false, registros };
    return c.json(res);
  });

  /** GET /api/dashboard/pratica[?demo=1] -> avaliações práticas da Escola do Bom Condutor (filtros no navegador). */
  app.get("/pratica", async (c) => {
    if (c.req.query("demo") === "1") {
      const rand = rng(77);
      const base = amostraDemo(60);
      const agora = new Date();
      const registros: RegistroPratico[] = base.map((col, i) => {
        const d = new Date(agora.getFullYear(), agora.getMonth() - Math.floor(rand() * 5), 1 + Math.floor(rand() * 27), 9, 0);
        // 40% sem infração (ou 1 leve); os demais cometem de 1 a 3 infrações (as primeiras da lista são as mais comuns)
        const ocorrencias: Ocorrencia[] = [];
        if (rand() < 0.4) {
          const leves = CRITERIOS_PRATICOS.filter((x) => x.natureza === "leve");
          if (rand() < 0.35) ocorrencias.push({ criterioId: leves[Math.floor(rand() * leves.length)]!.id, quantidade: 1 });
        } else {
          for (let k = 0, n = 1 + Math.floor(rand() * 3); k < n; k++) {
            const c2 = CRITERIOS_PRATICOS[Math.floor(Math.pow(rand(), 1.6) * CRITERIOS_PRATICOS.length)]!;
            if (!ocorrencias.some((o) => o.criterioId === c2.id)) ocorrencias.push({ criterioId: c2.id, quantidade: 1 + Math.floor(rand() * 2) });
          }
        }
        const resultado = avaliarPratica(ocorrencias);
        return {
          programa: i % 7 === 6 ? "De Olho na Condução" : "Escola do Bom Condutor",
          id: `demo-p-${i}`, colaboradorId: col.id, nome: col.nome, matricula: col.matricula, base: col.base, gerencia: col.gerencia, coordenador: col.gerente ?? null, situacaoColab: col.situacao ?? "ATIVO",
          tipo: rand() < 0.2 ? "reteste" : "primeira", veiculo: (["carro", "carro", "caminhao", "moto"] as const)[Math.floor(rand() * 4)]!,
          pontos: resultado.pontos, apto: resultado.apto, ocorrencias,
          descricao: resultado.apto ? "Conduziu com segurança durante todo o percurso." : "Cometeu infrações durante o percurso; orientado e encaminhado para reciclagem.",
          avaliador: "Demonstração", realizadaEm: (d > agora ? agora : d).toISOString(),
        };
      });
      return c.json({ demo: true, registros } satisfies DashboardPraticaRes);
    }
    const registros: RegistroPratico[] = [];
    for (const a of await repo.listarAvaliacoesPraticas()) {
      const col = await repo.getColaborador(a.colaboradorId);
      registros.push({
        programa: a.programa ?? "Escola do Bom Condutor", id: a.id, colaboradorId: a.colaboradorId, nome: col?.nome ?? a.colaboradorId, matricula: col?.matricula ?? null,
        base: a.base ?? col?.base ?? null, gerencia: col?.gerencia ?? null, coordenador: col?.gerente ?? null, situacaoColab: col?.situacao ?? "ATIVO", tipo: a.tipo, veiculo: a.veiculo,
        pontos: a.resultado.pontos, apto: a.resultado.apto, ocorrencias: a.ocorrencias, descricao: a.descricao ?? "",
        avaliador: a.avaliador, realizadaEm: a.realizadaEm,
      });
    }
    return c.json({ demo: false, registros } satisfies DashboardPraticaRes);
  });

  /**
   * GET /api/dashboard/cruzamento[?demo=1] -> um registro por colaborador com o que já fez:
   * teórica (só Escola do Bom Condutor), prática da Escola e prática do De Olho na Condução.
   * Serve para achar quem fez uma etapa e ainda não fez a outra.
   */
  app.get("/cruzamento", async (c) => {
    type Item = { data: string | null; ok: boolean; pontos: number };
    const resumir = (xs: Item[]): ResumoAvaliacao | null => {
      if (xs.length === 0) return null;
      const ult = [...xs].sort((a, b) => (b.data ?? "").localeCompare(a.data ?? ""))[0]!;
      return { qtd: xs.length, ultima: ult.data, ok: ult.ok, pontos: ult.pontos };
    };
    const teoricas = new Map<string, Item[]>();
    const escola = new Map<string, Item[]>();
    const olho = new Map<string, Item[]>();
    const checagem = new Map<string, Item[]>();
    const add = (m: Map<string, Item[]>, id: string, it: Item) => (m.get(id) ?? m.set(id, []).get(id)!).push(it);
    const ESCOLA = "Escola do Bom Condutor";
    const demo = c.req.query("demo") === "1";

    if (demo) {
      const rand = rng(909);
      const base = amostraDemo(100);
      const data = () => new Date(Date.now() - Math.floor(rand() * 120) * 86_400_000).toISOString();
      // 0-69 fizeram a teórica; 10-79 fizeram a prática da Escola (logo: 0-9 sem prática, 70-79 sem teórica); 80-99 só De Olho na Condução
      base.slice(0, 70).forEach((x) => { const p = rand() < 0.12 ? 14 + Math.floor(rand() * 6) : 20 + Math.floor(rand() * 11); add(teoricas, x.id, { data: data(), ok: p >= REGRAS.teorica.acertosMinimos, pontos: p }); });
      base.slice(10, 80).forEach((x) => { const ap = rand() < 0.45; add(escola, x.id, { data: data(), ok: ap, pontos: ap ? 0 : 4 + Math.floor(rand() * 9) }); });
      base.slice(80, 100).forEach((x) => { const ap = rand() < 0.5; add(olho, x.id, { data: data(), ok: ap, pontos: ap ? 0 : 5 }); });
      const registros: RegistroCruzamento[] = base.slice(0, 100).map((x) => ({
        colaboradorId: x.id, nome: x.nome, matricula: x.matricula, base: x.base, gerencia: x.gerencia, coordenador: x.gerente ?? null, situacaoColab: x.situacao ?? "ATIVO",
        teorica: resumir(teoricas.get(x.id) ?? []), praticaEscola: resumir(escola.get(x.id) ?? []), praticaOlho: resumir(olho.get(x.id) ?? []), praticaChecagem: null,
      }));
      return c.json({ demo: true, registros } satisfies CruzamentoRes);
    }

    for (const t of (await repo.listarTentativas()).filter((x) => x.finalizadaEm && x.resultado))
      add(teoricas, t.colaboradorId, { data: t.finalizadaEm!, ok: t.resultado!.aprovado, pontos: t.resultado!.pontos });
    for (const a of await repo.listarAvaliacoesPraticas()) {
      const prog = a.programa ?? ESCOLA;
      add(prog === ESCOLA ? escola : prog === "Checagem in loco" ? checagem : olho, a.colaboradorId, { data: a.realizadaEm, ok: a.resultado.apto, pontos: a.resultado.pontos });
    }

    const ids = new Set([...teoricas.keys(), ...escola.keys(), ...olho.keys(), ...checagem.keys()]);
    const registros: RegistroCruzamento[] = [];
    for (const id of ids) {
      const col = await repo.getColaborador(id);
      registros.push({
        colaboradorId: id, nome: col?.nome ?? id, matricula: col?.matricula ?? null, base: col?.base ?? null, gerencia: col?.gerencia ?? null, coordenador: col?.gerente ?? null, situacaoColab: col?.situacao ?? "ATIVO",
        teorica: resumir(teoricas.get(id) ?? []), praticaEscola: resumir(escola.get(id) ?? []), praticaOlho: resumir(olho.get(id) ?? []), praticaChecagem: resumir(checagem.get(id) ?? []),
      });
    }
    return c.json({ demo: false, registros } satisfies CruzamentoRes);
  });

  /**
   * GET /api/dashboard/cobertura -> TODOS os colaboradores do quadro (não só quem fez prova), cada um com o que já fez.
   * Serve para o relatório "Cobertura por base": quem já passou pela Escola do Bom Condutor e quem ainda falta.
   */
  app.get("/cobertura", async (c) => {
    type Item = { data: string | null; ok: boolean; pontos: number };
    const resumir = (xs: Item[] | undefined): ResumoAvaliacao | null => {
      if (!xs?.length) return null;
      const ult = [...xs].sort((a, b) => (b.data ?? "").localeCompare(a.data ?? ""))[0]!;
      return { qtd: xs.length, ultima: ult.data, ok: ult.ok, pontos: ult.pontos };
    };
    const ESCOLA = "Escola do Bom Condutor";
    const teoricas = new Map<string, Item[]>(), escola = new Map<string, Item[]>(), olho = new Map<string, Item[]>(), checagem = new Map<string, Item[]>();
    const add = (m: Map<string, Item[]>, id: string, it: Item) => (m.get(id) ?? m.set(id, []).get(id)!).push(it);
    for (const t of (await repo.listarTentativas()).filter((x) => x.finalizadaEm && x.resultado))
      add(teoricas, t.colaboradorId, { data: t.finalizadaEm!, ok: t.resultado!.aprovado, pontos: t.resultado!.pontos });
    for (const a of await repo.listarAvaliacoesPraticas()) {
      const prog = a.programa ?? ESCOLA;
      add(prog === ESCOLA ? escola : prog === "Checagem in loco" ? checagem : olho, a.colaboradorId, { data: a.realizadaEm, ok: a.resultado.apto, pontos: a.resultado.pontos });
    }
    const registros = (await repo.listarColaboradores())
      .filter((x) => x.situacao !== "TESTE" && x.base !== "TESTE" && x.gerencia !== "TESTE")
      .map((x) => ({
        colaboradorId: x.id, nome: x.nome, matricula: x.matricula, funcao: x.funcao, base: x.base, gerencia: x.gerencia, coordenador: x.gerente ?? null, situacaoColab: x.situacao ?? "ATIVO",
        teorica: resumir(teoricas.get(x.id)), praticaEscola: resumir(escola.get(x.id)), praticaOlho: resumir(olho.get(x.id)), praticaChecagem: resumir(checagem.get(x.id)),
      }));
    return c.json({ registros } satisfies CoberturaRes);
  });

  /**
   * GET /api/dashboard/aderencia -> só quem já passou pela Escola do Bom Condutor (teórica ou prática do programa), com a data da
   * primeira participação e as datas dos desvios (sinistros de trânsito; excessos de velocidade quando a planilha for importada).
   * A comparação antes x depois é feita no navegador.
   */
  app.get("/aderencia", async (c) => {
    const diaBr = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
    const marcos = new Map<string, RegistroAderencia["marcos"]>();
    const marcar = (id: string, prog: Programa, dia: string) => {
      const m = marcos.get(id) ?? marcos.set(id, {}).get(id)!;
      if (!m[prog] || dia < m[prog]) m[prog] = dia;
    };
    for (const t of await repo.listarTentativas()) if (t.finalizadaEm && t.resultado) marcar(t.colaboradorId, "Escola do Bom Condutor", diaBr(t.finalizadaEm));
    for (const a of await repo.listarAvaliacoesPraticas()) if (a.realizadaEm) marcar(a.colaboradorId, (a.programa ?? "Escola do Bom Condutor") as Programa, diaBr(a.realizadaEm));

    let todos: Awaited<ReturnType<Repository["listarSinistros"]>> = [];
    try { todos = await repo.listarSinistros(); }
    catch (e) { if (!(e instanceof Error && e.message.includes("Tabela não encontrada"))) throw e; }
    const sin = new Map<string, RegistroAderencia["detalhes"]>();
    for (const s of todos.filter(ehTransito)) if (s.colaboradorId) (sin.get(s.colaboradorId) ?? sin.set(s.colaboradorId, []).get(s.colaboradorId)!)
      .push({ data: s.data.slice(0, 10), tipo: "sinistro", texto: [s.definicao ?? "Sinistro de trânsito", s.envolvidos && `envolvidos: ${s.envolvidos.toLowerCase()}`, s.gravidade && `gravidade: ${s.gravidade.toLowerCase()}`].filter(Boolean).join(" · ") });

    let excessos: Awaited<ReturnType<Repository["listarExcessos"]>> = [];
    try { excessos = await repo.listarExcessos(); }
    catch (e) { if (!(e instanceof Error && e.message.includes("Tabela não encontrada"))) throw e; }
    const exc = new Map<string, RegistroAderencia["detalhes"]>();
    for (const x of excessos) if (x.colaboradorId) (exc.get(x.colaboradorId) ?? exc.set(x.colaboradorId, []).get(x.colaboradorId)!)
      .push({ data: x.data, tipo: "excesso", texto: [x.velocidade && `${x.velocidade} km/h`, x.tempo && `${x.tempo} acima`, x.placa && `placa ${x.placa}`].filter(Boolean).join(" · ") || "Excesso de velocidade" });

    const registros: RegistroAderencia[] = (await repo.listarColaboradores())
      .filter((x) => x.situacao !== "TESTE" && x.base !== "TESTE" && x.gerencia !== "TESTE" && marcos.has(x.id))
      .map((x) => ({
        colaboradorId: x.id, nome: x.nome, matricula: x.matricula, base: x.base, gerencia: x.gerencia, coordenador: x.gerente ?? null, situacaoColab: x.situacao ?? "ATIVO",
        marcos: marcos.get(x.id)!, sinistros: (sin.get(x.id) ?? []).map((d) => d.data).sort(), excessos: (exc.get(x.id) ?? []).map((d) => d.data).sort(),
        detalhes: [...(sin.get(x.id) ?? []), ...(exc.get(x.id) ?? [])].sort((a, b) => a.data.localeCompare(b.data)),
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome));
    const datas = todos.filter(ehTransito).map((s) => s.data.slice(0, 10)).sort();
    const primeiroExc = excessos.map((x) => x.data).sort()[0] ?? null;
    const inicio = [datas[0], primeiroExc].filter(Boolean).sort()[0] ?? null, inicioComum = [datas[0], primeiroExc].filter(Boolean).sort().at(-1) ?? null;
    return c.json({ registros, periodo: { inicio, inicioComum, fim: diaBr(new Date().toISOString()) }, temSinistros: datas.length > 0, temExcessos: excessos.length > 0 } satisfies AderenciaRes);
  });

  /**
   * GET /api/dashboard/teorica-detalhe[?demo=1] -> provas finalizadas com as questões que cada colaborador errou
   * (alternativa marcada, ou em branco) + catálogo das questões. Os filtros e rankings são feitos no navegador.
   */
  app.get("/teorica-detalhe", async (c) => {
    const grupoDe = (cat: Categoria) => (cat === "moto" ? "moto" : "carro") as "carro" | "moto";
    // Catálogo: Carro e Caminhão compartilham as mesmas questões
    const catalogo: QuestaoCatalogo[] = [];
    for (const grupo of ["carro", "moto"] as const) {
      for (const q of await repo.getQuestoes(grupo))
        catalogo.push({ id: q.id, grupo, numero: q.numero, enunciado: q.enunciado, correta: q.correta, alternativas: q.alternativas });
    }
    const porId = new Map(catalogo.map((q) => [q.id, q]));

    if (c.req.query("demo") === "1") {
      const rand = rng(404);
      // cada questão tem uma "dificuldade" fixa: algumas são muito mais erradas que as outras
      const peso = new Map(catalogo.map((q) => [q.id, 0.15 + Math.pow(rand(), 2.2)]));
      const registros: RegistroTeoricoDetalhe[] = gerarDemo().map((r) => {
        const grupo = grupoDe(r.categoria);
        const pool = catalogo.filter((q) => q.grupo === grupo);
        const erros: [string, string | null][] = [];
        const livres = [...pool];
        for (let k = 0, n = Math.max(0, r.pontosMaximos - r.pontos); k < n && livres.length; k++) {
          const soma = livres.reduce((s, q) => s + peso.get(q.id)!, 0);
          let alvo = rand() * soma, idx = 0;
          for (; idx < livres.length - 1; idx++) { alvo -= peso.get(livres[idx]!.id)!; if (alvo <= 0) break; }
          const [q] = livres.splice(idx, 1);
          const erradas = q!.alternativas.filter((a) => a.id !== q!.correta);
          erros.push([q!.id, rand() < 0.1 ? null : erradas[Math.floor(rand() * erradas.length)]!.id]);
        }
        return { ...r, erros };
      });
      return c.json({ demo: true, questoes: catalogo, registros } satisfies DetalheTeoricaRes);
    }

    const registros: RegistroTeoricoDetalhe[] = [];
    for (const t of (await repo.listarTentativas()).filter((x) => x.finalizadaEm && x.resultado)) {
      const col = await repo.getColaborador(t.colaboradorId);
      const respostas = t.respostas ?? {};
      const erros: [string, string | null][] = (await repo.getQuestoes(t.categoria))
        .filter((q) => porId.has(q.id) && respostas[q.id] !== q.correta)
        .map((q) => [q.id, respostas[q.id] ?? null]);
      registros.push({
        id: t.id, colaboradorId: t.colaboradorId, nome: col?.nome ?? t.colaboradorId,
        matricula: col?.matricula ?? null, base: col?.base ?? null, gerencia: col?.gerencia ?? null, coordenador: col?.gerente ?? null, situacaoColab: col?.situacao ?? "ATIVO",
        categoria: t.categoria, pontos: t.resultado!.pontos, pontosMaximos: t.resultado!.pontosMaximos,
        aprovado: t.resultado!.aprovado, tempoEsgotado: !!t.resultado!.tempoEsgotado, finalizadaEm: t.finalizadaEm!, erros,
      });
    }
    return c.json({ demo: false, questoes: catalogo, registros } satisfies DetalheTeoricaRes);
  });

  return app;
}
