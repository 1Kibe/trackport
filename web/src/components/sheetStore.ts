/** Só uma folha de baixo aberta por vez: abrir outra fecha a que estava aberta. */
let current: { id: string; close: () => void } | null = null;

export function claimSheet(id: string, close: () => void): void {
  const prev = current;
  current = { id, close };
  if (prev && prev.id !== id) prev.close();
}

export function releaseSheet(id: string): void {
  if (current?.id === id) current = null;
}

export function topSheet(): string | null {
  return current?.id ?? null;
}
