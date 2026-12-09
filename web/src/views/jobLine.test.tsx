import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { renderPhone } from "../components/phoneTest";
import { TrackRow } from "../components/TrackList";
import type { Job, TrackState } from "../types";
import { jobCounts, jobLine } from "./jobLine";

const job = (status: Job["status"], s: Partial<Job["summary"]>): Job =>
  ({
    id: "j",
    status,
    summary: { total: 0, done: 0, not_found: 0, review: 0, failed: 0, cancelled: 0, active: 0, queued: 0, progress: 0, elapsed: 0, eta: null, speed: 0, size: 0, ...s },
  }) as Job;

it("job andando: prontas, falhas e fila", () => {
  const j = job("running", { total: 40, done: 12, failed: 1, speed: 2.4 * 1024 ** 2, eta: 180, queued: 26, active: 1 });
  expect(jobCounts(j)).toEqual({ done: 12, failed: 1, queued: 27 });
  expect(jobLine(j)).toBe("12 de 40 · 2,4 MB/s · ~3 min");
});

it("não encontradas contam como falha", () => {
  expect(jobCounts(job("running", { total: 10, done: 2, failed: 1, not_found: 2, queued: 5 }))).toEqual({ done: 2, failed: 3, queued: 5 });
});

it("job terminado: sem velocidade nem tempo", () => {
  const j = job("done", { total: 40, done: 40, speed: 1000, eta: 60 });
  expect(jobLine(j)).toBe("40 de 40");
  expect(jobCounts(j)).toEqual({ done: 40, failed: 0, queued: 0 });
});

it("job sem música ainda: 0 de 0", () => {
  const j = job("resolving", {});
  expect(jobLine(j)).toBe("0 de 0");
  expect(jobCounts(j)).toEqual({ done: 0, failed: 0, queued: 0 });
});

it("job terminado com músicas para conferir: fila 0", () => {
  expect(jobCounts(job("done", { total: 10, done: 7, review: 3 })).queued).toBe(0);
});

it("job cancelado: fila 0", () => {
  expect(jobCounts(job("cancelled", { total: 10, done: 4, cancelled: 6 })).queued).toBe(0);
});

it("andando sem eta (0, null ou ausente): sem tempo", () => {
  const base = { total: 10, done: 1, speed: 1024 ** 2 };
  expect(jobLine(job("running", { ...base, eta: 0 }))).toBe("1 de 10 · 1 MB/s");
  expect(jobLine(job("running", { ...base, eta: null }))).toBe("1 de 10 · 1 MB/s");
  expect(jobLine(job("running", { ...base, eta: undefined }))).toBe("1 de 10 · 1 MB/s");
});

const missing = { index: 1, title: "Ilha Quieta", artist: "X", album: "", duration: 0, status: "not_found", progress: 0, error: "", cover_url: "" } as unknown as TrackState;

it("Escolher o áudio: botão de verdade no celular", () => {
  const html = renderPhone(<TrackRow track={missing} onPlay={() => {}} onChoose={() => {}} />);
  expect(html).toMatch(/class="[^"]*track-choose[^"]*phone-btn|class="[^"]*phone-btn[^"]*track-choose/);
  expect(html).toContain('aria-label="Escolher o áudio de Ilha Quieta"');
});

it("Escolher o áudio: igual no desktop", () => {
  const html = renderToStaticMarkup(<TrackRow track={missing} onPlay={() => {}} onChoose={() => {}} />);
  expect(html).not.toContain("phone-btn");
});
