import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { PapelUsuario, Usuario, UsuariosRes } from "@ebc/shared";
import { Ferramentas } from "../components/Layout";
import { api, sessao } from "../lib/api";
import { Modal } from "./Configuracao";

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const sel = "inp !py-2.5 !text-sm";
const PERFIS: Record<PapelUsuario, { rot: string; chip: string; desc: string }> = {
  admin: { rot: "Administrador", chip: "chip-vio", desc: "Acesso total: relatórios, colaboradores, banco de dados das provas, questões e usuários." },
  instrutor: { rot: "Instrutor", chip: "chip-info", desc: "Entra na área do instrutor para registrar as avaliações práticas e também vê os relatórios (com o mesmo usuário e senha)." },
  consulta: { rot: "Consulta", chip: "chip-ok", desc: "Só visualiza os relatórios (Dash, Teórica, Prática, Detalhamento e Mapa de calor)." },
};
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "nunca");

/** Senha aleatória fácil de ditar (sem caracteres parecidos como 0/O e l/1). */
function gerarSenha() {
  const letras = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(10));
  return Array.from(bytes, (n) => letras[n % letras.length]).join("");
}

type Acao = { t: "form"; u?: Usuario } | { t: "excluir"; u: Usuario } | null;

/** Usuários: credenciais de acesso (criar, editar, redefinir senha, ativar/desativar e excluir). */
export default function Usuarios() {
  const nav = useNavigate();
  const [res, setRes] = useState<UsuariosRes>();
  const [erro, setErro] = useState<string>();
  const [aviso, setAviso] = useState<string>();
  const [acao, setAcao] = useState<Acao>(null);
  const [busca, setBusca] = useState("");
  const [perfil, setPerfil] = useState("");
  const [acesso, setAcesso] = useState<"" | "sim" | "nunca">("");

  const carregar = useCallback(async () => {
    try { setRes(await api.usuarios()); setErro(undefined); }
    catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Sessão")) { sessao.limpar(); nav("/login"); return; }
      setErro(msg);
    }
  }, [nav]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { if (!aviso) return; const t = setTimeout(() => setAviso(undefined), 6000); return () => clearTimeout(t); }, [aviso]);

  const editavel = !!res?.editavel;
  const todos = useMemo(() => res?.usuarios ?? [], [res]);
  const lista = todos.filter((u) => {
    const t = norm(busca);
    return (!perfil || u.papel === perfil) && (!acesso || (acesso === "sim") === !!u.ultimoAcesso) && (!t || t.split(/\s+/).every((p) => norm(`${u.nome} ${u.usuario}`).includes(p)));
  });
  const conta = (p: PapelUsuario) => todos.filter((u) => u.papel === p).length;
  const concluiu = async (msg: string) => { setAcao(null); setAviso(msg); await carregar(); };

  return (
    <section className="space-y-5">
      <div className="au flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Usuários <span style={{ color: "var(--p)" }}>· credenciais de acesso</span></h1>
          <p className="muted mt-1 text-sm">Quem pode entrar no painel de Relatórios e na área do instrutor, e com qual perfil.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Ferramentas />
          <button className="btn btn-p !py-2.5 !text-sm" disabled={!editavel} onClick={() => setAcao({ t: "form" })}>+ Novo usuário</button>
        </div>
      </div>

      {res && !res.editavel && <p className="alert af" role="alert">O banco de dados não está configurado: esta tela está só para consulta.</p>}
      {aviso && <p className="chip chip-ok af" role="status" style={{ padding: ".6rem .9rem", fontSize: ".8rem" }}>{aviso}</p>}
      {erro && <p className="alert af" role="alert">{erro}</p>}
      {!res && !erro && <div className="skel" style={{ height: 110 }} />}

      {res && (
        <>
          <div className="au d2 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([
              { p: "", rot: "Usuários cadastrados", val: todos.length, cor: "var(--i)" },
              { p: "admin", rot: "Administradores", val: conta("admin"), cor: "var(--v)" },
              { p: "instrutor", rot: "Instrutores", val: conta("instrutor"), cor: "var(--p)" },
              { p: "consulta", rot: "Consulta", val: conta("consulta"), cor: "var(--w)" },
            ] as const).map((k) => {
              const ativo = perfil === k.p;
              return (
                <button key={k.rot} type="button" onClick={() => setPerfil(k.p)} aria-pressed={ativo}
                  title={k.p ? `Mostrar só ${k.rot.toLowerCase()}` : "Mostrar todos"}
                  className="card relative cursor-pointer overflow-hidden p-4 text-left transition-transform hover:-translate-y-0.5"
                  style={{ borderRadius: "var(--r)", outline: ativo ? `2px solid ${k.cor}` : "none", outlineOffset: -2 }}>
                  <span className="absolute inset-y-0 left-0" style={{ width: 4, background: k.cor }} />
                  <p className="muted pl-2 text-xs font-semibold">{k.rot}</p>
                  <p className="pl-2 text-4xl font-extrabold leading-tight" style={{ fontVariantNumeric: "tabular-nums" }}>{k.val}</p>
                </button>
              );
            })}
          </div>

          <div className="card au d2 space-y-1.5 p-4 text-sm sm:p-5">
            <p className="font-semibold">Acessos definidos no servidor (não aparecem na lista)</p>
            <p className="muted text-xs">
              {res.fixos.admin ? <>Administrador principal: <strong style={{ color: "var(--fg)" }}>{res.fixos.admin}</strong>. Ele sempre consegue entrar, mesmo sem banco de dados, e só é alterado na Vercel. </> : null}
              {res.fixos.instrutorSenhaUnica ? <>O instrutor ainda pode entrar com a <strong style={{ color: "var(--fg)" }}>senha única</strong> (qualquer nome). Quando todos os instrutores tiverem usuário próprio, peça para remover a senha única.</> : <>A senha única do instrutor está desligada: só entram instrutores cadastrados aqui.</>}
            </p>
          </div>

          <div className="card au d3 p-4 sm:p-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <label className="col-span-2 text-xs font-semibold">Buscar
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou usuário" className={`${sel} mt-1`} />
              </label>
              <label className="text-xs font-semibold">Perfil
                <select value={perfil} onChange={(e) => setPerfil(e.target.value)} className={`${sel} mt-1`}>
                  <option value="">Todos</option>{(Object.keys(PERFIS) as PapelUsuario[]).map((p) => <option key={p} value={p}>{PERFIS[p].rot}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold">Acesso
                <select value={acesso} onChange={(e) => setAcesso(e.target.value as "" | "sim" | "nunca")} className={`${sel} mt-1`}>
                  <option value="">Todos ({todos.length})</option>
                  <option value="sim">Já acessaram ({todos.filter((u) => u.ultimoAcesso).length})</option>
                  <option value="nunca">Nunca acessaram ({todos.filter((u) => !u.ultimoAcesso).length})</option>
                </select>
              </label>
            </div>
          </div>

          <section className="card au p-4 sm:p-5">
            {lista.length === 0 ? (
              <p className="faint grid min-h-[8rem] place-items-center text-center text-sm">{todos.length === 0 ? "Nenhum usuário cadastrado ainda. Clique em “Novo usuário”." : "Nenhum usuário encontrado."}</p>
            ) : (
              <div className="tabela-wrap">
                <table className="tabela">
                  <thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Situação</th><th>Último acesso</th><th>Criado em</th><th style={{ textAlign: "right" }}>Ações</th></tr></thead>
                  <tbody>
                    {lista.map((u) => (
                      <tr key={u.id}>
                        <td style={{ minWidth: "13rem" }} className="font-semibold">{u.nome}</td>
                        <td className="whitespace-nowrap">{u.usuario}</td>
                        <td><span className={`chip ${PERFIS[u.papel].chip} !py-0.5`} title={PERFIS[u.papel].desc}>{PERFIS[u.papel].rot}</span></td>
                        <td><span className={`chip ${u.ativo ? "chip-ok" : "chip-bad"} !py-0.5`}>{u.ativo ? "Ativo" : "Inativo"}</span></td>
                        <td className="whitespace-nowrap">{u.ultimoAcesso ? quando(u.ultimoAcesso) : <span className="faint">Nunca acessou</span>}</td>
                        <td className="whitespace-nowrap">{quando(u.criadoEm)}</td>
                        <td className="whitespace-nowrap" style={{ textAlign: "right" }}>
                          <button className="link text-xs" disabled={!editavel} onClick={() => setAcao({ t: "form", u })}>Editar</button>
                          <button className="link ml-3 text-xs" style={{ color: "var(--d)" }} disabled={!editavel} onClick={() => setAcao({ t: "excluir", u })}>Excluir</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {acao?.t === "form" && <FormUsuario inicial={acao.u} onFechar={() => setAcao(null)} onSalvo={concluiu} />}
      {acao?.t === "excluir" && <Excluir u={acao.u} onFechar={() => setAcao(null)} onFeito={concluiu} />}
    </section>
  );
}

/* ───────────────────────── novo / editar ───────────────────────── */

function FormUsuario({ inicial, onFechar, onSalvo }: { inicial?: Usuario; onFechar: () => void; onSalvo: (msg: string) => void }) {
  const novo = !inicial;
  const [f, setF] = useState({ nome: inicial?.nome ?? "", usuario: inicial?.usuario ?? "", papel: (inicial?.papel ?? "instrutor") as PapelUsuario, ativo: inicial?.ativo ?? true, senha: "" });
  const [ver, setVer] = useState(false);
  const [erro, setErro] = useState<string>();
  const [salvando, setSalvando] = useState(false);
  const [usuarioEditado, setUsuarioEditado] = useState(!novo);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro(undefined); setSalvando(true);
    try {
      const corpo = { nome: f.nome.trim(), usuario: (f.usuario || f.nome).trim(), papel: f.papel, ativo: f.ativo, ...(f.senha ? { senha: f.senha } : {}) };
      if (novo) await api.criarUsuario(corpo); else await api.editarUsuario(inicial!.id, corpo);
      onSalvo(novo ? `Usuário ${corpo.nome} criado.` : `Usuário ${corpo.nome} atualizado${f.senha ? " e senha redefinida" : ""}.`);
    } catch (err) { setErro((err as Error).message); setSalvando(false); }
  }

  return (
    <Modal titulo={novo ? "Novo usuário" : "Editar usuário"} onFechar={onFechar}>
      <form onSubmit={salvar} className="space-y-4" autoComplete="off">
        <label className="block text-sm font-medium">Nome completo <span style={{ color: "var(--d)" }}>*</span>
          <input value={f.nome} onChange={(e) => setF((x) => ({ ...x, nome: e.target.value, usuario: usuarioEditado ? x.usuario : e.target.value }))} className="inp mt-1.5" required minLength={3} />
        </label>
        <label className="block text-sm font-medium">Usuário de acesso <span style={{ color: "var(--d)" }}>*</span>
          <input value={f.usuario} onChange={(e) => { setUsuarioEditado(true); setF((x) => ({ ...x, usuario: e.target.value })); }} className="inp mt-1.5" required minLength={3} autoComplete="off" />
          <span className="faint mt-1 block text-xs font-normal">É o nome digitado no login. Não diferencia maiúsculas nem acentos.</span>
        </label>

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Perfil</legend>
          <div className="space-y-2">
            {(Object.keys(PERFIS) as PapelUsuario[]).map((p) => (
              <label key={p} className="flex cursor-pointer items-start gap-2.5 rounded-[var(--r)] p-2.5 text-sm"
                style={{ border: `1.5px solid ${f.papel === p ? "var(--p)" : "var(--border)"}`, background: f.papel === p ? "var(--p-tint)" : "var(--surface-2)" }}>
                <input type="radio" name="papel" className="mt-1" checked={f.papel === p} onChange={() => setF((x) => ({ ...x, papel: p }))} />
                <span><strong>{PERFIS[p].rot}</strong><span className="muted block text-xs">{PERFIS[p].desc}</span></span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label className="block text-sm font-medium">{novo ? "Senha" : "Nova senha"} {novo && <span style={{ color: "var(--d)" }}>*</span>}
            <div className="relative mt-1.5">
              <input type={ver ? "text" : "password"} value={f.senha} onChange={(e) => setF((x) => ({ ...x, senha: e.target.value }))} className="inp !pr-24"
                required={novo} minLength={6} autoComplete="new-password" placeholder={novo ? "Mínimo de 6 caracteres" : "Deixe vazio para manter a atual"} />
              <button type="button" className="link absolute right-3 top-1/2 -translate-y-1/2 text-xs" onClick={() => setVer((v) => !v)}>{ver ? "Ocultar" : "Ver senha"}</button>
            </div>
          </label>
          <button type="button" className="link mt-1.5 text-xs" onClick={() => { setF((x) => ({ ...x, senha: gerarSenha() })); setVer(true); }}>Gerar senha aleatória</button>
          {!novo && <p className="faint mt-1 text-xs">Ao trocar a senha, as sessões abertas desse usuário são encerradas.</p>}
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={f.ativo} onChange={(e) => setF((x) => ({ ...x, ativo: e.target.checked }))} />
          <span><strong>Usuário ativo</strong> <span className="muted text-xs">(desativado, não consegue entrar e perde a sessão aberta)</span></span>
        </label>

        {erro && <p className="alert af" role="alert">{erro}</p>}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-g" onClick={onFechar}>Cancelar</button>
          <button className="btn btn-p" disabled={salvando}>{salvando ? <><span className="spinner" /> Salvando…</> : "Salvar"}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ───────────────────────── excluir ───────────────────────── */

function Excluir({ u, onFechar, onFeito }: { u: Usuario; onFechar: () => void; onFeito: (msg: string) => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string>();
  async function excluir() {
    setErro(undefined); setOcupado(true);
    try { await api.excluirUsuario(u.id); onFeito(`Usuário ${u.nome} excluído.`); }
    catch (e) { setErro((e as Error).message); setOcupado(false); }
  }
  return (
    <Modal titulo="Excluir usuário" onFechar={onFechar}>
      <div className="space-y-4">
        <p className="text-sm">Usuário: <strong>{u.nome}</strong> <span className="faint">({PERFIS[u.papel].rot} · {u.usuario})</span></p>
        <div className="rounded-[var(--r)] p-3 text-sm" style={{ border: "1px solid var(--border)", background: "var(--surface-2)" }}>
          <p className="font-semibold">Ele perde o acesso na hora e não dá para desfazer.</p>
          <p className="muted mt-1 text-xs">As avaliações que ele registrou continuam guardadas com o nome dele. Para só bloquear o acesso por um tempo, prefira desativar o usuário.</p>
        </div>
        {erro && <p className="alert af" role="alert">{erro}</p>}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button className="btn btn-g" onClick={onFechar} disabled={ocupado}>Cancelar</button>
          <button className="btn btn-p" style={{ background: "var(--d)", borderColor: "var(--d)" }} onClick={excluir} disabled={ocupado}>
            {ocupado ? <><span className="spinner" /> Excluindo…</> : "Excluir usuário"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
