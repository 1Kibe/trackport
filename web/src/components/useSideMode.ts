import { useCallback, useEffect, useRef, useState } from "react";
import { focusTarget, readMode, showAgain, type SideMode, toggleCompact, writeMode } from "./menuState";

/**
 * Estado do menu lateral (completo, compacto, escondido), guardado neste aparelho. Ao esconder, o
 * foco vai para o botão de mostrar; ao mostrar, volta para o botão de recolher.
 */
export function useSideMode() {
  const [mode, setMode] = useState<SideMode>(readMode);
  const lastVisible = useRef<SideMode>(mode === "hidden" ? "full" : mode);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const revealRef = useRef<HTMLButtonElement>(null);
  const prev = useRef(mode);
  const moved = useRef(false); // o foco só se mexe depois de uma ação da pessoa, nunca ao abrir o app

  useEffect(() => {
    if (mode !== "hidden") lastVisible.current = mode;
    writeMode(mode);
    if (prev.current !== mode && moved.current) {
      const target = focusTarget(prev.current, mode);
      if (target === "show") revealRef.current?.focus();
      else if (target === "toggle") toggleRef.current?.focus();
    }
    prev.current = mode;
  }, [mode]);

  const change = useCallback((next: (m: SideMode) => SideMode) => {
    moved.current = true;
    setMode(next);
  }, []);

  return {
    mode,
    last: mode === "hidden" ? lastVisible.current : mode,
    toggleRef,
    revealRef,
    onToggleCompact: useCallback(() => change(toggleCompact), [change]),
    onHide: useCallback(() => change(() => "hidden"), [change]),
    onShow: useCallback(() => change(() => showAgain(lastVisible.current)), [change]),
  };
}
