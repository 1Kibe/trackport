import { useEffect, useRef, useState } from "react";
import type { Theme } from "../theme";
import { createWebGLRenderer, type Renderer } from "./webgl";

const FPS = 30;
const SCALE = 0.5; // resolução reduzida: o fundo é suave e fica barato

type Mode = "webgpu" | "webgl" | "css";

/**
 * Seda em movimento lento atrás da interface. Tenta vgpu (WebGPU), cai para WebGL e, sem
 * nenhum dos dois, fica o degradê do CSS. Com movimento reduzido, desenha um quadro parado.
 * Cada modo usa um canvas próprio: um canvas que pegou contexto WebGPU não aceita WebGL.
 */
export function SilkBackground({ theme }: { theme: Theme }) {
  const [mode, setMode] = useState<Mode>("gpu" in navigator ? "webgpu" : "webgl");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lightTarget = useRef(theme === "light" ? 1 : 0);

  useEffect(() => {
    lightTarget.current = theme === "light" ? 1 : 0;
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || mode === "css") return;
    let renderer: Renderer | null = null;
    let raf = 0;
    let stopped = false;
    let light = lightTarget.current;
    let last = -Infinity;
    const start = performance.now() - 45_000; // começa num ponto já "dobrado" da seda
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const fit = () => {
      if (mode !== "webgl") return;
      renderer?.resize(
        Math.max(1, Math.round(canvas.clientWidth * SCALE)),
        Math.max(1, Math.round(canvas.clientHeight * SCALE)),
      );
    };

    const fail = () => {
      stopped = true;
      cancelAnimationFrame(raf);
      renderer?.dispose();
      renderer = null;
      setMode(mode === "webgpu" ? "webgl" : "css");
    };

    const frame = (now: number) => {
      if (stopped) return;
      raf = requestAnimationFrame(frame);
      if (document.hidden || now - last < 1000 / FPS) return;
      last = now;
      light += (lightTarget.current - light) * 0.12;
      try {
        renderer?.draw(motion.matches ? 45 : (now - start) / 1000, light);
      } catch {
        fail();
      }
    };

    (async () => {
      try {
        if (mode === "webgpu") {
          const { createWebGPURenderer } = await import("./webgpu");
          renderer = await createWebGPURenderer(canvas);
        } else {
          renderer = createWebGLRenderer(canvas);
        }
      } catch {
        renderer = null;
      }
      if (stopped) return renderer?.dispose();
      if (!renderer) return fail();
      canvas.dataset.ready = "true";
      fit();
      raf = requestAnimationFrame(frame);
    })();

    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer?.dispose();
    };
  }, [mode]);

  if (mode === "css") return null;
  return <canvas key={mode} ref={canvasRef} className="silk" data-mode={mode} aria-hidden="true" />;
}
