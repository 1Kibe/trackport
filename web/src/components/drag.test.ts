import { describe, expect, it, vi } from "vitest";
import { createDrag, startsAtTop, type DragOptions, type Point } from "./drag";

function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set(fn: () => void, ms: number) {
        const id = nextId++;
        pending.set(id, { at: now + ms, fn });
        return id;
      },
      clear(id: number) {
        pending.delete(id);
      },
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...pending]) {
        if (t.at <= now) {
          pending.delete(id);
          t.fn();
        }
      }
    },
  };
}

const pt = (x: number, y: number, t = 0, extra: Partial<Point> = {}): Point => ({
  x,
  y,
  t,
  primary: true,
  ...extra,
});

function setup(o: Partial<DragOptions> = {}) {
  const ft = fakeTimers();
  const cb = {
    onStart: vi.fn(),
    onMove: vi.fn(),
    onEnd: vi.fn(),
    onTap: vi.fn(),
  };
  const drag = createDrag({ axes: "x", ...cb, ...o }, ft.timers);
  return { drag, cb, ft };
}

describe("createDrag", () => {
  it("cancel() com o arraste vivo (pointerup perdido) encerra uma vez, como cancelado, e o próximo down começa limpo", () => {
    const { drag, cb } = setup();
    drag.down(pt(0, 0, 0));
    drag.move(pt(20, 0, 10));
    drag.cancel();
    expect(cb.onEnd).toHaveBeenCalledTimes(1);
    expect(cb.onEnd.mock.calls[0][0]).toMatchObject({ axis: null, vx: 0, vy: 0 });
    drag.down(pt(50, 50, 20));
    drag.up(pt(50, 50, 30));
    expect(cb.onTap).toHaveBeenCalledTimes(1);
    expect(cb.onEnd).toHaveBeenCalledTimes(1);
  });

  it("tremida abaixo de 8 px é toque", () => {
    const { drag, cb } = setup();
    drag.down(pt(100, 100));
    drag.move(pt(105, 105, 20));
    drag.up(pt(105, 105, 40));
    expect(cb.onTap).toHaveBeenCalledTimes(1);
    expect(cb.onStart).not.toHaveBeenCalled();
    expect(drag.suppressClick()).toBe(false);
  });

  it("eixo travado: na linha (axes x) um arraste vertical não começa", () => {
    const { drag, cb } = setup({ axes: "x" });
    drag.down(pt(0, 0));
    drag.move(pt(3, 20, 10));
    drag.move(pt(3, 60, 20));
    drag.up(pt(3, 60, 30));
    expect(cb.onStart).not.toHaveBeenCalled();
    expect(cb.onMove).not.toHaveBeenCalled();
    expect(cb.onEnd).not.toHaveBeenCalled();
    expect(cb.onTap).not.toHaveBeenCalled();
  });

  it("arraste horizontal chama onMove 1:1 e onEnd com a velocidade", () => {
    const { drag, cb } = setup();
    drag.down(pt(0, 0, 0));
    drag.move(pt(30, 2, 20));
    drag.move(pt(60, 2, 40));
    drag.up(pt(60, 2, 40));
    expect(cb.onStart).toHaveBeenCalledWith("x");
    expect(cb.onMove).toHaveBeenLastCalledWith(60, 2, "x");
    expect(cb.onEnd).toHaveBeenCalledTimes(1);
    const r = cb.onEnd.mock.calls[0][0];
    expect(r.axis).toBe("x");
    expect(r.dx).toBe(60);
    expect(r.vx).toBeCloseTo(1.5);
    expect(cb.onTap).not.toHaveBeenCalled();
    expect(drag.suppressClick()).toBe(true);
    expect(drag.suppressClick()).toBe(false);
  });

  it("pausa antes de soltar zera a velocidade", () => {
    const { drag, cb } = setup();
    drag.down(pt(0, 0, 0));
    for (let t = 0; t <= 100; t += 20) drag.move(pt(t * 2, 0, t));
    drag.up(pt(200, 0, 500));
    const r = cb.onEnd.mock.calls[0][0];
    expect(Math.abs(r.vx)).toBeCloseTo(0, 5);
  });

  it("segurar 480 ms chama hold e o clique depois é ignorado", () => {
    const hold = vi.fn();
    const { drag, cb, ft } = setup({ hold });
    drag.down(pt(40, 50));
    ft.advance(479);
    expect(hold).not.toHaveBeenCalled();
    ft.advance(1);
    expect(hold).toHaveBeenCalledWith(40, 50);
    drag.up(pt(40, 50, 600));
    expect(cb.onTap).not.toHaveBeenCalled();
    expect(cb.onEnd).not.toHaveBeenCalled();
    expect(drag.suppressClick()).toBe(true);
    expect(drag.suppressClick()).toBe(false);
  });

  it("segurar arma a supressão sem consumir", () => {
    const { drag, ft } = setup({ hold: vi.fn() });
    drag.down(pt(40, 50));
    ft.advance(480);
    drag.up(pt(40, 50, 600));
    expect(drag.pending).toBe(true);
    expect(drag.suppressClick()).toBe(true);
    expect(drag.pending).toBe(false);
  });

  it("toque simples não arma supressão", () => {
    const { drag } = setup({ hold: vi.fn() });
    drag.down(pt(40, 50));
    drag.up(pt(40, 50, 100));
    expect(drag.pending).toBe(false);
  });

  it("mexer antes dos 480 ms cancela o segurar", () => {
    const hold = vi.fn();
    const { drag, ft } = setup({ hold });
    drag.down(pt(0, 0));
    ft.advance(200);
    drag.move(pt(20, 0, 200));
    ft.advance(1000);
    expect(hold).not.toHaveBeenCalled();
  });

  it("começo na borda esquerda é ignorado com edge", () => {
    const { drag, cb } = setup({ edge: true });
    drag.down(pt(10, 0));
    drag.move(pt(60, 0, 20));
    drag.up(pt(60, 0, 40));
    expect(cb.onStart).not.toHaveBeenCalled();
    expect(cb.onEnd).not.toHaveBeenCalled();
    expect(cb.onTap).not.toHaveBeenCalled();
  });

  it("top: começo nos px de cima fica parado", () => {
    const { drag, cb } = setup({ axes: "y", top: 40 });
    drag.down(pt(100, 10));
    drag.move(pt(100, 210, 20));
    drag.up(pt(100, 210, 40));
    expect(cb.onStart).not.toHaveBeenCalled();
    expect(cb.onEnd).not.toHaveBeenCalled();
  });

  it("top: começo abaixo da faixa arrasta", () => {
    const { drag, cb } = setup({ axes: "y", top: 40 });
    drag.down(pt(100, 60));
    drag.move(pt(100, 260, 20));
    expect(cb.onStart).toHaveBeenCalled();
  });

  it("sem top, o topo arrasta", () => {
    const { drag, cb } = setup({ axes: "y" });
    drag.down(pt(100, 10));
    drag.move(pt(100, 210, 20));
    expect(cb.onStart).toHaveBeenCalled();
  });

  it("ponteiro não primário é ignorado", () => {
    const { drag, cb } = setup();
    drag.down(pt(0, 0, 0, { primary: false }));
    drag.move(pt(50, 0, 20, { primary: false }));
    drag.up(pt(50, 0, 40, { primary: false }));
    expect(cb.onStart).not.toHaveBeenCalled();
    expect(cb.onTap).not.toHaveBeenCalled();
    expect(cb.onEnd).not.toHaveBeenCalled();
  });

  it("segundo dedo não muda um gesto em curso", () => {
    const { drag, cb } = setup();
    drag.down(pt(0, 0, 0));
    drag.move(pt(30, 0, 20));
    drag.move(pt(500, 500, 30, { primary: false }));
    drag.up(pt(500, 500, 40, { primary: false }));
    expect(cb.onEnd).not.toHaveBeenCalled();
    expect(cb.onMove).toHaveBeenCalledTimes(1);
  });

  it("canStart false: não começa", () => {
    const canStart = vi.fn(() => false);
    const { drag, cb } = setup({ canStart });
    const target = { id: "alvo" };
    drag.down(pt(0, 0, 0, { target }));
    drag.move(pt(30, 0, 20));
    drag.move(pt(60, 0, 40));
    drag.up(pt(60, 0, 50));
    expect(canStart).toHaveBeenCalledTimes(1);
    expect(canStart).toHaveBeenCalledWith(30, 0, target);
    expect(cb.onStart).not.toHaveBeenCalled();
    expect(cb.onMove).not.toHaveBeenCalled();
    expect(cb.onEnd).not.toHaveBeenCalled();
    expect(cb.onTap).not.toHaveBeenCalled();
    expect(drag.suppressClick()).toBe(false);
  });

  it("cancel no meio chama onEnd com axis null", () => {
    const { drag, cb } = setup();
    drag.down(pt(0, 0, 0));
    drag.move(pt(30, 0, 20));
    drag.cancel();
    expect(cb.onEnd).toHaveBeenCalledTimes(1);
    const r = cb.onEnd.mock.calls[0][0];
    expect(r.axis).toBeNull();
    expect(r.vx).toBe(0);
    expect(r.vy).toBe(0);
    expect(drag.suppressClick()).toBe(false);
  });

  it("cancel sem arraste não chama nada", () => {
    const { drag, cb } = setup();
    drag.down(pt(0, 0));
    drag.cancel();
    expect(cb.onEnd).not.toHaveBeenCalled();
    expect(cb.onTap).not.toHaveBeenCalled();
  });
});

describe("startsAtTop", () => {
  const node = (scrollTop: number, parentElement: unknown = null) =>
    ({ scrollTop, parentElement }) as unknown as Element;

  it("true quando nenhum ancestral até a raiz rolou", () => {
    const root = node(0);
    const mid = node(0, root);
    const leaf = node(0, mid);
    expect(startsAtTop(leaf, root)).toBe(true);
  });

  it("false quando um ancestral intermediário rolou", () => {
    const root = node(0);
    const mid = node(12, root);
    const leaf = node(0, mid);
    expect(startsAtTop(leaf, root)).toBe(false);
  });

  it("inclui a raiz", () => {
    const root = node(5);
    const leaf = node(0, root);
    expect(startsAtTop(leaf, root)).toBe(false);
  });

  it("para na raiz: ancestrais acima dela não contam", () => {
    const above = node(99);
    const root = node(0, above);
    const leaf = node(0, root);
    expect(startsAtTop(leaf, root)).toBe(true);
  });
});
