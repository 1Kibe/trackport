import { describe, expect, it, vi } from "vitest";
import { FRAME_MS } from "./discPace";
import { createQuality, QUALITY_STEPS, QUALITY_WINDOW, SLOW_MS, scaledSize, WARMUP_FRAMES } from "./discQuality";
import type { SizeSource } from "./discSize";

const feed = (q: ReturnType<typeof createQuality>, ms: number, n: number) => {
  for (let i = 0; i < n; i++) q.frame(ms);
};

describe("degrau de resolução", () => {
  it("é o último recurso: 60 e 30 quadros por segundo ficam com a imagem cheia", () => {
    const q = createQuality();
    feed(q, FRAME_MS, WARMUP_FRAMES + QUALITY_WINDOW * 4);
    feed(q, FRAME_MS * 2, QUALITY_WINDOW * 4);
    expect(q.step).toBe(0);
    expect(q.scale).toBe(1);
    expect(SLOW_MS).toBeGreaterThan(FRAME_MS * 2);
  });

  it("desce um degrau quando a maioria dos quadros fica abaixo de uns 24 por segundo, e avisa", () => {
    const q = createQuality();
    const cb = vi.fn();
    q.onChange(cb);
    feed(q, FRAME_MS * 3, WARMUP_FRAMES + QUALITY_WINDOW - 1);
    expect(q.step).toBe(0);
    q.frame(FRAME_MS * 3);
    expect(q.step).toBe(1);
    expect(q.scale).toBe(QUALITY_STEPS[1]);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("deixa de fora os trancos e os primeiros quadros depois de cada degrau", () => {
    const q = createQuality();
    feed(q, 400, QUALITY_WINDOW * 3);
    expect(q.step).toBe(0);
    feed(q, FRAME_MS * 3, WARMUP_FRAMES + QUALITY_WINDOW);
    expect(q.step).toBe(1);
    // depois de descer, as medidas recomeçam com o aquecimento
    feed(q, FRAME_MS * 3, WARMUP_FRAMES + QUALITY_WINDOW - 1);
    expect(q.step).toBe(1);
  });

  it("restart joga fora as medidas de antes", () => {
    const q = createQuality();
    feed(q, FRAME_MS * 3, WARMUP_FRAMES + QUALITY_WINDOW - 1);
    q.restart();
    feed(q, FRAME_MS, WARMUP_FRAMES + QUALITY_WINDOW);
    expect(q.step).toBe(0);
  });

  it("começa no degrau aprendido e não passa do último", () => {
    expect(createQuality(2).step).toBe(2);
    const q = createQuality(99);
    expect(q.step).toBe(QUALITY_STEPS.length - 1);
    feed(q, 200, WARMUP_FRAMES + QUALITY_WINDOW * 2);
    expect(q.step).toBe(QUALITY_STEPS.length - 1);
  });

  it("scaledSize: o canvas no degrau de agora, e avisa quando a página ou o degrau mudam", () => {
    let size: [number, number] = [1000, 800];
    const listeners = new Set<(s: readonly [number, number]) => void>();
    const src: SizeSource = {
      get current() {
        return size;
      },
      onChange(cb) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    };
    const q = createQuality();
    const s = scaledSize(src, q);
    expect(s.current).toEqual([1000, 800]);
    const seen: (readonly [number, number])[] = [];
    const stop = s.onChange((v) => seen.push(v));
    feed(q, FRAME_MS * 3, WARMUP_FRAMES + QUALITY_WINDOW);
    expect(seen.at(-1)).toEqual([850, 680]);
    size = [500, 400];
    for (const cb of listeners) cb(size);
    expect(seen.at(-1)).toEqual([425, 340]);
    stop();
    expect(listeners.size).toBe(0);
  });
});
