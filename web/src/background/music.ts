// "Fundo conforme a música": a escolha (desligado, cores da capa ou capa na seda), a intensidade da
// capa e a última música que passou pelo fundo, guardadas no navegador como as outras do fundo.
// A escolha de qual música aparece fica em `pickBackdrop`, sem React, para testar.
import { type PrefStorage, safeStorage } from "./storage";

export type MusicMode = "off" | "palette" | "cover";
export interface MusicPrefs {
  mode: MusicMode;
  /** quanto da capa aparece na seda, de 0 a 1 (só vale em "cover") */
  intensity: number;
}

export const DEFAULT_INTENSITY = 0.8;
/** Sem escolha guardada, o fundo já acompanha a música (capa na seda); sem música tocada, fica a seda padrão. */
export const DEFAULT_MODE: MusicMode = "cover";
const MODES: readonly MusicMode[] = ["off", "palette", "cover"];
const MODE_KEY = "trackport-bg-music-mode";
const INTENSITY_KEY = "trackport-bg-music-intensity";
const LAST_KEY = "trackport-bg-music-last";

function read(storage: PrefStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage: PrefStorage | null, key: string, value: string) {
  try {
    storage?.setItem(key, value);
  } catch {
    /* sem armazenamento: vale só enquanto o app está aberto */
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function loadMusicPrefs(storage: PrefStorage | null): MusicPrefs {
  const mode = read(storage, MODE_KEY);
  const raw = read(storage, INTENSITY_KEY);
  const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
  return {
    mode: MODES.includes(mode as MusicMode) ? (mode as MusicMode) : DEFAULT_MODE,
    intensity: Number.isFinite(n) ? clamp01(n) : DEFAULT_INTENSITY,
  };
}

export function saveMusicPrefs(storage: PrefStorage | null, prefs: MusicPrefs): void {
  write(storage, MODE_KEY, prefs.mode);
  write(storage, INTENSITY_KEY, String(prefs.intensity));
}

export function loadLastSong(storage: PrefStorage | null): string | null {
  return read(storage, LAST_KEY) || null;
}

export function saveLastSong(storage: PrefStorage | null, id: string): void {
  write(storage, LAST_KEY, id);
}

export interface BackdropSong {
  id: string;
  has_cover: boolean;
}

/**
 * A música cuja capa aparece no fundo, ou null para a seda padrão. Com música aberta (tocando ou
 * pausada) vale ela; sem música (player fechado, app recém-aberto) vale a última, se ainda estiver
 * na biblioteca e tiver capa. Enquanto a biblioteca não carregou (`null`), fica o padrão.
 */
export function pickBackdrop(
  mode: MusicMode,
  current: BackdropSong | null,
  lastId: string | null,
  library: ReadonlyMap<string, BackdropSong> | null,
): BackdropSong | null {
  if (mode === "off") return null;
  if (current) return current.has_cover ? current : null;
  if (!lastId || !library) return null;
  const last = library.get(lastId);
  return last?.has_cover ? last : null;
}

export function createMusicStore(storage: PrefStorage | null) {
  let prefs = loadMusicPrefs(storage);
  let last = loadLastSong(storage);
  const listeners = new Set<() => void>();
  const set = (next: MusicPrefs) => {
    if (next.mode === prefs.mode && next.intensity === prefs.intensity) return;
    prefs = next;
    saveMusicPrefs(storage, prefs);
    listeners.forEach((fn) => fn());
  };
  return {
    /** O mesmo objeto até algo mudar (serve ao useSyncExternalStore). */
    get: () => prefs,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    setMode: (mode: MusicMode) => set({ ...prefs, mode }),
    setIntensity: (value: number) => set({ ...prefs, intensity: clamp01(Number.isFinite(value) ? value : DEFAULT_INTENSITY) }),
    last: () => last,
    remember(id: string) {
      if (id === last) return;
      last = id;
      saveLastSong(storage, id);
    },
  };
}

export const musicBackground = createMusicStore(safeStorage());
