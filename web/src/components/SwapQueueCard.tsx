// Cartão "Escolhas e trocas de áudio" da aba Downloads: a situação de cada música enviada para a fila,
// os totais e as ações (cancelar as da fila, limpar as concluídas, tentar de novo). Ao vivo: vem do
// evento `review`, então continua certo ao mudar de tela.
import { useMemo, useState } from "react";
import { coverUrl } from "../player";
import { useReview } from "../review/context";
import { cardRows, cardTotals, stateLabel, totalsLine, totalsText, trimmedNotice } from "../review/swapCard";
import { AudioCover, apiMessage } from "./AudioOptions";
import { Icon } from "./Icon";
import { glass, usePhone } from "./phone";

const TONE: Record<string, string> = { done: "tone-ok", error: "tone-danger", cancelled: "faint" };

export function SwapQueueCard() {
  const rev = useReview();
  const phone = usePhone();
  const rows = useMemo(() => cardRows(rev.items), [rev.items]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (rows.length === 0) return null;

  const totals = cardTotals(rev.items, rev.totals);
  const finished = totals.done + totals.cancelled;
  const notice = trimmedNotice(rev.trimmed);

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(apiMessage(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <section className={`swap-card panel ${phone ? glass(phone, "soft") : "glass"} compact`} aria-labelledby="swap-card-title">
      <header className="swap-card-head">
        <div>
          <h2 id="swap-card-title" className="swap-card-title">
            Escolhas e trocas de áudio
          </h2>
          <p className="small muted" role="status">
            {phone ? totalsLine(totals) : totalsText(totals)}
          </p>
        </div>
        {rev.local && (
          <div className="swap-card-actions">
            <button type="button" className="chip-btn" disabled={totals.queued === 0 || !!busy} onClick={() => void run("cancel", rev.cancelQueued)}>
              Cancelar as da fila
            </button>
            <button type="button" className="chip-btn" disabled={finished === 0 || !!busy} onClick={() => void run("clear", rev.clearFinished)}>
              Limpar concluídas
            </button>
          </div>
        )}
      </header>
      {notice && (
        <p className="small muted" role="note">
          <Icon name="info" size={14} /> {notice}
        </p>
      )}
      {error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      <ul className="swap-card-list">
        {rows.map((r) => {
          const retry = r.state === "error" && rev.local && (
            <button type="button" className={phone ? "link-btn" : "chip-btn"} disabled={busy === r.id} onClick={() => void run(r.id, () => rev.retryItem(r.id))}>
              Tentar de novo
            </button>
          );
          return (
            <li key={`${r.type ?? "review"}:${r.id}`} className="swap-row">
              {/* a troca é de uma música já baixada: sem a capa da origem, vai a da biblioteca */}
              {!phone && <AudioCover className="swap-row-cover" src={r.cover_url || (r.type === "swap" ? coverUrl(r.id) : "")} />}
              <span className="swap-row-text">
                <strong className="small">{r.title}</strong>
                {r.artist && <span className="small muted">{phone ? ` · ${r.artist}` : r.artist}</span>}
              </span>
              <span className={`small swap-row-state ${TONE[r.state] ?? "muted"}`}>
                {(r.state === "queued" || r.state === "pending") && <Icon name="clock" size={13} />}
                {r.state === "downloading" && <Icon name="download" size={13} />}
                {r.state === "done" && <Icon name="check" size={13} />}
                {r.state === "error" && <Icon name="alert" size={13} />} {stateLabel(r)}
                {phone && retry && (
                  <>
                    {" "}
                    {retry}
                  </>
                )}
              </span>
              {/* no desktop a linha é de tabela, e o botão tem a coluna dele */}
              {!phone && <span className="swap-row-act">{retry}</span>}
              {r.state === "downloading" && (
                <div className="bar swap-row-bar" role="progressbar" aria-label={`Andamento de ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(r.progress * 100)}>
                  <span className="bar-fill" style={{ transform: `scaleX(${Math.max(0.02, r.progress)})` }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
