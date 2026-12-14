import { motion } from "motion/react";
import { useCallback, useRef, useState } from "react";
import { ANDROID } from "../android";
import { api } from "../api";
import { apiMessage } from "../components/AudioOptions";
import { Icon, type IconName } from "../components/Icon";
import { JobActions } from "../components/JobActions";
import { glass, usePhone } from "../components/phone";
import { LinkForm } from "../components/LinkForm";
import { ListJobNotes } from "../components/ListJobNotes";
import { type HeadAction, PageHead } from "../components/PageHead";
import type { ChipItem } from "../components/pageHeadLogic";
import { JobDetails } from "../components/ProgressPanel";
import { ReviewNotice } from "../components/ReviewNotice";
import { useSwapFade } from "../components/swapFade";
import { SwapQueueCard } from "../components/SwapQueueCard";
import { failedTracks, TrackList } from "../components/TrackList";
import { plural, totalDuration } from "../format";
import { useReview } from "../review/context";
import { jobReviewIds, noticeDetail, orphanPending } from "../review/logic";
import { ACTIVE_JOB, type Health, type Job, type Settings } from "../types";
import { SHORT_SCREEN, useScrollFade } from "../components/scrollFade";
import { useSoloScroll } from "../components/soloScroll";
import { useMedia } from "../useMedia";
import { countLabels, jobCounts, jobLine, jobOrigin, jobProgress, STATE_LABEL } from "./jobLine";

/** Downloads à vista nos chips do desktop; os demais ficam em "Mais". */
const DESK_CHIPS = 6;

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

/** O ícone do chip no desktop: o terminado leva o ✓; baixando, só o número basta. */
const DESK_ICON: Partial<Record<Job["status"], IconName>> = { resolving: "loader", paused: "pause", done: "check", failed: "alert", cancelled: "close" };

