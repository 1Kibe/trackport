// Player do TrackPort: toca os MP3 do próprio computador (rota /api/library/audio, por id).
// Fila editável (tocar a seguir, adicionar, reordenar, tirar), aleatório, repetir, continuar de onde
// parou, timer para dormir, atalhos de teclado e controles do sistema (Media Session). O som passa
// pelo motor em audio/engine.ts: volume igualado, equalizador e crossfade.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { bridge } from "./android";
import { AudioEngine } from "./audio/engine";
import { normalizeEq, type Eq } from "./audio/eq";
import { keyAction, keyPress, layerOpen, OPEN_PALETTE } from "./shortcuts";
import { BLOCKED_MESSAGE, audioSrc, isBlocked, songIdOfUrl } from "./swapGuard";
import type { LibrarySong } from "./types";

const VOLUME_KEY = "trackport:volume";
const SESSION_KEY = "trackport:session";
const SETTINGS_KEY = "trackport:player-settings";
const RESTART_AFTER = 3; // segundos: "anterior" depois disso volta ao começo da música
const SLEEP_FADE = 8; // segundos de volume baixando antes do timer pausar
const VERSIONS_KEY = "trackport:audio-versions";
const RELEASE_WAIT = 400; // ms: o navegador solta o arquivo um instante depois de tirar o endereço
const HIDDEN_TICK_MS = 5000; // tela escondida: o tempo da música vai para a interface no máximo a cada 5 s

/** Contador local de trocas por música (sobrevive a recarregar a página): entra no endereço do áudio. */
function loadVersions(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(VERSIONS_KEY) ?? "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}
export const coverUrl = (id: string) => `/api/library/cover/${id}`;

export type Repeat = "off" | "all" | "one";
export type Sleep = { kind: "minutes"; endsAt: number; minutes: number } | { kind: "track" } | null;

export const EQ_PRESETS: Record<string, { label: string; eq: Eq }> = {
  plano: { label: "Plano", eq: [0, 0, 0, 0, 0, 0] },
  graves: { label: "Mais graves", eq: [7, 5, 2, 0, 0, 0] },
  vocal: { label: "Vozes", eq: [-2, -1, 2, 4, 3, 1] },
  agudos: { label: "Mais agudos", eq: [0, 0, 0, 1, 4, 6] },
  rock: { label: "Rock", eq: [5, 3, -1, -1, 3, 5] },
  eletronica: { label: "Eletrônica", eq: [6, 4, 0, 1, 3, 5] },
};

export interface PlayerSettings {
  /** segundos de transição entre músicas (0: sem crossfade, só sem pausa) */
  crossfade: number;
  normalize: boolean;
  eqPreset: string; // chave de EQ_PRESETS ou "manual"
  eq: Eq;
  /** a seda do fundo reage à música */
  reactive: boolean;
}

const DEFAULT_SETTINGS: PlayerSettings = { crossfade: 0, normalize: true, eqPreset: "plano", eq: EQ_PRESETS.plano.eq, reactive: true };

interface PlayerState {
  queue: LibrarySong[];
  index: number;
  current: LibrarySong | null;
  playing: boolean;
  error: string;
  shuffle: boolean;
  repeat: Repeat;
  sleep: Sleep;
  settings: PlayerSettings;
  /** de onde a fila veio ("Favoritas", o nome da playlist…), para o cartão lateral */
  context: string;
  /** equalizador, crossfade e volume igualado disponíveis (não no iPhone/iPad) */
  webAudio: boolean;
  /** músicas cujo áudio está sendo trocado: não tocam até a troca terminar */
  blocked: ReadonlySet<string>;
  /** para a música e solta o arquivo antes de pedir a troca (espera o navegador soltar) */
  prepareSwap: (songId: string) => Promise<void>;
  /** a troca terminou: libera a música; com `swapped`, a próxima reprodução usa o arquivo novo */
  finishSwap: (songId: string, swapped: boolean) => void;
  /** toca a lista a partir de `index` (-1: sem música escolhida, o botão Tocar; com o aleatório, começa por qualquer uma) */
  playList: (songs: LibrarySong[], index: number, context?: string) => void;
  /** o botão Aleatório: liga o aleatório e toca a lista embaralhada (desligar volta à ordem da lista) */
  playShuffled: (songs: LibrarySong[], context?: string) => void;
  playNext: (song: LibrarySong) => void;
  addToQueue: (song: LibrarySong) => void;
  removeAt: (index: number) => void;
  /** tira da fila as músicas que foram para a Lixeira (inclusive a atual, que já estava parada) */
  dropSongs: (ids: ReadonlySet<string>) => void;
  move: (from: number, to: number) => void;
  jumpTo: (index: number) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setSleep: (sleep: number | "track" | null) => void;
  setSettings: (patch: Partial<PlayerSettings>) => void;
  analyser: () => AnalyserNode | null;
  close: () => void;
}

interface PlayerTime {
  time: number;
  duration: number;
}

interface Session {
  context?: string;
  queue: LibrarySong[];
  original: LibrarySong[];
  index: number;
  time: number;
  shuffle: boolean;
  repeat: Repeat;
}

const Player = createContext<PlayerState | null>(null);
// o tempo muda várias vezes por segundo: fica num contexto à parte para não redesenhar a lista
const Time = createContext<PlayerTime>({ time: 0, duration: 0 });
// o volume muda a cada passo do slider: à parte pelo mesmo motivo (só o slider e o mudo leem)
const Volume = createContext(0.9);

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* sem armazenamento: só não fica salvo */
  }
}

function savedVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(v) && v >= 0 && v <= 1 && localStorage.getItem(VOLUME_KEY) !== null ? v : 0.9;
  } catch {
    return 0.9;
  }
}

/** Embaralha (Fisher-Yates) sem mexer no original. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Embaralha espalhando cada grupo (o artista) pela lista toda. O sorteio puro junta músicas do mesmo
 * artista com frequência, e a ordem parece repetida. Cada grupo recebe lugares a intervalos iguais,
 * a partir de um ponto sorteado e com um pequeno desvio; o grupo de uma música só cai em qualquer lugar.
 */
export function spreadShuffle<T>(items: readonly T[], groupOf: (item: T) => string, random: () => number = Math.random): T[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = groupOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const placed: { at: number; item: T }[] = [];
  for (const group of groups.values()) {
    const n = group.length;
    const start = random() / n;
    shuffled(group, random).forEach((item, i) => placed.push({ at: start + i / n + ((random() - 0.5) * 0.2) / n, item }));
  }
  return placed.sort((a, b) => a.at - b.at).map((p) => p.item);
}

/** O artista principal, sem caixa: "Fulano, Beltrano" e "Fulano feat. Sicrano" contam como Fulano. */
export function artistKey(song: { artist?: string }): string {
  return (song.artist ?? "").split(/,|&| feat\.? | ft\.? /i)[0].trim().toLocaleLowerCase("pt-BR");
}

/** O aleatório das músicas: os artistas espalhados pela fila. */
export const mixSongs = (songs: readonly LibrarySong[]) => spreadShuffle(songs, artistKey);

/**
 * A fila ao tocar uma lista, só com as músicas dela. `index` é a música escolhida, ou -1 quando
 * não há escolha (o botão Tocar). Com o aleatório, a escolhida vem primeiro e o resto embaralha;
 * sem escolha, a primeira também é sorteada.
 */
export function startQueue<T>(songs: T[], index: number, shuffle: boolean, mix: (items: T[]) => T[] = shuffled): { queue: T[]; index: number } {
  if (!shuffle || songs.length < 2) return { queue: songs, index: Math.max(0, index) };
  if (index < 0) return { queue: mix(songs), index: 0 };
  return { queue: [songs[index], ...mix(songs.filter((_, k) => k !== index))], index: 0 };
}

/** Próximo índice da fila, ou -1 no fim (com "repetir tudo", volta ao começo). */
export function nextIndex(index: number, length: number, repeat: Repeat): number {
  if (index + 1 < length) return index + 1;
  return repeat === "all" && length > 0 ? 0 : -1;
}

