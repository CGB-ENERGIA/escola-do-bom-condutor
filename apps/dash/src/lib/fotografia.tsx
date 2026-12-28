import { useState } from "react";
import { createPortal } from "react-dom";
import { Camera } from "../components/Icones";
import { Modal } from "../pages/Configuracao";
import { agrupar, chaveMes, media, rotuloMes, type Filtravel, type Filtros, MESES_LONGO } from "./filtros";

/* ── Fotografia: o relatório em slides 16:9 (1920×1080), para baixar como PowerPoint ou imagem ───────── */

const L = 1920, A = 1080;
export type Tema = "escuro" | "claro";
const TEMAS = {
  escuro: { fundo: ["#0c1a15", "#08100d"], brilho: "rgba(52,214,160,.07)", painel: "#101d19", borda: "#1d3029", texto: "#f1f7f4", suave: "#9db3ab", verde: "#34d6a0", vermelho: "#ff6b7a", azul: "#4da3ff", ambar: "#f5b942" },
  claro: { fundo: ["#f7faf9", "#edf4f1"], brilho: "rgba(14,143,104,.07)", painel: "#ffffff", borda: "#d8e5e0", texto: "#10241d", suave: "#546a62", verde: "#0e8f68", vermelho: "#d9364a", azul: "#1f6fd6", ambar: "#b7791f" },
};
/** Paleta do slide que está sendo desenhado (o desenho é síncrono, então uma variável basta). */
let COR = TEMAS.escuro;
const FONTE = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';

type Cor = "verde" | "vermelho" | "azul" | "ambar" | "suave";
type Valor = { rotulo: string; valor: number };
type Dupla = { rotulo: string; a: number; b: number };
export type FotoKpi = { rot: string; val: string; cor: Cor };
export type FotoPainel =
  | { titulo: string; tipo: "barras"; itens: Valor[] }
  | { titulo: string; tipo: "duplas"; itens: Dupla[] }
  | { titulo: string; tipo: "lista"; itens: Valor[]; cor?: Cor; max?: number }
  | { titulo: string; tipo: "rosca"; pct: number; legenda: { rotulo: string; valor: number; cor: Cor }[] }
  /** Antes x depois da Escola: duas barras por linha e a variação. */
  | { titulo: string; tipo: "pares"; itens: { rotulo: string; sub?: string; antes: number; depois: number }[] }
  /** Uma barra dividida em partes, com a contagem e o % de cada uma. */
  | { titulo: string; tipo: "empilhada"; partes: { rotulo: string; valor: number; cor: Cor | "neutro" }[] };
export type FotoDados = {
  titulo: string; destaque: string; filtros: string; kpis: FotoKpi[];
  /** Um item por slide; cada slide tem até 6 gráficos (3 colunas × 2 linhas). */
  paginas: FotoPainel[][];
  /** Colunas da grade de gráficos (padrão 3). */
  colunas?: 2 | 3;
  /** Nome do arquivo sem extensão. */
  arquivo: string;
};

const num = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

function retangulo(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function texto(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, tam: number, cor: string, peso = 600, alinhar: CanvasTextAlign = "left", max?: number) {
  ctx.font = `${peso} ${tam}px ${FONTE}`; ctx.fillStyle = cor; ctx.textAlign = alinhar; ctx.textBaseline = "alphabetic";
  if (max) ctx.fillText(t, x, y, max); else ctx.fillText(t, x, y);
}
/** Corta o texto com reticências para caber na largura. */
function caber(ctx: CanvasRenderingContext2D, t: string, tam: number, peso: number, max: number) {
  ctx.font = `${peso} ${tam}px ${FONTE}`;
  if (ctx.measureText(t).width <= max) return t;
  let s = t;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}
const vazio = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => texto(ctx, "Sem dados", x + w / 2, y + h / 2, 24, COR.suave, 600, "center");

function painel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, titulo: string) {
  ctx.fillStyle = COR.painel; retangulo(ctx, x, y, w, h, 18); ctx.fill();
  ctx.strokeStyle = COR.borda; ctx.lineWidth = 2; retangulo(ctx, x, y, w, h, 18); ctx.stroke();
  texto(ctx, titulo, x + w / 2, y + 38, 24, COR.verde, 800, "center", w - 32);
}

