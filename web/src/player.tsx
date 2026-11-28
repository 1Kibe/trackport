// Player rápido da Biblioteca: toca os MP3 do próprio computador (rota /api/library/audio, por id),
// com fila na ordem da lista aberta, teclas de mídia e controles do sistema (Media Session).
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { LibrarySong } from "./types";

const VOLUME_KEY = "trackport:volume";
const RESTART_AFTER = 3; // segundos: "anterior" depois disso volta ao começo da música

export const audioUrl = (id: string) => `/api/library/audio/${id}`;
export const coverUrl = (id: string) => `/api/library/cover/${id}`;

interface PlayerState {
  queue: LibrarySong[];
  index: number;
  current: LibrarySong | null;
  playing: boolean;
  volume: number;
  error: string;
  playList: (songs: LibrarySong[], index: number) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
  close: () => void;
}

interface PlayerTime {
  time: number;
  duration: number;
}

const Player = createContext<PlayerState | null>(null);
// o tempo muda várias vezes por segundo: fica num contexto à parte para não redesenhar a lista
const Time = createContext<PlayerTime>({ time: 0, duration: 0 });

function savedVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.9;
  } catch {
    return 0.9;
  }
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  if (!audio.current && typeof Audio !== "undefined") {
    audio.current = new Audio();
    audio.current.preload = "metadata";
  }
  const [queue, setQueue] = useState<LibrarySong[]>([]);
  const [index, setIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolumeState] = useState(savedVolume);
  const [error, setError] = useState("");
  const [time, setTime] = useState({ time: 0, duration: 0 });
  const current = index >= 0 ? (queue[index] ?? null) : null;

  // troca de música
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    if (!current) {
      a.pause();
      a.removeAttribute("src");
      a.load();
      return;
    }
    a.src = audioUrl(current.id);
    setError("");
    setTime({ time: 0, duration: current.duration || 0 });
    a.play().catch(() => setPlaying(false)); // autoplay bloqueado: fica pausado, o usuário aperta play
  }, [current]);

  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
    try {
      localStorage.setItem(VOLUME_KEY, String(volume));
    } catch {
      /* sem armazenamento: o volume só não fica salvo */
    }
  }, [volume]);

  const next = useCallback(() => {
    setIndex((i) => (i >= 0 && i + 1 < queue.length ? i + 1 : i));
  }, [queue.length]);

  const prev = useCallback(() => {
    const a = audio.current;
    if (a && a.currentTime > RESTART_AFTER) {
      a.currentTime = 0;
      return;
    }
    setIndex((i) => (i > 0 ? i - 1 : i));
  }, []);

  const toggle = useCallback(() => {
    const a = audio.current;
    if (!a || !a.src) return;
    if (a.paused) a.play().catch(() => setPlaying(false));
    else a.pause();
  }, []);

  const seek = useCallback((seconds: number) => {
    const a = audio.current;
    if (a && Number.isFinite(seconds)) a.currentTime = Math.max(0, Math.min(seconds, a.duration || seconds));
  }, []);

  const playList = useCallback((songs: LibrarySong[], i: number) => {
    setQueue(songs);
    setIndex(i);
  }, []);

  const close = useCallback(() => {
    setQueue([]);
    setIndex(-1);
    setPlaying(false);
  }, []);

  // eventos do <audio>
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const onTime = () => setTime({ time: a.currentTime, duration: Number.isFinite(a.duration) ? a.duration : 0 });
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnded = () => {
      setPlaying(false);
      setIndex((i) => (i + 1 < queue.length ? i + 1 : i));
    };
    const onError = () => {
      if (!a.getAttribute("src")) return;
      setPlaying(false);
      setError("Não consegui tocar este arquivo.");
    };
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("durationchange", onTime);
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnded);
    a.addEventListener("error", onError);
    return () => {
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("durationchange", onTime);
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnded);
      a.removeEventListener("error", onError);
    };
  }, [queue.length]);

  // controles do sistema: teclas de mídia, central de mídia do Windows, tela bloqueada do celular
  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!ms) return;
    if (!current) {
      ms.metadata = null;
      return;
    }
    ms.metadata = new MediaMetadata({
      title: current.title,
      artist: current.artist,
      album: current.album,
      artwork: current.has_cover ? [{ src: coverUrl(current.id), sizes: "640x640", type: "image/jpeg" }] : [],
    });
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => audio.current?.play().catch(() => undefined)],
      ["pause", () => audio.current?.pause()],
      ["previoustrack", prev],
      ["nexttrack", next],
      ["seekto", (d) => d.seekTime !== undefined && seek(d.seekTime)],
      ["seekbackward", (d) => seek((audio.current?.currentTime ?? 0) - (d.seekOffset ?? 10))],
      ["seekforward", (d) => seek((audio.current?.currentTime ?? 0) + (d.seekOffset ?? 10))],
    ];
    for (const [action, fn] of handlers) {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        /* ação não suportada neste navegador */
      }
    }
  }, [current, next, prev, seek]);

  useEffect(() => {
    const ms = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!ms) return;
    ms.playbackState = current ? (playing ? "playing" : "paused") : "none";
    if (current && time.duration > 0 && ms.setPositionState) {
      try {
        ms.setPositionState({ duration: time.duration, position: Math.min(time.time, time.duration), playbackRate: 1 });
      } catch {
        /* valores fora do intervalo durante a troca de música */
      }
    }
  }, [current, playing, time]);

  // espaço pausa e continua (fora de campos de texto e botões, que já usam o espaço)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !current || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName))) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, toggle]);

  // a barra do player ocupa o rodapé: o resto da tela abre espaço para ela (styles.css)
  useEffect(() => {
    const root = document.documentElement;
    if (current) root.dataset.player = "on";
    else delete root.dataset.player;
    return () => {
      delete root.dataset.player;
    };
  }, [current]);

  const state = useMemo<PlayerState>(
    () => ({
      queue,
      index,
      current,
      playing,
      volume,
      error,
      playList,
      toggle,
      next,
      prev,
      seek,
      setVolume: (v) => setVolumeState(Math.max(0, Math.min(1, v))),
      close,
    }),
    [queue, index, current, playing, volume, error, playList, toggle, next, prev, seek, close],
  );

  return (
    <Player.Provider value={state}>
      <Time.Provider value={time}>{children}</Time.Provider>
    </Player.Provider>
  );
}

export function usePlayer(): PlayerState {
  const p = useContext(Player);
  if (!p) throw new Error("usePlayer fora do PlayerProvider");
  return p;
}

export function usePlayerTime(): PlayerTime {
  return useContext(Time);
}