/** O chip do download no desktop: o nome e, enquanto ele anda, quantas de quantas ("12/40"). */
function deskChip(j: Job): ChipItem {
  const counted = j.reading ?? (ACTIVE_JOB.includes(j.status) && j.summary.total ? j.summary : null);
  return { ...jobChip(j), icon: DESK_ICON[j.status], spin: j.status === "resolving", count: counted ? `${counted.done}/${counted.total}` : undefined };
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
  // "Só falhas" guarda um download só, o último em que foi ligado: os outros mostram tudo, e voltando a
  // ele o filtro continua ligado
  const [failedFor, setFailedFor] = useState("");
  // celular deitado: resumo e músicas rolam juntos dentro do card parado, com as bordas esmaecendo
  const body = useRef<HTMLDivElement>(null);
  const short = useMedia(SHORT_SCREEN);
  useScrollFade(body, "y", job?.id, phone && short);
  const root = useRef<HTMLDivElement>(null);
  useSwapFade(root, jobId);
  // pendências que nenhum download da lista conhece (ficaram de antes de reiniciar): sempre alcançáveis
  const orphans = orphanPending(rev.waiting, jobs);

  const running = jobs.filter((j) => ACTIVE_JOB.includes(j.status)).length;
  const done = jobs.length - running;
  const info = jobs.length
    ? [running ? `${plural(running, "em andamento", "em andamento")}` : "", done ? plural(done, "concluído", "concluídos") : ""].filter(Boolean).join(" · ")
    : "Nenhum download nesta sessão";

  const items = jobs.map(phone ? jobChip : deskChip);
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
      // no desktop os chips já dizem quantos há e como estão
      info={phone ? info : undefined}
      actions={actions}
      row={
        job && items.length > 1
          ? { selected: job.id, fixed: items.slice(0, phone ? 2 : DESK_CHIPS), menu: items, label: "Mais", ariaLabel: "Downloads desta sessão", onPick: onSelect }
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
        {phone ? (
          <section className={`panel list-card ${glass(phone, "soft")} empty`}>
            <Icon name="download" size={28} className="faint" />
            <p className="muted">Nada baixando agora</p>
            <a className="empty-link" href="#/inicio">
              Ir para o Início
            </a>
          </section>
        ) : (
          <section className={`dl-empty ${glass(phone, "soft")}`}>
            <Icon name="download" size={24} className="faint" />
            <p className="muted">Nenhum download nesta sessão. Cole um link acima para começar.</p>
          </section>
        )}
      </div>
    );
  }

  const tracks = job.tracks ?? [];
  const finished = isFinished(job);
  const reviewIds = jobReviewIds(job);
  const mine = rev.waiting.filter((i) => reviewIds.includes(i.id));
  const jc = jobCounts(job);
  const counts = countLabels(jc);
  const failedCount = jc.failed;
  const name = job.name || (finished ? "Playlist não lida" : "Lendo a lista de faixas…");

  const art = [0, 1, 2, 3].map((i) =>
    tracks[i]?.cover_url ? <img key={i} src={tracks[i].cover_url} alt="" referrerPolicy="no-referrer" /> : <span key={i} className={`art-${i}`} />,
  );
  const removeButton = finished && (
    <motion.button
      type="button"
      className={phone ? "act-btn" : "job-btn job-btn-icon"}
      aria-label="Remover da lista (os arquivos ficam no disco)"
      title="Remover da lista (os arquivos ficam no disco)"
      whileTap={{ scale: 0.94 }}
      onClick={() => api.remove(job.id)}
    >
      <Icon name="trash" size={18} />
    </motion.button>
  );
  const countsRow = (
    <div className="job-counts num" aria-label="Contagem do download">
      <span className="job-count ok">{counts.done}</span>
      <span className={`job-count${failedCount > 0 ? " bad" : ""}`}>{counts.failed}</span>
      <span className="job-count">{counts.queued}</span>
    </div>
  );
  const jobNotes = (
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
  );

  // desktop: o cartão do download com os botões dele e, soltas no vidro, as músicas em tabela
  if (!phone) {
    const bar = jobProgress(job);
    const onlyFailed = failedFor === job.id;
    const shown = onlyFailed ? failedTracks(tracks) : tracks;
    return (
      <div ref={root} className="downloads">
        {head}
        <section data-swap="" className={`job-card ${glass(phone, "soft")}`} aria-labelledby="job-title">
          <header className="dl-top">
            <div className="dl-mosaic" aria-hidden="true">
              {art}
            </div>
            <div className="dl-meta">
              <h2 id="job-title" className="dl-name" title={name}>
                {name}
              </h2>
              <span className="dl-origin muted ellipsis">{jobOrigin(job)}</span>
            </div>
            {finished ? (
              removeButton
            ) : (
              <div className="job-actions">
                <JobActions key={job.id} job={job} labels />
              </div>
            )}
          </header>
          <span className="bar dl-bar" aria-hidden="true">
            <span className="bar-fill" style={{ transform: `scaleX(${bar.fraction})` }} />
          </span>
          <p className="dl-bar-text num muted">
            <span>{bar.left}</span>
            <span className={job.status === "failed" ? "tone-danger" : undefined}>{bar.right}</span>
          </p>
          {/* antes de haver faixa, seriam três zeros */}
          {job.summary.total > 0 && countsRow}
          {jobNotes}
          <JobDetails job={job} settings={settings} />
        </section>
        {notes}
        {tracks.length > 0 && (
          <section data-swap="" className="dl-songs" aria-labelledby="dl-songs-title">
            <div className="sec-head">
              <h2 id="dl-songs-title">Músicas</h2>
              <button type="button" className="sec-link" aria-pressed={onlyFailed} onClick={() => setFailedFor(onlyFailed ? "" : job.id)}>
                Só falhas
              </button>
            </div>
            {shown.length > 0 ? (
              <TrackList tracks={shown} onChoose={choose} />
            ) : (
              <p className={`dl-none muted ${glass(phone, "soft")}`}>Nenhuma falha neste download.</p>
            )}
          </section>
        )}
      </div>
    );
  }

  const minutes = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  return (
    <div ref={root} className="downloads">
      {head}
      {notes}

      <div className="downloads-grid">
        <section ref={soloRef} className={`panel list-card ${glass(phone, "soft")} job`} aria-labelledby="job-title">
          {/* só tem caixa no celular deitado: o card fica parado e isto rola (ver .job-body em layout.css) */}
          <div ref={body} data-swap="" className="job-body">
            <header className="job-header">
              <div className="job-art" aria-hidden="true">
                {art}
              </div>
              <div className="job-meta">
                <span className="eyebrow">{job.dest == null ? "Playlist" : "Música"}</span>
                <h2 id="job-title" className="job-name">
                  {name}
                </h2>
                {tracks.length > 0 && (
                  <span className="small muted ellipsis">
                    {job.dest == null && `${plural(tracks.length, "faixa", "faixas")} · `}
                    {totalDuration(minutes)}
                    {job.dest && ` · em ${job.dest}`}
                  </span>
                )}
              </div>
              <span className={`state-chip ${job.status}`}>
                <span className={`dot ${job.status === "running" || job.reading ? "pulse" : ""}`} />
                {job.reading && job.status === "resolving" ? "Lendo" : STATE_LABEL[job.status]}
              </span>
              {removeButton}
            </header>

            <div className="job-sum small muted">
              <span className="bar" aria-hidden="true">
                <span className="bar-fill" style={{ transform: `scaleX(${jobProgress(job).fraction})` }} />
              </span>
              <span className="ellipsis">{jobLine(job)}</span>
            </div>
            {countsRow}

            {jobNotes}
            <JobDetails job={job} settings={settings} />
            {tracks.length > 0 && <TrackList tracks={tracks} onChoose={choose} />}
          </div>
        </section>
      </div>
    </div>
  );
}
