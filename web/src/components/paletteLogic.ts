// Resultados da busca única (Ctrl+K) numa função pura: músicas, playlists, telas e ações, nesta ordem.
// Quem desenha e age é a janela da busca.
import { plural } from "../format";
import type { LibrarySong } from "../types";
import type { IconName } from "./Icon";
import type { View } from "./Sidebar";

export type PaletteAction = "paste" | "theme" | "folder";
export type PaletteItem =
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
}
export interface PaletteGroup {
  id: "songs" | "playlists" | "screens" | "actions";
  title: string;
  items: PaletteItem[];
}

const MAX_SONGS = 6;
const MAX_PLAYLISTS = 4;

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

/** Cada palavra da busca aparece no texto já dobrado (sem busca, tudo passa). */
const hasAll = (folded: string, words: string[]) => words.every((w) => folded.includes(w));

const matches = (text: string, words: string[]) => hasAll(fold(text), words);

// o texto dobrado de cada música: o NFD não se refaz a cada tecla, e sai junto com a música
const foldedSongs = new WeakMap<LibrarySong, { all: string; title: string }>();

function foldedSong(song: LibrarySong) {
  let folded = foldedSongs.get(song);
  if (!folded) foldedSongs.set(song, (folded = { all: fold(`${song.title} ${song.artist} ${song.album}`), title: fold(song.title) }));
  return folded;
}

/** Posição da música na lista pelo título já dobrado: quanto menor, antes ela aparece. */
function songRank(folded: string, words: string[]): number {
  const query = words.join(" ");
  if (folded.startsWith(query)) return 0;
  if ([...folded.matchAll(/[\p{L}\p{N}]+/gu)].some((word) => folded.startsWith(query, word.index))) return 1;
  return words.every((w) => folded.includes(w)) ? 2 : 3;
}

function songItems(songs: LibrarySong[], words: string[]): PaletteItem[] {
  return (
    songs
      .filter((s) => hasAll(foldedSong(s).all, words))
      .map((song) => ({ song, rank: songRank(foldedSong(song).title, words) }))
      // a ordenação é estável: no empate, fica a ordem da biblioteca
      .sort((a, b) => a.rank - b.rank)
      .slice(0, MAX_SONGS)
      .map(({ song }) => ({ key: `song:${song.id}`, kind: "song", label: song.title, sub: song.artist || "Artista desconhecido", song }))
  );
}

/** Os grupos com o que a busca achou; sem busca, só as telas e as ações. */
export function paletteResults(query: string, data: PaletteData): PaletteGroup[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const searching = words.length > 0;

  const songs = searching ? songItems(data.songs, words) : [];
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

  const groups: PaletteGroup[] = [
    { id: "songs", title: "Músicas", items: songs },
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