/** Barras verticais (uma série). */
function barras(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, itens: Valor[]) {
  if (!itens.length) return vazio(ctx, x, y, w, h);
  const topo = y + 28, base = y + h - 28, alturaMax = base - topo;
  const max = Math.max(...itens.map((i) => i.valor), 1), slot = w / itens.length, bw = Math.min(74, slot * 0.62);
  itens.forEach((it, i) => {
    const cx = x + slot * i + slot / 2, bh = Math.max(4, (it.valor / max) * alturaMax);
    ctx.fillStyle = COR.verde; retangulo(ctx, cx - bw / 2, base - bh, bw, bh, Math.min(8, bw / 4, bh / 2)); ctx.fill();
    texto(ctx, num(it.valor), cx, base - bh - 8, slot < 60 ? 18 : 22, COR.texto, 800, "center");
    texto(ctx, it.rotulo, cx, base + 24, slot < 90 ? 16 : 20, COR.suave, 600, "center", slot - 3);
  });
}

/** Barras duplas (aptos x inaptos). */
function barrasDuplas(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, itens: Dupla[]) {
  if (!itens.length) return vazio(ctx, x, y, w, h);
  const topo = y + 28, base = y + h - 54, alturaMax = base - topo;
  const max = Math.max(...itens.flatMap((i) => [i.a, i.b]), 1), slot = w / itens.length, bw = Math.min(34, slot * 0.36);
  const tam = itens.length > 6 ? 17 : 21;
  itens.forEach((it, i) => {
    const cx = x + slot * i + slot / 2;
    ([[it.a, COR.verde, -bw / 2 - 2], [it.b, COR.vermelho, bw / 2 + 2]] as const).forEach(([v, cor, dx]) => {
      const bh = v ? Math.max(4, (v / max) * alturaMax) : 3;
      ctx.fillStyle = v ? cor : COR.borda; retangulo(ctx, cx + dx - bw / 2, base - bh, bw, bh, Math.min(6, bw / 4, bh / 2)); ctx.fill();
      texto(ctx, num(v), cx + dx, base - bh - 7, tam, COR.texto, 800, "center");
    });
    texto(ctx, it.rotulo, cx, base + 24, itens.length > 6 ? 16 : 20, COR.suave, 600, "center", slot - 4);
  });
  const ly = y + h - 4, cx = x + w / 2;
  ctx.fillStyle = COR.verde; ctx.beginPath(); ctx.arc(cx - 80, ly - 6, 6, 0, 7); ctx.fill();
  texto(ctx, "Aptos", cx - 68, ly, 18, COR.suave, 600);
  ctx.fillStyle = COR.vermelho; ctx.beginPath(); ctx.arc(cx + 20, ly - 6, 6, 0, 7); ctx.fill();
  texto(ctx, "Inaptos", cx + 32, ly, 18, COR.suave, 600);
}

/** Barras horizontais com nome: mostra o que couber e informa quantos ficaram de fora. */
function lista(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, itens: Valor[], cor: Cor = "verde", maximo?: number) {
  if (!itens.length) return vazio(ctx, x, y, w, h);
  const cabem = Math.floor(h / 28);
  const corta = itens.length > cabem;
  const vis = corta ? itens.slice(0, cabem - 1) : itens;
  const passo = Math.min(40, h / (vis.length + (corta ? 1 : 0)));
  const max = maximo ?? Math.max(...itens.map((i) => i.valor), 1);
  const wNome = Math.min(w * 0.68, 460), wVal = 54, wBarra = w - wNome - wVal - 12;
  vis.forEach((it, i) => {
    const cy = y + passo * i + passo / 2;
    texto(ctx, caber(ctx, it.rotulo, 17, 600, wNome - 10), x, cy + 6, 17, COR.texto, 600);
    ctx.fillStyle = COR.borda; retangulo(ctx, x + wNome, cy - 6, wBarra, 12, 6); ctx.fill();
    ctx.fillStyle = COR[cor]; retangulo(ctx, x + wNome, cy - 6, Math.max(12, (Math.min(it.valor, max) / max) * wBarra), 12, 6); ctx.fill();
    texto(ctx, num(it.valor), x + w, cy + 6, 18, COR.texto, 800, "right");
  });
  if (corta) texto(ctx, `+ ${itens.length - vis.length} que não couberam no slide`, x, y + passo * vis.length + passo / 2 + 6, 16, COR.suave, 600);
}

