import { useId, useState } from "react";
import { plural } from "../format";
import { useLibrary } from "../library";
import type { LibraryPlaylist, LibrarySong } from "../types";
import { coverBackground } from "./covers";
import { Icon } from "./Icon";

/** O mesmo limite do servidor (pydantic, web/app.py). */
export const NAME_MAX = 255;

/** A capa da primeira música da playlist que tem uma (sem nenhuma, o degradê). */
export function PlaylistThumb({ playlist, byId }: { playlist: LibraryPlaylist; byId: Map<string, LibrarySong> }) {
  const songs = playlist.songs.slice(0, 8).map((id) => byId.get(id));
  const song = songs.find((s) => s?.has_cover) ?? songs[0];
  return <span className="pick-art" style={{ background: coverBackground(song?.id ?? "0000", !!song?.has_cover) }} aria-hidden="true" />;
}

interface Props {
  song: LibrarySong;
  /** computador: volta às opções da música */
  onBack?: () => void;
  onPick: (playlist: string) => void;
  /** cria a playlist já com a música; devolve o texto do erro (vazio: deu certo) */
  onCreate: (name: string) => Promise<string>;
}

/**
 * "Adicionar a uma playlist", dentro do menu da música (no celular, na mesma folha): Nova playlist e as que
 * existem. A que já tem a música aparece marcada e não faz nada.
 */
export function PlaylistPicker({ song, onBack, onPick, onCreate }: Props) {
  const lib = useLibrary();
  const [naming, setNaming] = useState(false);
  const playlists = lib.data?.playlists ?? [];
  return (
    <div className="pick">
      {onBack && (
        <button type="button" className="song-menu-item pick-back" onClick={onBack}>
          <Icon name="chevronLeft" size={16} /> Adicionar a uma playlist
        </button>
      )}
      {naming ? (
        <NewPlaylistForm onCreate={onCreate} onCancel={() => setNaming(false)} />
      ) : (
        <button type="button" className="pick-row" autoFocus onClick={() => setNaming(true)}>
          <span className="pick-art pick-new" aria-hidden="true">
            <Icon name="plus" size={18} />
          </span>
          <span className="pick-text">
            <span className="pick-name">Nova playlist</span>
          </span>
        </button>
      )}
      {!naming && playlists.length > 0 && (
        <ul className="pick-list" aria-label="Playlists">
          {playlists.map((p) => {
            const has = p.songs.includes(song.id);
            return (
              <li key={p.name}>
                <button type="button" className="pick-row" disabled={has} onClick={() => onPick(p.name)}>
                  <PlaylistThumb playlist={p} byId={lib.byId} />
                  <span className="pick-text">
                    <span className="pick-name">{p.name}</span>
                    <span className="pick-sub">{has ? "Já está nesta playlist" : plural(p.songs.length, "música", "músicas")}</span>
                  </span>
                  {has && <Icon name="check" size={16} className="tone-ok" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function NewPlaylistForm({ onCreate, onCancel }: { onCreate: Props["onCreate"]; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(await onCreate(name.trim()));
    setBusy(false);
  };
  return (
    <form
      className="pick-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="sr-only" htmlFor={id}>
        Nome da playlist
      </label>
      <input
        id={id}
        className="field-input"
        value={name}
        maxLength={NAME_MAX}
        placeholder="Nome da playlist"
        autoFocus
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-erro` : undefined}
        onChange={(e) => {
          setName(e.target.value);
          setError("");
        }}
      />
      {error && (
        <p className="small tone-danger" id={`${id}-erro`} role="alert">
          {error}
        </p>
      )}
      <div className="pick-form-actions">
        <button type="button" className="btn-ghost small-btn" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="btn-primary compact small-btn" disabled={busy || !name.trim()}>
          {busy && <Icon name="loader" size={14} className="spin" />} Criar
        </button>
      </div>
    </form>
  );
}
