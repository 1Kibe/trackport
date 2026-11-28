import { AnimatePresence, motion } from "motion/react";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { COVERS } from "../components/TrackList";
import { bytes, clock, plural } from "../format";
import { usePlayer } from "../player";
import { usePlaylistUpdate } from "../components/PlaylistUpdate";
import type { Job, Library as LibraryData, LibraryPlaylist, LibrarySong } from "../types";

type Tab = "todas" | "playlists";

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

function SongCover({ song }: { song: LibrarySong | undefined }) {
  const [broken, setBroken] = useState(false);
  if (song?.has_cover && !broken) {
    return <img className="cover" src={`/api/library/cover/${song.id}`} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  const [a, b] = COVERS[song ? hashIndex(song.id) : 0];
  return <span className="cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

interface RowProps {
  song: LibrarySong;
  n: number;
  /** 0: parada, 1: é a música atual, pausada, 2: tocando */
  state: 0 | 1 | 2;
  onPlay: (n: number) => void;
}

const SongRow = memo(function SongRow({ song, n, state, onPlay }: RowProps) {
  return (
    <li
      className={`track playable ${state ? "is-current" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`Tocar ${song.title}${song.artist ? `, de ${song.artist}` : ""}`}
      aria-current={state ? "true" : undefined}
      onClick={() => onPlay(n - 1)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPlay(n - 1);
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
        <span className="track-title">{song.title}</span>
        <span className="track-artist muted">{song.artist || "Artista desconhecido"}</span>
      </span>
      <span className="track-album muted">{song.album}</span>
      <span className="track-dur mono faint">{song.duration ? clock(song.duration) : ""}</span>
      <span className="track-status small faint mono">{bytes(song.size)}</span>
    </li>
  );
});

function SongList({ songs }: { songs: LibrarySong[] }) {
  const [shown, setShown] = useState(PAGE);
  const player = usePlayer();
  const playAt = useCallback((i: number) => player.playList(songs, i), [player.playList, songs]);
  useEffect(() => setShown(PAGE), [songs]);
  return (
    <>
      <div className="track track-head small faint" aria-hidden="true">
        <span>#</span>
        <span />
        <span>Título</span>
        <span className="track-album">Álbum</span>
        <span className="track-dur">Tempo</span>
        <span>Tamanho</span>
      </div>
      <ol className="track-list" aria-label="Músicas">
        {songs.slice(0, shown).map((s, i) => (
          <SongRow
            key={s.id}
            song={s}
            n={i + 1}
            state={player.current?.id === s.id ? (player.playing ? 2 : 1) : 0}
            onPlay={playAt}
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
    </>
  );
}

function matches(song: LibrarySong, q: string) {
  return `${song.title} ${song.artist} ${song.album}`.toLocaleLowerCase("pt-BR").includes(q);
}

interface Props {
  /** muda quando um download termina, para reler a pasta */
  finished: number;
  local: boolean;
  /** um download começou (atualizar a playlist): a tela vai para Downloads */
  onCreated: (job: Job) => void;
}

export function Library({ finished, local, onCreated }: Props) {
  const [data, setData] = useState<LibraryData | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("todas");
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const player = usePlayer();
  const update = usePlaylistUpdate(onCreated);

  const load = useCallback(async () => {
    try {
      setData(await api.library());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui ler a pasta das músicas.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, finished]);

  const byId = useMemo(() => new Map((data?.songs ?? []).map((s) => [s.id, s])), [data]);
  const q = query.trim().toLocaleLowerCase("pt-BR");
  const playlist: LibraryPlaylist | undefined = open ? data?.playlists.find((p) => p.name === open) : undefined;

  const songs = useMemo(() => {
    const base = playlist ? playlist.songs.map((id) => byId.get(id)).filter((s): s is LibrarySong => !!s) : (data?.songs ?? []);
    return q ? base.filter((s) => matches(s, q)) : base;
  }, [data, playlist, byId, q]);

  const playlists = useMemo(
    () => (data?.playlists ?? []).filter((p) => !q || p.name.toLocaleLowerCase("pt-BR").includes(q)),
    [data, q],
  );

  const openFolder = (name?: string) => api.openLibrary(name).catch((e) => setError(e instanceof Error ? e.message : String(e)));

  if (!data) {
    return (
      <section className="panel glass pane empty">
        {error ? (
          <>
            <Icon name="alert" size={22} className="tone-warn" />
            <p className="muted">{error}</p>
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
  const showing = playlist ? "playlist" : tab;

  return (
    <div className="library">
      <div className="library-head">
        <div className="library-title">
          <span className="eyebrow">Biblioteca</span>
          <h1>{playlist ? playlist.name : "Suas músicas"}</h1>
          <span className="muted small">
            {playlist
              ? plural(playlist.songs.length, "música", "músicas")
              : `${plural(total, "música", "músicas")} · ${plural(data.playlists.length, "playlist", "playlists")}`}
          </span>
          <span className="path mono faint small" title={data.root}>
            {data.root}
          </span>
        </div>
        {total > 0 && (
          <div className="form-actions">
            {showing !== "playlists" && songs.length > 0 && (
              <motion.button type="button" className="btn-primary compact" onClick={() => player.playList(songs, 0)} whileTap={{ scale: 0.97 }}>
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
            {local && (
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
      {update.error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {update.error}
        </p>
      )}
      {update.dialog}

      {total === 0 ? (
        <section className="panel glass pane empty">
          <Icon name="music" size={22} className="faint" />
          <p className="muted">Nenhuma música ainda. Cole o link de uma playlist em Início para começar.</p>
        </section>
      ) : (
        <>
          <div className="library-bar">
            {playlist ? (
              <button type="button" className="btn-ghost" onClick={() => setOpen(null)}>
                <Icon name="back" size={16} /> Playlists
              </button>
            ) : (
              <div className="job-tabs" role="tablist" aria-label="Ver">
                <button type="button" role="tab" className="job-tab" aria-selected={tab === "todas"} onClick={() => setTab("todas")}>
                  Todas as músicas · {total}
                </button>
                <button
                  type="button"
                  role="tab"
                  className="job-tab"
                  aria-selected={tab === "playlists"}
                  onClick={() => setTab("playlists")}
                >
                  Playlists · {data.playlists.length}
                </button>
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
                  const first = p.songs.map((id) => byId.get(id)).find((s) => s?.has_cover) ?? byId.get(p.songs[0]);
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
              <motion.section key={`list-${open ?? "todas"}`} className="panel glass pane job library-list" {...fade}>
                {songs.length ? <SongList songs={songs} /> : <p className="muted small library-none">Nada encontrado.</p>}
              </motion.section>
            )}
          </AnimatePresence>
        </>
      )}
      {error && data && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </div>
  );
}
