// As contas da tabela de músicas da Biblioteca no desktop (a marcação fica em Library.tsx).
import { plural } from "../format";
import type { LibraryPlaylist, LibrarySong } from "../types";

export type SortKey = "recentes" | "titulo" | "artista";

/** "recentes" é a ordem recebida (o servidor já manda por data); as outras comparam em português. */
export function sortSongs(songs: LibrarySong[], key: SortKey): LibrarySong[] {
  if (key === "recentes") return songs;
  const text = (a: string, b: string) => a.localeCompare(b, "pt-BR");
  return [...songs].sort((a, b) => (key === "artista" ? text(a.artist, b.artist) : 0) || text(a.title, b.title));
}

/** O número do dia no calendário local (a diferença entre dois não se perde com o horário de verão). */
function dayNumber(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
}

/** "hoje", "ontem", "3 dias", "2 semanas"… `added` em segundos (como no servidor), `now` em milissegundos. */
export function addedLabel(added: number, now: number): string {
  // sem data: um traço, nunca "56 anos" (o zero do relógio)
  if (added <= 0) return "—";
  const days = dayNumber(now) - dayNumber(added * 1000);
  if (days <= 0) return "hoje";
  if (days === 1) return "ontem";
  if (days < 7) return `${days} dias`;
  if (days < 30) return plural(Math.floor(days / 7), "semana", "semanas");
  if (days < 365) return plural(Math.floor(days / 30), "mês", "meses");
  return plural(Math.floor(days / 365), "ano", "anos");
}

/**
 * A primeira playlist de cada música, montada uma vez para a lista inteira. Antes cada linha procurava em
 * todas as playlists a cada redesenho da lista (tocar, pausar, volume, favoritar), 200 linhas por vez.
 */
export function firstPlaylists(playlists: readonly LibraryPlaylist[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of playlists) for (const id of p.songs) if (!out.has(id)) out.set(id, p.name);
  return out;
}

/** A primeira playlist que tem a música; sem nenhuma, um traço. */
export function playlistNameOf(id: string, playlists: LibraryPlaylist[]): string {
  return playlists.find((p) => p.songs.includes(id))?.name ?? "—";
}

/** No desktop a área principal é a única rolagem: abrir uma playlist ou trocar de aba volta ao topo dela. */
export function resetViewScroll(from: Element | null): void {
  const view = from?.closest(".view");
  if (view) view.scrollTop = 0;
}
