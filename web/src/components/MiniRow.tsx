import { useState } from "react";
import { coverUrl } from "../player";
import type { LibrarySong } from "../types";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { COVERS } from "./TrackList";

function MiniCover({ song }: { song: LibrarySong }) {
  const [broken, setBroken] = useState(false);
  if (song.has_cover && !broken) return <img className="mini-cover" src={coverUrl(song.id)} alt="" onError={() => setBroken(true)} />;
  const [a, b] = COVERS[parseInt(song.id.slice(0, 4), 16) % COVERS.length];
  return <span className="mini-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

interface Props {
  song: LibrarySong;
  playing: boolean;
  favorite: boolean;
  /** 0 a 1 */
  progress: number;
  onOpen: () => void;
  onToggle: () => void;
  onFavorite: () => void;
}

/** A linha do mini player na barra de baixo do celular: sem estado próprio, a `PlayerBar` entrega os dados. */
export function MiniRow({ song, playing, favorite, progress, onOpen, onToggle, onFavorite }: Props) {
  return (
    <div className="mini-row">
      <button type="button" className="mini-open player-open" onClick={onOpen} aria-label="Abrir Tocando agora" title="Tocando agora">
        <MiniCover song={song} />
        <span className="mini-text">
          <span className="mini-title">{song.title}</span>
          <span className="mini-artist muted small">{song.artist || "Artista desconhecido"}</span>
        </span>
      </button>
      <button
        type="button"
        className={`mini-btn ${favorite ? "is-on" : ""}`}
        aria-label={favorite ? "Tirar das favoritas" : "Adicionar às favoritas"}
        aria-pressed={favorite}
        onClick={onFavorite}
      >
        <Icon name={favorite ? "heartFill" : "heart"} size={20} />
      </button>
      <button type="button" className="mini-btn mini-play" aria-label={playing ? "Pausar" : "Tocar"} onClick={onToggle}>
        <IconSwap off="play" on="pause" active={playing} size={20} />
      </button>
      <span className="mini-progress" aria-hidden="true">
        <span className="mini-progress-fill" style={{ transform: `scaleX(${progress})` }} />
      </span>
    </div>
  );
}
