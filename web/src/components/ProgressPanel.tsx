import { useEffect, useState } from "react";
import { bytes, clock, quality, speed } from "../format";
import type { Job, Settings } from "../types";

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

/** Os números do download, na seção "Detalhes" do cartão. */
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
          <dd className={`num ${st.tone ? `tone-${st.tone}` : ""}`}>{st.value}</dd>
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
        <span className="num">{settings ? quality(settings.bitrate) : "—"}</span>
      </div>
      <div className="kv">
        <span className="muted">Tags e capa</span>
        <span>ID3 v2.3 · até 1200 px</span>
      </div>
    </>
  );
}

/** Números, formato e tags numa seção que abre dentro do cartão do download. */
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
