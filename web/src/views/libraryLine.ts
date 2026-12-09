import { bytes, plural, totalDuration } from "../format";

/** "8 músicas · 29 min · 4,1 MB": a linha de resumo do cabeçalho e do rodapé da Biblioteca no celular. */
export function libraryLine(songs: { duration: number; size: number }[]): string {
  let seconds = 0;
  let size = 0;
  for (const s of songs) {
    seconds += s.duration || 0;
    size += s.size || 0;
  }
  return [plural(songs.length, "música", "músicas"), totalDuration(seconds), bytes(size)].join(" · ");
}
