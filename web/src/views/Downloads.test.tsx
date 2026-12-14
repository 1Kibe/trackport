import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { renderPhone } from "../components/phoneTest";
import type { Job, JobStatus, TrackState, TrackStatus } from "../types";

vi.mock("../library", () => ({ useLibrary: () => ({ byFile: () => undefined, reload: async () => {} }) }));
vi.mock("../player", () => ({ usePlayer: () => ({ current: null, playing: false, playList: () => {} }) }));
vi.mock("../review/context", () => ({ useReview: () => ({ waiting: [], items: [], local: false, openReview: () => {}, chooseAudio: async () => {} }) }));
vi.mock("../components/PlaylistUpdate", () => ({ usePlaylistUpdate: () => ({ busy: "", error: "", dialog: null, run: () => {}, openList: () => {}, clearError: () => {} }) }));

const { Downloads } = await import("./Downloads");

const track = (index: number, status: TrackStatus) =>
  ({ index, title: `Faixa ${index}`, artist: "A", album: "", duration: 100, cover_url: "", status, progress: 0, speed: null, error: "", file: "", review_id: "" }) as TrackState;

const job = (status: JobStatus, over: Partial<Job> = {}) =>
  ({
    id: status,
    link: "https://open.spotify.com/playlist/x",
    status,
    name: "Noites de Galeria",
    outdir: "C:/m",
    error: "",
    started_at: null,
    finished_at: null,
    reading: null,
    tracks: [track(0, "not_found"), track(1, "queued")],
    summary: { total: 40, done: 12, not_found: 1, review: 0, failed: 0, cancelled: 0, active: 1, queued: 27, progress: 0.3, elapsed: 0, eta: null, speed: 0, size: 0 },
    ...over,
  }) as Job;

const health = { status: "ok", version: "1", local: true, dependencies: { ffmpeg: true, js_runtime: null } };
const props = (current: Job | null, jobs: Job[]) => ({ job: current, jobs, health, settings: null, onCreated: () => {}, onSelect: () => {} });
const desk = (current: Job | null, jobs: Job[] = current ? [current] : []) => renderToStaticMarkup(<Downloads {...props(current, jobs)} />);

describe("cartão do celular", () => {
  it("música avulsa diz que é música e em que playlist entrou; link de playlist continua como playlist", () => {
    const phone = (over: Partial<Job>) => renderPhone(<Downloads {...props(job("done", over), [job("done", over)])} />);
    expect(phone({})).toContain('<span class="eyebrow">Playlist</span>');
    expect(phone({})).toContain("2 faixas");
    const one = phone({ dest: "Para dirigir", tracks: [track(0, "done")] });
    expect(one).toContain('<span class="eyebrow">Música</span>');
    expect(one).toContain(" · em Para dirigir");
    expect(one).not.toContain("1 faixa"); // sem espaço no celular, e o nome já diz
    const loose = phone({ dest: "", tracks: [track(0, "done")] });
    expect(loose).toContain('<span class="eyebrow">Música</span>');
    expect(loose).not.toContain(" · em ");
  });
});

describe("Downloads no desktop", () => {
  it("cartão do download com Pausar e Cancelar, contagens e Detalhes; sem a coluna lateral", () => {
    const html = desk(job("running"));
    expect(html).toContain("job-card");
    expect(html).toContain(">Pausar<");
    expect(html).toContain(">Cancelar<");
    expect(html).toContain("12 prontas");
    expect(html).toContain("1 falha");
    expect(html).toContain("28 na fila");
    expect(html).toContain("Detalhes do download");
    expect(html).not.toContain("Progresso geral");
    // com o download andando não há como tirá-lo da lista
    expect(html).not.toContain("Remover da lista");
  });

  it("pausado mostra Retomar; terminado não tem botões, só o de tirar da lista", () => {
    expect(desk(job("paused"))).toContain(">Retomar<");
    const done = desk(job("done"));
    expect(done).not.toContain("job-actions");
    expect(done).not.toContain(">Cancelar<");
    expect(done).toContain("Remover da lista");
    expect(done).toContain("Concluído");
  });

  it("título, campo com Baixar, Abrir pasta e Músicas com Só falhas", () => {
    const html = desk(job("running"));
    expect(html).toContain('aria-label="Baixar"');
    expect(html).not.toContain("Importar");
    expect(html).toContain('aria-label="Abrir pasta"');
    expect(html).toMatch(/<h2[^>]*>Músicas<\/h2>/);
    expect(html).toMatch(/<button[^>]*aria-pressed="false"[^>]*>Só falhas<\/button>/);
    expect(html).toContain(">Situação<");
  });

  it("chips dos downloads: o escolhido com 12/40 e o terminado com ✓", () => {
    const html = desk(job("running"), [job("running"), job("done", { name: "Doze Casas" })]);
    expect(html).toMatch(/aria-pressed="true"[^]*?Noites de Galeria[^]*?<span class="chip-count num">12\/40<\/span>/);
    expect(html).toMatch(/aria-pressed="false"[^]*?M5 12\.5 10 17l9-10[^]*?Doze Casas/);
  });

  it("sem download: o estado vazio pequeno", () => {
    const html = desk(null);
    expect(html).toContain("dl-empty");
    expect(html).toContain("Nenhum download nesta sessão");
    expect(html).not.toContain("job-card");
  });

  it("lendo a lista: o aviso uma vez só e sem as contagens zeradas", () => {
    const reading = job("resolving", { name: "", tracks: [], summary: { ...job("resolving").summary, total: 0, done: 0, not_found: 0, active: 0, queued: 0, progress: 0 } });
    const html = desk(reading);
    expect(html.match(/<h2[^>]*>Lendo a lista de faixas…<\/h2>/)).not.toBeNull();
    expect(html).toMatch(/class="dl-bar-text[^"]*"><span><\/span><span>Preparando<\/span>/);
    expect(html).not.toContain("job-counts");
    expect(html).not.toContain("na fila");
    // no celular o cartão continua como é
    expect(renderPhone(<Downloads {...props(reading, [reading])} />)).toContain("job-counts");
  });

  it("no celular continua o cartão de sempre, sem os botões no cartão (eles moram na barra)", () => {
    const html = renderPhone(<Downloads {...props(job("running"), [job("running")])} />);
    expect(html).toContain("job-header");
    expect(html).not.toContain("job-card");
    expect(html).not.toContain(">Pausar<");
    expect(html).not.toContain("Só falhas");
    expect(html).toContain(">Importar<");
  });
});
