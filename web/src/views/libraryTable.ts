// As contas da tabela de músicas da Biblioteca no desktop (a marcação fica em Library.tsx).
import { plural } from "../format";
import type { LibraryPlaylist, LibrarySong } from "../types";

export type SortKey = "recentes" | "titulo" | "artista" | "adicionada" | "duracao";
export interface Sort {
  key: SortKey;
  /** de trás para a frente: Z a A, as mais antigas primeiro, as mais longas primeiro */
  desc: boolean;
}
/** A ordem da própria lista: a da playlist, ou a mais nova primeiro em "Todas" (o servidor já manda assim). */
export const LIST_ORDER: Sort = { key: "recentes", desc: false };

const text = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true });
const COMPARE: Record<Exclude<SortKey, "recentes">, (a: LibrarySong, b: LibrarySong) => number> = {
  titulo: (a, b) => text(a.title, b.title) || text(a.artist, b.artist),
  artista: (a, b) => text(a.artist, b.artist) || text(a.title, b.title),
  // "Adicionada" começa pela mais nova, como a coluna mostra ("hoje", "ontem"…)
  adicionada: (a, b) => b.added - a.added,
  duracao: (a, b) => (a.duration || 0) - (b.duration || 0),
};

/** "recentes" é a ordem recebida; as outras comparam em português (números na ordem deles: "Faixa 2" antes de "Faixa 10"). */
export function sortSongs(songs: LibrarySong[], key: SortKey, desc = false): LibrarySong[] {
  if (key === "recentes") return songs;
  const compare = COMPARE[key];
  const sign = desc ? -1 : 1;
  return [...songs].sort((a, b) => sign * compare(a, b));
}

/** O clique no título de uma coluna: ordena por ela; de novo, ao contrário; mais uma vez, volta à ordem da lista. */
export function nextSort(now: Sort, key: Exclude<SortKey, "recentes">): Sort {
  if (now.key !== key) return { key, desc: false };
  return now.desc ? LIST_ORDER : { key, desc: true };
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
