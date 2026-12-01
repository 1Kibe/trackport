import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError, api } from "../api";
import { clock, plural } from "../format";
import { useReview } from "../review/context";
import { noticeHeadline, stillWaiting } from "../review/logic";
import type { Job, PlaylistCheck } from "../types";
import { apiMessage } from "./AudioOptions";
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
  const box = useRef<HTMLDivElement>(null);
  const rev = useReview();
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  // trocas que terminaram, mesmo que o resultado já tenha sido dispensado
  const [swapped, setSwapped] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState("");
  const [confirmError, setConfirmError] = useState("");
  // redesenhos (eventos do servidor) mudam o onCancel, mas não devem mover o foco
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    if (!check) return;
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancel.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [check]);
  useEffect(() => {
    setDismissed(new Set());
    setSwapped(new Set());
    setConfirmError("");
  }, [check]);
  const { swapOf } = rev;
  useEffect(() => {
    const done = (check?.suspects ?? []).map((s) => s.song_id).filter((id) => swapOf(id)?.state === "done");
    if (done.length) setSwapped((cur) => (done.every((id) => cur.has(id)) ? cur : new Set([...cur, ...done])));
  }, [check, swapOf]);

  const download = check ? check.added.length + check.retry.length : 0;
  const removed = check?.removed.length ?? 0;
  // a conferência é uma foto: some da lista a música que já foi escolhida
  const pending = rev.loaded ? stillWaiting(rev.items, check?.review ?? []) : (check?.review ?? []);
  const suspects = (check?.suspects ?? []).filter((s) => !dismissed.has(s.song_id));
  const attention = pending.length > 0 || suspects.length > 0;
  const unchanged = !!check && download === 0 && removed === 0 && !attention;
  const onlyAttention = !!check && download === 0 && removed === 0 && attention;

  const confirmRight = async (id: string) => {
    setConfirming(id);
    setConfirmError("");
    try {
      await api.confirmAudio(id);
      setDismissed((d) => new Set(d).add(id));
      requestAnimationFrame(() => box.current?.focus()); // o botão clicado saiu da tela
    } catch (e) {
      setConfirmError(apiMessage(e));
    } finally {
      setConfirming("");
    }
  };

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
            ref={box}
            tabIndex={-1}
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
            <h2 id="update-title">
              {unchanged ? `${check.name} já está atualizada` : onlyAttention ? `${check.name}: nada novo para baixar` : `${check.name} mudou`}
            </h2>
            <p className="muted small">
              {unchanged
                ? `As ${plural(check.kept, "faixa", "faixas")} da origem já estão na pasta.`
                : onlyAttention
                  ? "Nenhuma música nova na origem, mas há o que conferir."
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
            {pending.length > 0 && (
              <section className="update-group">
                <strong className="tone-warn small">
                  <Icon name="headphones" size={14} /> {noticeHeadline(pending.length)}
                </strong>
                <List items={pending.map(label)} />
                <div>
                  <button type="button" className="btn-ghost small-btn" onClick={(e) => rev.openReview(pending.map((p) => p.id), e.currentTarget)}>
                    Conferir
                  </button>
                </div>
              </section>
            )}
            {suspects.length > 0 && (
              <section className="update-group">
                <strong className="tone-warn small">
                  <Icon name="alert" size={14} /> {plural(suspects.length, "música com duração diferente da origem", "músicas com duração diferente da origem")}
                </strong>
                <p className="faint small">
                  Uma duração diferente pode indicar que o áudio é outro, mas não prova isso. Nada é trocado sozinho:{" "}
                  {rev.local ? "confira, e troque o áudio só se quiser." : "para trocar o áudio, use o computador onde o TrackPort está aberto."}
                </p>
                <ul className="suspect-list">
                  {suspects.map((s) => {
                    const swap = swapOf(s.song_id);
                    const done = swapped.has(s.song_id);
                    return (
                      <li key={s.song_id} className="suspect">
                        <span className="suspect-text">
                          <strong className="small">{label(s)}</strong>
                          <span className="small muted">
                            Na origem: {clock(s.source_duration)} · No arquivo: {clock(s.file_duration)}
                          </span>
                          {(done || swap) && (
                            <span className="small tone-accent">
                              {done ? "Áudio trocado" : swap?.state === "error" ? "A troca não deu certo" : "Trocando o áudio…"}
                            </span>
                          )}
                        </span>
                        {!done && (
                          <span className="suspect-actions">
                            {rev.local && (
                              <button
                                type="button"
                                className="btn-ghost small-btn"
                                onClick={(e) => rev.openSwap({ id: s.song_id, title: s.title, artist: s.artist }, e.currentTarget)}
                              >
                                Conferir
                              </button>
                            )}
                            <button type="button" className="btn-ghost small-btn" disabled={confirming === s.song_id} onClick={() => confirmRight(s.song_id)}>
                              Está certa
                            </button>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {confirmError && (
                  <p className="tone-danger small" role="alert">
                    <Icon name="alert" size={14} /> {confirmError}
                  </p>
                )}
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
              {unchanged || onlyAttention ? (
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