/** "▼ 89%" (verde, caiu) ou "▲ 20%" (vermelho, subiu). */
function variacaoTxt(antes: number, depois: number): { t: string; cor: string } {
  if (antes <= 0) return { t: depois > 0 ? "novos" : "—", cor: COR.suave };
  const r = ((antes - depois) / antes) * 100;
  if (Math.round(r) === 0) return { t: "= 0%", cor: COR.suave };
  return { t: `${r > 0 ? "▼" : "▲"} ${Math.abs(Math.round(r))}%`, cor: r > 0 ? COR.verde : COR.vermelho };
}

/** Linhas com duas barras horizontais (antes em âmbar, depois em verde) na mesma escala. */
function pares(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, itens: { rotulo: string; sub?: string; antes: number; depois: number }[]) {
  if (!itens.length) return vazio(ctx, x, y, w, h);
  const hLeg = 34, area = h - hLeg;
  const cabem = Math.max(1, Math.floor(area / 52));
  const corta = itens.length > cabem;
  const vis = corta ? itens.slice(0, cabem - 1) : itens;
  const passo = Math.min(150, area / (vis.length + (corta ? 1 : 0)));
  const max = Math.max(...itens.flatMap((i) => [i.antes, i.depois]), 1);
  const wRot = Math.min(w * 0.3, 340), wVar = 110, wBar = w - wRot - wVar - 70, bh = Math.min(30, Math.max(8, passo * 0.2));
  vis.forEach((it, i) => {
    const cy = y + passo * i + passo / 2;
    texto(ctx, caber(ctx, it.rotulo, 22, 700, wRot - 10), x, cy + (it.sub ? 0 : 8), 22, COR.texto, 700);
    if (it.sub) texto(ctx, caber(ctx, it.sub, 16, 500, wRot - 10), x, cy + 22, 16, COR.suave, 500);
    ([[it.antes, COR.ambar, cy - bh - 2], [it.depois, COR.verde, cy + 2]] as const).forEach(([v, cor, by]) => {
      const bw = v ? Math.max(6, (v / max) * wBar) : 0;
      if (bw) { ctx.fillStyle = cor; retangulo(ctx, x + wRot, by, bw, bh, Math.min(5, bh / 2)); ctx.fill(); }
      texto(ctx, num(v), x + wRot + bw + 10, by + bh - 3, 18, COR.texto, 800);
    });
    const v = variacaoTxt(it.antes, it.depois);
    texto(ctx, v.t, x + w, cy + 8, 24, v.cor, 800, "right");
  });
  if (corta) texto(ctx, `+ ${itens.length - vis.length} que não couberam no slide`, x, y + passo * vis.length + passo / 2 + 6, 16, COR.suave, 600);
  const ly = y + h - 4;
  ctx.fillStyle = COR.ambar; ctx.beginPath(); ctx.arc(x + 8, ly - 6, 7, 0, 7); ctx.fill();
  texto(ctx, "Antes da Escola", x + 24, ly, 20, COR.suave, 600);
  ctx.fillStyle = COR.verde; ctx.beginPath(); ctx.arc(x + 238, ly - 6, 7, 0, 7); ctx.fill();
  texto(ctx, "Depois da Escola", x + 254, ly, 20, COR.suave, 600);
}

