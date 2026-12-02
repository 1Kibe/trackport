/** Os três estados do menu lateral: completo, só ícones e escondido. */
export type SideMode = "full" | "compact" | "hidden";

export const SIDE_MODE_KEY = "trackport.menu";

const MODES: SideMode[] = ["full", "compact", "hidden"];

/** Valor guardado -> estado. Qualquer coisa fora dos três vira "completo". */
export function parseMode(raw: unknown): SideMode {
  return MODES.includes(raw as SideMode) ? (raw as SideMode) : "full";
}

/** O localStorage, ou null se o navegador bloquear o acesso. */
function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readMode(store: Pick<Storage, "getItem"> | null = storage()): SideMode {
  try {
    return parseMode(store?.getItem(SIDE_MODE_KEY));
  } catch {
    return "full";
  }
}

export function writeMode(mode: SideMode, store: Pick<Storage, "setItem"> | null = storage()): void {
  try {
    store?.setItem(SIDE_MODE_KEY, mode);
  } catch {
    /* sem armazenamento: a escolha vale só até recarregar */
  }
}

/** O botão de recolher: completo vira compacto, compacto vira completo. */
export function toggleCompact(mode: SideMode): SideMode {
  return mode === "full" ? "compact" : "full";
}

/** Mostrar de novo: volta ao último estado à vista (completo se não houver). */
export function showAgain(lastVisible: SideMode): SideMode {
  return lastVisible === "hidden" ? "full" : lastVisible;
}

/** Para onde o foco vai depois de uma troca de estado. */
export function focusTarget(from: SideMode, to: SideMode): "show" | "toggle" | null {
  if (to === "hidden") return "show";
  if (from === "hidden") return "toggle";
  return null;
}
