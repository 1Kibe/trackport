import { motion } from "motion/react";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bytes, clock, percent } from "../format";
import { audioLine, canChooseAudio } from "../review/logic";
import { useLibrary } from "../library";
import { usePlayer } from "../player";
import type { LibrarySong, TrackState, TrackStatus } from "../types";
import { Icon, type IconName } from "./Icon";
import { COVERS } from "./covers";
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
  ignored: { label: "Ignorada", icon: "close", tone: "faint" },
};

export { COVERS };

/** "Só falhas": as que não vieram, porque a busca não achou ou o download falhou. */
export const failedTracks = (tracks: TrackState[]) => tracks.filter((t) => t.status === "failed" || t.status === "not_found");

/** A coluna Situação do desktop: o estado em texto, com a porcentagem ou o tamanho do arquivo. */
function situation(track: TrackState, size?: number): string {
  if (track.status === "downloading") return `${STATUS.downloading.label} · ${percent(track.progress)}`;
  const label = track.status === "done" ? "Pronta" : STATUS[track.status].label;
  const ready = track.status === "done" || track.status === "skipped";
  return ready && size ? `${label} · ${bytes(size)}` : label;
}

/** A cor do texto da situação (as outras ficam na cor da linha). */
const SITUATION_TONE: Partial<Record<TrackStatus, string>> = { not_found: "tone-danger", failed: "tone-danger", review: "tone-warn" };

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
  /** desktop: bytes do arquivo, se a faixa pronta já está na biblioteca */
  size?: number;
}

export const TrackRow = memo(function Row({ track, playAt, onPlay, current, paused, onChoose, size }: RowProps) {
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
  const className = `track ${track.status === "downloading" ? "is-active" : ""} ${current ? "is-current" : ""}`;
  // a capa no lugar do número; pronta, ela é o botão de tocar (o play aparece por cima)
  const cover = (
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
  );
  const audioText = audio && (
    <span className="track-audio faint" title={audio}>
      {audio}
    </span>
  );
  if (!phone) {
    // desktop: título, situação e, no fim, o que há para fazer ou o desenho do estado. A linha do áudio vai
    // embaixo da situação, para a linha continuar com duas
    const downloading = track.status === "downloading";
    return (
      <li className={className}>
        <span className="track-tit">
          {cover}
          <span className="track-main">
            <span className="track-title">{track.title}</span>
            <span className="track-artist muted">{track.artist}</span>
          </span>
        </span>
        <span className="track-sit">
          <span className={`num ${SITUATION_TONE[track.status] ?? ""}`} title={track.error || undefined}>
            {situation(track, size)}
          </span>
          {audioText}
        </span>
        <span className="track-end">
          {onChoose && canChooseAudio(track) ? (
            <button type="button" className="job-btn track-choose" aria-label={`Escolher áudio de ${track.title}`} onClick={(e) => onChoose(track.index, e.currentTarget)}>
              Escolher áudio
            </button>
          ) : (
            <span key={track.status} className={`status-icon tone-${s.tone} ${changed ? "is-new" : ""}`}>
              <Icon name={downloading ? "loader" : s.icon} size={19} className={downloading || s.spin ? "spin" : s.pulse ? "pulse" : ""} />
            </span>
          )}
        </span>
      </li>
    );
  }
  return (
    <li className={className}>
      {cover}
      <span className="track-main">
        <span className={`track-title ${track.status === "not_found" ? "muted" : ""}`}>{track.title}</span>
        <span className="track-artist muted">{track.artist}</span>
        {audioText}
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
            className="link-btn small track-choose phone-btn"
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
  const phone = usePhone();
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
    <div className={phone ? "track-block" : "track-block dl-list"}>
      <div className="track track-head small faint" aria-hidden="true">
        {phone ? (
          <>
            <span />
            <span>Título</span>
            <span className="track-album">Álbum</span>
            <span className="track-dur">Tempo</span>
            <span>Estado</span>
          </>
        ) : (
          <>
            <span>Título</span>
            <span>Situação</span>
            <span />
          </>
        )}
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
              size={i === undefined ? undefined : songs[i].size}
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
