import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { ANDROID } from "../android";
import { apiMessage } from "../components/AudioOptions";
import { DeletePlaylistDialog } from "../components/DeletePlaylistDialog";
import { Icon } from "../components/Icon";
import { subscribeLibraryTab, takeLibraryQuery, takeLibraryTab } from "../components/libraryFilter";
import { filterSongs } from "../components/paletteLogic";
import { glass, usePhone } from "../components/phone";
import { ChipsRow, PageHead, type HeadAction } from "../components/PageHead";
import type { ChipItem, MenuEntry } from "../components/pageHeadLogic";
import { usePlaylistUpdate } from "../components/PlaylistUpdate";
import { PreviousSource } from "../components/PreviousSource";
import { RefreshCard } from "../components/RefreshCard";
import { IgnoredNote } from "../components/IgnoredNote";
import { ReviewNotice } from "../components/ReviewNotice";
import { SHORT_SCREEN, useScrollFade } from "../components/scrollFade";
import { Shelf, type ShelfItem } from "../components/Shelf";
import { menuSpot, useSongMenu } from "../components/SongMenu";
import { releaseDecision, rubberBand } from "../components/gesture";
import { showTopNotice } from "../components/topNotice";
import { useDrag } from "../components/useDrag";
import { reducedMotion } from "../motion/tokens";
import { coverBackground } from "../components/covers";
import { doneText, trashNoticeText } from "../deletePlaylist";
import { bytes, clock, folderSize, plural, songsSize } from "../format";
import { FAVORITES, useLibrary } from "../library";
import { usePlayer } from "../player";
import { useRefresh } from "../refresh/useRefresh";
import { useReview } from "../review/context";
import { canChooseFailed } from "../review/logic";
import { useMedia } from "../useMedia";
import type { DeleteResult, Job, LibraryPlaylist, LibrarySong } from "../types";
import { libraryLine } from "./libraryLine";
import { addedLabel, firstPlaylists, LIST_ORDER, nextSort, resetViewScroll, type Sort, sortSongs, type SortKey } from "./libraryTable";
import { useListWindow } from "./useListWindow";

type Tab = "todas" | "playlists" | "favoritas" | "recentes" | "mais";

const TABS: { id: Tab; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "playlists", label: "Playlists" },
  { id: "favoritas", label: "Favoritas" },
  { id: "recentes", label: "Recentes" },
  { id: "mais", label: "Mais tocadas" },
];

/** A ordenação da tabela do desktop; não é guardada. */
const SORTS: { id: SortKey; label: string }[] = [
  { id: "recentes", label: "Recentes" },
  { id: "titulo", label: "Título" },
  { id: "artista", label: "Artista" },
  { id: "adicionada", label: "Adicionada" },
  { id: "duracao", label: "Duração" },
];

/** A letra que abre o texto, sem acento ("Árvore" é A); número e símbolo viram "#". */
function initial(text: string): string {
  const c = text.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").charAt(0).toLocaleUpperCase("pt-BR");
  return /\p{L}/u.test(c) ? c : "#";
}

const LAST_KEY = "trackport:last-playlist";
type ColumnKey = Exclude<SortKey, "recentes">;

/** O título de uma coluna da tabela: um botão que ordena por ela (de novo, ao contrário; mais uma, volta). */
function ColumnHead({ k, label, sort, onSort, className }: { k: ColumnKey; label: string; sort?: Sort; onSort?: (k: ColumnKey) => void; className?: string }) {
  if (!onSort || !sort) return <span className={className}>{label}</span>;
  const on = sort.key === k;
  const dir = on ? (sort.desc ? "desc" : "asc") : undefined;
  const now = on ? `, ordenado ${sort.desc ? "ao contrário" : "em ordem"}` : "";
  return (
    <span className={className}>
      <button type="button" className="th-sort" data-dir={dir} aria-label={`Ordenar por ${label.toLowerCase()}${now}`} title={`Ordenar por ${label.toLowerCase()}`} onClick={() => onSort(k)}>
        {label}
        <Icon name="chevronDown" size={14} className="th-arrow" />
      </button>
    </span>
  );
}

const fade = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
  transition: { duration: 0.2, ease: [0.16, 1, 0.3, 1] as const },
};