/**
 * O que o "anterior" faz: depois de 3 s volta ao começo; senão vai para a de trás na fila; no
 * começo da fila volta para o que tocava antes desta lista (com o aleatório, a música clicada é
 * a primeira da fila embaralhada); sem nada antes, dá a volta com repetir tudo ou recomeça.
 */
export type PrevStep = { kind: "restart" } | { kind: "index"; index: number } | { kind: "history" };

export function prevStep(time: number, index: number, length: number, repeat: Repeat, hasHistory: boolean): PrevStep {
  if (time > RESTART_AFTER) return { kind: "restart" };
  if (index > 0) return { kind: "index", index: index - 1 };
  if (hasHistory) return { kind: "history" };
  if (repeat === "all" && length > 1) return { kind: "index", index: length - 1 };
  return { kind: "restart" };
}

/**
 * A fila sem as músicas de `ids` (foram para a Lixeira). A atual continua no lugar certo; se ela saiu, a
 * seguinte fica no lugar dela, ou nenhuma (-1) se não sobrou música depois. Sem nada para tirar, a mesma fila.
 */
export function withoutSongs<T extends { id: string }>(queue: T[], index: number, ids: ReadonlySet<string>): { queue: T[]; index: number } {
  if (!queue.some((s) => ids.has(s.id))) return { queue, index };
  const kept = queue.filter((s) => !ids.has(s.id));
  if (index < 0) return { queue: kept, index: -1 };
  const before = queue.slice(0, index).filter((s) => !ids.has(s.id)).length;
  const current = queue[index];
  if (current && !ids.has(current.id)) return { queue: kept, index: before };
  return { queue: kept, index: before < kept.length ? before : -1 };
}

/**
 * Onde está esta entrada da fila numa lista: pelo próprio objeto, porque a mesma música pode estar duas
 * vezes (a da playlist e a cópia de "Tocar a seguir"); sem ele, pela primeira com o mesmo id.
 */
export function findEntry<T extends { id: string }>(list: readonly T[], song: T): number {
  const at = list.indexOf(song);
  return at >= 0 ? at : list.findIndex((s) => s.id === song.id);
}

/** A lista sem esta entrada (a mesma de `findEntry`). Se ela não está lá, a mesma lista. */
export function withoutEntry<T extends { id: string }>(list: T[], song: T): T[] {
  const at = findEntry(list, song);
  return at < 0 ? list : [...list.slice(0, at), ...list.slice(at + 1)];
}

/**
 * A ordem original restaurada do aparelho volta a apontar para os mesmos objetos da fila (o JSON cria
 * objetos à parte para cada uma), para `findEntry` achar a entrada certa mesmo com músicas repetidas.
 */
export function relink<T extends { id: string }>(queue: readonly T[], original: T[]): T[] {
  const pool = new Map<string, T[]>();
  for (const s of queue) {
    const same = pool.get(s.id);
    if (same) same.push(s);
    else pool.set(s.id, [s]);
  }
  return original.map((s) => pool.get(s.id)?.shift() ?? s);
}

const HISTORY_MAX = 50;

