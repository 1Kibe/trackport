import { useLayoutEffect, useRef } from "react";
import { MobileTabs, type View } from "./Sidebar";

interface Props {
  view: View;
  onNavigate: (v: View) => void;
  activeCount: number;
  /** músicas esperando escolha (o número na aba Downloads) */
  waiting?: number;
  /** o `ref` do portal onde entram o mini player e a linha de controle do download */
  setDock: (el: HTMLElement | null) => void;
}

/**
 * A barra de baixo do celular: um vidro só (o único painel do shader fora das folhas), com a linha do
 * player ou do download em cima e as abas embaixo. A altura real vai para `--dock-h` no `<html>`,
 * que a coluna e o aviso de versão usam para não ficar por baixo dela.
 */
export function MobileDock({ view, onNavigate, activeCount, waiting = 0, setDock }: Props) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty("--dock-h", `${el.getBoundingClientRect().height}px`);
    measure();
    if (typeof ResizeObserver !== "function") return () => root.style.removeProperty("--dock-h");
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => {
      obs.disconnect();
      root.style.removeProperty("--dock-h");
    };
  }, []);

  return (
    <nav ref={ref} className="mobile-dock glass pane" aria-label="Navegação">
      <div className="dock" ref={setDock} />
      <MobileTabs view={view} onNavigate={onNavigate} activeCount={activeCount} waiting={waiting} />
    </nav>
  );
}