export function SongCover({ song, className = "cover" }: { song: LibrarySong | undefined; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (song?.has_cover && !broken) {
    return <img className={className} src={`/api/library/cover/${song.id}`} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  return <span className={className} style={{ background: coverBackground(song ? song.id : "0000", false) }} aria-hidden="true" />;
}

/** Deslizar a linha para a direita: toca a seguir. */
export const ROW_NEXT = { axis: "x", distance: 100, velocity: 0.5 } as const;
const ROW_LIMIT = 156; // daqui o elástico aperta
const ROW_RETURN_MS = 350;
const MENU_GAP_MS = 700; // `contextmenu` do Android chega ~500 ms depois do segurar: um menu só

export interface RowProps {
  song: LibrarySong;
  n: number;
  /** 0: parada, 1: é a música atual, pausada, 2: tocando */
  state: 0 | 1 | 2;
  favorite: boolean;
  extra?: string;
  onPlay: (n: number) => void;
  onMenu: (song: LibrarySong, x: number, y: number) => void;
  /** celular: deslizar para a direita toca a seguir */
  onNext?: (song: LibrarySong) => void;
  /** desktop: as colunas da tabela (playlist e quando entrou) e o coração da linha */
  playlist?: string;
  addedText?: string;
  onFavorite?: (song: LibrarySong) => void;
}

export const SongRow = memo(function SongRow({ song, n, state, favorite, extra, onPlay, onMenu, onNext, playlist, addedText, onFavorite }: RowProps) {
  const phone = usePhone();
  const row = useRef<HTMLLIElement>(null);
  const action = useRef<HTMLSpanElement>(null);
  const back = useRef<number | null>(null);
  const base = useRef(0);
  const lastMenu = useRef(0);
  const swipe = phone && !!onNext;
  // segurar (480 ms) e `contextmenu` (Android, ~500 ms) abrem o mesmo menu: o segundo, dentro de 700 ms, não conta
  const openMenu = (x: number, y: number) => {
    const now = Date.now();
    if (now - lastMenu.current < MENU_GAP_MS) return;
    lastMenu.current = now;
    onMenu(song, x, y);
  };
  useEffect(
    () => () => {
      if (back.current !== null) clearTimeout(back.current);
    },
    [],
  );
  useDrag(row, {
    enabled: swipe,
    axes: "x",
    edge: true,
    ignore: ".track-more, button",
    hold: (x, y) => openMenu(x, y),
    onStart: () => {
      // pegou a linha no meio da volta: parte de onde ela está, sem pular
      base.current = 0;
      if (back.current !== null) {
        clearTimeout(back.current);
        back.current = null;
        const el = row.current;
        if (el) base.current = Math.max(0, new DOMMatrix(getComputedStyle(el).transform).m41);
      }
    },
    onMove: (dx, _dy, axis) => {
      const el = row.current;
      if (!el || axis !== "x") return;
      const r = rubberBand(Math.max(0, base.current + dx), ROW_LIMIT);
      if (!("pulling" in el.dataset)) el.dataset.pulling = "";
      el.style.transform = `translateX(${r}px)`;
      // o fundo fica parado na tela enquanto a linha anda (contra-transform). O recorte da parte descoberta é a
      // janela `.track-action`, que anda junto com a linha: só transform por movimento, tudo no compositor.
      const a = action.current;
      if (a) a.style.transform = `translateX(${-r}px)`;
    },
    onEnd: (r) => {
      const el = row.current;
      if (releaseDecision(r, ROW_NEXT) === "commit" && onNext) {
        // a fila nova re-renderiza o player inteiro: como transição, o React não trava o quadro em que a linha volta
        startTransition(() => onNext(song));
        showTopNotice(`A seguir: ${song.title}`);
      }
      if (!el) return;
      el.style.transform = ""; // a volta é a transição do CSS (350 ms; 150 ms com menos movimento)
      // o fundo acompanha na mesma transição e fica parado na tela enquanto a linha passa por cima
      if (action.current) action.current.style.transform = "translateX(0)";
      back.current = window.setTimeout(() => {
        back.current = null;
        delete el.dataset.pulling;
        if (action.current) action.current.style.transform = "";
      }, reducedMotion() ? 150 : ROW_RETURN_MS);
    },
  });
  // a atual: capa escurecida com as barras (paradas quando pausa); as outras: play por cima ao passar o mouse
  const cover = (
    <span className={`track-cover${state ? " is-current" : ""}${state === 1 ? " is-paused" : ""}`}>
      <SongCover song={song} />
      {state ? (
        <span className="eq" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      ) : (
        <span className="cover-play" aria-hidden="true">
          <Icon name="play" size={16} />
        </span>
      )}
    </span>
  );
  // no desktop o coração é um botão da linha; sem ele (celular), a favorita ganha o coraçãozinho no título
  const heart = !phone && onFavorite;
  const main = (
    <span className="track-main">
      <span className="track-title">
        {favorite && !heart && <Icon name="heartFill" size={12} className="track-fav" />}
        {song.title}
      </span>
      <span className="track-artist muted">{song.artist || "Artista desconhecido"}</span>
    </span>
  );
  const duration = song.duration ? clock(song.duration) : "";
  return (
    <li
      ref={row}
      data-swipe={swipe ? "" : undefined}
      className={`track playable ${state ? "is-current" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`Tocar ${song.title}${song.artist ? `, de ${song.artist}` : ""}`}
      aria-current={state ? "true" : undefined}
      onClick={() => onPlay(n - 1)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        // tecla num botão da linha (coração, ⋮) é do botão: sem isto, Enter nele tocaria a música
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPlay(n - 1);
        } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          onMenu(song, r.right - 240, r.bottom);
        }
      }}
    >
      {swipe && (
        <span className="track-action" aria-hidden="true">
          <span className="track-action-face" ref={action}>
            <Icon name="queue" size={20} /> Tocar a seguir
          </span>
        </span>
      )}
      {phone ? (
        <>
          {cover}
          {main}
          <span className="track-album muted">{song.album}</span>
          <span className="track-dur num faint">{duration}</span>
          <span className="track-status small faint num">{extra ?? bytes(song.size)}</span>
        </>
      ) : (
        // desktop: a tabela (título, playlist, quando entrou, duração e ⋮); álbum e tamanho ficam em Detalhes
        <>
          <span className="track-tit">
            {cover}
            {main}
            {onFavorite && (
              <button
                type="button"
                // `is-fav` e não `is-on`: o ponto de "ligado" dos botões do player não é da tabela
                className={`player-btn track-heart${favorite ? " is-fav" : ""}`}
                aria-label={favorite ? "Tirar das favoritas" : "Adicionar às favoritas"}
                aria-pressed={favorite}
                onClick={(e) => {
                  e.stopPropagation();
                  onFavorite(song);
                }}
              >
                <Icon name={favorite ? "heartFill" : "heart"} size={19} />
              </button>
            )}
          </span>
          <span className="track-playlist" title={playlist}>
            {playlist ?? "—"}
          </span>
          <span className="track-added num">{addedText ?? "—"}</span>
          <span className="track-dur num">{duration}</span>
        </>
      )}
      <button
        type="button"
        className="player-btn track-more"
        aria-label={`Opções de ${song.title}`}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          onMenu(song, r.right - 230, r.bottom + 4);
        }}
      >
        <Icon name="moreV" size={20} />
      </button>
    </li>
  );
});

export function SongList({
  songs,
  extra,
  context,
  openName,
  sort,
  onSort,
  label,
}: {
  songs: LibrarySong[];
  extra?: (s: LibrarySong) => string;
  context: string;
  /** a playlist aberta: é ela que aparece na coluna, mesmo que a música esteja em outra antes */
  openName?: string;
  /** a ordem da tabela: com `onSort`, os títulos das colunas ordenam */
  sort?: Sort;
  onSort?: (k: ColumnKey) => void;
  /** o que o balão da barra lateral mostra para cada música (a letra, a data…) */
  label?: (s: LibrarySong, i: number) => string | null;
}) {
  const phone = usePhone();
  const player = usePlayer();
  const lib = useLibrary();
  const menu = useSongMenu(openName);
  // `playNext` muda a cada música; a linha (memo) recebe um callback estável
  const playNextRef = useRef(player.playNext);
  playNextRef.current = player.playNext;
  const onNext = useCallback((s: LibrarySong) => playNextRef.current(s), []);
  const favoriteRef = useRef(lib.toggleFavorite);
  favoriteRef.current = lib.toggleFavorite;
  const onFavorite = useCallback((s: LibrarySong) => void favoriteRef.current(s.id), []);
  // celular deitado: o card fica parado e só esta área rola, com as bordas esmaecendo
  const scroll = useRef<HTMLDivElement>(null);
  useScrollFade(scroll, "y", undefined, useMedia(SHORT_SCREEN));
  // `playList` muda com o aleatório: pela ref, ligar o aleatório não redesenha as 200 linhas
  const playListRef = useRef(player.playList);
  playListRef.current = player.playList;
  const playAt = useCallback((i: number) => playListRef.current(songs, i, context), [songs, context]);
  // lista longa: só as linhas perto da área visível existem (o resto é um espaço da altura delas)
  const listRef = useRef<HTMLOListElement>(null);
  const labelOf = useCallback((i: number) => (songs[i] && label ? label(songs[i], i) : null), [songs, label]);
  const win = useListWindow(songs.length, listRef, labelOf);
  // sem álbum nas tags (playlists do Spotify sem login não trazem), a coluna some
  const hasAlbum = useMemo(() => songs.some((s) => s.album), [songs]);
  const now = Date.now();
  const playlists = lib.data?.playlists;
  const playlistOf = useMemo(() => firstPlaylists(playlists ?? []), [playlists]);
  return (
    <div className={phone ? `song-list ${hasAlbum ? "" : "no-album"}` : `song-list${extra ? " has-count" : ""}`}>
      <div className="track track-head small faint" aria-hidden={phone || !onSort ? "true" : undefined}>
        {phone ? (
          <>
            <span />
            <span>Título</span>
            <span className="track-album">Álbum</span>
            <span className="track-dur">Tempo</span>
            <span className="track-status">{extra ? "Vezes" : "Tamanho"}</span>
            <span />
          </>
        ) : (
          <>
            <ColumnHead k="titulo" label="Título" sort={sort} onSort={onSort} />
            <span className="track-playlist">Playlist</span>
            {extra ? <span className="track-added">Vezes</span> : <ColumnHead k="adicionada" label="Adicionada" sort={sort} onSort={onSort} className="track-added" />}
            <ColumnHead k="duracao" label="Duração" sort={sort} onSort={onSort} className="track-dur" />
            <span />
          </>
        )}
      </div>
      <div className="track-scroll" ref={scroll}>
      <ol ref={listRef} className="track-list" aria-label="Músicas">
        {win.start > 0 && <li role="presentation" className="track-gap" style={{ height: win.start * win.pitch }} />}
        {songs.slice(win.start, win.end).map((s, k) => {
          const i = win.start + k;
          return (
          <SongRow
            key={`${s.id}-${i}`}
            song={s}
            n={i + 1}
            state={player.current?.id === s.id ? (player.playing ? 2 : 1) : 0}
            favorite={lib.favorites.has(s.id)}
            extra={extra?.(s)}
            onPlay={playAt}
            onMenu={menu.openAt}
            onNext={onNext}
            playlist={phone ? undefined : (openName ?? playlistOf.get(s.id) ?? "—")}
            addedText={phone ? undefined : extra ? extra(s) : addedLabel(s.added, now)}
            onFavorite={phone ? undefined : onFavorite}
          />
          );
        })}
        {win.end < songs.length && <li role="presentation" className="track-gap" style={{ height: (songs.length - win.end) * win.pitch }} />}
      </ol>
      </div>
      {menu.element}
    </div>
  );
}

/** A grade de playlists. Componente próprio: o esmaecimento das bordas (celular deitado) liga quando a
 * grade aparece, depois da troca animada de aba. */
function PlaylistGrid({ playlists, empty, onOpen }: { playlists: LibraryPlaylist[]; empty: string; onOpen: (name: string) => void }) {
  const lib = useLibrary();
  const rev = useReview();
  const grid = useRef<HTMLUListElement>(null);
  useScrollFade(grid, "y", undefined, useMedia(SHORT_SCREEN));
  return (
    <ul ref={grid} className="playlist-grid track-scroll" aria-label="Playlists">
      {playlists.map((p) => {
        const first = p.songs.map((id) => lib.byId.get(id)).find((s) => s?.has_cover) ?? lib.byId.get(p.songs[0]);
        return (
          <li key={p.name}>
            <motion.button
              type="button"
              className="playlist-card"
              onClick={() => onOpen(p.name)}
              whileTap={{ scale: 0.98 }}
            >
              <SongCover song={first} />
              <span className="playlist-text">
                <span className="playlist-name">{p.name}</span>
                <span className="small muted">
                  {plural(p.songs.length, "música", "músicas")}
                  {p.failed.length > 0 && <span className="tone-warn"> · {plural(p.failed.length, "não encontrada", "não encontradas")}</span>}
                  {(rev.byPlaylist.get(p.name) ?? 0) > 0 && <span className="tone-warn"> · {plural(rev.byPlaylist.get(p.name) ?? 0, "para conferir", "para conferir")}</span>}
                </span>
              </span>
              <Icon name="arrowRight" size={16} className="faint" />
            </motion.button>
          </li>
        );
      })}
      {playlists.length === 0 && <li className="muted small library-none">{empty}</li>}
    </ul>
  );
}

/** Menu ⋯ da playlist aberta: abrir a pasta e excluir (em vermelho). */
function PlaylistMenu({
  name,
  canDelete,
  showFolder,
  onOpenFolder,
  onDelete,
  extra = [],
}: {
  name: string;
  /** itens a mais antes dos outros (o menu ⋯ da Biblioteca no celular) */
  extra?: { icon: "folder" | "refresh"; label: string; run: () => void }[];
  canDelete: boolean;
  /** o botão de pasta não cabe no cabeçalho: o item vai para dentro do menu */
  showFolder: boolean;
  onOpenFolder: () => void;
  onDelete: (opener: HTMLElement | null) => void;
}) {
  const phone = usePhone();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setAt(null), []);

  useEffect(() => {
    if (!at) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        button.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [at, close]);

  const items = [
    ...extra.map((e) => ({ ...e, danger: false })),
    ...(showFolder ? [{ icon: "folder" as const, label: "Abrir pasta", danger: false, run: onOpenFolder }] : []),
    ...(canDelete ? [{ icon: "trash" as const, label: "Excluir playlist…", danger: true, run: () => onDelete(button.current) }] : []),
  ];
  if (items.length === 0) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="act-btn"
        aria-label={`Mais opções de ${name}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        title="Mais opções"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          // a direita do menu fica sob a do botão (no desktop ele tem 260 px, ver menuSpot)
          setAt({ x: phone ? Math.max(8, Math.min(r.right - 230, window.innerWidth - 238)) : r.right - 260, y: r.bottom + 6 });
        }}
      >
        <Icon name="more" size={18} />
      </button>
      {createPortal(
        <AnimatePresence>
          {at && (
            <motion.div
              className="song-menu-backdrop"
              onClick={close}
              onContextMenu={(e) => {
                e.preventDefault();
                close();
              }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
            >
              <motion.div
                className="song-menu glass"
                role="menu"
                aria-label={`Opções de ${name}`}
                // a linha a mais é o traço antes de Excluir
                style={phone ? { left: at.x, top: Math.min(at.y, window.innerHeight - 140) } : menuSpot(at.x, at.y, items.length + (canDelete ? 1 : 0))}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.12 }}
                onClick={(e) => e.stopPropagation()}
              >
                <span className="song-menu-title small muted">{name}</span>
                {items.map((it, i) => (
                  <button
                    key={it.label}
                    type="button"
                    role="menuitem"
                    className={`song-menu-item${it.danger ? " is-danger" : ""}`}
                    autoFocus={i === 0}
                    onClick={() => {
                      close();
                      it.run();
                    }}
                  >
                    <Icon name={it.icon} size={15} /> {it.label}
                  </button>
                ))}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

interface Props {
  local: boolean;
  /** dá para excluir playlists (neste computador, com uma Lixeira que o TrackPort sabe usar) */
  trash?: boolean;
  /** um download começou (atualizar a playlist): a tela vai para Downloads */
  onCreated: (job: Job) => void;
  /** atalho para a aba Downloads (depois de confirmar o Atualizar tudo) */
  onDownloads?: () => void;
}

export function Library({ local, trash = false, onCreated, onDownloads }: Props) {
  const phone = usePhone();
  const lib = useLibrary();
  const { data, open, setOpen } = lib;
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("todas");
  const [query, setQuery] = useState("");
  // no computador, a ordem das colunas e o filtro da busca (Ctrl+K) valem para a lista em que foram feitos:
  // outra playlist, outra aba ou a volta para a Biblioteca começam na ordem dela e sem filtro
  const listKey = `${open ?? ""}|${tab}`;
  const [sort, setSort] = useState<Sort>(LIST_ORDER);
  const [deskQuery, setDeskQuery] = useState("");
  const [sortedKey, setSortedKey] = useState(listKey);
  if (sortedKey !== listKey) {
    setSortedKey(listKey);
    setSort(LIST_ORDER);
    setDeskQuery("");
  }
  const now = useRef({ tab, open });
  now.current = { tab, open };
  const player = usePlayer();
  const update = usePlaylistUpdate(onCreated);
  const rev = useReview();
  const refresh = useRefresh(local);
  const [deleting, setDeleting] = useState<{ name: string; opener: HTMLElement | null } | null>(null);
  const [deleted, setDeleted] = useState("");
  const paused = useRef<string | null>(null);
  const narrow = useMedia("(max-width: 520px)");
  // o atalho para a última playlist aberta neste aparelho
  const [lastOpened, setLastOpened] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_KEY);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!open || open === FAVORITES) return;
    setLastOpened(open);
    try {
      localStorage.setItem(LAST_KEY, open);
    } catch {
      /* sem armazenamento */
    }
  }, [open]);

  useEffect(() => {
    // a estante do celular e a barra lateral do desktop mostram Recentes e Mais tocadas: as estatísticas
    // vêm sempre, e de novo a cada troca de aba
    void lib.reloadStats();
  }, [tab, lib.reloadStats]);

  // o filtro pedido de fora (a barra lateral); a tela que está saindo não fica com o pedido da que vai entrar
  const present = useIsPresent();
  useEffect(() => {
    if (!present) return;
    const apply = () => {
      const asked = takeLibraryTab();
      if (asked) {
        setTab(asked);
        setQuery("");
      }
      // "Filtrar a lista" da busca: o texto vira o filtro da lista que está na tela (a grade de playlists
      // vira a lista de todas as músicas), e a troca de lista que isso faz não o apaga
      const text = takeLibraryQuery();
      if (text !== null) {
        const { tab: t, open: o } = now.current;
        const next = t === "playlists" && !o ? "todas" : t;
        setTab(next);
        setSortedKey(`${o ?? ""}|${next}`);
        setDeskQuery(text);
      }
    };
    apply();
    return subscribeLibraryTab(apply);
  }, [present]);

  // desktop: playlist aberta ou aba trocada (pela tela ou pela barra lateral) começa do topo
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!phone) resetViewScroll(root.current);
  }, [open, tab, phone]);

  // celular: o cartão da estante leva até a seção "Músicas"
  const songsSection = useRef<HTMLDivElement>(null);

  // o campo de busca é do celular; no computador o texto vem do "Filtrar a lista" da busca (Ctrl+K)
  const q = (phone ? query : deskQuery).trim().toLocaleLowerCase("pt-BR");
  // o menu Ordenar aparece onde a ordem não é o próprio assunto (Recentes e Mais tocadas são listas por ordem);
  // os títulos das colunas ordenam qualquer tabela do computador, inclusive a de uma playlist
  const sortable = !phone && !open && (tab === "todas" || tab === "favoritas");
  const columns = !phone && (open !== null || tab !== "playlists");
  const isFav = open === FAVORITES;
  const playlist = open && !isFav ? lib.playlist(open) : undefined;

  const counts = useMemo(() => {
    const top = new Map((lib.stats?.top ?? []).map((t) => [t.id, t.count]));
    return (s: LibrarySong) => String(top.get(s.id) ?? "");
  }, [lib.stats]);

  const songs = useMemo(() => {
    let base: LibrarySong[];
    if (open) base = lib.songsOf(open);
    else if (tab === "favoritas") base = lib.songsOf(FAVORITES);
    else if (tab === "recentes") base = (lib.stats?.recent ?? []).map((id) => lib.byId.get(id)).filter((s): s is LibrarySong => !!s);
    else if (tab === "mais") base = (lib.stats?.top ?? []).map((t) => lib.byId.get(t.id)).filter((s): s is LibrarySong => !!s);
    else base = data?.songs ?? [];
    const found = q ? filterSongs(base, q) : base;
    return columns ? sortSongs(found, sort.key, sort.desc) : found;
  }, [open, tab, data, lib, q, columns, sort]);

  // o balão da barra lateral: o que diz onde se está na ordem de agora
  const byDate = !open && tab === "todas";
  const scrollLabel = useCallback(
    (s: LibrarySong, i: number) => {
      if (sort.key === "titulo") return initial(s.title);
      if (sort.key === "artista") return initial(s.artist);
      if (sort.key === "duracao") return s.duration ? clock(s.duration) : null;
      if (sort.key === "adicionada" || byDate) return addedLabel(s.added, Date.now());
      return `${i + 1} de ${songs.length}`;
    },
    [sort.key, byDate, songs.length],
  );
  const onSort = useCallback((k: Exclude<SortKey, "recentes">) => setSort((now) => nextSort(now, k)), []);

  const playlists = useMemo(
    () => (data?.playlists ?? []).filter((p) => !q || p.name.toLocaleLowerCase("pt-BR").includes(q)),
    [data, q],
  );

  const openFolder = (name?: string) => api.openLibrary(name).catch((e) => setError(e instanceof Error ? e.message : String(e)));

  // a música que toca e é desta playlist para antes da exclusão: o arquivo aberto não iria para a Lixeira
  const beforeDelete = async () => {
    const current = player.current;
    if (!deleting || !current || !lib.songsOf(deleting.name).some((s) => s.id === current.id)) return;
    paused.current = current.id;
    await player.prepareSwap(current.id);
  };
  const afterDelete = () => {
    if (paused.current) player.finishSwap(paused.current, false);
    paused.current = null;
  };
  const onDeleted = (result: DeleteResult) => {
    // os ids das músicas que foram para a Lixeira, antes de reler a biblioteca
    const gone = new Set(result.trashed.map((n) => lib.byFile(`${n}.mp3`)?.id).filter((id): id is string => !!id));
    if (gone.size) player.dropSongs(gone);
    setDeleting(null);
    setDeleted(doneText(result));
    setOpen(null);
    setTab("playlists");
    void lib.reload();
  };
  // "Escolher o áudio" de uma não encontrada do aviso: vira pendência desta playlist e a janela abre com ela
  const chooseFailed = (name: string, file: string, opener: HTMLElement) => {
    setError("");
    rev.chooseAudio(() => api.failedChoose(name, file), opener).catch((e) => setError(apiMessage(e)));
  };
  // "Escolher áudio" de uma ignorada: ela volta a esperar a escolha, e a janela abre com ela
  const chooseIgnored = (id: string, opener: HTMLElement) => {
    setError("");
    rev
      .chooseAudio(() => api.reviewRestore(id), opener)
      .then(() => lib.reload())
      .catch((e) => setError(apiMessage(e)));
  };
  const dismissFailed = (name: string) =>
    api
      .dismissFailed(name)
      .then(() => lib.reload())
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  const dismissNotice = () =>
    api
      .dismissTrashNotice()
      .then(() => lib.reload())
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));

  if (!data) {
    return (
      <section className={`panel list-card ${glass(phone, "soft")} empty`}>
        {lib.error ? (
          <>
            <Icon name="alert" size={22} className="tone-warn" />
            <p className="muted">{lib.error}</p>
          </>
        ) : (
          <>
            <Icon name="loader" size={22} className="spin faint" />
            <p className="muted">Lendo a pasta das músicas…</p>
          </>
        )}
      </section>
    );
  }

  const total = data.songs.length;
  const listName = open ? (isFav ? "Favoritas" : open) : tab === "todas" ? "Todas as músicas" : (TABS.find((t) => t.id === tab)?.label ?? "Biblioteca");
  const showing: Tab | "playlist" = open ? "playlist" : tab;
  const emptyText =
    tab === "favoritas" || isFav
      ? ANDROID
        ? "Nenhuma favorita ainda. Use o coração no menu ⋯ de uma música."
        : "Nenhuma favorita ainda. Use o coração no menu de uma música (clique direito ou ⋯)."
      : tab === "recentes" || tab === "mais"
        ? "Toque algumas músicas e elas aparecem aqui."
        : "Nada encontrado.";

  // cabeçalho: o título é "Biblioteca" (a aba aparece no chip) ou o nome da playlist aberta; a informação segue a aba
  const title = open ? (isFav ? "Favoritas" : (playlist?.name ?? open)) : "Biblioteca";
  const info = open
    ? [plural(songs.length, "música", "músicas"), songs.length ? folderSize(songsSize(songs.map((s) => s.id), lib.byId)) : ""].filter(Boolean).join(" · ")
    : tab === "playlists"
      ? plural(data.playlists.length, "playlist", "playlists")
      : tab === "todas"
        ? libraryLine(data.songs, data.playlists.length)
        : plural(songs.length, "música", "músicas");

  const actions: HeadAction[] = [];
  // celular: o Tocar fica na linha de baixo do cabeçalho; na Biblioteca (sem playlist aberta) atualizar e pasta vão para o ⋯
  const phoneHome = phone && !open;
  if (total > 0) {
    if (playlist?.source) {
      actions.push({
        key: "update",
        icon: "refresh",
        label: update.busy === "check" ? "Conferindo…" : "Atualizar",
        title: "Confere a playlist na origem: baixa as novas e pergunta sobre as que saíram",
        disabled: !!update.busy,
        busy: update.busy === "check",
        onClick: () => update.run({ playlist: playlist.name }),
      });
    }
    if (local && !open && !phone && (tab === "todas" || tab === "playlists")) {
      actions.push({
        key: "all",
        icon: "refresh",
        label: refresh.state.state === "reading" ? "Conferindo…" : "Atualizar tudo",
        title: "Confere todas as playlists na origem, uma por vez. Nada é baixado até você confirmar",
        disabled: refresh.state.state === "reading" || refresh.busy === "start",
        busy: refresh.state.state === "reading",
        onClick: () => void refresh.start(),
      });
    }
    // no celular não há explorador de arquivos para abrir a pasta
    if (local && !ANDROID && !open && !phone) actions.push({ key: "folder", icon: "folder", label: "Abrir pasta", onClick: () => openFolder() });
    else if (local && !ANDROID && playlist && !narrow) actions.push({ key: "folder", icon: "folder", label: "Abrir pasta", onClick: () => openFolder(playlist.name) });
  }

  // atalhos: "Todas" e a última playlist; o resto fica no menu "Filtrar"
  const lastPlaylist = data.playlists.find((p) => p.name === lastOpened) ?? [...data.playlists].sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0))[0];
  const todas: ChipItem = { id: "todas", label: "Todas", count: total, icon: "list" };
  const todasChip: ChipItem = { ...todas, icon: undefined, fixedWidth: true };
  const lastChip: ChipItem | null = lastPlaylist ? { id: `playlist:${lastPlaylist.name}`, label: lastPlaylist.name, icon: "play", shrink: true } : null;
  const filterMenu: MenuEntry[] = [
    todas,
    null,
    { id: "playlists", label: "Playlists", count: data.playlists.length, icon: "queue" },
    { id: "favoritas", label: "Favoritas", icon: "heart" },
    { id: "recentes", label: "Recentes", icon: "history" },
    { id: "mais", label: "Mais tocadas", icon: "chart" },
  ];
  // celular: o menu Filtrar sai sem contagem (o botão mostra só o nome do filtro)
  const phoneMenu: MenuEntry[] = filterMenu.map((m) => (m ? { ...m, count: undefined } : m));
  const homeMenu = [
    ...(local && total > 0
      ? [
          {
            icon: "refresh" as const,
            label: "Atualizar tudo",
            run: () => {
              if (refresh.state.state !== "reading" && refresh.busy !== "start") void refresh.start();
            },
          },
        ]
      : []),
    ...(local && !ANDROID && total > 0 ? [{ icon: "folder" as const, label: "Abrir pasta", run: () => openFolder() }] : []),
  ];
  const pick = (id: string) => {
    if (id.startsWith("playlist:")) {
      setOpen(id.slice("playlist:".length));
      setQuery("");
    } else setTab(id as Tab);
  };

  const coverOf = (id: string): string => {
    const song = lib.byId.get(id);
    return coverBackground(song ? song.id : "0000", !!song?.has_cover);
  };
  const showShelf = !open && tab !== "playlists" && !q;
  const shelfItems: ShelfItem[] = [];
  if (showShelf) {
    shelfItems.push({ key: "fav", title: "Favoritas", sub: plural(lib.favorites.size, "música", "músicas"), covers: [], kind: "fav" });
    for (const p of [...data.playlists].sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0))) {
      // desktop: pasta sem músicas ganha um quadrinho de degradê (como na barra lateral), não um mosaico vazio
      const ids = p.songs.length || phone ? p.songs.slice(0, 4) : [""];
      shelfItems.push({ key: `playlist:${p.name}`, title: p.name, sub: plural(p.songs.length, "música", "músicas"), covers: ids.map(coverOf), kind: "playlist" });
    }
    const recent = (lib.stats?.recent ?? []).filter((id) => lib.byId.has(id));
    if (recent.length) shelfItems.push({ key: "recent", title: "Recentes", sub: "Tocadas há pouco", covers: recent.slice(0, 4).map(coverOf), kind: "recent" });
    const top = (lib.stats?.top ?? []).filter((t) => lib.byId.has(t.id));
    if (top.length) shelfItems.push({ key: "top", title: "Mais tocadas", sub: "Mais ouvidas", covers: top.slice(0, 4).map((t) => coverOf(t.id)), kind: "top" });
  }
  const pickShelf = (key: string) => {
    pick(key === "fav" ? "favoritas" : key === "recent" ? "recentes" : key === "top" ? "mais" : key);
    if (!phone) return; // no desktop a área volta ao topo, onde ficam o filtro escolhido e a tabela
    requestAnimationFrame(() => {
      const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      songsSection.current?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    });
  };
  const showList = showing !== "playlists" && songs.length > 0;

  // desktop: os filtros mais usados à mostra ("Playlists" só enquanto é a escolhida) e a ordenação ao lado
  const chips: ChipItem[] = [
    todasChip,
    ...(lastChip ? [{ id: lastChip.id, label: lastChip.label }] : []),
    { id: "favoritas", label: "Favoritas" },
    { id: "recentes", label: "Recentes" },
    { id: "mais", label: "Mais tocadas" },
    ...(tab === "playlists" ? [{ id: "playlists", label: "Playlists" }] : []),
  ];
  const filters =
    total > 0 && !open && !phone ? (
      <div className="library-filters">
        <ChipsRow row={{ selected: tab, fixed: chips, menu: chips, label: "Filtrar", ariaLabel: "Filtrar a biblioteca", onPick: pick }} />
        {sortable && (
          <div className="library-sort">
            <ChipsRow
              row={{ selected: sort.key, fixed: [], menu: SORTS.map((s) => ({ ...s, icon: "sort" as const })), label: "Ordenar", ariaLabel: "Ordenar as músicas", onPick: (id) => setSort({ key: id as SortKey, desc: false }) }}
            />
          </div>
        )}
      </div>
    ) : null;

  // o menu ⋯ (Biblioteca no celular; playlist aberta)
  const menu =
    phoneHome && homeMenu.length ? (
      <PlaylistMenu name="Biblioteca" canDelete={false} showFolder={false} extra={homeMenu} onOpenFolder={() => undefined} onDelete={() => undefined} />
    ) : local && playlist && total > 0 ? (
      <PlaylistMenu
        name={playlist.name}
        canDelete={trash}
        showFolder={narrow && !ANDROID}
        onOpenFolder={() => openFolder(playlist.name)}
        onDelete={(opener) => {
          setDeleted("");
          setDeleting({ name: playlist.name, opener });
        }}
      />
    ) : null;

  // desktop: aleatório e tocar fecham a fileira de ações, depois do menu
  const playButtons =
    !phone && showList ? (
      <>
        <button type="button" className="act-btn head-shuffle" aria-label="Tocar em ordem aleatória" title="Aleatório" onClick={() => player.playShuffled(songs, listName)}>
          <Icon name="shuffle" size={20} />
        </button>
        <button type="button" className="act-btn act-primary head-play" aria-label="Tocar" title="Tocar" onClick={() => player.playList(songs, -1, listName)}>
          <Icon name="play" size={22} />
        </button>
      </>
    ) : null;

  const below = phone ? (
    <div className="head-sub">
      <span className="head-line num">{libraryLine(songs)}</span>
      {showList && (
        <>
          <button type="button" className="act-btn head-shuffle" aria-label="Tocar em ordem aleatória" title="Aleatório" onClick={() => player.playShuffled(songs, listName)}>
            <Icon name="shuffle" size={20} />
          </button>
          <button type="button" className="act-btn act-primary head-play" aria-label="Tocar" title="Tocar" onClick={() => player.playList(songs, -1, listName)}>
            <Icon name="play" size={22} />
          </button>
        </>
      )}
    </div>
  ) : null;

  return (
    <div className="library" ref={root}>
      <PageHead
        back={open ? { label: "Biblioteca", onClick: () => setOpen(null) } : undefined}
        eyebrow={open ? (isFav ? "Biblioteca" : "Playlist") : undefined}
        title={title}
        info={phone ? undefined : info}
        actions={actions}
        below={total > 0 ? below : undefined}
        extraActions={
          playButtons ? (
            <>
              {menu}
              {playButtons}
            </>
          ) : (
            menu
          )
        }
        search={
          phone && total > 0
            ? { value: query, onChange: setQuery, placeholder: showing === "playlists" ? "Buscar playlist" : "Buscar por título, artista ou álbum" }
            : undefined
        }
      >
        {filters}
      </PageHead>

      <div className="notes">
        {local && data.trash_notice && (
          <section className={`failed-note ${phone ? glass(true, "soft") : "glass"} trash-notice`} role="status">
            <div className="failed-head">
              <Icon name="alert" size={16} className="tone-warn" />
              <span className="small">{trashNoticeText(data.trash_notice)}</span>
            </div>
            <div className="form-actions">
              {data.trash_notice.kept > 0 && !ANDROID && (
                <button
                  type="button"
                  className="btn-ghost small-btn"
                  onClick={() => api.openTrashSafety().catch((e) => setError(e instanceof Error ? e.message : String(e)))}
                >
                  <Icon name="folder" size={14} /> Abrir pasta de segurança
                </button>
              )}
              <button type="button" className="btn-ghost small-btn" onClick={() => void dismissNotice()}>
                Entendi
              </button>
            </div>
          </section>
        )}
        {deleted && (
          <p className="small tone-ok deleted-note" role="status">
            <Icon name="check" size={14} /> {deleted}
          </p>
        )}
        <PreviousSource playlist={playlist} />
        {playlist && playlist.failed.length > 0 && (
          <section className={`failed-note ${glass(phone, "soft")}`}>
            <div className="failed-head">
              <Icon name="alert" size={16} className="tone-warn" />
              <strong className="small">{plural(playlist.failed.length, "faixa não foi encontrada", "faixas não foram encontradas")}</strong>
              {playlist.source && (
                <button type="button" className="btn-ghost small-btn push" disabled={!!update.busy} onClick={() => update.run({ playlist: playlist.name })}>
                  Tentar de novo
                </button>
              )}
              <button
                type="button"
                className={`btn-ghost icon-only${playlist.source ? "" : " push"}`}
                aria-label="Dispensar aviso"
                title="Dispensar aviso"
                onClick={() => void dismissFailed(playlist.name)}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            <ul className="update-list small muted">
              {playlist.failed.map((f) => {
                const name = f.artist ? `${f.artist} - ${f.title}` : f.title;
                return (
                  <li key={`${f.artist}-${f.title}`}>
                    {name}
                    {canChooseFailed(f) && (
                      <>
                        {" "}
                        <button
                          type="button"
                          className="link-btn small failed-choose"
                          aria-label={`Escolher o áudio de ${name}`}
                          onClick={(e) => chooseFailed(playlist.name, f.file ?? "", e.currentTarget)}
                        >
                          Escolher o áudio
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {playlist.failed.some((f) => f.status === "not_found") && (
              <p className="small faint">
                Nem o YouTube Music nem o SoundCloud acharam essa música com esse nome. Em “Escolher o áudio” você busca com
                outras palavras ou cola um link. Tentar de novo só ajuda se a busca tiver falhado.
              </p>
            )}
          </section>
        )}
        {playlist && (
          <ReviewNotice
            count={rev.byPlaylist.get(playlist.name) ?? 0}
            detail="Você pode escolher agora ou depois."
            onOpen={(el) =>
              rev.openReview(
                rev.waiting.filter((i) => i.playlists.includes(playlist.name)).map((i) => i.id),
                el,
              )
            }
          />
        )}
        {playlist && <IgnoredNote key={`ignoradas-${playlist.name}`} songs={playlist.ignored ?? []} onChoose={chooseIgnored} />}
        {update.error && (
          <p className="tone-danger small" role="alert">
            <Icon name="alert" size={14} /> {update.error}
          </p>
        )}
        {local && !open && (
          <RefreshCard
            state={refresh}
            local={local}
            onOpenPlaylist={(name) => {
              setOpen(name);
              setQuery("");
            }}
            onPasteList={(name) => update.openList({ name, update: true })}
            onDownloads={() => onDownloads?.()}
          />
        )}
        {error && (
          <p className="tone-danger small" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
      </div>
      {update.dialog}
      {deleting && (
        <DeletePlaylistDialog
          name={deleting.name}
          opener={deleting.opener}
          onClose={() => setDeleting(null)}
          onBefore={beforeDelete}
          onAfter={afterDelete}
          onDone={onDeleted}
        />
      )}

      {total === 0 ? (
        <section className={`panel list-card ${glass(phone, "soft")} empty`}>
          <Icon name="music" size={22} className="faint" />
          <p className="muted">Nenhuma música ainda. Cole o link de uma playlist em Início para começar.</p>
        </section>
      ) : (
        <>
        {showShelf && (
          <section className="shelf-section" aria-label="Playlists">
            <div className="sec-head">
              <h2>Playlists</h2>
              <button type="button" className="sec-link" onClick={() => setTab("playlists")}>
                Ver todas <Icon name="chevronRight" size={16} />
              </button>
            </div>
            <Shelf items={shelfItems} onPick={pickShelf} />
          </section>
        )}
        <div className="sec-head songs-head" ref={songsSection}>
          <h2>{showing === "playlists" ? "Playlists" : "Músicas"}</h2>
          {!phone && q && (
            <button type="button" className="list-filter" aria-label={`Tirar o filtro “${deskQuery.trim()}”`} title="Tirar o filtro" onClick={() => setDeskQuery("")}>
              <Icon name="search" size={14} />
              <span className="list-filter-text">{deskQuery.trim()}</span>
              <Icon name="close" size={14} />
            </button>
          )}
          {phone && !open && <ChipsRow row={{ selected: tab, fixed: [], menu: phoneMenu, label: "Filtrar", ariaLabel: "Filtrar a biblioteca", onPick: pick }} />}
        </div>
        <AnimatePresence mode="wait" initial={false} presenceAffectsLayout={false}>
          {showing === "playlists" ? (
            <motion.section key="playlists" className={`panel list-card ${glass(phone)}`} {...fade}>
              <PlaylistGrid
                playlists={playlists}
                empty={phone || q ? "Nenhuma playlist com esse nome." : "Nenhuma playlist ainda."}
                onOpen={(name) => {
                  setOpen(name);
                  setQuery("");
                }}
              />
            </motion.section>
          ) : (
            // no desktop sem as classes do cartão que rola sozinho (`job`): quem rola é a área
            <motion.section key={`list-${open ?? tab}`} className={phone ? `panel list-card ${glass(phone)} job library-list` : "list-card library-list"} {...fade}>
              {songs.length ? (
                <SongList
                  songs={songs}
                  extra={tab === "mais" && !open ? counts : undefined}
                  context={listName}
                  openName={playlist?.name}
                  sort={columns ? sort : undefined}
                  onSort={columns ? onSort : undefined}
                  label={scrollLabel}
                />
              ) : (
                <p className="muted small library-none">{emptyText}</p>
              )}
            </motion.section>
          )}
        </AnimatePresence>
        {showList && <p className="library-foot small faint num">{libraryLine(songs)}</p>}
        </>
      )}
    </div>
  );
}
