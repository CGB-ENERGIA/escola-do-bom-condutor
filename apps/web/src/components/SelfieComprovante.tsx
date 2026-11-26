import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { Check } from "./Icones";

const FUSO = "America/Sao_Paulo";
const formatar = (d: Date) =>
  d.toLocaleString("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).replace(", ", "  ");

type Captura = { blob: Blob; url: string; hora: Date };

/** Desenha o quadro e queima o carimbo (nome, data e hora da rede) na própria imagem. */
function carimbar(video: HTMLVideoElement, hora: Date, nome: string): Promise<Blob> {
  const escala = Math.min(1, 1280 / video.videoWidth);
  const w = Math.round(video.videoWidth * escala), h = Math.round(video.videoHeight * escala);
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d")!;
  ctx.drawImage(video, 0, 0, w, h);
  const fs = Math.max(14, Math.round(w * 0.03));
  const linhas = [`${formatar(hora)}  ·  hora da rede (GMT-3)`, `Escola do Bom Condutor  ·  ${nome}`];
  const pad = Math.round(fs * 0.7), alt = Math.round(fs * 1.45), faixa = pad * 2 + alt * linhas.length;
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(0, h - faixa, w, faixa);
  ctx.fillStyle = "#34d6a0";
  ctx.fillRect(0, h - faixa, Math.max(4, fs * 0.25), faixa);
  ctx.textBaseline = "middle";
  linhas.forEach((t, i) => {
    ctx.font = `${i === 0 ? "700" : "500"} ${fs}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillStyle = i === 0 ? "#ffffff" : "#e6f2ee";
    ctx.fillText(t, pad + fs * 0.35, h - faixa + pad + alt * i + alt / 2, w - pad * 2);
  });
  return new Promise((ok, erro) => cv.toBlob((b) => (b ? ok(b) : erro(new Error("Falha ao gerar a imagem"))), "image/jpeg", 0.85));
}

/** Selfie de comprovação: só câmera ao vivo (sem galeria nem envio de arquivo), com carimbo de data e hora da rede. */
export default function SelfieComprovante({ tentativaId, nome, onConcluir }: { tentativaId: string; nome: string; onConcluir: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [pronto, setPronto] = useState(false);
  const [semCamera, setSemCamera] = useState<string>();
  const [ocupado, setOcupado] = useState(false);
  const [captura, setCaptura] = useState<Captura>();
  const [erro, setErro] = useState<string>();
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (captura) return;
    if (!navigator.mediaDevices?.getUserMedia) { setSemCamera("Este navegador não permite usar a câmera. Abra o link no navegador do celular (Chrome ou Safari)."); return; }
    let stream: MediaStream | undefined, cancelado = false;
    setPronto(false); setSemCamera(undefined);
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then((s) => {
        if (cancelado) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        const v = videoRef.current;
        if (v) { v.srcObject = s; void v.play().then(() => setPronto(true)); }
      })
      .catch(() => setSemCamera("Não foi possível abrir a câmera. Permita o acesso à câmera no navegador e toque em “Tentar novamente”."));
    return () => { cancelado = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [captura, tentativa]);

  useEffect(() => () => { if (captura) URL.revokeObjectURL(captura.url); }, [captura]);

  async function tirar() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    setErro(undefined); setOcupado(true);
    try {
      const hora = await api.horaDaRede();
      const blob = await carimbar(v, hora, nome);
      setCaptura({ blob, url: URL.createObjectURL(blob), hora });
    } catch (e) { setErro(`Não foi possível tirar a foto: ${(e as Error).message}`); }
    finally { setOcupado(false); }
  }

  async function enviar() {
    if (!captura) return;
    setErro(undefined); setOcupado(true);
    try { await api.enviarSelfie(tentativaId, captura.blob); onConcluir(); }
    catch (e) { setErro((e as Error).message); setOcupado(false); }
  }

  return (
    <div className="glass au d3 space-y-4 p-5 text-left sm:p-6">
      <div>
        <h2 className="text-lg font-extrabold tracking-tight">Selfie de comprovação</h2>
        <p className="muted mt-1 text-sm">Ela comprova que você fez o treinamento. A foto leva o carimbo de data e hora e só pode ser tirada na hora, com a câmera (não é possível escolher da galeria).</p>
      </div>

      <div className="relative grid place-items-center overflow-hidden rounded-[var(--r)]" style={{ background: "#000", minHeight: 220 }}>
        {captura ? (
          <img src={captura.url} alt="Sua selfie com carimbo de data e hora" className="max-h-[60dvh] w-full object-contain" />
        ) : semCamera ? (
          <p className="p-6 text-center text-sm" style={{ color: "#cfe0da" }}>{semCamera}</p>
        ) : (
          <>
            <video ref={videoRef} playsInline muted autoPlay className="max-h-[60dvh] w-full object-contain" style={{ transform: "scaleX(-1)" }} />
            {!pronto && <span className="spinner absolute" style={{ color: "#fff", width: 28, height: 28 }} />}
          </>
        )}
      </div>

      {captura && <p className="muted text-xs">Carimbo: <strong style={{ color: "var(--fg)" }}>{formatar(captura.hora)}</strong> (hora da rede)</p>}
      {erro && <p className="alert text-xs" role="alert">{erro}</p>}

      {captura ? (
        <div className="flex gap-3">
          <button type="button" className="btn btn-g flex-1" disabled={ocupado} onClick={() => setCaptura(undefined)}>Refazer</button>
          <button type="button" className="btn btn-p flex-1" disabled={ocupado} onClick={enviar}>
            {ocupado ? <><span className="spinner" /> Enviando…</> : <><Check width={18} height={18} /> Enviar selfie</>}
          </button>
        </div>
      ) : semCamera ? (
        <button type="button" className="btn btn-p btn-block" onClick={() => setTentativa((n) => n + 1)}>Tentar novamente</button>
      ) : (
        <button type="button" className="btn btn-p btn-block" disabled={!pronto || ocupado} onClick={tirar}>
          {ocupado ? <><span className="spinner" /> Carimbando…</> : "Tirar selfie"}
        </button>
      )}
    </div>
  );
}
