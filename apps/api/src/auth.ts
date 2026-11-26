import { timingSafeEqual } from "node:crypto";
import { createMiddleware } from "hono/factory";
import type { PapelUsuario } from "@ebc/shared";
import type { Repository, UsuarioReg } from "./repository";

/**
 * Autenticação por token assinado (HMAC) com AUTH_SECRET, sem estado no servidor: funciona em funções serverless.
 * Quem entra pode ser:
 *  - um usuário cadastrado na aba Usuários (senha com hash PBKDF2, perfil admin / instrutor / consulta);
 *  - o administrador principal do servidor (PAINEL_USUARIO + PAINEL_SENHA), que nunca fica de fora mesmo sem banco;
 *  - o acesso padrão do instrutor (senha única INSTRUTOR_SENHA), mantido para a fase de transição.
 */
const PRODUCAO = process.env.NODE_ENV === "production" || !!process.env.VERCEL;
const VALIDADE_MS = 12 * 60 * 60 * 1000;
const enc = new TextEncoder();

function config() {
  const senha = process.env.INSTRUTOR_SENHA ?? (PRODUCAO ? undefined : "@inaldo123");
  const segredo = process.env.AUTH_SECRET ?? (PRODUCAO ? undefined : "dev-segredo-local");
  if (!segredo) throw new Error("Configure AUTH_SECRET no ambiente de produção.");
  return { senha, segredo };
}

const chaveHmac = (segredo: string) =>
  crypto.subtle.importKey("raw", enc.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");

type Papel = PapelUsuario;

/* ---------- usuários cadastrados ---------- */
let repoUsuarios: Repository | undefined;
/** Liga a autenticação ao banco (chamado ao criar o app). */
export function usarUsuarios(repo: Repository) { repoUsuarios = repo; cache = undefined; }

/** Lista curta em memória: cada requisição confere se o usuário do token ainda existe e está ativo. */
let cache: { em: number; lista: UsuarioReg[] } | undefined;
export const limparCacheUsuarios = () => { cache = undefined; };
async function usuarios(): Promise<UsuarioReg[]> {
  if (!repoUsuarios) return [];
  if (cache && Date.now() - cache.em < 8_000) return cache.lista;
  try { cache = { em: Date.now(), lista: await repoUsuarios.listarUsuarios() }; }
  catch (e) {
    // sem a tabela de usuários (ainda não criada) ou banco fora do ar: só valem as credenciais fixas do servidor
    const semTabela = e instanceof Error && e.message.includes("Tabela não encontrada");
    if (!semTabela) console.error("Usuários indisponíveis:", e instanceof Error ? e.message : e);
    cache = { em: Date.now() - (semTabela ? 0 : 6_000), lista: [] };
  }
  return cache.lista;
}

/** Chave de comparação do nome de login: sem acento, maiúsculas nem espaços repetidos. */
export const chaveLogin = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

const ITERACOES = 100_000;
async function derivar(senha: string, salt: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveBits"]);
  return b64(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: ITERACOES }, k, 256));
}
/** Sal aleatório + hash da senha (a senha em si nunca é guardada). */
export async function hashSenha(senha: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: b64(salt), hash: await derivar(senha, salt) };
}
async function senhaConfere(u: UsuarioReg, senha: string) {
  const esperado = Buffer.from(u.hash), obtido = Buffer.from(await derivar(senha, Buffer.from(u.salt, "base64url")));
  return esperado.length === obtido.length && timingSafeEqual(esperado, obtido);
}

async function emitir(nome: string, papel: Papel, u?: UsuarioReg) {
  const dados = { nome, papel, exp: Date.now() + VALIDADE_MS, ...(u ? { uid: u.id, sv: u.hash.slice(0, 10) } : {}) };
  const payload = b64(enc.encode(JSON.stringify(dados)));
  const assinatura = b64(await crypto.subtle.sign("HMAC", await chaveHmac(config().segredo), enc.encode(payload)));
  return { token: `${payload}.${assinatura}`, nome, papel };
}

