import { motion } from "motion/react";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { LinkForm } from "../components/LinkForm";
import { ListJobNotes } from "../components/ListJobNotes";
import { ProgressPanel } from "../components/ProgressPanel";
import { ReviewNotice } from "../components/ReviewNotice";
import { SwapQueueCard } from "../components/SwapQueueCard";
import { TrackList } from "../components/TrackList";
import { plural, totalDuration } from "../format";
import { useReview } from "../review/context";
import { jobReviewIds, noticeDetail, orphanPending } from "../review/logic";
import type { Health, Job, Settings } from "../types";

const STATE_LABEL: Record<Job["status"], string> = {
  resolving: "Preparando",
  running: "Baixando",
  paused: "Pausado",
  done: "Concluído",
  failed: "Falhou",
  cancelled: "Cancelado",
};

interface Props {
  job: Job | null;
  jobs: Job[];
  health: Health | null;
  settings: Settings | null;
  onCreated: (job: Job) => void;
  onSelect: (id: string) => void;
}

export function Downloads({ job, jobs, health, settings, onCreated, onSelect }: Props) {
  const rev = useReview();
  // pendências que nenhum download da lista conhece (ficaram de antes de reiniciar): sempre alcançáveis
  const orphans = orphanPending(rev.waiting, jobs);
  const orphanNotice = (
    <ReviewNotice
      count={orphans.length}
      detail={`${orphans.length === 1 ? "Ela ficou" : "Elas ficaram"} de um download anterior. Você pode escolher agora ou depois.`}
      onOpen={(el) => rev.openReview(orphans.map((i) => i.id), el)}
    />
  );
  if (!job) {
    return (
      <div className="downloads-empty">
        <LinkForm onCreated={onCreated} />
        {orphanNotice}
        <SwapQueueCard />
        <div className="empty glass pane">
          <Icon name="download" size={28} className="faint" />
          <p className="muted">Nenhum download nesta sessão. Cole um link acima para começar.</p>
        </div>
      </div>
    );
  }

  const tracks = job.tracks ?? [];
  const minutes = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  const finished = job.status === "done" || job.status === "failed" || job.status === "cancelled";
  const reviewIds = jobReviewIds(job);
  const mine = rev.waiting.filter((i) => reviewIds.includes(i.id));

  return (
    <div className="downloads">
      <LinkForm onCreated={onCreated} />
      {orphanNotice}
      <SwapQueueCard />

      {jobs.length > 1 && (
        <div className="job-tabs" role="tablist" aria-label="Downloads desta sessão">
          {jobs.map((j) => (
            <button
              key={j.id}
              type="button"
              role="tab"
              aria-selected={j.id === job.id}
              className="job-tab"
              onClick={() => onSelect(j.id)}
            >
              {j.name || (["done", "failed", "cancelled"].includes(j.status) ? "Playlist não lida" : "Preparando…")}
            </button>
          ))}
        </div>
      )}

      <div className="downloads-grid">
        <section className="panel glass pane job" aria-labelledby="job-title">
          <header className="job-header">
            <div className="job-art" aria-hidden="true">
              {[0, 1, 2, 3].map((i) =>
                tracks[i]?.cover_url ? (
                  <img key={i} src={tracks[i].cover_url} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <span key={i} className={`art-${i}`} />
                ),
              )}
            </div>
            <div className="job-meta">
              <span className="eyebrow">Playlist</span>
              <h1 id="job-title">{job.name || (finished ? "Playlist não lida" : "Lendo a lista de faixas…")}</h1>
              {tracks.length > 0 && (
                <span className="small muted">
                  {plural(tracks.length, "faixa", "faixas")} · {totalDuration(minutes)}
                </span>
              )}
              {job.outdir && (
                <span className="small faint mono path" title={job.outdir}>
                  {job.outdir}
                </span>
              )}
            </div>
            <span className={`state-chip ${job.status}`}>
              <span className={`dot ${job.status === "running" || job.reading ? "pulse" : ""}`} />
              {job.reading && job.status === "resolving" ? "Lendo" : STATE_LABEL[job.status]}
            </span>
            {finished && (
              <motion.button
                type="button"
                className="btn-ghost icon-only"
                aria-label="Remover da lista (os arquivos ficam no disco)"
                title="Remover da lista (os arquivos ficam no disco)"
                whileTap={{ scale: 0.96 }}
                onClick={() => api.remove(job.id)}
              >
                <Icon name="trash" size={16} />
              </motion.button>
            )}
          </header>

          {job.status === "failed" && job.error && (
            <p className="job-error" role="alert">
              <Icon name="alert" size={16} /> {job.error}
            </p>
          )}
          <ListJobNotes job={job} local={health?.local ?? false} onCreated={onCreated} />
          <ReviewNotice count={mine.length} detail={noticeDetail(job.summary)} onOpen={(el) => rev.openReview(mine.map((i) => i.id), el)} />
          {tracks.length > 0 && <TrackList tracks={tracks} />}
        </section>

        <ProgressPanel job={job} health={health} settings={settings} />
      </div>
    </div>
  );
}
