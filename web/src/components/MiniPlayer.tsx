import { motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ANDROID } from "../android";
import { background } from "../background/store";
import { DESKTOP } from "../desktop";
import { clock } from "../format";
import { usePlayer, usePlayerTime } from "../player";
import { Icon } from "./Icon";
import { Art } from "./NowPlaying";

// Mini player: uma janelinha que fica por cima das outras, com a capa e o CD da tela Tocando agora.
// - App do Windows: a própria janela encolhe e fica sempre por cima (ponte do pywebview).
// - Chrome e Edge: Document Picture-in-Picture, uma janela flutuante de verdade; o áudio continua
//   tocando na página principal.

interface DesktopBridge {
  mini: (on: boolean) => Promise<boolean>;
}
interface PipApi {
  requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
}
declare global {
  interface Window {
    pywebview?: { api?: Partial<DesktopBridge> };
    documentPictureInPicture?: PipApi;
  }
}

const SIZE = { width: 340, height: 500 };

function bridge(): DesktopBridge | null {
  const api = window.pywebview?.api;
  return DESKTOP && api?.mini ? (api as DesktopBridge) : null;
}

/** Copia o CSS da página para a janela do Picture-in-Picture (fontes e estilos). */
function copyStyles(target: Document) {
  for (const sheet of Array.from(document.styleSheets)) {
    const owner = sheet.ownerNode as HTMLElement | null;
    if (owner instanceof HTMLLinkElement) {
      const link = target.createElement("link");
      link.rel = "stylesheet";
      link.href = owner.href; // já é absoluto
      target.head.appendChild(link);
      continue;
    }
    try {
      const style = target.createElement("style");
      style.textContent = Array.from(sheet.cssRules)
        .map((r) => r.cssText)
        .join("\n");
      target.head.appendChild(style);
    } catch {
      /* folha de outro domínio: não há */
    }
  }
}

function MiniView({ onClose }: { onClose: () => void }) {
  const p = usePlayer();
  const { time, duration } = usePlayerTime();
  const song = p.current;
  if (!song) return null;
  const pct = duration ? Math.min(100, (time / duration) * 100) : 0;
  return (
    <div className="mini">
      <div className="mini-stage">
        <Art song={song} playing={p.playing} compact />
      </div>
      <div className="mini-info">
        <strong className="mini-title">{song.title}</strong>
        <span className="small muted mini-artist">{song.artist || "Artista desconhecido"}</span>
      </div>
      <div className="mini-progress" aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="mini-time mono small faint">
        <span>{clock(time)}</span>
        <span>{duration ? clock(duration) : "–"}</span>
      </div>
      <div className="mini-controls">
        <button type="button" className="player-btn" aria-label="Anterior" onClick={p.prev}>
          <Icon name="skipBack" size={16} />
        </button>
        <motion.button type="button" className="player-btn play-btn" aria-label={p.playing ? "Pausar" : "Tocar"} onClick={p.toggle} whileTap={{ scale: 0.92 }}>
          <Icon name={p.playing ? "pause" : "play"} size={18} />
        </motion.button>
        <button type="button" className="player-btn" aria-label="Próxima" onClick={p.next}>
          <Icon name="skipForward" size={16} />
        </button>
        <button type="button" className="player-btn mini-exit" aria-label="Voltar à janela normal" title="Voltar" onClick={onClose}>
          <Icon name="expand" size={15} />
        </button>
      </div>
    </div>
  );
}

/** Abre e fecha o mini player e devolve o elemento que o desenha. */
export function useMiniPlayer() {
  const [desktop, setDesktop] = useState(false);
  const [pip, setPip] = useState<Window | null>(null);
  const [ready, setReady] = useState(() => !!bridge());

  // a ponte do pywebview chega depois do carregamento da página
  useEffect(() => {
    if (!DESKTOP) return;
    const on = () => setReady(!!bridge());
    window.addEventListener("pywebviewready", on);
    on();
    return () => window.removeEventListener("pywebviewready", on);
  }, []);

  const supported = !ANDROID && (ready || (!DESKTOP && !!window.documentPictureInPicture));

  const close = useCallback(() => {
    if (desktop) {
      void bridge()?.mini(false);
      delete document.documentElement.dataset.mini;
      setDesktop(false);
    }
    pip?.close();
    setPip(null);
  }, [desktop, pip]);

  const open = useCallback(async () => {
    const b = bridge();
    if (b) {
      await b.mini(true);
      document.documentElement.dataset.mini = "on";
      setDesktop(true);
      return;
    }
    const api = window.documentPictureInPicture;
    if (!api) return;
    const win = await api.requestWindow(SIZE);
    copyStyles(win.document);
    win.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "dark";
    // o <html> desta janela não herda as variáveis do da principal: ela recebe as cores do fundo à parte e acompanha as trocas
    const follow = background.bindMini(win.document.documentElement);
    win.document.title = "TrackPort";
    win.document.body.className = "mini-body";
    win.addEventListener("pagehide", () => {
      follow();
      setPip(null);
    });
    setPip(win);
  }, []);

  const element = desktop
    ? createPortal(
        <div className="mini-desktop">
          <MiniView onClose={close} />
        </div>,
        document.body,
      )
    : pip
      ? createPortal(<MiniView onClose={close} />, pip.document.body)
      : null;

  return { supported, active: desktop || !!pip, open, close, element };
}
