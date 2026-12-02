import { AnimatePresence, motion } from "motion/react";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { ANDROID } from "../android";
import { Icon } from "../components/Icon";
import { usePlaylistUpdate } from "../components/PlaylistUpdate";
import { RefreshCard } from "../components/RefreshCard";
import { ReviewNotice } from "../components/ReviewNotice";
import { useSongMenu } from "../components/SongMenu";
import { COVERS } from "../components/TrackList";
import { bytes, clock, plural } from "../format";
import { FAVORITES, useLibrary } from "../library";
import { usePlayer } from "../player";
import { useRefresh } from "../refresh/useRefresh";
import { useReview } from "../review/context";
import type { Job, LibrarySong } from "../types";

type Tab = "todas" | "playlists" | "favoritas" | "recentes" | "mais";

const TABS: { id: Tab; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "playlists", label: "Playlists" },
  { id: "favoritas", label: "Favoritas" },
  { id: "recentes", label: "Recentes" },
  { id: "mais", label: "Mais tocadas" },
];

const PAGE = 200; // linhas desenhadas por vez (bibliotecas grandes)

const fade = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
  transition: { duration: 0.2, ease: [0.16, 1, 0.3, 1] as const },
};

function hashIndex(id: string) {
  return parseInt(id.slice(0, 4), 16) % COVERS.length;
}

