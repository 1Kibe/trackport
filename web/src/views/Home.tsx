import { motion } from "motion/react";
import { useRef } from "react";
import { deviceWord } from "../android";
import { Favorites } from "../components/Favorites";
import { LinkForm } from "../components/LinkForm";
import { Icon } from "../components/Icon";
import { plural } from "../format";
import type { Job, Settings } from "../types";

const SOURCES = [
  { name: "Spotify", color: "#1ED760" },
  { name: "Deezer", color: "#A238FF" },
  { name: "YouTube Music", color: "#FF3B30" },
];

const STATUS_TEXT: Record<Job["status"], string> = {
  resolving: "preparando",
  running: "baixando",
  paused: "pausado",
  done: "concluído",
  failed: "falhou",
  cancelled: "cancelado",
};

interface Props {
  jobs: Job[];
  settings: Settings | null;
  onCreated: (job: Job) => void;
  onOpen: (job: Job) => void;
  onConfigure: () => void;
}

export function Home({ jobs, settings, onCreated, onOpen, onConfigure }: Props) {
  const linkInput = useRef<HTMLInputElement>(null);
  return (
    <div className="home">
      <section className="hero glass pane">
        <h1>
          Cole um link.
          <br />
          Leve a playlist.
        </h1>
        <p className="muted lead">Spotify, Deezer ou YouTube Music em MP3, com capa e tags, salvos direto no seu {deviceWord()}.</p>
        <LinkForm size="large" onCreated={onCreated} inputRef={linkInput} acceptShared />
        <div className="sources small muted">
          <span>Funciona com</span>
          {SOURCES.map((s) => (
            <span key={s.name} className="chip">
              <span className="dot" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
        <Favorites
          settings={settings}
          onCreated={onCreated}
          onConfigure={onConfigure}
          onFocusLink={() => linkInput.current?.focus()}
        />
      </section>

      {jobs.length > 0 && (
        <section className="recent" aria-labelledby="recent-title">
          <h2 id="recent-title" className="eyebrow pill glass">
            Nesta sessão
          </h2>
          <motion.ul className="recent-grid" initial="hidden" animate="show" variants={{ show: { transition: { staggerChildren: 0.05 } } }}>
            {jobs.map((job) => (
              <motion.li
                key={job.id}
                variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                <motion.button type="button" className="recent-card glass" onClick={() => onOpen(job)} whileTap={{ scale: 0.98 }}>
                  <span className="recent-icon">
                    <Icon name={job.status === "done" ? "check" : job.status === "failed" ? "alert" : "download"} />
                  </span>
                  <span className="recent-text">
                    <span className="recent-name">{job.name || job.link}</span>
                    <span className="small muted">
                      {job.summary.total ? `${plural(job.summary.done, "faixa", "faixas")} de ${job.summary.total} · ` : ""}
                      {STATUS_TEXT[job.status]}
                    </span>
                  </span>
                  <Icon name="arrowRight" size={16} className="faint" />
                </motion.button>
              </motion.li>
            ))}
          </motion.ul>
        </section>
      )}
    </div>
  );
}
