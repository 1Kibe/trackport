// Avisos das trocas de áudio que não estão numa janela aberta: andamento e resultado. Assim a
// pessoa pode fechar a janela de troca e ainda ver o resultado (e só então ele sai do servidor).
import { useReview } from "../review/context";
import { isSwap } from "../review/logic";
import { Icon } from "./Icon";

export function SwapNotices() {
  const rev = useReview();
  const swaps = rev.items.filter((i) => isSwap(i) && i.id !== rev.swapDialogFor);
  if (!swaps.length) return null;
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
          </div>
        );
      })}
    </div>
  );
}
