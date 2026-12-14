import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { renderPhone } from "../components/phoneTest";
import { TrackRow } from "../components/TrackList";
import type { Job, TrackState } from "../types";
import { jobCounts, jobLine, jobOrigin, jobProgress } from "./jobLine";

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

const at = (hour: number, minute: number) => new Date(2026, 11, 9, hour, minute).getTime() / 1000;
const card = (over: Partial<Job>, s: Partial<Job["summary"]> = {}) => ({ ...job("running", s), link: "https://open.spotify.com/playlist/x", reading: null, started_at: at(21, 12), tracks: [], ...over }) as Job;

it("cartão: origem, quantidade e a hora em que começou", () => {
  const tracks = Array.from({ length: 40 }, () => missing);
  expect(jobOrigin(card({ tracks }))).toBe("Spotify · 40 músicas · começou às 21:12");
  expect(jobOrigin(card({ tracks: [missing], dest: "Para dirigir" }))).toBe("Spotify · 1 música · em Para dirigir · começou às 21:12");
  expect(jobOrigin(card({ tracks: [missing], dest: "" }))).toBe("Spotify · 1 música · começou às 21:12");
  expect(jobOrigin(card({ link: "https://www.deezer.com/br/playlist/1", tracks: [missing] }))).toBe("Deezer · 1 música · começou às 21:12");
});

it("cartão: lista colada, e antes de a lista ser lida", () => {
  expect(jobOrigin(card({ kind: "list", link: "lista:spotify", started_at: null }))).toBe("Lista colada");
  expect(jobOrigin(card({ link: "endereço qualquer", started_at: null }))).toBe("");
});

it("cartão, baixando: quantas, velocidade e tempo", () => {
  const p = jobProgress(card({}, { total: 40, done: 12, progress: 0.3, speed: 2.4 * 1024 ** 2, eta: 180 }));
  expect(p).toEqual({ fraction: 0.3, left: "12 de 40", right: "2,4 MB/s · ~3 min" });
});

it("cartão, parado ou terminado: o estado no lugar da velocidade", () => {
  const s = { total: 40, done: 12, speed: 1000, eta: 60 };
  expect(jobProgress(card({ status: "paused" }, s)).right).toBe("Pausado");
  expect(jobProgress(card({ status: "done" }, s)).right).toBe("Concluído");
  expect(jobProgress(card({ status: "failed" }, s)).right).toBe("Falhou");
  expect(jobProgress(card({ status: "cancelled" }, s)).right).toBe("Cancelado");
  expect(jobProgress(card({}, { total: 40, done: 12 })).right).toBe("Baixando");
});

it("cartão, antes das faixas: sem 0 de 0", () => {
  // o nome do cartão já diz "Lendo a lista de faixas…": a barra não repete
  expect(jobProgress(card({ status: "resolving" }))).toEqual({ fraction: 0, left: "", right: "Preparando" });
  const lendo = jobProgress(card({ status: "resolving", reading: { done: 5, total: 20, waiting: false } }));
  expect(lendo).toEqual({ fraction: 0.25, left: "5 de 20", right: "Lendo" });
});
