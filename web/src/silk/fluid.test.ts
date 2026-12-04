import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFluid, type Fluid } from "./fluid";
import type { Scene } from "./scene";

type Handler = (e: Partial<PointerEvent>) => void;

let handlers: Map<string, Handler>;
let clock: number;
let fluid: Fluid;
const scene = { pointer: new Float32Array(4) } as unknown as Scene;

/** Manda um evento de ponteiro para o que o fluid escuta na janela, no instante `at` (ms). */
function send(type: string, at: number, e: Partial<PointerEvent> & { relatedTarget?: unknown } = {}) {
  clock = at;
  handlers.get(type)?.({ clientX: 0, clientY: 0, pointerType: "mouse", relatedTarget: null, ...e } as PointerEvent);
}

beforeEach(() => {
  handlers = new Map();
  clock = 0;
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: Handler) => handlers.set(type, fn),
    removeEventListener: (type: string) => handlers.delete(type),
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  scene.pointer.fill(0);
  fluid = createFluid();
});

afterEach(() => {
  fluid.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("vidro que escorrega com o ponteiro", () => {
  it("com o mouse, o vidro escorrega na direção do movimento", () => {
    send("pointermove", 1000, { clientX: 100, clientY: 100 });
    send("pointermove", 1010, { clientX: 110, clientY: 100 });
    expect(fluid.update(scene, 16, 1016)).toBe(true);
    expect(scene.pointer[2]).toBeGreaterThan(0);
    expect(scene.pointer[3]).toBe(0);
  });

  it("no toque, o vidro fica parado (rolar com o dedo não redesenha o vidro a cada quadro)", () => {
    send("pointerdown", 1000, { pointerType: "touch", clientX: 100, clientY: 300 });
    send("pointermove", 1010, { pointerType: "touch", clientX: 100, clientY: 260 });
    send("pointermove", 1020, { pointerType: "touch", clientX: 100, clientY: 200 });
    expect(fluid.update(scene, 16, 1026)).toBe(false);
    expect([...scene.pointer.slice(2)]).toEqual([0, 0]);
  });

  it("ponteiro de tipo desconhecido (vazio, como o toque que o DevTools simula) também não mexe o vidro", () => {
    send("pointerdown", 1000, { pointerType: "", clientX: 100, clientY: 300 });
    send("pointermove", 1010, { pointerType: "", clientX: 100, clientY: 260 });
    expect(fluid.update(scene, 16, 1016)).toBe(false);
  });

  it("um toque não interrompe o mouse que já estava sobre a janela", () => {
    send("pointermove", 1000, { clientX: 100, clientY: 100 });
    send("pointermove", 1010, { clientX: 110, clientY: 100 });
    send("pointercancel", 1012, { pointerType: "touch" });
    send("pointerup", 1012, { pointerType: "touch" });
    send("pointerout", 1012, { pointerType: "touch" });
    expect(fluid.update(scene, 16, 1016)).toBe(true);
    expect(scene.pointer[2]).toBeGreaterThan(0);
  });

  it("a caneta continua com o efeito", () => {
    send("pointermove", 1000, { pointerType: "pen", clientX: 100, clientY: 100 });
    send("pointermove", 1010, { pointerType: "pen", clientX: 100, clientY: 110 });
    expect(fluid.update(scene, 16, 1016)).toBe(true);
    expect(scene.pointer[3]).toBeGreaterThan(0);
  });
});