/** Barra única dividida em partes + legenda com contagem e %. */
function empilhada(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, partes: { rotulo: string; valor: number; cor: Cor | "neutro" }[]) {
  const total = partes.reduce((s, p) => s + p.valor, 0);
  if (!total) return vazio(ctx, x, y, w, h);
  const cor = (c: Cor | "neutro") => (c === "neutro" ? COR.borda : COR[c]);
  const bh = 84, by = y + 18;
  let px = x;
  partes.forEach((p) => {
    if (!p.valor) return;
    const pw = (p.valor / total) * w;
    ctx.fillStyle = cor(p.cor); ctx.fillRect(px, by, pw, bh);
    if (pw > 44) texto(ctx, String(p.valor), px + pw / 2, by + bh / 2 + 9, 26, p.cor === "neutro" ? COR.suave : "#06140f", 800, "center");
    px += pw;
  });
  const passo = Math.min(96, (h - bh - 50) / partes.length);
  partes.forEach((p, i) => {
    const cy = by + bh + 44 + passo * i;
    ctx.fillStyle = cor(p.cor); retangulo(ctx, x, cy - 20, 22, 22, 5); ctx.fill();
    texto(ctx, p.rotulo, x + 38, cy, 26, COR.texto, 600);
    texto(ctx, String(p.valor), x + w - 120, cy, 28, COR.texto, 800, "right");
    texto(ctx, `${num((p.valor / total) * 100)}%`, x + w, cy, 22, COR.suave, 600, "right");
  });
}

function rosca(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, pct: number, legenda: { rotulo: string; valor: number; cor: Cor }[]) {
  const r = Math.min(h / 2 - 18, 100), cx = x + w / 2 - 110, cy = y + h / 2;
  ctx.lineWidth = r * 0.28;
  ctx.strokeStyle = COR.verde; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  if (pct > 0) { ctx.strokeStyle = COR.vermelho; ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * Math.min(100, pct)) / 100); ctx.stroke(); }
  texto(ctx, `${num(pct)}%`, cx, cy + 12, 36, COR.texto, 800, "center");
  legenda.forEach((l, i) => {
    const ly = cy - 14 + i * 44;
    ctx.fillStyle = COR[l.cor]; ctx.beginPath(); ctx.arc(cx + r + 55, ly - 7, 9, 0, 7); ctx.fill();
    texto(ctx, `${l.rotulo}: ${num(l.valor)}`, cx + r + 74, ly, 24, COR.texto, 700);
  });
}

export function desenharSlide(d: FotoDados, pagina: number, tema: Tema = "escuro"): HTMLCanvasElement {
  COR = TEMAS[tema];
  const cv = document.createElement("canvas"); cv.width = L; cv.height = A;
  const ctx = cv.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, L, A); g.addColorStop(0, COR.fundo[0]!); g.addColorStop(1, COR.fundo[1]!);
  ctx.fillStyle = g; ctx.fillRect(0, 0, L, A);
  ctx.fillStyle = COR.brilho; ctx.beginPath(); ctx.arc(L - 120, 40, 380, 0, 7); ctx.fill();

  // cabeçalho
  ctx.font = `800 54px ${FONTE}`;
  const wTit = ctx.measureText(`${d.titulo} `).width;
  texto(ctx, `${d.titulo} `, 48, 76, 54, COR.texto, 800);
  texto(ctx, d.destaque, 48 + wTit, 76, 54, COR.verde, 800);
  texto(ctx, d.filtros, 48, 118, 24, COR.suave, 500, "left", 1250);
  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(", ", " às ");
  texto(ctx, "Escola do Bom Condutor", L - 48, 70, 28, COR.texto, 800, "right");
  texto(ctx, `Posição em ${agora}`, L - 48, 108, 22, COR.suave, 500, "right");

  // indicadores
  const q = Math.min(4, Math.max(1, d.kpis.length)), kw = (L - 96 - (q - 1) * 20) / q, ky = 142, kh = 116;
  d.kpis.slice(0, 4).forEach((k, i) => {
    const x = 48 + i * (kw + 20);
    ctx.fillStyle = COR.painel; retangulo(ctx, x, ky, kw, kh, 18); ctx.fill();
    ctx.strokeStyle = COR.borda; ctx.lineWidth = 2; retangulo(ctx, x, ky, kw, kh, 18); ctx.stroke();
    ctx.fillStyle = COR[k.cor]; retangulo(ctx, x, ky + 14, 7, kh - 28, 3); ctx.fill();
    texto(ctx, k.rot, x + 30, ky + 40, 24, COR.suave, 700, "left", kw - 50);
    texto(ctx, k.val, x + 30, ky + 98, 56, COR.texto, 800, "left", kw - 50);
  });

  // grade de gráficos: 3 colunas; se a última linha ficar incompleta, o último ocupa o espaço que sobra
  const paineis = (d.paginas[pagina] ?? []).slice(0, 6);
  const nc = d.colunas ?? 3;
  const linhas = Math.max(1, Math.ceil(paineis.length / nc));
  const gy = 278, gh = 748, ph = (gh - (linhas - 1) * 20) / linhas, pw = (L - 96 - (nc - 1) * 20) / nc;
  paineis.forEach((p, i) => {
    const col = i % nc, x = 48 + col * (pw + 20), y = gy + Math.floor(i / nc) * (ph + 20);
    const span = i === paineis.length - 1 ? nc - col : 1;
    const w = pw * span + 20 * (span - 1);
    painel(ctx, x, y, w, ph, p.titulo);
    const cx = x + 22, cy = y + 56, cw = w - 44, ch = ph - 72;
    if (p.tipo === "barras") barras(ctx, cx, cy, cw, ch, p.itens);
    else if (p.tipo === "duplas") barrasDuplas(ctx, cx, cy, cw, ch, p.itens);
    else if (p.tipo === "lista") lista(ctx, cx, cy, cw, ch, p.itens, p.cor, p.max);
    else if (p.tipo === "pares") pares(ctx, cx, cy, cw, ch, p.itens);
    else if (p.tipo === "empilhada") empilhada(ctx, cx, cy, cw, ch, p.partes);
    else rosca(ctx, cx, cy, cw, ch, p.pct, p.legenda);
  });

  texto(ctx, "Escola do Bom Condutor · Relatórios", 48, 1060, 20, COR.suave, 500);
  if (d.paginas.length > 1) texto(ctx, `${pagina + 1} de ${d.paginas.length}`, L - 48, 1060, 20, COR.suave, 600, "right");
  return cv;
}