export function SongCover({ song, className = "cover" }: { song: LibrarySong | undefined; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (song?.has_cover && !broken) {
    return <img className={className} src={`/api/library/cover/${song.id}`} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  const [a, b] = COVERS[song ? hashIndex(song.id) : 0];
  return <span className={className} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

interface RowProps {
  song: LibrarySong;
  n: number;
  /** 0: parada, 1: é a música atual, pausada, 2: tocando */
  state: 0 | 1 | 2;
  favorite: boolean;
  extra?: string;
  onPlay: (n: number) => void;
  onMenu: (song: LibrarySong, x: number, y: number) => void;
}

const SongRow = memo(function SongRow({ song, n, state, favorite, extra, onPlay, onMenu }: RowProps) {
  return (
    <li
      className={`track playable ${state ? "is-current" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`Tocar ${song.title}${song.artist ? `, de ${song.artist}` : ""}`}
      aria-current={state ? "true" : undefined}
      onClick={() => onPlay(n - 1)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(song, e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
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
      <span className="track-n mono faint">
        {state === 2 ? (
          <span className="eq" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        ) : (
          <>
            <span className="n-num">{n}</span>
            <Icon name="play" size={13} className="n-play" />
          </>
        )}
      </span>
      <SongCover song={song} />
      <span className="track-main">
        <span className="track-title">
          {favorite && <Icon name="heartFill" size={12} className="track-fav" />}
          {song.title}
        </span>
        <span className="track-artist muted">{song.artist || "Artista desconhecido"}</span>
      </span>
      <span className="track-album muted">{song.album}</span>
      <span className="track-dur mono faint">{song.duration ? clock(song.duration) : ""}</span>
      <span className="track-status small faint mono">{extra ?? bytes(song.size)}</span>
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
        <Icon name="more" size={16} />
      </button>
    </li>
  );
});

function SongList({ songs, extra, context }: { songs: LibrarySong[]; extra?: (s: LibrarySong) => string; context: string }) {
  const [shown, setShown] = useState(PAGE);
  const player = usePlayer();
  const lib = useLibrary();
  const menu = useSongMenu();
  const playAt = useCallback((i: number) => player.playList(songs, i, context), [player.playList, songs, context]);
  useEffect(() => setShown(PAGE), [songs]);
  // sem álbum nas tags (playlists do Spotify sem login não trazem), a coluna some
  const hasAlbum = useMemo(() => songs.some((s) => s.album), [songs]);
  return (
    <div className={`song-list ${hasAlbum ? "" : "no-album"}`}>
      <div className="track track-head small faint" aria-hidden="true">
        <span>#</span>
        <span />
        <span>Título</span>
        <span className="track-album">Álbum</span>
        <span className="track-dur">Tempo</span>
        <span className="track-status">{extra ? "Vezes" : "Tamanho"}</span>
        <span />
      </div>
      <ol className="track-list" aria-label="Músicas">
        {songs.slice(0, shown).map((s, i) => (
          <SongRow
            key={`${s.id}-${i}`}
            song={s}
            n={i + 1}
            state={player.current?.id === s.id ? (player.playing ? 2 : 1) : 0}
            favorite={lib.favorites.has(s.id)}
            extra={extra?.(s)}
            onPlay={playAt}
            onMenu={menu.openAt}
          />
        ))}
      </ol>
      {songs.length > shown && (
        <div className="list-more">
          <button type="button" className="btn-ghost" onClick={() => setShown((n) => n + PAGE)}>
            Mostrar mais {Math.min(PAGE, songs.length - shown)} de {songs.length - shown}
          </button>
        </div>
      )}
      {menu.element}
    </div>
  );
}

function matches(song: LibrarySong, q: string) {
  return `${song.title} ${song.artist} ${song.album}`.toLocaleLowerCase("pt-BR").includes(q);
}

interface Props {
  local: boolean;
  /** um download começou (atualizar a playlist): a tela vai para Downloads */
  onCreated: (job: Job) => void;
  /** atalho para a aba Downloads (depois de confirmar o Atualizar tudo) */
  onDownloads?: () => void;
}

export function Library({ local, onCreated, onDownloads }: Props) {
  const lib = useLibrary();
  const { data, open, setOpen } = lib;
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("todas");
  const [query, setQuery] = useState("");
  const player = usePlayer();
  const update = usePlaylistUpdate(onCreated);
  const rev = useReview();
  const refresh = useRefresh(local);

  useEffect(() => {
    if (tab === "recentes" || tab === "mais") void lib.reloadStats();
  }, [tab, lib.reloadStats]);

  const q = query.trim().toLocaleLowerCase("pt-BR");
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
    return q ? base.filter((s) => matches(s, q)) : base;
  }, [open, tab, data, lib, q]);

  const playlists = useMemo(
    () => (data?.playlists ?? []).filter((p) => !q || p.name.toLocaleLowerCase("pt-BR").includes(q)),
    [data, q],
  );

  const openFolder = (name?: string) => api.openLibrary(name).catch((e) => setError(e instanceof Error ? e.message : String(e)));

  if (!data) {
    return (
      <section className="panel glass pane empty">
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
  const title = isFav ? "Favoritas" : playlist ? playlist.name : "Suas músicas";
  const subtitle = open
    ? plural(songs.length, "música", "músicas")
    : `${plural(total, "música", "músicas")} · ${plural(data.playlists.length, "playlist", "playlists")}`;
  const emptyText =
    tab === "favoritas" || isFav
      ? "Nenhuma favorita ainda. Use o coração no menu de uma música (clique direito ou ⋯)."
      : tab === "recentes" || tab === "mais"
        ? "Toque algumas músicas e elas aparecem aqui."
        : "Nada encontrado.";

  return (
    <div className="library">
      <div className="library-head">
        <div className="library-title">
          <span className="eyebrow">Biblioteca</span>
          <h1>{title}</h1>
          <span className="muted small">{subtitle}</span>
          {!open && (
            <span className="path mono faint small" title={data.root}>
              {data.root}
            </span>
          )}
        </div>
        {total > 0 && (
          <div className="form-actions">
            {showing !== "playlists" && songs.length > 0 && (
              <motion.button type="button" className="btn-primary compact" onClick={() => player.playList(songs, 0, listName)} whileTap={{ scale: 0.97 }}>
                <Icon name="play" size={15} /> Tocar
              </motion.button>
            )}
            {playlist?.source && (
              <button
                type="button"
                className="btn-ghost"
                disabled={!!update.busy}
                onClick={() => update.run({ playlist: playlist.name })}
                title="Confere a playlist na origem: baixa as novas e pergunta sobre as que saíram"
              >
                <Icon name="download" size={16} className={update.busy === "check" ? "pulse" : ""} />
                {update.busy === "check" ? "Conferindo…" : "Atualizar"}
              </button>
            )}
            {local && !open && (
              <button
                type="button"
                className="btn-ghost"
                disabled={refresh.state.state === "reading" || refresh.busy === "start"}
                onClick={() => void refresh.start()}
                title="Confere todas as playlists na origem, uma por vez. Nada é baixado até você confirmar"
              >
                <Icon name="download" size={16} className={refresh.state.state === "reading" ? "pulse" : ""} />
                {refresh.state.state === "reading" ? "Conferindo…" : "Atualizar tudo"}
              </button>
            )}
            {local && !ANDROID && !isFav && (
              <button type="button" className="btn-ghost" onClick={() => openFolder(playlist?.name)}>
                <Icon name="folder" size={16} /> Abrir pasta
              </button>
            )}
          </div>
        )}
      </div>

      {playlist && playlist.failed.length > 0 && (
        <section className="failed-note glass">
          <div className="failed-head">
            <Icon name="alert" size={16} className="tone-warn" />
            <strong className="small">{plural(playlist.failed.length, "faixa não foi encontrada", "faixas não foram encontradas")}</strong>
            {playlist.source && (
              <button type="button" className="btn-ghost small-btn push" disabled={!!update.busy} onClick={() => update.run({ playlist: playlist.name })}>
                Tentar de novo
              </button>
            )}
          </div>
          <ul className="update-list small muted">
            {playlist.failed.map((f) => (
              <li key={`${f.artist}-${f.title}`}>{f.artist ? `${f.artist} - ${f.title}` : f.title}</li>
            ))}
          </ul>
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
      {update.error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {update.error}
        </p>
      )}
      {update.dialog}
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

      {total === 0 ? (
        <section className="panel glass pane empty">
          <Icon name="music" size={22} className="faint" />
          <p className="muted">Nenhuma música ainda. Cole o link de uma playlist em Início para começar.</p>
        </section>
      ) : (
        <>
          <div className="library-bar">
            {open ? (
              <button type="button" className="btn-ghost" onClick={() => setOpen(null)}>
                <Icon name="back" size={16} /> Biblioteca
              </button>
            ) : (
              <div className="job-tabs" role="tablist" aria-label="Ver">
                {TABS.map((t) => (
                  <button key={t.id} type="button" role="tab" className="job-tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
                    {t.label}
                    {t.id === "todas" && ` · ${total}`}
                    {t.id === "playlists" && ` · ${data.playlists.length}`}
                    {t.id === "favoritas" && data.favorites.length > 0 && ` · ${data.favorites.length}`}
                  </button>
                ))}
              </div>
            )}
            <label className="search-field">
              <Icon name="search" size={16} className="faint" />
              <span className="sr-only">Buscar</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={showing === "playlists" ? "Buscar playlist" : "Buscar por título, artista ou álbum"}
                spellCheck={false}
              />
            </label>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            {showing === "playlists" ? (
              <motion.ul key="playlists" className="playlist-grid" {...fade}>
                {playlists.map((p) => {
                  const first = p.songs.map((id) => lib.byId.get(id)).find((s) => s?.has_cover) ?? lib.byId.get(p.songs[0]);
                  return (
                    <li key={p.name}>
                      <motion.button
                        type="button"
                        className="playlist-card glass"
                        onClick={() => {
                          setOpen(p.name);
                          setQuery("");
                        }}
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
                {playlists.length === 0 && <li className="muted small">Nenhuma playlist com esse nome.</li>}
              </motion.ul>
            ) : (
              <motion.section key={`list-${open ?? tab}`} className="panel glass pane job library-list" {...fade}>
                {songs.length ? (
                  <SongList songs={songs} extra={tab === "mais" && !open ? counts : undefined} context={listName} />
                ) : (
                  <p className="muted small library-none">{emptyText}</p>
                )}
              </motion.section>
            )}
          </AnimatePresence>
        </>
      )}
      {error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </div>
  );
}
