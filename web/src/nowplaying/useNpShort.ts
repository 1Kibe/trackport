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

/** `true` em tela baixa (`npShort`); só muda no resize/rotação, não a cada quadro. */
export function useNpShort(): boolean {
  const [short, setShort] = useState(() => npShort(usableHeight()));
  useEffect(() => {
    const on = () => setShort(npShort(usableHeight()));
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return short;
}
