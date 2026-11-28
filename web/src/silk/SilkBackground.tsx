import { useEffect, useRef, useState } from "react";
import { isRevealed, reveal } from "../reveal";
import type { Theme } from "../theme";
import { createFluid } from "./fluid";
import { collectPanes, createScene, type Renderer, resetPaneCache } from "./scene";
import { createWebGLRenderer } from "./webgl";

const FPS = 30;
const SCALE = 0.5; // resolução reduzida: o fundo é suave e fica barato
const LIGHT_EASE_MS = 260; // troca de tema: a seda acompanha a revelação em círculo

type Mode = "webgpu" | "webgl" | "css";

/**
 * `?render=webgpu`, `?render=webgl` ou `?render=css` força um modo (útil para testar ou se a GPU
 * der problema). No Firefox o padrão é WebGL: lá o WebGPU entrega os quadros com atraso, e o vidro
 * fica para trás dos painéis ao rolar a página.
 */
function initialMode(): Mode {
  const forced = new URLSearchParams(location.search).get("render");
  if (forced === "webgpu" || forced === "webgl" || forced === "css") return forced;
  const firefox = /firefox/i.test(navigator.userAgent);
  return "gpu" in navigator && !firefox ? "webgpu" : "webgl";
}

/**
 * Seda em movimento lento atrás da interface, com o vidro líquido dos painéis (`.pane`)
 * desenhado no mesmo shader. Tenta vgpu (WebGPU), cai para WebGL e, sem nenhum dos dois,
 * ficam o degradê e o vidro do CSS. Com movimento reduzido, a seda fica parada e só
 * redesenha quando um painel se move ou o tema muda.
 * Cada modo usa um canvas próprio: um canvas que pegou contexto WebGPU não aceita WebGL.
 */
export function SilkBackground({ theme }: { theme: Theme }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lightTarget = useRef(theme === "light" ? 1 : 0);

  useEffect(() => {
    lightTarget.current = theme === "light" ? 1 : 0;
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (mode === "css") return reveal(); // sem WebGPU nem WebGL: não há o que esperar
    if (!canvas) return;
    const root = document.documentElement;
    const scene = createScene();
    scene.light = lightTarget.current;
    let renderer: Renderer | null = null;
    let raf = 0;
    let glassTimer = 0;
    let stopped = false;
    let dirty = true;
    let last = -Infinity;
    let prev = performance.now();
    const start = prev - 45_000; // começa num ponto já "dobrado" da seda
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const fluid = createFluid();

    const fit = () => {
      scene.width = Math.max(1, canvas.clientWidth);
      scene.height = Math.max(1, canvas.clientHeight);
      if (mode === "webgl") {
        renderer?.resize(Math.max(1, Math.round(scene.width * SCALE)), Math.max(1, Math.round(scene.height * SCALE)));
      }
      dirty = true;
    };
    const onResize = () => {
      resetPaneCache();
      dirty = true;
    };

    const fail = () => {
      stopped = true;
      cancelAnimationFrame(raf);
      clearTimeout(glassTimer);
      delete root.dataset.glass;
      renderer?.dispose();
      renderer = null;
      setMode(mode === "webgpu" ? "webgl" : "css");
    };

    // Lê os painéis a cada quadro para o vidro acompanhar rolagem e animações; a seda em si
    // só avança a 30 fps.
    const frame = (now: number) => {
      if (stopped) return;
      raf = requestAnimationFrame(frame);
      const dt = now - prev;
      prev = now;
      if (document.hidden) return;
      const moved = collectPanes(scene);
      const target = lightTarget.current;
      const fading = Math.abs(target - scene.light) > 0.001;
      if (fading) scene.light += (target - scene.light) * (1 - Math.exp(-dt / LIGHT_EASE_MS));
      else scene.light = target;
      const still = motion.matches;
      // o vidro escorrega com o ponteiro: enquanto isso, desenha em todo quadro
      let flowing = false;
      if (still) fluid.reset(scene);
      else flowing = fluid.update(scene, dt, now);
      const tick = !still && now - last >= 1000 / FPS;
      if (!tick && !moved && !fading && !dirty && !flowing) return;
      if (tick) last = now;
      dirty = false;
      scene.time = still ? 45 : (now - start) / 1000;
      try {
        renderer?.draw(scene);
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
      fit();
      // desenha o primeiro quadro já com os painéis e só então mostra o canvas; o vidro do CSS
      // sai quando o canvas termina de aparecer (o fade dura 0,6 s, ou 0,2 s com movimento reduzido)
      collectPanes(scene);
      scene.time = motion.matches ? 45 : (performance.now() - start) / 1000;
      try {
        renderer.draw(scene);
      } catch {
        return fail();
      }
      dirty = false;
      raf = requestAnimationFrame(frame);
      requestAnimationFrame(() => {
        if (stopped) return;
        canvas.dataset.ready = "true";
        if (isRevealed()) {
          // a interface já apareceu com o vidro do CSS (a GPU demorou): ele só sai depois que o
          // canvas terminar de aparecer
          glassTimer = window.setTimeout(() => (root.dataset.glass = "gpu"), motion.matches ? 200 : 600);
        } else {
          // primeira carga: tudo aparece de uma vez, já com o vidro líquido
          root.dataset.glass = "gpu";
          reveal();
        }
      });
    })();

    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    window.addEventListener("resize", onResize);
    motion.addEventListener("change", onResize);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      clearTimeout(glassTimer);
      delete root.dataset.glass;
      observer.disconnect();
      window.removeEventListener("resize", onResize);
      motion.removeEventListener("change", onResize);
      fluid.dispose();
      renderer?.dispose();
    };
  }, [mode]);

  if (mode === "css") return null;
  return <canvas key={mode} ref={canvasRef} className="silk" data-mode={mode} aria-hidden="true" />;
}
