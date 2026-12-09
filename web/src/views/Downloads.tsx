import { motion } from "motion/react";
import { useCallback, useRef, useState } from "react";
import { ANDROID } from "../android";
import { api } from "../api";
import { apiMessage } from "../components/AudioOptions";
import { Icon } from "../components/Icon";
import { glass, usePhone } from "../components/phone";
import { LinkForm } from "../components/LinkForm";
import { ListJobNotes } from "../components/ListJobNotes";
import { type HeadAction, PageHead } from "../components/PageHead";
import type { ChipItem } from "../components/pageHeadLogic";
import { JobDetails, ProgressPanel } from "../components/ProgressPanel";
import { ReviewNotice } from "../components/ReviewNotice";
import { SwapQueueCard } from "../components/SwapQueueCard";
import { TrackList } from "../components/TrackList";
import { clock, percent, plural, speed, totalDuration } from "../format";
import { useReview } from "../review/context";
import { jobReviewIds, noticeDetail, orphanPending } from "../review/logic";
import { ACTIVE_JOB, type Health, type Job, type Settings } from "../types";
import { SHORT_SCREEN, useScrollFade } from "../components/scrollFade";
import { useSoloScroll } from "../components/soloScroll";
import { useMedia } from "../useMedia";
import { countLabels, jobCounts, jobLine } from "./jobLine";

const STATE_LABEL: Record<Job["status"], string> = {
  resolving: "Preparando",
  running: "Baixando",
  paused: "Pausado",
  done: "Concluído",
  failed: "Falhou",
  cancelled: "Cancelado",
};

const isFinished = (j: Job) => !ACTIVE_JOB.includes(j.status);
const jobName = (j: Job) => j.name || (isFinished(j) ? "Playlist não lida" : "Preparando…");

/** Texto curto do estado de um download, para o menu "Mais". */
function jobNote(j: Job): string {
  if (j.status === "done") return "pronta";
  if (j.status === "failed") return "falhou";
  if (j.status === "cancelled") return "cancelada";
  if (j.status === "paused") return "pausada";
  if (j.reading) return `lendo ${j.reading.done} de ${j.reading.total}`;
  if (j.status === "resolving") return "preparando";
  return `${j.summary.done} de ${j.summary.total}`;
}

function jobChip(j: Job): ChipItem {
  const active = j.status === "running" || j.status === "resolving";
  return {
    id: j.id,
    label: jobName(j),
    icon: active ? "loader" : j.status === "paused" ? "pause" : undefined,
    spin: active,
    note: jobNote(j),
    progress: ACTIVE_JOB.includes(j.status) ? (j.reading ? (j.reading.total ? j.reading.done / j.reading.total : 0) : j.summary.progress) : undefined,
  };
}

interface Props {
  job: Job | null;
  jobs: Job[];
  health: Health | null;
  settings: Settings | null;
  onCreated: (job: Job) => void;
  onSelect: (id: string) => void;
}

