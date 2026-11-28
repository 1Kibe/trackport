// Interação fluida, no modelo da do liquidGL (com a força padrão dele, interactionStrength 0.5):
// o vidro perto do ponteiro escorrega na direção do movimento e volta devagar, como um líquido
// viscoso. Só a imagem dentro do vidro se mexe; a borda do painel fica onde está.
import type { Scene } from "./scene";

const MAX_PUSH = 20; // px de CSS, no máximo
const PUSH_PER_SPEED = 22; // px por (px/ms) de velocidade do ponteiro (45 × 0.5 no liquidGL)
const VISCOSITY = 0.65;
const FOLLOW_MS = 25 + VISCOSITY * 180; // quanto o centro demora para seguir o ponteiro
const SETTLE_MS = 80 + VISCOSITY * 620; // quanto o vidro demora para assentar
const PUSH_FADE_MS = 70; // o empurrão some logo que o ponteiro para

export interface Fluid {
  /** Avança a simulação e escreve em scene.pointer. Devolve true enquanto há movimento. */
  update(scene: Scene, dt: number, now: number): boolean;
  /** Zera o efeito (movimento reduzido). */
  reset(scene: Scene): void;
  dispose(): void;
}

export function createFluid(): Fluid {
  const ptr = { x: 0, y: 0, vx: 0, vy: 0, time: 0, inside: false };
  let x = 0;
  let y = 0;
  let dx = 0;
  let dy = 0;

  const stop = () => {
    ptr.vx = 0;
    ptr.vy = 0;
  };
  const onMove = (e: PointerEvent) => {
    const now = performance.now();
    const gap = now - ptr.time;
    if (ptr.inside && gap > 0 && gap < 100) {
      ptr.vx = (e.clientX - ptr.x) / gap;
      ptr.vy = (e.clientY - ptr.y) / gap;
    } else {
      stop();
    }
    ptr.x = e.clientX;
    ptr.y = e.clientY;
    ptr.time = now;
    ptr.inside = true;
  };
  const onLeave = () => {
    ptr.inside = false;
    stop();
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") onLeave();
  };
  const onOut = (e: PointerEvent) => {
    if (!e.relatedTarget) onLeave(); // saiu da janela
  };

  const opts = { capture: true, passive: true } as const;
  window.addEventListener("pointermove", onMove, opts);
  window.addEventListener("pointerdown", onMove, opts);
  window.addEventListener("pointerup", onUp, opts);
  window.addEventListener("pointercancel", onLeave, opts);
  window.addEventListener("pointerout", onOut, opts);
  window.addEventListener("blur", onLeave);

  const write = (scene: Scene) => {
    scene.pointer[0] = x;
    scene.pointer[1] = y;
    scene.pointer[2] = dx;
    scene.pointer[3] = dy;
  };

  return {
    update(scene, dt, now) {
      const was = dx !== 0 || dy !== 0;
      const follow = 1 - Math.exp(-dt / FOLLOW_MS);
      const settle = 1 - Math.exp(-dt / SETTLE_MS);
      let tx = 0;
      let ty = 0;
      if (ptr.inside) {
        if (!was) {
          x = ptr.x;
          y = ptr.y;
        } else {
          x += (ptr.x - x) * follow;
          y += (ptr.y - y) * follow;
        }
        const speed = Math.hypot(ptr.vx, ptr.vy);
        if (speed > 0) {
          const amount = Math.min(MAX_PUSH, speed * PUSH_PER_SPEED) * Math.exp(-Math.max(0, now - ptr.time) / PUSH_FADE_MS);
          tx = (ptr.vx / speed) * amount;
          ty = (ptr.vy / speed) * amount;
        }
      }
      const easing = Math.hypot(tx, ty) > Math.hypot(dx, dy) ? follow : settle;
      dx += (tx - dx) * easing;
      dy += (ty - dy) * easing;
      if (Math.hypot(dx, dy) < 0.02) {
        dx = 0;
        dy = 0;
      }
      write(scene);
      return was || dx !== 0 || dy !== 0;
    },
    reset(scene) {
      dx = 0;
      dy = 0;
      write(scene);
    },
    dispose() {
      window.removeEventListener("pointermove", onMove, opts);
      window.removeEventListener("pointerdown", onMove, opts);
      window.removeEventListener("pointerup", onUp, opts);
      window.removeEventListener("pointercancel", onLeave, opts);
      window.removeEventListener("pointerout", onOut, opts);
      window.removeEventListener("blur", onLeave);
    },
  };
}
