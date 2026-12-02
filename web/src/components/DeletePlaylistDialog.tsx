// "Excluir playlist…": mostra antes o que vai acontecer e deixa escolher entre só a playlist ou a
// playlist com as músicas que só estão nela. Nada é apagado de vez: tudo vai para a Lixeira.
import { useEffect, useId, useState } from "react";
import { ApiError, api } from "../api";
import { canConfirm, planLines, runDelete, stayLabel } from "../deletePlaylist";
import { plural } from "../format";
import type { DeleteMode, DeletePlan, DeleteResult } from "../types";
import { apiMessage } from "./AudioOptions";
import { DialogShell } from "./AudioChoice";
import { Icon } from "./Icon";

interface Props {
  name: string;
  opener: HTMLElement | null;
  onClose: () => void;
  /** antes de mandar: para a música atual se ela é desta playlist (o arquivo aberto não iria para a Lixeira) */
  onBefore: () => Promise<void>;
  /** depois, com ou sem sucesso (a música atual volta a poder tocar) */
  onAfter: () => void;
  onDone: (result: DeleteResult) => void;
}

const SHOWN = 8; // nomes de músicas mostrados em cada lista antes de "e mais N"

function Names({ items, label }: { items: { name: string; reason?: string }[]; label: string }) {
  if (!items.length) return null;
  const rest = items.length - SHOWN;
  return (
    <ul className="delete-names small" aria-label={label}>
      {items.slice(0, SHOWN).map((s) => (
        <li key={s.name}>
          <span className="delete-name">{s.name}</span>
          {s.reason && <span className="muted"> · {stayLabel(s.reason)}</span>}
        </li>
      ))}
      {rest > 0 && <li className="muted">e mais {plural(rest, "música", "músicas")}</li>}
    </ul>
  );
}

export function DeletePlaylistDialog({ name, opener, onClose, onBefore, onAfter, onDone }: Props) {
  const [plan, setPlan] = useState<DeletePlan | null>(null);
  const [mode, setMode] = useState<DeleteMode>("playlist");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const group = useId();

  useEffect(() => {
    let alive = true;
    setPlan(null);
    setError("");
    api
      .deletePreview(name)
      .then((p) => alive && setPlan(p))
      .catch((e) => alive && setError(apiMessage(e)));
    return () => {
      alive = false;
    };
  }, [name, attempt]);

  const confirm = async () => {
    if (!plan || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await runDelete({
        before: onBefore,
        request: () => api.deletePlaylist(name, mode, plan.stamp),
        done: onDone,
        after: onAfter,
      });
    } catch (e) {
      const fresh = e instanceof ApiError && e.code === "plan_changed" ? (e.data as { plan?: DeletePlan } | undefined)?.plan : undefined;
      if (fresh) {
        setPlan(fresh);
        setNotice("A playlist mudou desde que a janela abriu. Confira os números novos e confirme de novo.");
      } else {
        setError(apiMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const songsOff = plan ? !plan.with_songs.available : false;
  const ready = !!plan && canConfirm(plan, mode) && !busy;

  return (
    <DialogShell title="Excluir playlist" sub={name} opener={opener} onClose={busy ? () => {} : onClose} announce={notice || error} className="delete-modal">
      <div className="ac-body">
        {!plan && !error && (
          <p className="ac-done" role="status">
            <Icon name="loader" size={18} className="spin" /> Conferindo a playlist…
          </p>
        )}
        {!plan && error && (
          <>
            <p className="tone-danger" role="alert">
              <Icon name="alert" size={16} /> {error}
            </p>
            <button type="button" className="btn-ghost small-btn" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </button>
          </>
        )}
        {plan && (
          <>
            {!plan.trash.ok && (
              <p className="tone-danger small" role="alert">
                <Icon name="alert" size={14} /> {plan.trash.message} Nada foi apagado.
              </p>
            )}
            <div className="ac-options" role="radiogroup" aria-label="O que excluir">
              <div className={`ac-opt ${mode === "playlist" ? "is-selected" : ""}`}>
                <label className="ac-opt-main" htmlFor={`${group}-playlist`}>
                  <input
                    id={`${group}-playlist`}
                    type="radio"
                    name={group}
                    checked={mode === "playlist"}
                    onChange={() => setMode("playlist")}
                    data-autofocus=""
                  />
                  <span className="ac-opt-text">
                    <span className="ac-opt-title">Só a playlist</span>
                    <span className="small muted">As músicas continuam em Todas as músicas.</span>
                  </span>
                </label>
              </div>
              <div className={`ac-opt ${mode === "songs" ? "is-selected" : ""}`}>
                <label className="ac-opt-main" htmlFor={`${group}-songs`}>
                  <input
                    id={`${group}-songs`}
                    type="radio"
                    name={group}
                    checked={mode === "songs"}
                    disabled={songsOff}
                    onChange={() => setMode("songs")}
                  />
                  <span className="ac-opt-text">
                    <span className="ac-opt-title">A playlist e as músicas que só estão nela</span>
                    <span className="small muted">
                      {songsOff
                        ? plan.with_songs.reason
                        : "Ficam as favoritas, as que estão em outra playlist e as que têm outro áudio. Na dúvida, a música fica."}
                    </span>
                  </span>
                </label>
              </div>
            </div>
            <ul className="delete-lines small" aria-live="polite">
              {planLines(plan, mode).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            {mode === "songs" && (
              <>
                <Names items={plan.with_songs.go} label="Saem de Todas as músicas" />
                <Names items={plan.with_songs.with_folder} label="Só estão nesta playlist: vão com a pasta" />
                <Names items={plan.with_songs.stay} label="Ficam" />
              </>
            )}
            {notice && (
              <p className="tone-warn small" role="status">
                <Icon name="alert" size={14} /> {notice}
              </p>
            )}
          </>
        )}
      </div>
      <div className="modal-actions">
        {plan && error && (
          <p className="ac-foot tone-danger small" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button type="button" className="btn-primary compact btn-danger" onClick={() => void confirm()} disabled={!ready}>
          {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="trash" size={15} />}
          {busy ? "Mandando para a Lixeira…" : "Mandar para a Lixeira"}
        </button>
      </div>
    </DialogShell>
  );
}
