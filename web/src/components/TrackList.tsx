import { AnimatePresence, motion } from "motion/react";
import { memo, useState } from "react";
import { clock, percent } from "../format";
import type { TrackState, TrackStatus } from "../types";
import { Icon, type IconName } from "./Icon";

const STATUS: Record<TrackStatus, { label: string; icon: IconName; tone: string; spin?: boolean; pulse?: boolean }> = {
  queued: { label: "Na fila", icon: "clock", tone: "faint" },
  searching: { label: "Buscando", icon: "search", tone: "muted", pulse: true },
  downloading: { label: "Baixando", icon: "download", tone: "accent" },
  converting: { label: "Convertendo", icon: "loader", tone: "text", spin: true },
  tagging: { label: "Gravando tags", icon: "loader", tone: "text", spin: true },
  done: { label: "Pronto", icon: "check", tone: "ok" },
  skipped: { label: "Já existia", icon: "check", tone: "ok" },
  not_found: { label: "Não encontrada", icon: "alert", tone: "warn" },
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

const Row = memo(function Row({ track }: { track: TrackState }) {
  const s = STATUS[track.status];
  const showBar = track.status === "downloading" || track.status === "converting" || track.status === "tagging";
  const fraction = track.status === "downloading" ? track.progress : 1;
  const label = track.status === "downloading" ? `${s.label} ${percent(track.progress)}` : s.label;
  return (
    <li className={`track ${track.status === "downloading" ? "is-active" : ""}`}>
      <span className="track-n mono faint">{track.index + 1}</span>
      <Cover track={track} />
      <span className="track-main">
        <span className={`track-title ${track.status === "not_found" ? "muted" : ""}`}>{track.title}</span>
        <span className="track-artist muted">{track.artist}</span>
      </span>
      <span className="track-album muted">{track.album}</span>
      <span className="track-dur mono faint">{track.duration ? clock(track.duration) : ""}</span>
      <span className="track-status">
        <span className={`status tone-${s.tone}`} title={track.error || undefined}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={track.status}
              className="status-icon"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={{ duration: 0.18 }}
            >
              <Icon name={s.icon} size={16} className={s.spin ? "spin" : s.pulse ? "pulse" : ""} />
            </motion.span>
          </AnimatePresence>
          <span className="status-label">{label}</span>
        </span>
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

export function TrackList({ tracks }: { tracks: TrackState[] }) {
  return (
    <>
      <div className="track track-head small faint" aria-hidden="true">
        <span>#</span>
        <span />
        <span>Título</span>
        <span className="track-album">Álbum</span>
        <span className="track-dur">Tempo</span>
        <span>Estado</span>
      </div>
      <ol className="track-list" aria-label="Faixas">
        {tracks.map((t) => (
          <Row key={t.index} track={t} />
        ))}
      </ol>
    </>
  );
}