/* ── montagem dos gráficos de cada relatório (linhas já filtradas na tela) ── */

type Campo = "baseK" | "gerenciaK" | "coordK" | "colabNome";
const porMes = <T extends Filtravel>(linhas: T[], fator = 1): Valor[] => agrupar(linhas.filter((l) => l.ano), (l) => chaveMes(l.ano, l.mes))
  .sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([k, v]) => ({ rotulo: rotuloMes(k), valor: v.length * fator }));
const contar = <T extends Filtravel>(linhas: T[], campo: Campo): Valor[] => agrupar(linhas, (l) => l[campo])
  .map(([k, v]) => ({ rotulo: k, valor: v.length })).sort((a, b) => b.valor - a.valor || a.rotulo.localeCompare(b.rotulo));
const duplas = <T extends Filtravel>(linhas: T[], campo: Campo): Dupla[] => agrupar(linhas, (l) => l[campo])
  .map(([k, v]) => ({ rotulo: k, a: v.filter((l) => l.ok).length, b: v.filter((l) => !l.ok).length }))
  .sort((x, y) => y.a + y.b - (x.a + x.b)).slice(0, 10);
const medias = <T extends Filtravel & { pontos: number }>(linhas: T[], campo: Campo): Valor[] => agrupar(linhas, (l) => l[campo])
  .map(([k, v]) => ({ rotulo: k, valor: Math.round(media(v.map((l) => l.pontos)) * 10) / 10 })).sort((a, b) => b.valor - a.valor || a.rotulo.localeCompare(b.rotulo));
const roscaInaptos = <T extends Filtravel>(linhas: T[]): FotoPainel => {
  const inaptos = linhas.filter((l) => !l.ok).length;
  return { titulo: "% de Inaptos", tipo: "rosca", pct: linhas.length ? Math.round((inaptos / linhas.length) * 1000) / 10 : 0,
    legenda: [{ rotulo: "Inaptos", valor: inaptos, cor: "vermelho" }, { rotulo: "Aptos", valor: linhas.length - inaptos, cor: "verde" }] };
};

