import { motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ANDROID } from "../android";
import { background } from "../background/store";
import { DESKTOP } from "../desktop";
import { clock } from "../format";
import { fadeChrome } from "../motion/chromeFade";
import { reducedMotion } from "../motion/tokens";
import { usePlayer, usePlayerTime } from "../player";
import { Icon } from "./Icon";
import { miniFrames, progressScale } from "./miniLogic";
import { Art } from "./NowPlaying";

// Mini player: uma janelinha que fica por cima das outras, com a capa e o CD da tela Tocando agora.
// - App do Windows: a própria janela encolhe e fica sempre por cima (ponte do pywebview).
// - Chrome e Edge: Document Picture-in-Picture, uma janela flutuante de verdade; o áudio continua
//   tocando na página principal.
// Nos dois, ele entra e sai com fade e escala (miniLogic.ts), animados no próprio elemento.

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

const wait = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));

/**
 * Roda a entrada ou a saída do mini player no elemento dele. A promessa termina no fim da animação,
 * ou pouco depois do tempo dela se a janela do PiP fechar no meio (a animação some junto e não avisa).
 */
function play(el: HTMLElement, dir: "in" | "out"): Promise<void> {
  if (typeof el.animate !== "function") return Promise.resolve();
  const { keyframes, options } = miniFrames(dir, reducedMotion());
  const run = el.animate(keyframes, options).finished.then(
    () => {},
    () => {},
  );
  return Promise.race([run, wait(Number(options.duration) + 100)]);
}

/**
 * Espera a tela Tocando agora terminar de sair: o AnimatePresence dela tira o .np-overlay da página
 * no fim da saída. Sem a tela aberta, termina na hora; e nunca espera mais que `max`.
 */
function nowPlayingGone(max = 1000): Promise<void> {
  return new Promise((resolve) => {
    if (!document.querySelector(".np-overlay")) return resolve();
    const done = () => {
      watch.disconnect();
      window.clearTimeout(timer);
      resolve();
    };
    const watch = new MutationObserver(() => {
      if (!document.querySelector(".np-overlay")) done();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const timer = window.setTimeout(done, max);
  });
}

function MiniView({ onClose, nodeRef }: { onClose: () => void; nodeRef: (el: HTMLDivElement | null) => void }) {
  const p = usePlayer();
  const { time, duration } = usePlayerTime();
  // parar o player zera a música, mas o mini player ainda aparece durante a saída: ele guarda a última
  const [last, setLast] = useState(p.current);
  if (p.current && p.current !== last) setLast(p.current);
  const song = p.current ?? last;
  if (!song) return null;
  return (
    <div className="mini" ref={nodeRef}>
      <div className="mini-stage">
        <Art song={song} playing={p.playing} compact />
      </div>
      <div className="mini-info">
        <strong className="mini-title">{song.title}</strong>
        <span className="small muted mini-artist">{song.artist || "Artista desconhecido"}</span>
      </div>
      <div className="mini-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${progressScale(time, duration)})` }} />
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
  // abrir e fechar esperam animações: um pedido no meio de outro não faz nada
  const phase = useRef<"off" | "opening" | "on" | "closing">("off");
  const view = useRef<HTMLDivElement | null>(null);

  // a ponte do pywebview chega depois do carregamento da página
  useEffect(() => {
    if (!DESKTOP) return;
    const on = () => setReady(!!bridge());
    window.addEventListener("pywebviewready", on);
    on();
    return () => window.removeEventListener("pywebviewready", on);
  }, []);

  const supported = !ANDROID && (ready || (!DESKTOP && !!window.documentPictureInPicture));

  // o mini player entra quando o elemento dele chega à tela, na janela do app ou na do PiP
  const setView = useCallback((el: HTMLDivElement | null) => {
    view.current = el;
    if (el) void play(el, "in");
  }, []);

  const close = useCallback(async () => {
    if (phase.current !== "on") return;
    phase.current = "closing";
    // primeiro a saída do mini player; o resto só no fim dela
    if (view.current) await play(view.current, "out");
    if (desktop) {
      void bridge()?.mini(false);
      // a interface volta esmaecida (ver open) e aparece com a janela de volta ao tamanho de antes
      delete document.documentElement.dataset.mini;
      void fadeChrome(1);
      setDesktop(false);
    }
    pip?.close();
    setPip(null);
    phase.current = "off";
  }, [desktop, pip]);

  const open = useCallback(async () => {
    if (phase.current !== "off") return;
    phase.current = "opening";
    const b = bridge();
    if (b) {
      // O atributo data-mini esconde a interface com display: none, então só entra no fim das saídas.
      // A Tocando agora fecha neste mesmo clique e, ao fechar, traz a interface de volta (fadeChrome);
      // passado o clique, a interface esmaece de novo, junto com a saída da tela. Com as duas saídas
      // no fim, a janela encolhe sem nada à vista e o mini player entra já no tamanho dele.
      await wait(0);
      await Promise.all([fadeChrome(0), nowPlayingGone()]);
      try {
        await b.mini(true);
      } catch {
        /* sem a janela pequena: o mini player aparece no tamanho que estiver */
      }
      document.documentElement.dataset.mini = "on";
      setDesktop(true);
      phase.current = "on";
      return;
    }
    const api = window.documentPictureInPicture;
    let win: Window;
    try {
      if (!api) throw new Error("sem Picture-in-Picture");
      win = await api.requestWindow(SIZE);
    } catch {
      phase.current = "off";
      return;
    }
    copyStyles(win.document);
    win.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "dark";
    // o <html> desta janela não herda as variáveis do da principal: ela recebe as cores do fundo à parte e acompanha as trocas
    const follow = background.bindMini(win.document.documentElement);
    win.document.title = "TrackPort";
    win.document.body.className = "mini-body";
    // fechada pelo próprio botão da janela: não dá para animar, ela já foi
    win.addEventListener("pagehide", () => {
      follow();
      setPip((cur) => (cur === win ? null : cur));
      if (phase.current === "on") phase.current = "off";
    });
    setPip(win);
    phase.current = "on";
  }, []);

  const element = desktop
    ? createPortal(
        <div className="mini-desktop">
          <MiniView onClose={close} nodeRef={setView} />
        </div>,
        document.body,
      )
    : pip
      ? createPortal(<MiniView onClose={close} nodeRef={setView} />, pip.document.body)
      : null;

  return { supported, active: desktop || !!pip, open, close, element };
}
