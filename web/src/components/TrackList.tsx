import { motion } from "motion/react";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clock, percent } from "../format";
import { audioLine, canChooseAudio } from "../review/logic";
import { useLibrary } from "../library";
import { usePlayer } from "../player";
import type { LibrarySong, TrackState, TrackStatus } from "../types";
import { Icon, type IconName } from "./Icon";
import { usePhone } from "./phone";

const STATUS: Record<TrackStatus, { label: string; icon: IconName; tone: string; spin?: boolean; pulse?: boolean }> = {
  queued: { label: "Na fila", icon: "clock", tone: "faint" },
  searching: { label: "Buscando", icon: "search", tone: "muted", pulse: true },
  downloading: { label: "Baixando", icon: "download", tone: "accent" },
  converting: { label: "Convertendo", icon: "loader", tone: "text", spin: true },
  tagging: { label: "Gravando tags", icon: "loader", tone: "text", spin: true },
  done: { label: "Pronto", icon: "check", tone: "ok" },
  skipped: { label: "Já existia", icon: "check", tone: "ok" },
  not_found: { label: "Não encontrada", icon: "alert", tone: "warn" },
  review: { label: "Para conferir", icon: "search", tone: "warn" },
  failed: { label: "Falhou", icon: "alert", tone: "danger" },
  cancelled: { label: "Cancelada", icon: "close", tone: "faint" },
};

export const COVERS = [
  ["#F6C177", "#C2495B"], ["#9CCFD8", "#31748F"], ["#C4A7E7", "#3E2F5B"], ["#EBBCBA", "#7E4E60"],
  ["#A3BE8C", "#2E4A3A"], ["#E9D8A6", "#94775A"], ["#88C0D0", "#2E3440"], ["#F28FAD", "#5B2A4A"],
];

function Cover({ track }: { track: TrackState }) {
  const [broken, setBroken] = useState(false);
  const [a, b] = COVERS[track.index % COVERS.length];
  if (track.cover_url && !broken) {
    return (
      <img
        className="cover"
        src={track.cover_url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  }
  return <span className="cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

interface RowProps {
  track: TrackState;
  /** a faixa já está na biblioteca: a posição dela entre as que tocam (a lista do download) */
  playAt?: number;
  /** a mesma função para todas as linhas: uma linha só redesenha quando a faixa dela muda */
  onPlay: (i: number) => void;
  current?: boolean;
  /** a faixa atual está pausada: as barras sobre a capa ficam paradas */
  paused?: boolean;
  /** "Escolher o áudio" de uma faixa não encontrada (pelo número dela no download) */
  onChoose?: (index: number, opener: HTMLElement) => void;
}

export const TrackRow = memo(function Row({ track, playAt, onPlay, current, paused, onChoose }: RowProps) {
  const phone = usePhone();
  const s = STATUS[track.status];
  const showBar = track.status === "downloading" || track.status === "converting" || track.status === "tagging";
  const fraction = track.status === "downloading" ? track.progress : 1;
  const label = track.status === "downloading" ? `${s.label} ${percent(track.progress)}` : s.label;
  const audio = audioLine(track.audio);
  // o ícone só anima quando o estado muda: a lista aparece já com os ícones no lugar
  const [firstStatus] = useState(track.status);
  const [changed, setChanged] = useState(false);
  if (!changed && track.status !== firstStatus) setChanged(true);
  return (
    <li className={`track ${track.status === "downloading" ? "is-active" : ""} ${current ? "is-current" : ""}`}>
      {/* a capa no lugar do número; pronta, ela é o botão de tocar (o play aparece por cima) */}
      <span className={`track-cover${current ? " is-current" : ""}${current && paused ? " is-paused" : ""}`}>
        <Cover track={track} />
        {current && (
          <span className="eq" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        )}
        {playAt !== undefined && (
          <button type="button" className="track-play cover-play" onClick={() => onPlay(playAt)} aria-label={`Tocar ${track.title}`} title="Tocar">
            <Icon name="play" size={16} />
          </button>
        )}
      </span>
      <span className="track-main">
        <span className={`track-title ${track.status === "not_found" ? "muted" : ""}`}>{track.title}</span>
        <span className="track-artist muted">{track.artist}</span>
        {audio && (
          <span className="track-audio faint" title={audio}>
            {audio}
          </span>
        )}
      </span>
      <span className="track-album muted">{track.album}</span>
      <span className="track-dur num faint">{track.duration ? clock(track.duration) : ""}</span>
      <span className="track-status">
        <span className={`status tone-${s.tone}`} title={track.error || undefined}>
          {/* animação em CSS: com milhares de linhas, um componente animado por linha pesa */}
          <span key={track.status} className={`status-icon ${changed ? "is-new" : ""}`}>
            <Icon name={s.icon} size={16} className={s.spin ? "spin" : s.pulse ? "pulse" : ""} />
          </span>
          <span className="status-label">{label}</span>
        </span>
        {onChoose && canChooseAudio(track) && (
          <button
            type="button"
            className={`link-btn small track-choose${phone ? " phone-btn" : ""}`}
            aria-label={`Escolher o áudio de ${track.title}`}
            onClick={(e) => onChoose(track.index, e.currentTarget)}
          >
            Escolher o áudio
          </button>
        )}
        {showBar && (
          <span className="bar" aria-hidden="true">
            <motion.span
              className={`bar-fill ${track.status !== "downloading" ? "pulse" : ""}`}
              initial={false}
              animate={{ scaleX: fraction }}
              transition={{ type: "spring", stiffness: 120, damping: 24 }}
            />
          </span>
        )}
      </span>
    </li>
  );
});

export function TrackList({ tracks, onChoose }: { tracks: TrackState[]; onChoose?: RowProps["onChoose"] }) {
  const lib = useLibrary();
  const player = usePlayer();
  // faixas prontas que já estão na biblioteca, na ordem do download
  const ready = useMemo(
    () =>
      tracks
        .map((t) => ({ t, song: t.file && (t.status === "done" || t.status === "skipped") ? lib.byFile(t.file) : undefined }))
        .filter((x): x is { t: TrackState; song: LibrarySong } => !!x.song),
    [tracks, lib.byFile],
  );
  const position = useMemo(() => new Map(ready.map((x, i) => [x.t.index, i])), [ready]);
  const songs = useMemo(() => ready.map((x) => x.song), [ready]);
  // a lista que toca muda a cada evento do download; o clique lê a mais nova sem trocar a função
  const latest = useRef(songs);
  useLayoutEffect(() => {
    latest.current = songs;
  });
  const { playList } = player;
  const play = useCallback((i: number) => playList(latest.current, i, "Downloads"), [playList]);
  return (
    <div className="track-block">
      <div className="track track-head small faint" aria-hidden="true">
        <span />
        <span>Título</span>
        <span className="track-album">Álbum</span>
        <span className="track-dur">Tempo</span>
        <span>Estado</span>
      </div>
      <div className="track-scroll">
      <ol className="track-list" aria-label="Faixas">
        {tracks.map((t) => {
          const i = position.get(t.index);
          return (
            <TrackRow
              key={t.index}
              track={t}
              current={i !== undefined && player.current?.id === songs[i].id}
              paused={i !== undefined && player.current?.id === songs[i].id && !player.playing}
              playAt={i}
              onPlay={play}
              onChoose={onChoose}
            />
          );
        })}
      </ol>
      </div>
    </div>
  );
}
