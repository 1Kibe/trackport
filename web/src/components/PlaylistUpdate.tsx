import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError, api } from "../api";
import { plural } from "../format";
import type { Job, PlaylistCheck } from "../types";
import { Icon } from "./Icon";

const SHOW = 6; // faixas listadas em cada grupo antes do "e mais N"

function List({ items }: { items: string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOW);
  return (
    <ul className="update-list small muted">
      {shown.map((t) => (
        <li key={t}>{t}</li>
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

const label = (t: { title: string; artist: string }) => (t.artist ? `${t.artist} - ${t.title}` : t.title);

interface DialogProps {
  check: PlaylistCheck | null;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: (removeMissing: boolean) => void;
}

/** Confirmação ao atualizar uma playlist que mudou na origem: novas, que falharam antes e removidas. */
function UpdateDialog({ check, busy, error, onCancel, onConfirm }: DialogProps) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!check) return;
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [check, onCancel]);

  const download = check ? check.added.length + check.retry.length : 0;
  const removed = check?.removed.length ?? 0;
  const unchanged = !!check && download === 0 && removed === 0;

  // no body, fora dos painéis: um ancestral com transform ou backdrop-filter prenderia o "fixed"
  return createPortal(
    <AnimatePresence>
      {check && (
        <motion.div
          className="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={(e) => e.target === e.currentTarget && onCancel()}
        >
          <motion.div
            className="modal glass"
            role="dialog"
            aria-modal="true"
            aria-labelledby="update-title"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <span className="eyebrow">Playlist</span>
            <h2 id="update-title">{unchanged ? `${check.name} já está atualizada` : `${check.name} mudou`}</h2>
            <p className="muted small">
              {unchanged
                ? `As ${plural(check.kept, "faixa", "faixas")} da origem já estão na pasta.`
                : `${plural(check.kept, "faixa continua igual", "faixas continuam iguais")}.`}
            </p>

            {check.added.length > 0 && (
              <section className="update-group">
                <strong className="tone-ok small">
                  <Icon name="download" size={14} /> {plural(check.added.length, "nova", "novas")} para baixar
                </strong>
                <List items={check.added.map(label)} />
              </section>
            )}
            {check.retry.length > 0 && (
              <section className="update-group">
                <strong className="tone-warn small">
                  <Icon name="alert" size={14} /> {plural(check.retry.length, "falhou", "falharam")} da outra vez: vou
                  tentar de novo
                </strong>
                <List items={check.retry.map(label)} />
              </section>
            )}
            {removed > 0 && (
              <section className="update-group">
                <strong className="tone-danger small">
                  <Icon name="trash" size={14} /> {plural(removed, "saiu", "saíram")} da playlist na origem
                </strong>
                <List items={check.removed} />
                <p className="faint small">
                  Remover tira só da pasta da playlist: as músicas continuam em Todas as músicas.
                </p>
              </section>
            )}
            {check.truncated && (
              <p className="faint small">
                A página pública do Spotify mostra só as primeiras 100 faixas: as que passam disso não são dadas como
                removidas. Conecte a API em Configurações para comparar a lista inteira.
              </p>
            )}
            {error && (
              <p className="tone-danger small" role="alert">
                <Icon name="alert" size={14} /> {error}
              </p>
            )}

            <div className="modal-actions">
              {unchanged ? (
                <button ref={first} type="button" className="btn-primary compact" onClick={onCancel}>
                  Fechar
                </button>
              ) : (
                <>
                  <button type="button" className="btn-ghost" onClick={onCancel} disabled={busy}>
                    Cancelar
                  </button>
                  {removed > 0 ? (
                    <>
                      <button ref={first} type="button" className="btn-ghost" disabled={busy} onClick={() => onConfirm(false)}>
                        Não, manter
                      </button>
                      <button type="button" className="btn-primary compact" disabled={busy} onClick={() => onConfirm(true)}>
                        {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="check" size={15} />} Sim,
                        remover
                      </button>
                    </>
                  ) : (
                    <button ref={first} type="button" className="btn-primary compact" disabled={busy} onClick={() => onConfirm(false)}>
                      {busy ? <Icon name="loader" size={15} className="spin" /> : <Icon name="download" size={15} />} Baixar{" "}
                      {download}
                    </button>
                  )}
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/**
 * Fluxo de atualização: confere a lista na origem; playlist nova já começa a baixar, playlist que
 * você já tem mostra o que mudou e pede confirmação (novas, que falharam antes e removidas).
 */
export function usePlaylistUpdate(onCreated: (job: Job) => void) {
  const [check, setCheck] = useState<PlaylistCheck | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "start">("");
  const [error, setError] = useState("");

  const message = (e: unknown) => (e instanceof ApiError ? e.message : "Não consegui falar com o TrackPort.");

  const start = async (link: string, removeMissing: boolean) => {
    setBusy("start");
    setError("");
    try {
      const job = await api.createJob(link, removeMissing);
      setCheck(null);
      onCreated(job);
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy("");
    }
  };

  const run = async (target: { link: string } | { playlist: string }) => {
    setBusy("check");
    setError("");
    try {
      const c = await api.checkPlaylist(target);
      setBusy("");
      if (!c.exists) return await start(c.link, false);
      setCheck(c);
      return true;
    } catch (e) {
      setBusy("");
      setError(message(e));
      return false;
    }
  };

  const dialog = (
    <UpdateDialog
      check={check}
      busy={busy === "start"}
      error={check ? error : ""}
      onCancel={() => {
        setCheck(null);
        setError("");
      }}
      onConfirm={(remove) => check && start(check.link, remove)}
    />
  );

  return { run, busy, error: check ? "" : error, clearError: () => setError(""), dialog };
}
