import { Hono } from "hono";
import {
  CATEGORIAS, REGRAS, corrigirTeorica,
  type FinalizarTentativaReq, type IniciarTentativaReq, type IniciarTentativaRes, type QuestaoPublica,
} from "@ebc/shared";
import type { Repository } from "../repository";

export function provaRoutes(repo: Repository) {
  const app = new Hono();

  /** POST /api/tentativas { colaboradorId, categoria } -> inicia a prova e devolve questões SEM gabarito. */
  app.post("/", async (c) => {
    const { colaboradorId, categoria } = (await c.req.json()) as IniciarTentativaReq;
    if (!(categoria in CATEGORIAS)) return c.json({ erro: "Categoria inválida" }, 400);
    const colaborador = await repo.getColaborador(colaboradorId);
    if (!colaborador) return c.json({ erro: "Colaborador não encontrado" }, 404);

    const tentativaId = crypto.randomUUID();
    const agora = new Date();
    const expiraEm = new Date(agora.getTime() + REGRAS.teorica.duracaoMinutos * 60_000).toISOString();
    await repo.salvarTentativa({
      id: tentativaId, colaboradorId, categoria, iniciadaEm: agora.toISOString(), expiraEm,
    });
    // Cada prova sai com as questões em ordem própria (Fisher-Yates), para dificultar cola entre
    // colaboradores que fazem a prova no mesmo lugar. A correção é por id da questão, então a ordem não afeta a nota.
    const questoes: QuestaoPublica[] = embaralhar(await repo.getQuestoes(categoria)).map(
      ({ correta: _gabarito, ...q }) => q,
    );
    const res: IniciarTentativaRes = {
      tentativaId, colaborador, categoria, questoes, agora: agora.toISOString(), expiraEm,
    };
    return c.json(res, 201);
  });

  /** POST /api/tentativas/:id/finalizar { respostas } -> pontuação e status. */
  app.post("/:id/finalizar", async (c) => {
    const t = await repo.getTentativa(c.req.param("id"));
    if (!t) return c.json({ erro: "Tentativa não encontrada" }, 404);
    if (t.finalizadaEm) return c.json({ erro: "Esta prova já foi finalizada" }, 409);

    const { respostas } = (await c.req.json()) as FinalizarTentativaReq;
    // Só o que foi respondido conta (questão em branco = 0), inclusive quando o tempo esgota.
    const agora = Date.now();
    const tempoEsgotado = !!t.expiraEm && agora >= Date.parse(t.expiraEm);
    const resultado = {
      ...corrigirTeorica(await repo.getQuestoes(t.categoria), respostas ?? {}),
      ...(tempoEsgotado ? { tempoEsgotado: true } : {}),
    };
    await repo.salvarTentativa({
      ...t, respostas: respostas ?? {}, resultado, finalizadaEm: new Date(agora).toISOString(),
    });
    return c.json({ resultado });
  });

  /**
   * POST /api/tentativas/:id/selfie?lat=&lon=&precisao=  (corpo = JPEG já com o carimbo de data e hora).
   * Só vale para prova finalizada, uma única vez e logo depois do fim da prova. A hora oficial é a do servidor.
   */
  app.post("/:id/selfie", async (c) => {
    const t = await repo.getTentativa(c.req.param("id"));
    if (!t) return c.json({ erro: "Tentativa não encontrada" }, 404);
    if (!t.finalizadaEm) return c.json({ erro: "Finalize a prova antes de enviar a selfie." }, 409);
    if (t.selfie) return c.json({ erro: "A selfie desta prova já foi registrada." }, 409);
    const agora = Date.now();
    if (agora - Date.parse(t.finalizadaEm) > JANELA_SELFIE_MS) return c.json({ erro: "O prazo para enviar a selfie desta prova terminou." }, 410);
    if (!(c.req.header("content-type") ?? "").startsWith("image/jpeg")) return c.json({ erro: "Envie a foto em JPEG." }, 415);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return c.json({ erro: "Foto vazia ou maior que 4 MB." }, 413);
    if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return c.json({ erro: "Arquivo não é uma imagem JPEG." }, 400);

    const q = c.req.query();
    const num = (v: string | undefined) => { const n = v === undefined || v === "" ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
    const col = await repo.getColaborador(t.colaboradorId);
    const id = crypto.randomUUID();
    const quando = new Date(agora).toISOString();
    await repo.salvarEvidencia({
      id, url: `/api/evidencias/${id}.jpg`, capturadaEm: quando, recebidaEm: quando,
      latitude: num(q.lat), longitude: num(q.lon), precisao: num(q.precisao), instrutor: `Selfie · ${col?.nome ?? t.colaboradorId}`,
    }, bytes);
    const selfie = { id, url: `/api/evidencias/${id}.jpg`, tiradaEm: quando, latitude: num(q.lat), longitude: num(q.lon) };
    await repo.salvarTentativa({ ...t, selfie });
    return c.json({ selfie }, 201);
  });

  return app;
}

function embaralhar<T>(itens: readonly T[]): T[] {
  const a = [...itens];
  const r = new Uint32Array(a.length);
  crypto.getRandomValues(r);
  for (let i = a.length - 1; i > 0; i--) {
    const j = r[i]! % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const JANELA_SELFIE_MS = 60 * 60_000; // a selfie precisa ser enviada em até 1 hora depois do fim da prova
const MAX_BYTES = 4 * 1024 * 1024;
