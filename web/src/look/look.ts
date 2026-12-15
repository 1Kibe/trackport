// A escolha do player da tela Tocando agora (Ajustes > Personalização): CD (solto ou dentro do CD player),
// vinil ou fita cassete, e o estilo da fita. Fica no navegador, em chaves "trackport-...", e por isso entra
// sozinha nas preferências sincronizadas (prefsSync.ts). Valor estranho ou de um player que este app não
// tem vale como o padrão: CD, Só o CD.
import { useSyncExternalStore } from "react";
import { type PrefStorage, safeStorage } from "../background/storage";

export type PlayerId = "cd" | "vinyl" | "tape";
export type CdForm = "loose" | "player";
export type TapeStyle = "auto" | "crystal" | "smoke" | "neon" | "homemade";
/** O desenho do player: com volume e luz (Detalhado), chapado girando (Simples) ou chapado e parado (Econômico). */
export type Drawing = "detailed" | "simple" | "economy";

export interface Look {
  player: PlayerId;
  cd: CdForm;
  tape: TapeStyle;
  drawing: Drawing;
}

export const DEFAULT_LOOK: Look = { player: "cd", cd: "loose", tape: "auto", drawing: "detailed" };

/** O que já funciona neste app: o cartão Player só mostra isto, e uma escolha fora disto vale o padrão. */
export const AVAILABLE = {
  players: ["cd", "vinyl", "tape"] as readonly PlayerId[],
  cdForms: ["loose", "player"] as readonly CdForm[],
  tapeStyles: ["auto", "crystal", "smoke", "neon", "homemade"] as readonly TapeStyle[],
  drawings: ["detailed", "simple", "economy"] as readonly Drawing[],
};

export const PLAYER_KEY = "trackport-player";
export const CD_KEY = "trackport-player-cd";
export const TAPE_KEY = "trackport-player-tape";
export const DRAWING_KEY = "trackport-player-drawing";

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

const pick = <T extends string>(raw: string | null, allowed: readonly T[], fallback: T): T => (allowed.includes(raw as T) ? (raw as T) : fallback);

export function loadLook(storage: PrefStorage | null, available = AVAILABLE): Look {
  return {
    player: pick(read(storage, PLAYER_KEY), available.players, DEFAULT_LOOK.player),
    cd: pick(read(storage, CD_KEY), available.cdForms, DEFAULT_LOOK.cd),
    tape: pick(read(storage, TAPE_KEY), available.tapeStyles, DEFAULT_LOOK.tape),
    drawing: pick(read(storage, DRAWING_KEY), available.drawings, DEFAULT_LOOK.drawing),
  };
}

export function saveLook(storage: PrefStorage | null, look: Look): void {
  write(storage, PLAYER_KEY, look.player);
  write(storage, CD_KEY, look.cd);
  write(storage, TAPE_KEY, look.tape);
  write(storage, DRAWING_KEY, look.drawing);
}

/** O nível que vale na tela: o Modo economia deixa o player no Econômico, sem mexer na escolha guardada. */
export const drawingOf = (look: Look, economy: boolean): Drawing => (economy ? "economy" : look.drawing);

/** O que desenha a tela: o player, já com a forma do CD ou o estilo da fita (deitada no computador, em pé no celular). */
export type Stage = { kind: "cd" } | { kind: "cd-player" } | { kind: "vinyl" } | { kind: "tape"; style: TapeStyle; standing: boolean };

export function stageOf(look: Look, phone = false): Stage {
  if (look.player === "vinyl") return { kind: "vinyl" };
  if (look.player === "tape") return { kind: "tape", style: look.tape, standing: phone };
  return look.cd === "player" ? { kind: "cd-player" } : { kind: "cd" };
}

/** Uma chave por desenho: trocar de player, de estilo da fita ou de deitada para em pé monta outro. */
export const stageKey = (s: Stage) => (s.kind === "tape" ? `tape-${s.style}${s.standing ? "-standing" : ""}` : s.kind);

export function createLookStore(storage: PrefStorage | null, available = AVAILABLE) {
  let look = loadLook(storage, available);
  const listeners = new Set<() => void>();
  return {
    /** O mesmo objeto até algo mudar (serve ao useSyncExternalStore). */
    get: () => look,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    set(part: Partial<Look>) {
      const next: Look = {
        player: pick(part.player ?? look.player, available.players, look.player),
        cd: pick(part.cd ?? look.cd, available.cdForms, look.cd),
        tape: pick(part.tape ?? look.tape, available.tapeStyles, look.tape),
        drawing: pick(part.drawing ?? look.drawing, available.drawings, look.drawing),
      };
      if (next.player === look.player && next.cd === look.cd && next.tape === look.tape && next.drawing === look.drawing) return;
      look = next;
      saveLook(storage, look);
      listeners.forEach((fn) => fn());
    },
  };
}

export const lookStore = createLookStore(safeStorage());

export const useLook = (): Look => useSyncExternalStore(lookStore.subscribe, lookStore.get, lookStore.get);
