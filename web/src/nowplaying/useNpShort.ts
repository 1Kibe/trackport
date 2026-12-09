import { useEffect, useState } from "react";
import { npShort } from "./npLogic";

/** Altura útil da janela: `innerHeight` menos as áreas seguras de cima e de baixo (lidas das variáveis do CSS). */
function usableHeight(): number {
  if (typeof document === "undefined") return Infinity;
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding-top:var(--safe-t,0px);padding-bottom:var(--safe-b,0px)";
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const safe = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  probe.remove();
  return window.innerHeight - safe;
}

/** Roda `fn` no máximo uma vez por quadro: chamadas seguidas (um resize dispara várias) esperam o mesmo quadro. */
export function frameCoalesced(
  fn: () => void,
  raf: (cb: () => void) => number = (cb) => requestAnimationFrame(cb),
  caf: (id: number) => void = (id) => cancelAnimationFrame(id),
) {
  let pending: number | null = null;
  return {
    run() {
      if (pending !== null) return;
      pending = raf(() => {
        pending = null;
        fn();
      });
    },
    cancel() {
      if (pending === null) return;
      caf(pending);
      pending = null;
    },
  };
}

/** `true` em tela baixa (`npShort`); só muda no resize/rotação (uma medida por quadro) e só mede com o Tocando agora à mostra (`active`). */
export function useNpShort(active: boolean): boolean {
  const [short, setShort] = useState(false);
  useEffect(() => {
    if (!active) return;
    const on = () => setShort(npShort(usableHeight()));
    on();
    const frame = frameCoalesced(on);
    window.addEventListener("resize", frame.run);
    return () => {
      window.removeEventListener("resize", frame.run);
      frame.cancel();
    };
  }, [active]);
  return short;
}