async function entrarComUsuario(usuario: string, senha: string, papeis: Papel[]) {
  const k = chaveLogin(usuario);
  const u = (await usuarios()).find((x) => chaveLogin(x.usuario) === k);
  if (!u || !u.ativo || !(await senhaConfere(u, senha)) || !papeis.includes(u.papel)) return null;
  const agora = new Date().toISOString();
  // registra o último acesso sem atrapalhar o login
  void repoUsuarios?.salvarUsuario({ ...u, ultimoAcesso: agora }).then(limparCacheUsuarios).catch(() => undefined);
  return emitir(u.nome, u.papel, u);
}

/** Acesso do instrutor: usuário cadastrado com perfil instrutor ou, na transição, a senha única do instrutor. */
export async function loginInstrutor(usuario: string, senha: string) {
  const r = await entrarComUsuario(usuario, senha, ["instrutor"]);
  if (r) return r;
  const { senha: unica } = config();
  if (unica && senha === unica) return emitir(usuario.trim() || "Inaldo Costa", "instrutor");
  return null;
}

/** Acesso ao painel de relatórios: administrador principal do servidor ou usuário cadastrado (admin / consulta / instrutor: o instrutor usa o mesmo login nas duas áreas). */
export async function loginPainel(usuario: string, senha: string) {
  const u = process.env.PAINEL_USUARIO, s = process.env.PAINEL_SENHA;
  if (u && s && chaveLogin(usuario) === chaveLogin(u) && senha === s) return emitir(u, "admin");
  return entrarComUsuario(usuario, senha, ["admin", "consulta", "instrutor"]);
}

/** Quem é o administrador principal do servidor e se a senha única do instrutor está ligada (para a tela Usuários). */
export const credenciaisFixas = () => ({ admin: process.env.PAINEL_USUARIO ?? null, instrutorSenhaUnica: !!config().senha });

async function validar(token: string): Promise<{ nome: string; papel: Papel; uid?: string } | null> {
  const [payload, assinatura] = token.split(".");
  if (!payload || !assinatura) return null;
  const ok = await crypto.subtle.verify("HMAC", await chaveHmac(config().segredo), Buffer.from(assinatura, "base64url"), enc.encode(payload));
  if (!ok) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { nome: string; papel?: Papel; exp: number; uid?: string; sv?: string };
    if (d.exp <= Date.now()) return null;
    if (d.uid) {
      // token de usuário cadastrado: vale só enquanto ele existe, está ativo, mantém o perfil e não trocou de senha
      const u = (await usuarios()).find((x) => x.id === d.uid);
      if (!u || !u.ativo || u.papel !== d.papel || u.hash.slice(0, 10) !== d.sv) return null;
    }
    return { nome: d.nome, papel: d.papel ?? "instrutor", uid: d.uid };
  } catch { return null; }
}

const exigir = (papeis: Papel[], msg: string) =>
  createMiddleware<{ Variables: { instrutor: string; papel: Papel; uid: string } }>(async (c, next) => {
    const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
    const s = token ? await validar(token) : null;
    if (!s) return c.json({ erro: msg }, 401);
    // sessão válida, mas o perfil não pode fazer isto
    if (!papeis.includes(s.papel)) return c.json({ erro: "Seu perfil não tem permissão para esta ação." }, 403);
    c.set("instrutor", s.nome);
    c.set("papel", s.papel);
    c.set("uid", s.uid ?? "");
    await next();
  });

/** Só instrutor (registrar avaliação, enviar fotos). */
export const exigirInstrutor = exigir(["instrutor"], "Sessão do instrutor inválida. Faça login novamente.");
/** Só o administrador (colaboradores, banco de dados das provas, usuários). */
export const exigirAdmin = exigir(["admin"], "Sessão de administrador inválida. Faça login novamente.");
/** Painel de relatórios: administrador e consulta (e o instrutor, para o painel antigo dentro do app de provas). */
export const exigirPainel = exigir(["admin", "consulta", "instrutor"], "Sessão inválida. Faça login novamente.");
