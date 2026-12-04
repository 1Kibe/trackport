// A prévia do "Ouvir" na janela: um só <audio> para o app inteiro, ligado ao controlador (uma prévia
// por vez). Ouvir pausa o player principal, e ele não volta sozinho. Quem usa: PreviewControl.
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, api } from "../api";
import { usePlayer } from "../player";
import { errorText } from "../review/logic";
import { type PreviewApi, PreviewController, type PreviewSnap, type PreviewState, type Target } from "./controller";

// O evento `preview` chega pelo fluxo SSE do App, que fica fora deste provider: um barramento simples liga os dois.
const listeners = new Set<(snap: PreviewSnap) => void>();
export const emitPreview = (snap: PreviewSnap) => listeners.forEach((fn) => fn(snap));

/** O motivo que o servidor deu (a prévia tem textos próprios), ou o texto geral do erro. */
function reason(e: unknown): Error {
  const err = e instanceof ApiError ? e : null;
  const userMessage = err ? (err.code && err.message && !/^Erro \d+$/.test(err.message) ? err.message : errorText({ status: err.status, code: err.code, message: err.message })) : undefined;
  return Object.assign(new Error("preview"), { code: err?.code ?? "failed", userMessage });
}

const previewApi: PreviewApi = {
  start: (kind, id, video) => api.previewStart(kind, id, video).catch((e) => Promise.reject(reason(e))),
  status: (id) => api.previewStatus(id),
  cancel: (id) => api.previewCancel(id),
};

export interface AudioClock {
  playing: boolean;
  time: number;
  duration: number;
}
const ZERO: AudioClock = { playing: false, time: 0, duration: 0 };

export interface PreviewCtx {
  /** o programa roda neste computador: só aqui a prévia toca na janela */
  local: boolean;
  state: PreviewState;
  clock: AudioClock;
  listen: (target: Target) => void;
  listenCurrent: (songId: string) => void;
  stop: () => void;
  toggle: () => void;
  seek: (seconds: number) => void;
}

/** O estado da prévia para os controles do Ouvir (exportado para os testes de componente). */
export const PreviewContext = createContext<PreviewCtx | null>(null);

export function usePreview(): PreviewCtx {
  const c = useContext(PreviewContext);
  if (!c) throw new Error("usePreview fora do PreviewProvider");
  return c;
}

/** Quando `scope` muda ou a janela fecha, a prévia para (e o áudio é cancelado no servidor). */
export function usePreviewScope(scope: string | null) {
  const { stop } = usePreview();
  useEffect(() => stop, [scope, stop]);
}

export function PreviewProvider({ local, children }: { local: boolean; children: ReactNode }) {
  const player = usePlayer();
  const ctl = useMemo(() => new PreviewController(previewApi), []);
  const subscribe = useCallback((fn: () => void) => ctl.subscribe(fn), [ctl]);
  const state = useSyncExternalStore(subscribe, () => ctl.state);
  const audio = useRef<HTMLAudioElement>(null);
  const [clock, setClock] = useState<AudioClock>(ZERO);
  const playerRef = useRef(player);
  playerRef.current = player;

  useEffect(() => {
    const fn = (snap: PreviewSnap) => ctl.receive(snap);
    listeners.add(fn);
    return () => void listeners.delete(fn);
  }, [ctl]);

  // enquanto prepara, pergunta ao servidor de vez em quando (o evento é o caminho principal) e confere o prazo
  // da tela, mesmo antes de o pedido voltar; nunca depois de pronta
  const waiting = state.phase === "preparing";
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void ctl.poll(), 1500);
    return () => window.clearInterval(timer);
  }, [waiting, ctl]);

  const url = state.phase === "ready" ? state.url : null;
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    if (url) {
      el.src = url;
      if (playerRef.current.playing) playerRef.current.toggle(); // o player principal pausa e não volta sozinho
      void el.play().catch(() => undefined);
    } else {
      el.pause();
      el.removeAttribute("src");
      el.load();
      setClock(ZERO);
    }
  }, [url]);

  useEffect(() => () => ctl.stop(), [ctl]);

  // funções estáveis: quem usa `stop` num efeito não pode ser refeito a cada tique do áudio
  const listen = useCallback((t: Target) => void ctl.play(t), [ctl]);
  const listenCurrent = useCallback((id: string) => ctl.playCurrent(id), [ctl]);
  const stop = useCallback(() => ctl.stop(), [ctl]);
  const toggle = useCallback(() => {
    const el = audio.current;
    if (!el || !el.getAttribute("src")) return;
    if (el.paused) {
      if (playerRef.current.playing) playerRef.current.toggle();
      void el.play().catch(() => undefined);
    } else el.pause();
  }, []);
  const seek = useCallback((s: number) => {
    if (audio.current && Number.isFinite(s)) audio.current.currentTime = Math.max(0, s);
  }, []);
  const value = useMemo<PreviewCtx>(
    () => ({ local, state, clock, listen, listenCurrent, stop, toggle, seek }),
    [local, state, clock, listen, listenCurrent, stop, toggle, seek],
  );

  const seconds = state.phase === "ready" ? state.seconds : 0;
  const sync = (el: HTMLAudioElement) =>
    setClock({ playing: !el.paused && !el.ended, time: el.currentTime || 0, duration: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds });

  return (
    <PreviewContext.Provider value={value}>
      {children}
      <audio
        ref={audio}
        preload="auto"
        onPlay={(e) => sync(e.currentTarget)}
        onPause={(e) => sync(e.currentTarget)}
        onEnded={(e) => sync(e.currentTarget)}
        onTimeUpdate={(e) => sync(e.currentTarget)}
        onDurationChange={(e) => sync(e.currentTarget)}
        onError={(e) => e.currentTarget.getAttribute("src") && ctl.fail("Não consegui tocar esse áudio aqui. Ouça no YouTube Music.")}
      />
    </PreviewContext.Provider>
  );
}