export function PlayerProvider({ children }: { children: ReactNode }) {
  const session = useRef<Session | null>(load<Session | null>(SESSION_KEY, null));
  const [queue, setQueue] = useState<LibrarySong[]>(() => session.current?.queue ?? []);
  const [original, setOriginal] = useState<LibrarySong[]>(() =>
    relink(session.current?.queue ?? [], session.current?.original ?? session.current?.queue ?? []),
  );
  const [index, setIndex] = useState(() => session.current?.index ?? -1);
  const [shuffle, setShuffle] = useState(() => session.current?.shuffle ?? false);
  const [repeat, setRepeat] = useState<Repeat>(() => session.current?.repeat ?? "off");
  const [context, setContext] = useState(() => session.current?.context ?? "");
  const [playing, setPlaying] = useState(false);
  const [volume, setVolumeState] = useState(savedVolume);
  const [error, setError] = useState("");
  const [time, setTime] = useState({ time: session.current?.time ?? 0, duration: 0 });
  const [sleep, setSleepState] = useState<Sleep>(null);
  const [settings, setSettingsState] = useState<PlayerSettings>(() => {
    const loaded = load(SETTINGS_KEY, DEFAULT_SETTINGS);
    // versões antigas guardavam { bass, mid, treble }
    return { ...loaded, eq: normalizeEq(loaded.eq) };
  });
  const current = index >= 0 ? (queue[index] ?? null) : null;
  const [blocked, setBlocked] = useState<ReadonlySet<string>>(() => new Set());
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const versions = useRef<Record<string, number>>(loadVersions());
  // a música atual foi solta para a troca: o próximo "tocar" recarrega o arquivo novo (não toca sozinho)
  const reload = useRef<{ id: string; time: number } | null>(null);
  const srcOf = useCallback((song: LibrarySong) => audioSrc(song.id, song.size, versions.current[song.id] ?? 0), []);
  const lastVolume = useRef(volume || 0.9);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const autoplay = useRef(false); // a música restaurada ao abrir começa pausada
  const counted = useRef(""); // id da música já contada como tocada
  const sleepTimer = useRef(0);
  // entradas da fila adicionadas à mão (tocar a seguir / adicionar): como no Spotify, saem da fila
  // quando você pula por cima delas; as da playlist ficam como já tocadas
  const manual = useRef(new WeakSet<LibrarySong>());
  // o que já tocou nas listas anteriores, para o "anterior" no começo de uma lista nova
  const history = useRef<LibrarySong[]>([]);

  // estado atual para os eventos do motor (que não podem depender de closures velhas)
  const live = useRef({ queue, index, repeat, sleep });
  live.current = { queue, index, repeat, sleep };

  const lastTick = useRef(0);
  const edgeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const engine = useRef<AudioEngine | null>(null);
  if (!engine.current && typeof Audio !== "undefined") {
    engine.current = new AudioEngine({
      time: (t, d) => {
        // tela escondida (app em segundo plano): o tempo só vai para a tela de vez em quando, sem redesenhar à toa
        const now = performance.now();
        if (document.hidden && now - lastTick.current < HIDDEN_TICK_MS) return;
        lastTick.current = now;
        setTime({ time: t, duration: d });
      },
      playing: setPlaying,
      error: setError,
      ended: () => {
        const { queue: q, index: i, repeat: r, sleep: s } = live.current;
        if (s?.kind === "track") {
          setSleepState(null);
          return;
        }
        const n = nextIndex(i, q.length, r);
        if (r === "one" || n === i) {
          engine.current?.seek(0);
          void engine.current?.play();
        } else if (n >= 0) {
          autoplay.current = true;
          setIndex(n);
        }
      },
      advanced: () => {
        const { queue: q, index: i, repeat: r } = live.current;
        const n = nextIndex(i, q.length, r);
        if (n >= 0) setIndex(n);
      },
      // onde o som começa e termina, para o crossfade (o motor pede perto do fim, uma vez por música);
      // a resposta vale para aquele endereço: se a música já mudou, só fica guardada
      // (um pedido por vez: o servidor mede uma música de cada vez)
      edges: (url) => {
        const id = songIdOfUrl(url);
        if (!id) return;
        edgeQueue.current = edgeQueue.current
          .then(() => api.songEdges(id))
          .then(
            (r) => engine.current?.setEdges(url, r.head === null || r.tail === null ? null : { head: r.head, tail: r.tail }),
            () => undefined, // sem medição: o crossfade conta do fim do arquivo, como antes
          );
      },
    });
  }
  useEffect(() => () => engine.current?.dispose(), []);

  // troca de música
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    if (!current) {
      e.stop();
      return;
    }
    reload.current = null;
    if (isBlocked(blockedRef.current, current.id)) {
      // em troca: não toca e não pula para a próxima sem avisar
      e.stop();
      setPlaying(false);
      setTime({ time: 0, duration: current.duration || 0 });
      setError(BLOCKED_MESSAGE);
      autoplay.current = true;
      session.current = null;
      return;
    }
    setError("");
    const startAt = autoplay.current ? 0 : (session.current?.time ?? 0);
    setTime({ time: startAt, duration: current.duration || 0 });
    e.load(srcOf(current), current.gain ?? null, current.peak ?? null, autoplay.current, startAt);
    autoplay.current = true;
    session.current = null;
  }, [current, srcOf]);

  // a próxima já fica pronta (troca sem pausa ou com crossfade)
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    const n = nextIndex(index, queue.length, repeat);
    const next = n >= 0 && n !== index && repeat !== "one" && sleep?.kind !== "track" ? queue[n] : null;
    const song = next && !isBlocked(blocked, next.id) ? next : null; // a que está em troca não pré-carrega
    e.preload(song ? srcOf(song) : null, song?.gain ?? null, song?.peak ?? null);
  }, [queue, index, repeat, sleep, blocked, srcOf]);

  // preferências de som
  useEffect(() => {
    const e = engine.current;
    if (!e) return;
    e.setCrossfade(settings.crossfade);
    e.setNormalize(settings.normalize);
    e.setEq(settings.eq);
    save(SETTINGS_KEY, settings);
  }, [settings]);

  useEffect(() => {
    engine.current?.setVolume(volume);
    try {
      localStorage.setItem(VOLUME_KEY, String(volume));
    } catch {
      /* sem armazenamento */
    }
  }, [volume]);

  // continuar de onde parou: fila, posição e modos ficam salvos neste aparelho
  useEffect(() => {
    if (!current) {
      save(SESSION_KEY, null);
      return;
    }
    const write = () =>
      save(SESSION_KEY, { context, queue, original, index, time: engine.current?.time ?? 0, shuffle, repeat } satisfies Session);
    write();
    const id = window.setInterval(write, 5000);
    window.addEventListener("pagehide", write);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("pagehide", write);
    };
  }, [context, queue, original, index, shuffle, repeat, current]);

  // a tela voltou: o tempo atual na hora, sem esperar o próximo timeupdate
  useEffect(() => {
    const onVisibility = () => {
      const e = engine.current;
      if (!document.hidden && e) setTime({ time: e.time, duration: e.duration });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // conta como tocada depois de 30 s (ou metade de uma música curta)
  useEffect(() => {
    if (!current || counted.current === current.id) return;
    const need = Math.min(30, (time.duration || current.duration || 60) / 2);
    if (time.time >= need) {
      counted.current = current.id;
      api.played(current.id).catch(() => undefined);
    }
  }, [current, time]);

  const next = useCallback(() => {
    const n = nextIndex(index, queue.length, repeat);
    if (n >= 0 && n !== index) {
      autoplay.current = true;
      setIndex(n);
    }
  }, [index, queue.length, repeat]);

  const prev = useCallback(() => {
    const e = engine.current;
    const { queue: q, index: at, repeat: r } = live.current;
    const past = history.current;
    while (past.length && past[past.length - 1].id === q[at]?.id) past.pop(); // a mesma música não conta
    const step = prevStep(e?.time ?? 0, at, q.length, r, past.length > 0);
    if (step.kind === "restart") {
      e?.seek(0);
      return;
    }
    autoplay.current = true;
    if (step.kind === "index") {
      setIndex(step.index);
      return;
    }
    // entra na frente da fila: a próxima volta a ser a que estava tocando
    const before = { ...past.pop()! };
    setQueue([before, ...q]);
    setOriginal((o) => [before, ...o]);
    setIndex(0);
  }, []);

  /** Toca a atual: avisa se está em troca e, depois de uma troca, recarrega o arquivo novo. */
  const resume = useCallback(async () => {
    const e = engine.current;
    const song = live.current.queue[live.current.index];
    if (!e || !song) return;
    if (isBlocked(blockedRef.current, song.id)) return setError(BLOCKED_MESSAGE);
    const r = reload.current;
    if (r && r.id === song.id) {
      reload.current = null;
      setError("");
      e.load(srcOf(song), song.gain ?? null, song.peak ?? null, true, r.time);
      return;
    }
    await e.play();
  }, [srcOf]);

  const toggle = useCallback(() => {
    const e = engine.current;
    const song = live.current.queue[live.current.index];
    if (!e) return;
    if (song && (isBlocked(blockedRef.current, song.id) || reload.current?.id === song.id)) return void resume();
    e.toggle();
  }, [resume]);
  const seek = useCallback((s: number) => engine.current?.seek(s), []);

  const playList = useCallback(
    (songs: LibrarySong[], i: number, from = "") => {
      autoplay.current = true;
      const { queue: q, index: at } = live.current;
      if (at >= 0) history.current = [...history.current, ...q.slice(0, at + 1)].slice(-HISTORY_MAX);
      setContext(from);
      setOriginal(songs);
      const start = startQueue(songs, i, shuffle, mixSongs);
      setQueue(start.queue);
      setIndex(start.index);
      if (!isBlocked(blockedRef.current, start.queue[start.index]?.id)) void engine.current?.play(); // destrava o áudio no gesto do usuário
    },
    [shuffle],
  );

  const playShuffled = useCallback(
    (songs: LibrarySong[], from = "") => {
      if (!songs.length) return;
      autoplay.current = true;
      const { queue: q, index: at } = live.current;
      if (at >= 0) history.current = [...history.current, ...q.slice(0, at + 1)].slice(-HISTORY_MAX);
      setContext(from);
      setShuffle(true);
      setOriginal(songs);
      let mixed = mixSongs(songs);
      // apertar de novo não recomeça pela música que já está tocando
      const playingId = q[at]?.id;
      if (mixed.length > 1 && mixed[0].id === playingId) mixed = [...mixed.slice(1), mixed[0]];
      setQueue(mixed);
      setIndex(0);
      if (!isBlocked(blockedRef.current, mixed[0]?.id)) void engine.current?.play(); // destrava o áudio no gesto do usuário
    },
    [],
  );

  const playNext = useCallback(
    (picked: LibrarySong) => {
      if (index < 0) return playList([picked], 0);
      const song = { ...picked };
      manual.current.add(song);
      setQueue((q) => [...q.slice(0, index + 1), song, ...q.slice(index + 1)]);
      setOriginal((o) => {
        const at = current ? findEntry(o, current) : -1;
        return [...o.slice(0, at + 1), song, ...o.slice(at + 1)];
      });
    },
    [index, current, playList],
  );

  const addToQueue = useCallback(
    (picked: LibrarySong) => {
      if (index < 0) return playList([picked], 0);
      const song = { ...picked };
      manual.current.add(song);
      setQueue((q) => [...q, song]);
      setOriginal((o) => [...o, song]);
    },
    [index, playList],
  );

  const removeAt = useCallback(
    (i: number) => {
      if (i === index) return; // a que está tocando não sai da fila (use próxima)
      const song = queue[i];
      setQueue((q) => q.filter((_, k) => k !== i));
      if (i < index) setIndex((x) => x - 1);
      // a entrada tirada, e não a primeira com o mesmo id (a mesma música pode estar duas vezes)
      if (song) setOriginal((o) => withoutEntry(o, song));
    },
    [index, queue],
  );

  const dropSongs = useCallback(
    (ids: ReadonlySet<string>) => {
      const out = withoutSongs(queue, index, ids);
      if (out.queue === queue) return;
      setQueue(out.queue);
      setOriginal((o) => o.filter((s) => !ids.has(s.id)));
      setIndex(out.index);
    },
    [index, queue],
  );

  const move = useCallback(
    (from: number, to: number) => {
      if (from === to) return;
      setQueue((q) => {
        const out = q.slice();
        const [item] = out.splice(from, 1);
        out.splice(to, 0, item);
        return out;
      });
      setIndex((i) => {
        if (i === from) return to;
        if (from < i && to >= i) return i - 1;
        if (from > i && to <= i) return i + 1;
        return i;
      });
    },
    [],
  );

  const jumpTo = useCallback(
    (i: number) => {
      // a própria atual ("Tocar agora" na linha dela): pausada, volta a tocar; tocando, segue como está
      if (i === index) {
        if (!playing) void resume();
        return;
      }
      autoplay.current = true;
      const skipped = i > index ? queue.slice(index + 1, i).filter((s) => manual.current.has(s)) : [];
      if (!skipped.length) return setIndex(i);
      const gone = new Set(skipped);
      setQueue(queue.filter((s) => !gone.has(s)));
      setOriginal((o) => o.filter((s) => !gone.has(s)));
      setIndex(i - skipped.length);
    },
    [index, queue, playing, resume],
  );

  const prepareSwap = useCallback(async (songId: string) => {
    blockedRef.current = new Set(blockedRef.current).add(songId);
    setBlocked(blockedRef.current);
    const released = engine.current?.release(songId);
    if (released?.current) {
      reload.current = { id: songId, time: released.time };
      setPlaying(false);
      setError(BLOCKED_MESSAGE);
    }
    await new Promise((resolve) => window.setTimeout(resolve, RELEASE_WAIT));
  }, []);

  const finishSwap = useCallback((songId: string, swapped: boolean) => {
    if (swapped) {
      versions.current = { ...versions.current, [songId]: (versions.current[songId] ?? 0) + 1 };
      save(VERSIONS_KEY, versions.current);
    }
    const next = new Set(blockedRef.current);
    next.delete(songId);
    blockedRef.current = next;
    setBlocked(next);
    // a música atual continua parada: quem decide tocar é a pessoa
    if (live.current.queue[live.current.index]?.id === songId) setError("");
  }, []);

  const setVolume = useCallback((v: number) => {
    const clamped = Math.max(0, Math.min(1, v));
    if (clamped > 0) lastVolume.current = clamped;
    setVolumeState(clamped);
  }, []);

  const toggleMute = useCallback(() => {
    setVolumeState((v) => (v === 0 ? lastVolume.current || 0.9 : 0));
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle((on) => {
      if (!on) {
        // liga: a atual continua, o resto embaralha
        setOriginal(queue);
        if (current) {
          setQueue([current, ...mixSongs(queue.filter((_, k) => k !== index))]);
          setIndex(0);
        }
      } else {
        // desliga: volta a ordem original, na posição da atual
        setQueue(original);
        if (current) setIndex(Math.max(0, findEntry(original, current)));
      }
      return !on;
    });
  }, [queue, original, current, index]);

  const cycleRepeat = useCallback(() => setRepeat((r) => (r === "off" ? "all" : r === "all" ? "one" : "off")), []);

  const setSleep = useCallback((value: number | "track" | null) => {
    window.clearTimeout(sleepTimer.current);
    if (value === null) return setSleepState(null);
    if (value === "track") return setSleepState({ kind: "track" });
    const endsAt = Date.now() + value * 60_000;
    setSleepState({ kind: "minutes", endsAt, minutes: value });
    sleepTimer.current = window.setTimeout(
      () => {
        engine.current?.fadeOut(SLEEP_FADE, () => {
          engine.current?.pause();
          setSleepState(null);
        });
      },
      Math.max(0, value * 60_000 - SLEEP_FADE * 1000),
    );
  }, []);
  useEffect(() => () => window.clearTimeout(sleepTimer.current), []);

  const setSettings = useCallback((patch: Partial<PlayerSettings>) => setSettingsState((s) => ({ ...s, ...patch })), []);

  const close = useCallback(() => {
    engine.current?.stop();
    setQueue([]);
    setOriginal([]);
    setIndex(-1);
    setPlaying(false);
    setSleep(null);
  }, [setSleep]);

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
      ["play", () => void resume()],
      ["pause", () => engine.current?.pause()],
      ["stop", () => engine.current?.pause()],
      ["previoustrack", prev],
      ["nexttrack", next],
      ["seekto", (d) => d.seekTime !== undefined && seek(d.seekTime)],
      ["seekbackward", (d) => seek((engine.current?.time ?? 0) - (d.seekOffset ?? 10))],
      ["seekforward", (d) => seek((engine.current?.time ?? 0) + (d.seekOffset ?? 10))],
    ];
    for (const [action, fn] of handlers) {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        /* ação não suportada neste navegador */
      }
    }
  }, [current, next, prev, seek, resume]);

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

  // notificação de mídia do Android: a casca nativa mostra título, capa e botões
  const lastMedia = useRef(0);
  const timeRef = useRef(time);
  timeRef.current = time;
  const sendMedia = useCallback(() => {
    const b = bridge();
    if (!b) return;
    lastMedia.current = Date.now();
    try {
      b.media(
        JSON.stringify({
          title: current?.title ?? "",
          artist: current?.artist ?? "",
          coverUrl: current?.has_cover ? coverUrl(current.id) : "",
          playing: !!current && playing,
          position: Math.floor(timeRef.current.time),
          duration: Math.floor(timeRef.current.duration || current?.duration || 0),
        }),
      );
    } catch {
      /* ponte indisponível */
    }
  }, [current, playing]);
  useEffect(() => sendMedia(), [sendMedia]);
  useEffect(() => {
    if (playing && Date.now() - lastMedia.current >= 5000) sendMedia();
  }, [time, playing, sendMedia]);

  // botões da notificação (disparados pela casca): play, pause, next, previous, seek:<segundos>
  useEffect(() => {
    const onMedia = (e: Event) => {
      const cmd = String((e as CustomEvent).detail ?? "");
      if (cmd === "play") void engine.current?.play();
      else if (cmd === "pause") engine.current?.pause();
      else if (cmd === "next") next();
      else if (cmd === "previous") prev();
      else if (cmd.startsWith("seek:")) {
        const sec = Number(cmd.slice(5));
        if (Number.isFinite(sec)) seek(sec);
      }
    };
    window.addEventListener("trackport-media", onMedia);
    return () => window.removeEventListener("trackport-media", onMedia);
  }, [next, prev, seek]);

  // atalhos (shortcuts.ts): espaço pausa; ← → trocam de música; Shift+← → 5 s; ↑ ↓ volume; M silencia; Ctrl+K busca
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = keyAction(keyPress(e));
      if (action === "palette") {
        // quem abre a busca cancela o evento; sem ninguém ouvindo (celular), a tecla segue com o navegador
        if (!window.dispatchEvent(new CustomEvent(OPEN_PALETTE, { cancelable: true }))) e.preventDefault();
        return;
      }
      if (!action || action === "close" || !current || layerOpen()) return;
      if (action === "mute") return toggleMute();
      e.preventDefault();
      if (action === "toggle") toggle();
      else if (action === "prev") prev();
      else if (action === "next") next();
      else if (action === "back" || action === "forward") seek((engine.current?.time ?? 0) + (action === "back" ? -5 : 5));
      else setVolume(volumeRef.current + (action === "volumeUp" ? 0.05 : -0.05));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, toggle, prev, next, seek, setVolume, toggleMute]);

  const analyser = useCallback(() => engine.current?.analyser() ?? null, []);

  const state = useMemo<PlayerState>(
    () => ({
      queue,
      index,
      current,
      playing,
      error,
      shuffle,
      repeat,
      sleep,
      settings,
      context,
      webAudio: engine.current?.webAudio ?? false,
      blocked,
      prepareSwap,
      finishSwap,
      playList,
      playShuffled,
      playNext,
      addToQueue,
      removeAt,
      dropSongs,
      move,
      jumpTo,
      toggle,
      next,
      prev,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setSleep,
      setSettings,
      analyser,
      close,
    }),
    [
      queue,
      index,
      current,
      playing,
      error,
      shuffle,
      repeat,
      sleep,
      settings,
      context,
      blocked,
      prepareSwap,
      finishSwap,
      playList,
      playShuffled,
      playNext,
      addToQueue,
      removeAt,
      dropSongs,
      move,
      jumpTo,
      toggle,
      next,
      prev,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setSleep,
      setSettings,
      analyser,
      close,
    ],
  );

  return (
    <Player.Provider value={state}>
      <Volume.Provider value={volume}>
        <Time.Provider value={time}>{children}</Time.Provider>
      </Volume.Provider>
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

/** Volume de 0 a 1. Separado de `usePlayer`: arrastar o slider redesenhava o app inteiro a cada passo. */
export function usePlayerVolume(): number {
  return useContext(Volume);
}
