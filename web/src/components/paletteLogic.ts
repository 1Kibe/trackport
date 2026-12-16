// Resultados da busca única (Ctrl+K) numa função pura: músicas, playlists, telas e ações, nesta ordem.
// Quem desenha e age é a janela da busca.
import { plural } from "../format";
import type { LibrarySong } from "../types";
import type { IconName } from "./Icon";
import type { View } from "./Sidebar";

export type PaletteAction = "paste" | "theme" | "folder";
export type PaletteItem =
  | { key: string; kind: "filter"; label: string; sub: string; query: string; icon: IconName }
  | { key: string; kind: "song"; label: string; sub: string; song: LibrarySong }
  | { key: string; kind: "playlist"; label: string; sub: string; name: string; covers: string[] }
  | { key: string; kind: "screen"; label: string; view: View; icon: IconName }
  | { key: string; kind: "action"; label: string; action: PaletteAction; icon: IconName };
export interface PalettePlaylist {
  name: string;
  label: string;
  count: number;
  covers: string[];
}
export interface PaletteData {
  songs: LibrarySong[];
  playlists: PalettePlaylist[];
  /** há como abrir a pasta das músicas daqui */
  folder: boolean;
  /**
   * "Filtrar a lista": as músicas da lista que a Biblioteca mostra, onde ela fica ("Na playlist Grande") e se
   * vem antes de tudo (a Biblioteca está na tela). Só aparece quando a busca acha algo nessa lista.
   */
  filter?: { songs: readonly LibrarySong[]; where: string; first: boolean };
}
export interface PaletteGroup {
  id: "filter" | "songs" | "playlists" | "screens" | "actions";
  title: string;
  items: PaletteItem[];
}

const MAX_SONGS = 40;
const MAX_PLAYLISTS = 8;
/** pedaço no meio da palavra só acha com a busca deste tamanho, e só quando nada começa com ela */
const INSIDE_FROM = 3;

/** `also`: outras palavras que também acham o item */
const SCREENS: { view: View; label: string; icon: IconName; also?: string }[] = [
  { view: "inicio", label: "Início", icon: "home" },
  { view: "downloads", label: "Downloads", icon: "download" },
  { view: "biblioteca", label: "Biblioteca", icon: "music" },
  { view: "config", label: "Ajustes", icon: "settings", also: "configurações" },
];

const ACTIONS: { action: PaletteAction; label: string; icon: IconName; also: string }[] = [
  { action: "paste", label: "Colar um link e baixar", icon: "link", also: "importar url spotify deezer youtube" },
  { action: "theme", label: "Trocar o tema", icon: "moon", also: "claro escuro" },
  { action: "folder", label: "Abrir a pasta das músicas", icon: "folder", also: "arquivos" },
];

/** Sem acento e sem caixa. */
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** As palavras do texto já dobrado ("t.A.T.u." são quatro, "AC/DC" duas). */
const wordsOf = (folded: string) => folded.match(/[\p{L}\p{N}]+/gu) ?? [];

/** Cada palavra da busca começa alguma palavra do texto: "sol" acha "Sol de Inverno", não "Console". */
const startsAll = (words: readonly string[], query: readonly string[]) => query.every((q) => words.some((w) => w.startsWith(q)));

/** Cada palavra da busca aparece em algum ponto do texto (a busca de reserva). */
const hasAll = (folded: string, query: readonly string[]) => query.every((q) => folded.includes(q));

const matches = (text: string, query: string[]) => startsAll(wordsOf(fold(text)), query);

/** A busca em palavras, do mesmo jeito que o texto. */
export const queryWords = (query: string) => wordsOf(fold(query));

interface FoldedSong {
  all: string;
  words: string[];
  title: string;
  titleWords: string[];
  artistWords: string[];
}

// o texto dobrado de cada música: o NFD não se refaz a cada tecla, e sai junto com a música
const foldedSongs = new WeakMap<LibrarySong, FoldedSong>();

function foldedSong(song: LibrarySong): FoldedSong {
  let folded = foldedSongs.get(song);
  if (!folded) {
    const all = fold(`${song.title} ${song.artist} ${song.album}`);
    const title = fold(song.title);
    folded = { all, words: wordsOf(all), title, titleWords: wordsOf(title), artistWords: wordsOf(fold(song.artist)) };
    foldedSongs.set(song, folded);
  }
  return folded;
}