export function Downloads({ job, jobs, health, settings, onCreated, onSelect }: Props) {
  const phone = usePhone();
  const soloRef = useSoloScroll();
  const rev = useReview();
  const [opening, setOpening] = useState(false);
  // "Escolher o áudio" de uma não encontrada: vira pendência e a janela de escolha abre com ela
  const [chooseError, setChooseError] = useState<{ job: string; text: string } | null>(null);
  const jobId = job?.id ?? "";
  const { chooseAudio } = rev;
  const choose = useCallback(
    (index: number, opener: HTMLElement) => {
      setChooseError(null);
      chooseAudio(() => api.jobTrackChoose(jobId, index), opener).catch((e) => setChooseError({ job: jobId, text: apiMessage(e) }));
    },
    [chooseAudio, jobId],
  );
  const wide = useMedia("(min-width: 1241px)");
  // celular deitado: resumo e músicas rolam juntos dentro do card parado, com as bordas esmaecendo
  const body = useRef<HTMLDivElement>(null);
  useScrollFade(body, "y", job?.id, useMedia(SHORT_SCREEN));
  // pendências que nenhum download da lista conhece (ficaram de antes de reiniciar): sempre alcançáveis
  const orphans = orphanPending(rev.waiting, jobs);

  const running = jobs.filter((j) => ACTIVE_JOB.includes(j.status)).length;
  const done = jobs.length - running;
  const info = jobs.length
    ? [running ? `${plural(running, "em andamento", "em andamento")}` : "", done ? plural(done, "concluído", "concluídos") : ""].filter(Boolean).join(" · ")
    : "Nenhum download nesta sessão";

  const items = jobs.map(jobChip);
  const actions: HeadAction[] = [];
  // no celular não há explorador de arquivos para abrir a pasta
  if (job && health?.local && !ANDROID && job.outdir) {
    actions.push({
      key: "folder",
      icon: "folder",
      label: "Abrir pasta",
      disabled: opening,
      onClick: async () => {
        setOpening(true);
        try {
          await api.openFolder(job.id);
        } finally {
          setOpening(false);
        }
      },
    });
  }
  const head = (
    <PageHead
      title="Downloads"
      info={info}
      actions={actions}
      row={
        job && items.length > 1
          ? { selected: job.id, fixed: items.slice(0, 2), menu: items, label: "Mais", ariaLabel: "Downloads desta sessão", onPick: onSelect }
          : undefined
      }
    >
      <LinkForm size="inline" onCreated={onCreated} />
    </PageHead>
  );
  const notes = (
    <div className="notes">
      <ReviewNotice
        count={orphans.length}
        detail={`${orphans.length === 1 ? "Ela ficou" : "Elas ficaram"} de um download anterior. Você pode escolher agora ou depois.`}
        onOpen={(el) => rev.openReview(orphans.map((i) => i.id), el)}
      />
      <SwapQueueCard />
    </div>
  );

  if (!job) {
    return (
      <div className="downloads">
        {head}
        {notes}
        <section className={`panel list-card ${glass(phone, "soft")} empty`}>
          <Icon name="download" size={28} className="faint" />
          <p className="muted">{phone ? "Nada baixando agora" : "Nenhum download nesta sessão. Cole um link acima para começar."}</p>
          {phone && (
            <a className="empty-link" href="#/inicio">
              Ir para o Início
            </a>
          )}
        </section>
      </div>
    );
  }

  const tracks = job.tracks ?? [];
  const minutes = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  const finished = isFinished(job);
  const reviewIds = jobReviewIds(job);
  const mine = rev.waiting.filter((i) => reviewIds.includes(i.id));
  const s = job.summary;
  const fraction = job.reading ? (job.reading.total ? job.reading.done / job.reading.total : 0) : s.progress;
  const live = job.status === "running";
  const parts = [
    `${s.done} de ${s.total}`,
    percent(fraction),
    live ? speed(s.speed) : "",
    live && s.eta ? `≈ ${clock(s.eta)}` : "",
    s.not_found ? `${plural(s.not_found, "não encontrada", "não encontradas")}` : "",
    s.review ? `${s.review} para conferir` : "",
  ].filter(Boolean);
  const jc = jobCounts(job);
  const counts = countLabels(jc);
  const failedCount = jc.failed;

  return (
    <div className="downloads">
      {head}
      {notes}

      <div className="downloads-grid">
        <section ref={soloRef} className={`panel list-card ${glass(phone, "soft")} job`} aria-labelledby="job-title">
          {/* só tem caixa no celular deitado: o card fica parado e isto rola (ver .job-body em layout.css) */}
          <div ref={body} className="job-body">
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
                <h2 id="job-title" className="job-name">
                  {job.name || (finished ? "Playlist não lida" : "Lendo a lista de faixas…")}
                </h2>
                {tracks.length > 0 && (
                  <span className="small muted ellipsis">
                    {plural(tracks.length, "faixa", "faixas")} · {totalDuration(minutes)}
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
                  className="act-btn"
                  aria-label="Remover da lista (os arquivos ficam no disco)"
                  title="Remover da lista (os arquivos ficam no disco)"
                  whileTap={{ scale: 0.94 }}
                  onClick={() => api.remove(job.id)}
                >
                  <Icon name="trash" size={18} />
                </motion.button>
              )}
            </header>

            <div className="job-sum small muted">
              <span className="bar" aria-hidden="true">
                <span className="bar-fill" style={{ transform: `scaleX(${fraction})` }} />
              </span>
              <span className="ellipsis">{phone ? jobLine(job) : parts.join(" · ")}</span>
            </div>
            {phone && (
              <div className="job-counts num" aria-label="Contagem do download">
                <span className="job-count ok">{counts.done}</span>
                <span className={`job-count${failedCount > 0 ? " bad" : ""}`}>{counts.failed}</span>
                <span className="job-count">{counts.queued}</span>
              </div>
            )}

            <div className="job-notes">
              {job.status === "failed" && job.error && (
                <p className="job-error" role="alert">
                  <Icon name="alert" size={16} /> {job.error}
                </p>
              )}
              <ListJobNotes job={job} local={health?.local ?? false} onCreated={onCreated} />
              <ReviewNotice count={mine.length} detail={noticeDetail(job.summary)} onOpen={(el) => rev.openReview(mine.map((i) => i.id), el)} />
              {chooseError?.job === job.id && (
                <p className="job-error" role="alert">
                  <Icon name="alert" size={16} /> {chooseError.text}
                </p>
              )}
            </div>
            {!wide && <JobDetails job={job} settings={settings} />}
            {tracks.length > 0 && <TrackList tracks={tracks} onChoose={choose} />}
          </div>
        </section>

        {wide && <ProgressPanel job={job} settings={settings} />}
      </div>
    </div>
  );
}
