/** Teclado de uma lista de abas: setas em volta, Home e End. Devolve o índice que recebe o foco. */
export function tabKeyAction(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count;
    case "ArrowLeft":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** A aba guardada, se ainda existir; senão a primeira. */
export function pickTab<T extends string>(raw: unknown, ids: readonly T[]): T {
  return ids.find((id) => id === raw) ?? ids[0];
}

/** Só uma aba tem tabIndex 0 (a escolhida); as outras entram pelas setas. */
export function tabIndexFor(id: string, selected: string): 0 | -1 {
  return id === selected ? 0 : -1;
}

export const SETTINGS_TAB_KEY = "trackport.settings.tab";

export function readStoredTab<T extends string>(ids: readonly T[], get: () => string | null): T {
  try {
    return pickTab(get(), ids);
  } catch {
    return ids[0];
  }
}
