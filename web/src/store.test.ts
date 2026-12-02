import { describe, expect, it } from "vitest";
import { bytes, clock, folderSize, percent, quality, songsSize, totalDuration } from "./format";
import { batcher, type JobsState, reduce, reduceAll, sortedJobs } from "./store";
import type { Job, ServerEvent, Summary, TrackState } from "./types";

const summary: Summary = {
  total: 2, done: 0, not_found: 0, review: 0, failed: 0, cancelled: 0, active: 0, queued: 2,
  progress: 0, elapsed: 0, eta: null, speed: 0, size: 0,
};

function track(index: number, status: TrackState["status"] = "queued"): TrackState {
  return { index, title: `T${index}`, artist: "A", album: "", duration: 60, cover_url: "", status, progress: 0, speed: null, error: "", file: "", review_id: "" };
}

function job(id: string, created_at: number, tracks?: TrackState[]): Job {
  return { id, link: "x", status: "running", name: id, outdir: "", error: "", created_at, started_at: 1, finished_at: null, summary, tracks };
}

describe("reduce", () => {
  it("snapshot substitui tudo", () => {
    const s = reduce({ old: job("old", 1) }, { type: "snapshot", data: { jobs: [job("a", 2)] } });
    expect(Object.keys(s)).toEqual(["a"]);
  });

  it("evento de job sem faixas preserva as faixas conhecidas", () => {
    const s0 = reduce({}, { type: "job", data: job("a", 1, [track(0), track(1)]) });
    const s1 = reduce(s0, { type: "job", data: { ...job("a", 1), status: "paused" } });
    expect(s1.a.status).toBe("paused");
    expect(s1.a.tracks).toHaveLength(2);
  });

  it("evento de faixa atualiza a faixa, o resumo e o estado do job", () => {
    const s0 = reduce({}, { type: "job", data: job("a", 1, [track(0), track(1)]) });
    const s1 = reduce(s0, {
      type: "track",
      data: { job_id: "a", track: track(1, "done"), summary: { ...summary, done: 1 }, status: "running" },
    });
    expect(s1.a.tracks?.[1].status).toBe("done");
    expect(s1.a.summary.done).toBe(1);
    expect(s0.a.tracks?.[1].status).toBe("queued"); // não muta o estado anterior
  });

  it("ignora faixa de job desconhecido e remove job", () => {
    const s0 = { a: job("a", 1) };
    expect(reduce(s0, { type: "track", data: { job_id: "z", track: track(0), summary, status: "running" } })).toBe(s0);
    expect(reduce(s0, { type: "removed", data: { id: "a" } })).toEqual({});
  });

  it("ordena do mais recente para o mais antigo", () => {
    expect(sortedJobs({ a: job("a", 1), b: job("b", 5) }).map((j) => j.id)).toEqual(["b", "a"]);
  });
});

describe("lote de eventos", () => {
  /** Relógio e temporizador de mentira: `run` avança o tempo e roda o que venceu. */
  function fakeTime() {
    let now = 0;
    const timers: { at: number; fn: () => void }[] = [];
    return {
      now: () => now,
      later: (fn: () => void, ms: number) => {
        timers.push({ at: now + ms, fn });
      },
      run(ms: number) {
        now += ms;
        for (const t of timers.filter((t) => t.at <= now)) {
          timers.splice(timers.indexOf(t), 1);
          t.fn();
        }
      },
      pending: () => timers.length,
    };
  }

  it("o primeiro evento sai logo e os seguintes saem juntos, no máximo um lote por intervalo", () => {
    const time = fakeTime();
    const flushed: number[][] = [];
    const push = batcher<number>((items) => flushed.push(items), 100, time.now, time.later);
    push(1);
    time.run(0);
    expect(flushed).toEqual([[1]]);
    push(2);
    push(3);
    time.run(50);
    expect(flushed).toEqual([[1]]); // ainda dentro do intervalo
    push(4);
    time.run(50);
    expect(flushed).toEqual([[1], [2, 3, 4]]); // na ordem em que chegaram
    expect(time.pending()).toBe(0);
  });

  it("aplicar o lote dá o mesmo estado que aplicar evento por evento", () => {
    const events: ServerEvent[] = [
      { type: "job", data: job("a", 1, [track(0), track(1)]) },
      { type: "track", data: { job_id: "a", track: track(0, "downloading"), summary, status: "running" } },
      { type: "track", data: { job_id: "a", track: track(1, "done"), summary: { ...summary, done: 1 }, status: "running" } },
    ];
    const one = events.reduce(reduce, {} as JobsState);
    expect(reduceAll({}, events)).toEqual(one);
  });
});

describe("format", () => {
  it("formata tempos, tamanhos e porcentagens em pt-BR", () => {
    expect(clock(125)).toBe("2:05");
    expect(clock(3725)).toBe("1:02:05");
    expect(totalDuration(11520)).toBe("3 h 12 min");
    expect(bytes(207_200_000)).toBe("197,6 MB");
    expect(percent(0.523)).toBe("52%");
    expect(quality("0")).toContain("VBR V0");
    expect(quality("192")).toBe("MP3 · 192 kbps");
  });
});

describe("tamanho da playlist", () => {
  const MB = 1024 ** 2;

  it("mostra MB sem casas decimais e GB com uma", () => {
    expect(folderSize(500.4 * MB)).toBe("500 MB");
    expect(folderSize(1.4 * 1024 * MB)).toBe("1,4 GB");
  });

  it("passa para GB quando arredondaria para 1024 MB", () => {
    expect(folderSize(1023.4 * MB)).toBe("1023 MB");
    expect(folderSize(1023.6 * MB)).toBe("1 GB");
  });

  it("não arredonda uma pasta pequena para 0 MB", () => {
    expect(folderSize(0.4 * MB)).toBe("409,6 KB");
  });

  it("soma cada música uma vez e ignora as que não estão na biblioteca", () => {
    const byId = new Map([
      ["a", { size: 3 * MB }],
      ["b", { size: 5 * MB }],
      ["c", { size: 7 * MB }],
    ]);
    expect(songsSize(["a", "b", "a", "sumiu"], byId)).toBe(8 * MB);
    expect(songsSize([], byId)).toBe(0);
  });
});
