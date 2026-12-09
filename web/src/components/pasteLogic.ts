import type { LibrarySong } from "../types";

/** Lê a área de transferência sem nunca lançar: o texto aparado, ou `null` se a leitura falha ou vem vazia. */
export async function pasteFromClipboard(read: () => Promise<string>): Promise<string | null> {
  try {
    const text = (await read()).trim();
    return text || null;
  } catch {
    return null;
  }
}

/** As músicas mais novas da biblioteca (por `added`, decrescente), no máximo `n`. */
export function recentSongs(songs: LibrarySong[], n = 10): LibrarySong[] {
  return [...songs].sort((a, b) => b.added - a.added).slice(0, n);
}
