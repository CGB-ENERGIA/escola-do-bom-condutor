import { useState } from "react";
import { Camera } from "../components/Icones";
import { Modal } from "../pages/Configuracao";
import { agrupar, chaveMes, rotuloMes, type Filtravel, type Filtros, MESES_LONGO } from "./filtros";

/* ── Fotografia: resumo do relatório em imagem 16:9 (1920×1080), pronta para colar no PowerPoint ───────── */

const L = 1920, A = 1080;
const COR = { fundo: "#0a1411", painel: "#101d19", borda: "#1d3029", texto: "#f1f7f4", suave: "#9db3ab", verde: "#34d6a0", vermelho: "#ff6b7a", azul: "#4da3ff", ambar: "#f5b942" };
const FONTE = 'system-ui, "Segoe UI", Roboto, Arial, sans-serif';

export type FotoKpi = { rot: string; val: string; cor: "verde" | "vermelho" | "azul" | "ambar" | "suave" };
export type FotoDados = {
  titulo: string; destaque: string; filtros: string; kpis: FotoKpi[];
  mes: { rotulo: string; valor: number }[];
  base: { rotulo: string; a: number; b: number }[];
  gerencia: { rotulo: string; a: number; b: number }[];
  /** Nome do arquivo sem extensão. */
  arquivo: string;
};

const num = (n: number) => n.toLocaleString("pt-BR");

function retangulo(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function texto(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, tam: number, cor: string, peso = 600, alinhar: CanvasTextAlign = "left", max?: number) {
  ctx.font = `${peso} ${tam}px ${FONTE}`; ctx.fillStyle = cor; ctx.textAlign = alinhar; ctx.textBaseline = "alphabetic";
  if (max) ctx.fillText(t, x, y, max); else ctx.fillText(t, x, y);
}

function painel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, titulo: string) {
  ctx.fillStyle = COR.painel; retangulo(ctx, x, y, w, h, 22); ctx.fill();
  ctx.strokeStyle = COR.borda; ctx.lineWidth = 2; retangulo(ctx, x, y, w, h, 22); ctx.stroke();
  texto(ctx, titulo, x + w / 2, y + 54, 30, COR.verde, 800, "center", w - 40);
}

/** Barras simples (uma série). */
function barras(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, itens: { rotulo: string; valor: number }[]) {
  if (!itens.length) { texto(ctx, "Sem dados", x + w / 2, y + h / 2, 28, COR.suave, 600, "center"); return; }
  const topo = y + 40, base = y + h - 46, alturaMax = base - topo;
  const max = Math.max(...itens.map((i) => i.valor), 1), slot = w / itens.length, bw = Math.min(84, slot * 0.62);
  itens.forEach((it, i) => {
    const cx = x + slot * i + slot / 2, bh = Math.max(4, (it.valor / max) * alturaMax);
    ctx.fillStyle = COR.verde; retangulo(ctx, cx - bw / 2, base - bh, bw, bh, Math.min(10, bw / 4)); ctx.fill();
    texto(ctx, num(it.valor), cx, base - bh - 12, 28, COR.texto, 800, "center");
    texto(ctx, it.rotulo, cx, base + 34, slot < 100 ? 20 : 25, COR.suave, 600, "center", slot - 2);
  });
}

/** Barras duplas (aptos x inaptos). */
function barrasDuplas(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, itens: { rotulo: string; a: number; b: number }[]) {
  if (!itens.length) { texto(ctx, "Sem dados", x + w / 2, y + h / 2, 28, COR.suave, 600, "center"); return; }
  const topo = y + 40, base = y + h - 88, alturaMax = base - topo;
  const max = Math.max(...itens.flatMap((i) => [i.a, i.b]), 1), slot = w / itens.length, bw = Math.min(40, slot * 0.36);
  itens.forEach((it, i) => {
    const cx = x + slot * i + slot / 2;
    ([[it.a, COR.verde, -bw / 2 - 2], [it.b, COR.vermelho, bw / 2 + 2]] as const).forEach(([v, cor, dx]) => {
      const bh = v ? Math.max(4, (v / max) * alturaMax) : 3;
      ctx.fillStyle = v ? cor : COR.borda; retangulo(ctx, cx + dx - bw / 2, base - bh, bw, bh, Math.min(8, bw / 4)); ctx.fill();
      texto(ctx, num(v), cx + dx, base - bh - 10, itens.length > 6 ? 22 : 25, COR.texto, 800, "center");
    });
    texto(ctx, it.rotulo, cx, base + 32, itens.length > 6 ? 21 : 24, COR.suave, 600, "center", slot - 4);
  });
  // legenda
  const ly = y + h - 14, cx = x + w / 2;
  ctx.fillStyle = COR.verde; ctx.beginPath(); ctx.arc(cx - 95, ly - 8, 8, 0, 7); ctx.fill();
  texto(ctx, "Aptos", cx - 80, ly, 24, COR.suave, 600);
  ctx.fillStyle = COR.vermelho; ctx.beginPath(); ctx.arc(cx + 30, ly - 8, 8, 0, 7); ctx.fill();
  texto(ctx, "Inaptos", cx + 45, ly, 24, COR.suave, 600);
}

