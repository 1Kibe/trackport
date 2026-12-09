// Avisos das trocas de áudio que não estão numa janela aberta: andamento e resultado. Assim a
// pessoa pode fechar a janela de troca e ainda ver o resultado (e só então ele sai do servidor).
import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { Collapse } from "../motion/Collapse";
import { useReview } from "../review/context";
import { isSwap } from "../review/logic";
import { noticeSummary } from "../review/swapCard";
import { Icon } from "./Icon";
import { usePhone } from "./phone";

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
  const phone = usePhone();
  const noticeClass = phone ? "swap-notice" : "swap-notice glass";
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
  const batch = swaps.length > 1;
  // várias trocas (um lote): um aviso só, e cada música fica no cartão de Downloads (que já mostra cada uma)
  const showBatch = batch && !hash.startsWith("#/downloads");
  const failed = swaps.some((s) => s.state === "error");
  // a região fica sempre na página (o leitor de tela ouve o que entra nela); vazia, não vira um marco
  const any = showBatch || (!batch && swaps.length > 0);
  // cada aviso entra e sai pela altura: os de baixo sobem e descem junto, sem pular
  return (
    <div className="swap-notices" role={any ? "region" : undefined} aria-label={any ? "Trocas de áudio" : undefined} aria-live="polite">
      <AnimatePresence initial={false}>
        {showBatch && (
          <Collapse key="batch" className="swap-notice-slot">
            <div className={noticeClass}>
              <span className={`small ${failed ? "tone-danger" : "muted"}`}>
                <Icon name={failed ? "alert" : "check"} size={14} /> {noticeSummary(swaps.map((s) => s.state))}
              </span>
              <span className="swap-notice-actions">
                <button type="button" className="link-btn small" onClick={() => (location.hash = "/downloads")}>
                  Ver em Downloads
                </button>
              </span>
            </div>
          </Collapse>
        )}
        {!batch &&
          swaps.map((s) => {
            const running = s.state === "queued" || s.state === "downloading";
            const ok = s.state === "done";
            return (
              <Collapse key={s.id} className="swap-notice-slot">
                <div className={noticeClass}>
                  <span className={`small ${running ? "muted" : ok ? "tone-ok" : "tone-danger"}`}>
                    <Icon name={running ? "loader" : ok ? "check" : "alert"} size={14} className={running ? "spin" : ""} />{" "}
                    {running ? "Trocando o áudio de" : ok ? "Áudio trocado:" : "Não consegui trocar o áudio de"} {s.title}
                    {running && s.progress > 0 && <span aria-hidden="true"> ({Math.round(s.progress * 100)}%)</span>}
                  </span>
                  {phone && running && (
                    <div className="bar swap-notice-bar" role="progressbar" aria-label={`Andamento de ${s.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.progress * 100)}>
                      <span className="bar-fill" style={{ transform: `scaleX(${Math.max(0.02, s.progress)})` }} />
                    </div>
                  )}
                  {rev.local && (
                    <span className="swap-notice-actions">
                      <button
                        type="button"
                        className="link-btn small"
                        onClick={(e) => rev.openSwap({ id: s.id, title: s.title, artist: s.artist }, e.currentTarget)}
                      >
                        Ver
                      </button>
                      {!running &&
                        (phone ? (
                          <button type="button" className="link-btn swap-notice-x" aria-label="Dispensar" onClick={() => void rev.clearSwap(s.id)}>
                            <Icon name="close" size={16} />
                          </button>
                        ) : (
                          <button type="button" className="link-btn small" onClick={() => void rev.clearSwap(s.id)}>
                            Dispensar
                          </button>
                        ))}
                    </span>
                  )}
                </div>
              </Collapse>
            );
          })}
      </AnimatePresence>
    </div>
  );
}