/** Painel principal: um slide com todos os recortes de participação. */
export function resumirParticipacao<T extends Filtravel>(linhas: T[], horas: number): { paginas: FotoPainel[][] } {
  return { paginas: [[
    { titulo: "Participantes por Mês", tipo: "barras", itens: porMes(linhas) },
    { titulo: "Participantes por Base", tipo: "barras", itens: contar(linhas, "baseK").slice(0, 8) },
    { titulo: "Participantes por Gerência", tipo: "barras", itens: contar(linhas, "gerenciaK").slice(0, 8) },
    { titulo: "Horas por Mês", tipo: "barras", itens: porMes(linhas, horas) },
    { titulo: "Participantes por Coordenador", tipo: "lista", itens: contar(linhas, "coordK") },
    { titulo: "Participação na Escola", tipo: "lista", itens: contar(linhas, "colabNome"), cor: "vermelho" },
  ]] };
}

/** Avaliação teórica: dois slides. */
export function resumirTeorica<T extends Filtravel & { pontos: number }>(linhas: T[], maximo: number): { paginas: FotoPainel[][] } {
  return { paginas: [
    [
      { titulo: "Avaliação por mês", tipo: "barras", itens: porMes(linhas) },
      { titulo: "Aptos vs Inaptos por Base", tipo: "duplas", itens: duplas(linhas, "baseK") },
      { titulo: "Aptos vs Inaptos por Gerência", tipo: "duplas", itens: duplas(linhas, "gerenciaK") },
      { titulo: "Aptos vs Inaptos por Coordenador", tipo: "duplas", itens: duplas(linhas, "coordK") },
      { titulo: "Média por Coordenador", tipo: "lista", itens: medias(linhas, "coordK"), max: maximo },
      roscaInaptos(linhas),
    ],
    [
      { titulo: "Média por Base", tipo: "barras", itens: medias(linhas, "baseK").slice(0, 8) },
      { titulo: "Média por Gerência", tipo: "barras", itens: medias(linhas, "gerenciaK").slice(0, 8) },
      { titulo: "Média de Avaliação por colaborador", tipo: "lista", itens: medias(linhas, "colabNome"), max: maximo },
    ],
  ] };
}

/** Avaliação prática: dois slides. */
export function resumirPratica<T extends Filtravel & { tipo: string }>(linhas: T[]): { paginas: FotoPainel[][] } {
  return { paginas: [
    [
      { titulo: "Avaliação por mês", tipo: "barras", itens: porMes(linhas) },
      { titulo: "Aptos vs Inaptos por Base", tipo: "duplas", itens: duplas(linhas, "baseK") },
      { titulo: "Aptos vs Inaptos por Gerência", tipo: "duplas", itens: duplas(linhas, "gerenciaK") },
      { titulo: "Aptos vs Inaptos por Coordenador", tipo: "duplas", itens: duplas(linhas, "coordK") },
      roscaInaptos(linhas),
    ],
    [
      { titulo: "Colaboradores Aptos", tipo: "lista", itens: contar(linhas.filter((l) => l.ok), "colabNome") },
      { titulo: "Colaboradores Inaptos", tipo: "lista", itens: contar(linhas.filter((l) => !l.ok), "colabNome"), cor: "vermelho" },
      { titulo: "Colaboradores Reteste", tipo: "lista", itens: contar(linhas.filter((l) => l.tipo === "reteste"), "colabNome"), cor: "ambar" },
    ],
  ] };
}

/** Texto com os filtros ativos, para constar na imagem. */
export function descreverFiltros(f: Filtros, nomeColab?: string, situacao?: { sim: string; nao: string }) {
  const p: string[] = [];
  if (f.ano) p.push(`Ano ${f.ano}`);
  if (f.mes) p.push(MESES_LONGO[Number(f.mes) - 1] ?? `Mês ${f.mes}`);
  if (f.gerencia) p.push(`Gerência ${f.gerencia}`);
  if (f.base) p.push(`Base ${f.base}`);
  if (f.coordenador) p.push(`Coordenador ${f.coordenador}`);
  if (f.status) p.push(`Colaborador ${f.status.toLowerCase()}`);
  if (f.colaborador) p.push(nomeColab ?? "Colaborador selecionado");
  if (f.situacao && situacao) p.push(f.situacao === "sim" ? situacao.sim : situacao.nao);
  return p.length ? `Filtros: ${p.join(" · ")}` : "Todos os dados, sem filtros";
}

