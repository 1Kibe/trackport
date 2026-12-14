import type { Lyrics, LyricsSource } from "./types";

/** `retry`: a busca falhou por falta de conexão (não fica guardada); tenta de novo quando a internet volta. */
export type LyricsState =
  | { status: "loading" }
  | { status: "none"; message: string; retry?: boolean }
  | { status: "ok"; lyrics: Lyrics };

const cache = new Map<string, LyricsState>(); // letras já buscadas nesta sessão
const listeners = new Map<string, Set<(s: LyricsState) => void>>();

export function getLyrics(id: string): LyricsState | undefined {
  return cache.get(id);
}

/** Guarda a letra da música e avisa todos que a mostram (a tela da letra e a prévia do cartão lateral). */
export function setLyrics(id: string, s: LyricsState): void {
  cache.set(id, s);
  for (const fn of listeners.get(id) ?? []) fn(s);
}

export function subscribeLyrics(id: string, fn: (s: LyricsState) => void): () => void {
  const set = listeners.get(id) ?? new Set();
  set.add(fn);
  listeners.set(id, set);
  return () => {
    set.delete(fn);
    if (set.size === 0) listeners.delete(id);
  };
}

const NAMES: Record<LyricsSource, string> = {
  lrclib: "LRCLIB",
  youtube_music: "YouTube Music",
};

export function sourceLabel(origin: LyricsSource | null): string {
  return origin ? `Letra: ${NAMES[origin]}` : "Letra salva";
}

export function switchLabel(other: LyricsSource): string {
  return other === "lrclib" ? "Buscar na LRCLIB" : "Buscar no YouTube Music";
}

/** Texto da falha ao trocar de fonte: 404 é "essa fonte não tem"; o resto, falta de conexão. */
export function switchError(source: LyricsSource, status: number): string {
  if (status !== 404) return "Sem conexão com o serviço de letras.";
  return source === "lrclib" ? "A LRCLIB não tem esta letra." : "O YouTube Music não tem esta letra.";
}
