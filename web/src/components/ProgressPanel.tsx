import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { bytes, clock, percent, quality, speed } from "../format";
import type { Job, Settings } from "../types";
import { useScrollFade } from "./scrollFade";

const C = 2 * Math.PI * 54;

function useElapsed(job: Job): number {
  const live = job.status === "running" && job.started_at;
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, [live]);
  if (!job.started_at) return 0;
  return (job.finished_at ?? (live ? now : job.started_at + job.summary.elapsed)) - job.started_at;
}

/** Os números do download (os mesmos no painel largo e nos detalhes das telas estreitas). */
function jobStats(job: Job, elapsed: number) {
  const s = job.summary;
  const running = job.status === "running";
  return [
    { label: "Baixadas", value: `${s.done} / ${s.total}` },
    { label: "Não encontradas", value: String(s.not_found), tone: s.not_found ? "warn" : "" },
    ...(s.review ? [{ label: "Para conferir", value: String(s.review), tone: "warn" }] : []),
    // lista colada: músicas que o Spotify não respondeu (não viram remoção; dá para tentar de novo)
    ...(job.unread?.length ? [{ label: "Não lidas", value: String(job.unread.length), tone: "warn" }] : []),
    { label: "Tempo decorrido", value: clock(elapsed) },
    { label: "Restante", value: running && s.eta ? `≈ ${clock(s.eta)}` : "—" },
    { label: "Velocidade", value: running ? speed(s.speed) : "—" },
    { label: "Tamanho", value: bytes(s.size) },
    // atualizar com "Sim, remover": quantas saíram da pasta da playlist (continuam em Todas as músicas)
    ...(job.removed ? [{ label: "Saíram da playlist", value: String(job.removed) }] : []),
  ];
}

function Stats({ job, elapsed }: { job: Job; elapsed: number }) {
  return (
    <dl className="stats">
      {jobStats(job, elapsed).map((st) => (
        <div key={st.label}>
          <dt className="small faint">{st.label}</dt>
          <dd className={`mono ${st.tone ? `tone-${st.tone}` : ""}`}>{st.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Format({ settings }: { settings: Settings | null }) {
  return (
    <>
      <div className="kv">
        <span className="muted">Formato</span>
        <span className="mono">{settings ? quality(settings.bitrate) : "—"}</span>
      </div>
      <div className="kv">
        <span className="muted">Tags e capa</span>
        <span>ID3 v2.3 · até 1200 px</span>
      </div>
    </>
  );
}

/** Telas estreitas, sem o painel de progresso: números, formato e tags numa seção do card do job. */
export function JobDetails({ job, settings }: { job: Job; settings: Settings | null }) {
  const elapsed = useElapsed(job);
  return (
    <details className="job-details">
      <summary>Detalhes do download</summary>
      <div className="job-details-body">
        <Stats job={job} elapsed={elapsed} />
        <Format settings={settings} />
      </div>
    </details>
  );
}

export function ProgressPanel({ job, settings }: { job: Job; settings: Settings | null }) {
  const s = job.summary;
  const elapsed = useElapsed(job);
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref);
  // Um card só, que fica parado: em janela baixa rola o que está dentro dele. Card que se move com a
  // rolagem deixa o vidro do fundo um quadro atrás da borda (a rolagem do navegador anda antes do canvas).
  return (
    <aside className="side-panels" aria-label="Progresso geral">
      <section className="panel glass pane progress-card">
        <div ref={ref} className="progress-body">
          <h2 className="eyebrow">Progresso</h2>
          <div className="ring">
            <svg viewBox="0 0 128 128" role="img" aria-label={`${percent(s.progress)} concluído`}>
              <circle cx="64" cy="64" r="54" className="ring-track" />
              <motion.circle
                cx="64"
                cy="64"
                r="54"
                className="ring-fill"
                strokeDasharray={C}
                initial={false}
                animate={{ strokeDashoffset: C * (1 - s.progress) }}
                transition={{ type: "spring", stiffness: 60, damping: 20 }}
              />
            </svg>
            <div className="ring-label">
              <span className="ring-value mono">{percent(s.progress)}</span>
              <span className="small muted">
                {s.done} de {s.total} faixas
              </span>
            </div>
          </div>
          <Stats job={job} elapsed={elapsed} />
          <div className="progress-format">
            <Format settings={settings} />
          </div>
        </div>
      </section>
    </aside>
  );
}