/** Arquivo .pptx no formato padrão 16:9 (13,333 × 7,5 pol.), uma imagem ocupando cada slide. */
async function baixarPptx(urls: string[], arquivo: string) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  for (const data of urls) pptx.addSlide().addImage({ data, x: 0, y: 0, w: 13.333, h: 7.5 });
  await pptx.writeFile({ fileName: `${arquivo}.pptx` });
}

const CHAVE_TEMA = "ebc.fotografia.tema";

/** Botão "Fotografia": gera os slides, mostra a prévia e permite baixar em PowerPoint ou PNG. */
export function BotaoFotografia({ montar }: { montar: () => FotoDados }) {
  const [foto, setFoto] = useState<{ dados: FotoDados; urls: string[] }>();
  const [tema, setTema] = useState<Tema>(() => (localStorage.getItem(CHAVE_TEMA) === "claro" ? "claro" : "escuro"));
  const [erro, setErro] = useState<string>();
  const [gerando, setGerando] = useState(false);

  const desenhar = (dados: FotoDados, t: Tema) => ({ dados, urls: dados.paginas.map((_, i) => desenharSlide(dados, i, t).toDataURL("image/png")) });

  function gerar() {
    setErro(undefined);
    try { setFoto(desenhar(montar(), tema)); }
    catch (e) { setErro((e as Error).message); }
  }

  function trocarTema(t: Tema) {
    setTema(t); localStorage.setItem(CHAVE_TEMA, t);
    if (foto) setFoto(desenhar(foto.dados, t));
  }

  async function powerpoint() {
    if (!foto) return;
    setErro(undefined); setGerando(true);
    try { await baixarPptx(foto.urls, arquivoTema()); }
    catch (e) { setErro(`Não foi possível gerar o PowerPoint: ${(e as Error).message}`); }
    finally { setGerando(false); }
  }

  const arquivoTema = () => `${foto!.dados.arquivo}-${tema}`;
  const nome = (i: number) => `${arquivoTema()}${foto!.urls.length > 1 ? `-slide-${i + 1}` : ""}.png`;

  return (
    <>
      <button type="button" className="btn btn-g !px-3.5 !py-2 !text-sm" onClick={gerar} title="Gerar slides 16:9 deste relatório">
        <Camera width={16} height={16} /> Fotografia
      </button>
      {erro && !foto && <span className="chip chip-bad">{erro}</span>}
      {/* no body: o cabeçalho é animado e prenderia a janela dentro dele */}
      {foto && createPortal(
        <Modal titulo="Fotografia do relatório (16:9)" largo onFechar={() => setFoto(undefined)}>
          <div className="space-y-4">
            <div className="flex items-center gap-2" role="group" aria-label="Tema da fotografia">
              <span className="muted text-xs">Tema</span>
              {(["claro", "escuro"] as const).map((t) => (
                <button key={t} type="button" className={`btn ${tema === t ? "btn-p" : "btn-g"} !px-3.5 !py-1.5 !text-xs`} aria-pressed={tema === t} onClick={() => trocarTema(t)}>
                  {t === "claro" ? "Claro" : "Escuro"}
                </button>
              ))}
            </div>
            {foto.urls.map((url, i) => (
              <figure key={i} className="space-y-1.5">
                <img src={url} alt={`Slide ${i + 1} do relatório`} className="w-full" style={{ border: "1px solid var(--border)", aspectRatio: "16 / 9" }} />
                <figcaption className="flex items-center justify-between gap-3 text-xs">
                  <span className="muted">Slide {i + 1} de {foto.urls.length}</span>
                  <a className="link" href={url} download={nome(i)}>Baixar esta imagem (PNG)</a>
                </figcaption>
              </figure>
            ))}
            <p className="muted text-xs">Slides no padrão 16:9 do PowerPoint, com os filtros aplicados na tela. Listas longas de nomes mostram os primeiros e informam quantos ficaram de fora.</p>
            {erro && <p className="alert text-xs" role="alert">{erro}</p>}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-g" onClick={() => setFoto(undefined)}>Fechar</button>
              <button type="button" className="btn btn-p" onClick={powerpoint} disabled={gerando}>
                {gerando ? <><span className="spinner" /> Gerando…</> : "Baixar PowerPoint (.pptx)"}
              </button>
            </div>
          </div>
        </Modal>,
        document.body,
      )}
    </>
  );
}
