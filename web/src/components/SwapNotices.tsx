// Avisos das trocas de áudio que não estão numa janela aberta: andamento e resultado. Assim a
// pessoa pode fechar a janela de troca e ainda ver o resultado (e só então ele sai do servidor).
import { useEffect, useState } from "react";
import { useReview } from "../review/context";
import { isSwap } from "../review/logic";
import { noticeSummary } from "../review/swapCard";
import { Icon } from "./Icon";

function useHash(): string {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const onHash = () => setHash(location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return hash;
}

export function SwapNotices() {
  const rev = useReview();
  const hash = useHash();
  // de outro aparelho, só o andamento (a música não toca até terminar): o resultado espera quem pediu a troca
  const swaps = rev.items.filter(
    (i) =>
      isSwap(i) &&
      i.state !== "cancelled" &&
      i.id !== rev.swapDialogFor &&
      !rev.hiddenNotices.has(i.id) &&
      (rev.local || i.state === "queued" || i.state === "downloading"),
  );
  if (!swaps.length) return null;
  if (swaps.length > 1) {
    if (hash.startsWith("#/downloads")) return null; // o cartão de Downloads já mostra cada uma
    // várias trocas (um lote): um aviso só, e cada música fica no cartão de Downloads
    const failed = swaps.some((s) => s.state === "error");
    return (
      <div className="swap-notices" role="region" aria-label="Trocas de áudio" aria-live="polite">
        <div className="swap-notice glass">
          <span className={`small ${failed ? "tone-danger" : "muted"}`}>
            <Icon name={failed ? "alert" : "check"} size={14} /> {noticeSummary(swaps.map((s) => s.state))}
          </span>
          <span className="swap-notice-actions">
            <button type="button" className="link-btn small" onClick={() => (location.hash = "/downloads")}>
              Ver em Downloads
            </button>
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="swap-notices" role="region" aria-label="Trocas de áudio" aria-live="polite">
      {swaps.map((s) => {
        const running = s.state === "queued" || s.state === "downloading";
        const ok = s.state === "done";
        return (
          <div key={s.id} className="swap-notice glass">
            <span className={`small ${running ? "muted" : ok ? "tone-ok" : "tone-danger"}`}>
              <Icon name={running ? "loader" : ok ? "check" : "alert"} size={14} className={running ? "spin" : ""} />{" "}
              {running ? "Trocando o áudio de" : ok ? "Áudio trocado:" : "Não consegui trocar o áudio de"} {s.title}
              {running && s.progress > 0 && <span aria-hidden="true"> ({Math.round(s.progress * 100)}%)</span>}
            </span>
            {rev.local && (
              <span className="swap-notice-actions">
                <button
                  type="button"
                  className="link-btn small"
                  onClick={(e) => rev.openSwap({ id: s.id, title: s.title, artist: s.artist }, e.currentTarget)}
                >
                  Ver
                </button>
                {!running && (
                  <button type="button" className="link-btn small" onClick={() => void rev.clearSwap(s.id)}>
                    Dispensar
                  </button>
                )}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