export function desenharFotografia(d: FotoDados): HTMLCanvasElement {
  const cv = document.createElement("canvas"); cv.width = L; cv.height = A;
  const ctx = cv.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, L, A); g.addColorStop(0, "#0c1a15"); g.addColorStop(1, "#08100d");
  ctx.fillStyle = g; ctx.fillRect(0, 0, L, A);
  ctx.fillStyle = "rgba(52,214,160,.07)"; ctx.beginPath(); ctx.arc(L - 120, 40, 380, 0, 7); ctx.fill();

  // cabeçalho
  ctx.font = `800 58px ${FONTE}`;
  const wTit = ctx.measureText(`${d.titulo} `).width;
  texto(ctx, `${d.titulo} `, 60, 90, 58, COR.texto, 800);
  texto(ctx, d.destaque, 60 + wTit, 90, 58, COR.verde, 800);
  texto(ctx, d.filtros, 60, 136, 27, COR.suave, 500, "left", 1250);
  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(", ", " às ");
  texto(ctx, "Escola do Bom Condutor", L - 60, 82, 30, COR.texto, 800, "right");
  texto(ctx, `Posição em ${agora}`, L - 60, 124, 25, COR.suave, 500, "right");

  // indicadores
  const kw = (L - 120 - 3 * 24) / 4, ky = 168, kh = 150;
  d.kpis.slice(0, 4).forEach((k, i) => {
    const x = 60 + i * (kw + 24), cor = COR[k.cor];
    ctx.fillStyle = COR.painel; retangulo(ctx, x, ky, kw, kh, 22); ctx.fill();
    ctx.strokeStyle = COR.borda; ctx.lineWidth = 2; retangulo(ctx, x, ky, kw, kh, 22); ctx.stroke();
    ctx.fillStyle = cor; retangulo(ctx, x, ky + 18, 8, kh - 36, 4); ctx.fill();
    texto(ctx, k.rot, x + 36, ky + 52, 28, COR.suave, 700, "left", kw - 60);
    texto(ctx, k.val, x + 36, ky + 124, 74, COR.texto, 800, "left", kw - 60);
  });

  // gráficos
  const py = 346, ph = 640, pw = (L - 120 - 2 * 24) / 3;
  const paineis: [string, (x: number, y: number, w: number, h: number) => void][] = [
    ["Avaliações por mês", (x, y, w, h) => barras(ctx, x, y, w, h, d.mes)],
    ["Aptos vs Inaptos por Base", (x, y, w, h) => barrasDuplas(ctx, x, y, w, h, d.base)],
    ["Aptos vs Inaptos por Gerência", (x, y, w, h) => barrasDuplas(ctx, x, y, w, h, d.gerencia)],
  ];
  paineis.forEach(([t, desenhar], i) => {
    const x = 60 + i * (pw + 24);
    painel(ctx, x, py, pw, ph, t);
    desenhar(x + 28, py + 84, pw - 56, ph - 100);
  });

  texto(ctx, "Escola do Bom Condutor · Relatórios", 60, 1038, 24, COR.suave, 500);
  texto(ctx, "Gerado pelo painel de Relatórios", L - 60, 1038, 24, COR.suave, 500, "right");
  return cv;
}

/** Resume as linhas já filtradas na tela nos três gráficos da fotografia. */
export function resumirLinhas<T extends Filtravel>(linhas: T[]) {
  const mes = agrupar(linhas.filter((l) => l.ano), (l) => chaveMes(l.ano, l.mes)).sort(([a], [b]) => a.localeCompare(b)).slice(-12)
    .map(([k, v]) => ({ rotulo: rotuloMes(k), valor: v.length }));
  const duplas = (campo: "baseK" | "gerenciaK") => agrupar(linhas, (l) => l[campo])
    .map(([k, v]) => ({ rotulo: k, a: v.filter((l) => l.ok).length, b: v.filter((l) => !l.ok).length }))
    .sort((x, y) => y.a + y.b - (x.a + x.b)).slice(0, 8);
  return { mes, base: duplas("baseK"), gerencia: duplas("gerenciaK") };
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

/** Botão "Fotografia": gera a imagem do resumo, mostra a prévia e permite baixar o PNG. */
export function BotaoFotografia({ montar }: { montar: () => FotoDados }) {
  const [foto, setFoto] = useState<{ url: string; arquivo: string }>();
  const [erro, setErro] = useState<string>();

  function gerar() {
    setErro(undefined);
    try {
      const d = montar();
      setFoto({ url: desenharFotografia(d).toDataURL("image/png"), arquivo: d.arquivo });
    } catch (e) { setErro((e as Error).message); }
  }

  return (
    <>
      <button type="button" className="btn btn-g !px-3.5 !py-2 !text-sm" onClick={gerar} title="Gerar uma imagem 16:9 deste resumo">
        <Camera width={16} height={16} /> Fotografia
      </button>
      {erro && <span className="chip chip-bad">{erro}</span>}
      {foto && (
        <Modal titulo="Fotografia do relatório (16:9)" onFechar={() => setFoto(undefined)}>
          <div className="space-y-4">
            <img src={foto.url} alt="Resumo do relatório em imagem 16:9" className="w-full rounded-[var(--r)]" style={{ border: "1px solid var(--border)", aspectRatio: "16 / 9" }} />
            <p className="muted text-xs">Imagem de 1920 × 1080 pixels, no formato de slide do PowerPoint. Ela reflete os filtros aplicados na tela.</p>
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-g" onClick={() => setFoto(undefined)}>Fechar</button>
              <a className="btn btn-p" href={foto.url} download={`${foto.arquivo}.png`}>Baixar imagem (PNG)</a>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
