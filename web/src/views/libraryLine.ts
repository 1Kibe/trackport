import { bytes, plural, totalDuration } from "../format";

/**
 * "8 músicas · 29 min · 4,1 MB": a linha de resumo da Biblioteca (cabeçalho no celular, rodapé nos dois).
 * Com `playlists`, a contagem delas entra depois das músicas (o cabeçalho do desktop).
 */
export function libraryLine(songs: { duration: number; size: number }[], playlists?: number): string {
  let seconds = 0;
  let size = 0;
  for (const s of songs) {
    seconds += s.duration || 0;
    size += s.size || 0;
  }
  const lists = playlists === undefined ? [] : [plural(playlists, "playlist", "playlists")];
  return [plural(songs.length, "música", "músicas"), ...lists, totalDuration(seconds), bytes(size)].join(" · ");
}