/** Posição da música na lista: quanto menor, antes ela aparece. */
function songRank(f: FoldedSong, query: string[]): number {
  if (f.titleWords.join(" ").startsWith(query.join(" "))) return 0; // o título começa com a busca
  if (startsAll(f.titleWords, query)) return 1; // tudo no título
  if (startsAll(f.artistWords, query)) return 2; // tudo no artista
  return 3;
}

/**
 * As músicas que a busca acha, na ordem de quem mais parece ser a procurada (no empate, a da lista).
 * Cada palavra tem de começar uma palavra do título, do artista ou do álbum; só quando nenhuma música
 * é achada assim, e a busca tem ao menos 3 letras, vale um pedaço no meio da palavra.
 */
export function searchSongs<T extends LibrarySong>(songs: readonly T[], query: string): T[] {
  const words = queryWords(query);
  if (!words.length) return songs.slice();
  const ranked = songs.filter((s) => startsAll(foldedSong(s).words, words)).map((song) => ({ song, rank: songRank(foldedSong(song), words) }));
  if (!ranked.length && words.join("").length >= INSIDE_FROM) {
    for (const song of songs) {
      const f = foldedSong(song);
      if (hasAll(f.all, words)) ranked.push({ song, rank: hasAll(f.title, words) ? 4 : 5 });
    }
  }
  // a ordenação é estável: no empate, fica a ordem da lista
  return ranked.sort((a, b) => a.rank - b.rank).map(({ song }) => song);
}

/** As músicas que a busca acha, na ordem em que já estavam (o filtro da lista da Biblioteca). */
export function filterSongs<T extends LibrarySong>(songs: readonly T[], query: string): T[] {
  if (!queryWords(query).length) return songs.slice();
  const found = new Set(searchSongs(songs, query));
  return songs.filter((s) => found.has(s));
}

function songItems(found: LibrarySong[]): PaletteItem[] {
  return found
    .slice(0, MAX_SONGS)
    .map((song) => ({ key: `song:${song.id}`, kind: "song", label: song.title, sub: song.artist || "Artista desconhecido", song }));
}

/** Os grupos com o que a busca achou; sem busca, só as telas e as ações. */
export function paletteResults(query: string, data: PaletteData): PaletteGroup[] {
  const words = queryWords(query);
  const searching = words.length > 0;

  const found = searching ? searchSongs(data.songs, query) : [];
  const songs = songItems(found);
  const text = query.trim().replace(/\s+/g, " ");
  const hits = searching && data.filter ? filterSongs(data.filter.songs, query).length : 0;
  const filter: PaletteItem[] =
    hits > 0 && data.filter
      ? [{ key: "filter", kind: "filter", label: `Filtrar a lista: “${text}”`, sub: `${data.filter.where} · ${hits === 1 ? "1 música" : `${hits} músicas`}`, query: text, icon: "search" }]
      : [];
  const playlists: PaletteItem[] = searching
    ? data.playlists
        .filter((p) => matches(p.label, words))
        .slice(0, MAX_PLAYLISTS)
        .map((p) => ({ key: `playlist:${p.name}`, kind: "playlist", label: p.label, sub: plural(p.count, "música", "músicas"), name: p.name, covers: p.covers }))
    : [];
  const screens: PaletteItem[] = SCREENS.filter((s) => matches(`${s.label} ${s.also ?? ""}`, words)).map(({ view, label, icon }) => ({
    key: `screen:${view}`,
    kind: "screen",
    label,
    view,
    icon,
  }));
  const actions: PaletteItem[] = ACTIONS.filter((a) => (a.action !== "folder" || data.folder) && matches(`${a.label} ${a.also}`, words)).map(
    ({ action, label, icon }) => ({ key: `action:${action}`, kind: "action", label, action, icon }),
  );

  const songsTitle = found.length > songs.length ? `Músicas · ${songs.length} de ${found.length}` : "Músicas";
  const filterGroup: PaletteGroup = { id: "filter", title: "Filtrar", items: filter };
  const groups: PaletteGroup[] = [
    ...(data.filter?.first ? [filterGroup] : []),
    { id: "songs", title: songsTitle, items: songs },
    ...(data.filter?.first ? [] : [filterGroup]),
    { id: "playlists", title: "Playlists", items: playlists },
    { id: "screens", title: "Telas", items: screens },
    { id: "actions", title: "Ações", items: actions },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** Anda `delta` itens a partir de `index`, dando a volta nas pontas; sem itens, 0. */
export function stepActive(index: number, delta: number, count: number): number {
  return count > 0 ? (((index + delta) % count) + count) % count : 0;
}
