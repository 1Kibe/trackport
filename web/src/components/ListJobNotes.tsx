// O que um download mostra além das faixas: a leitura da lista colada, as músicas que não deu para
// ler (com Tentar de novo), as que saíram da lista (só saem da playlist se a pessoa confirmar), o
// aviso de playlist não salva, o guia certo para o código do erro e o lembrete de playlist privada.
import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { plural } from "../format";
import { guideFor, reminders, reminderText, remindsFor, spotifyPlaylistId } from "../lists/logic";
import { useLibrary } from "../library";
import type { Job } from "../types";
import { Icon } from "./Icon";
import { usePlaylistUpdate } from "./PlaylistUpdate";

const SHOW = 6;
const FINISHED: Job["status"][] = ["done", "failed", "cancelled"];

function Names({ items }: { items: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOW);
  return (
    <ul className="update-list small muted">
      {shown.map((t, i) => (
        <li key={`${i}-${t}`}>{t}</li>
      ))}
      {items.length > SHOW && !all && (
        <li>
          <button type="button" className="link-btn" onClick={() => setAll(true)}>
            e mais {items.length - SHOW}
          </button>
        </li>
      )}
    </ul>
  );
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Texto do estado de leitura: "Lendo 57 de 238" (ou esperando a vez de outra lista). */
export function readingText(reading: NonNullable<Job["reading"]>): string {
  return reading.waiting && reading.done === 0 ? "Esperando outra lista terminar de ser lida" : `Lendo ${reading.done} de ${reading.total}`;
}

interface Props {
  job: Job;
  /** TrackPort aberto neste computador: só daqui dá para tirar músicas da playlist */
  local: boolean;
  onCreated: (job: Job) => void;
}

export function ListJobNotes({ job, local, onCreated }: Props) {
  const update = usePlaylistUpdate(onCreated);
  const library = useLibrary();
  const [busy, setBusy] = useState<"" | "retry" | "remove">("");
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [, setTick] = useState(0); // redesenha depois de dispensar o lembrete
  // o botão clicado some com a troca: o foco vai para "Cancelar" (o mais seguro) e, no fim, para o resultado
  const cancelRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);
  const finished = FINISHED.includes(job.status);
  const unread = job.unread ?? [];
  const missing = job.missing ?? [];
  const guide = job.status === "failed" ? guideFor(job.error_code ?? "") : null;
  const playlistId = spotifyPlaylistId(job.link);
  const remind = remindsFor(job, reminders(storage()));

  const message = (e: unknown) => (e instanceof ApiError ? e.message : "Não consegui falar com o TrackPort.");

  const retry = async () => {
    setBusy("retry");
    setError("");
    try {
      onCreated(await api.retryList(job.id));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    setBusy("remove");
    setError("");
    try {
      const { removed } = await api.removeMissing(job.id);
      void library.reload(); // a lateral e a Biblioteca mostram a playlist sem as que saíram
      setConfirming(false);
      setResult(`${plural(removed, "música saiu", "músicas saíram")} da playlist. ${removed === 1 ? "Ela continua" : "Elas continuam"} em Todas as músicas.`);
    } catch (e) {
      setConfirming(false);
      setError(message(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="job-notes">
      {job.reading && (
        <p className="small muted list-reading" role="status">
          <Icon name="loader" size={14} className="spin" /> {readingText(job.reading)}
        </p>
      )}
      {job.warning && (
        <div className="list-notice">
          <div className="list-notice-head">
            <Icon name="alert" size={16} className="tone-warn" />
            <strong className="small">A playlist não foi salva</strong>
          </div>
          <p className="small muted">{job.warning}</p>
        </div>
      )}
      {guide && (
        <div className="list-actions">
          {guide === "private" && (
            <button
              type="button"
              className="btn-ghost small-btn"
              disabled={!!update.busy}
              onClick={() => {
                // passou pelo aviso de playlist privada: no fim, o lembrete de voltar para privada
                if (playlistId) reminders(storage()).add(playlistId);
                void update.run({ link: job.link });
              }}
            >
              {update.busy ? <Icon name="loader" size={14} className="spin" /> : <Icon name="repeat" size={14} />} Tentar de novo
            </button>
          )}
          <button
            type="button"
            className="btn-ghost small-btn"
            onClick={() =>
              update.openList(
                guide === "liked" ? { name: "Músicas Curtidas" } : guide === "paste_again" ? { name: job.name, update: !!job.name } : {},
              )
            }
          >
            <Icon name="copy" size={14} /> {guide === "private" ? "Prefiro colar a lista" : "Colar a lista"}
          </button>
        </div>
      )}
      {remind && (
        <div className="list-notice" role="status">
          <div className="list-notice-head">
            <Icon name={job.summary.total > 0 && job.summary.done === job.summary.total ? "check" : "info"} size={16} className="tone-accent" />
            <strong className="small">{reminderText(job.summary)}</strong>
            <button
              type="button"
              className="btn-ghost small-btn push"
              onClick={() => {
                if (playlistId) reminders(storage()).remove(playlistId);
                setTick((n) => n + 1);
              }}
            >
              Entendi
            </button>
          </div>
        </div>
      )}
      {finished && job.kind === "list" && unread.length > 0 && (
        <section className="update-group list-group">
          <strong className="tone-warn small">
            <Icon name="alert" size={14} /> {plural(unread.length, "música não foi lida", "músicas não foram lidas")}
          </strong>
          <p className="faint small">O Spotify não respondeu por elas desta vez. O resto da lista seguiu normalmente.</p>
          <Names items={unread.map((u) => u.link)} />
          <div>
            <button type="button" className="btn-ghost small-btn" disabled={!!busy} onClick={retry}>
              {busy === "retry" ? <Icon name="loader" size={14} className="spin" /> : <Icon name="repeat" size={14} />} Tentar de novo
            </button>
          </div>
        </section>
      )}
      {job.status === "done" && job.kind === "list" && missing.length > 0 && (
        <section className="update-group list-group">
          <strong className="tone-danger small">
            <Icon name="trash" size={14} /> {plural(missing.length, "música saiu", "músicas saíram")} da lista
          </strong>
          <p className="faint small">Estão na playlist, mas não na lista colada. Nada sai da playlist sem você confirmar.</p>
          <Names items={missing} />
          {!local ? (
            <p className="faint small">Para tirar, use o computador onde o TrackPort está aberto.</p>
          ) : confirming ? (
            <div className="list-confirm">
              <p className="small">
                Tirar {plural(missing.length, "música", "músicas")} da playlist? {missing.length === 1 ? "Ela continua" : "Elas continuam"} em
                Todas as músicas.
              </p>
              <div className="list-notice-actions">
                <button ref={cancelRef} type="button" className="btn-ghost small-btn" disabled={!!busy} onClick={() => setConfirming(false)}>
                  Cancelar
                </button>
                <button type="button" className="btn-ghost small-btn" disabled={!!busy} onClick={remove}>
                  {busy === "remove" ? <Icon name="loader" size={14} className="spin" /> : <Icon name="check" size={14} />} Sim, tirar
                </button>
              </div>
            </div>
          ) : (
            <div>
              <button type="button" className="btn-ghost small-btn" disabled={!!busy} onClick={() => setConfirming(true)}>
                <Icon name="trash" size={14} /> Tirar da playlist
              </button>
            </div>
          )}
        </section>
      )}
      {result && (
        <p ref={resultRef} tabIndex={-1} className="small tone-ok list-result" role="status">
          <Icon name="check" size={14} /> {result}
        </p>
      )}
      {error && (
        <p className="small tone-danger" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      {update.error && (
        <p className="small tone-danger" role="alert">
          <Icon name="alert" size={14} /> {update.error}
        </p>
      )}
      {update.dialog}
    </div>
  );
}
