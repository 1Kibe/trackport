import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { Job, JobStatus } from "../types";
import { JobActions, jobControls } from "./JobActions";

const job = (status: JobStatus, over: Partial<Job> = {}) => ({ id: "j1", status, reading: null, ...over }) as Job;
const reading = { done: 3, total: 20, waiting: false };
const card = (j: Job) => renderToStaticMarkup(<JobActions job={j} labels />);
const bar = (j: Job) => renderToStaticMarkup(<JobActions job={j} />);

afterEach(() => vi.restoreAllMocks());

describe("Pausar e Cancelar no cartão do download", () => {
  it("baixando: Pausar e Cancelar", () => {
    const html = card(job("running"));
    expect(html).toContain(">Pausar<");
    expect(html).toContain(">Cancelar<");
    expect(html).toContain('aria-label="Pausar o download"');
    expect(html).toContain('aria-label="Cancelar download"');
  });

  it("pausado: Retomar e Cancelar", () => {
    const html = card(job("paused"));
    expect(html).toContain(">Retomar<");
    expect(html).toContain('aria-label="Retomar o download"');
    expect(html).toContain(">Cancelar<");
    expect(html).not.toContain("Pausar");
  });

  it("terminado, com falha ou cancelado: nenhum botão", () => {
    for (const status of ["done", "failed", "cancelled"] as const) {
      expect(card(job(status)), status).toBe("");
      expect(bar(job(status)), status).toBe("");
    }
  });

  it("preparando, sem lista colada: não dá para pausar, só cancelar", () => {
    const html = card(job("resolving"));
    expect(html).not.toContain("Pausar");
    expect(html).toContain(">Cancelar<");
  });

  it("lendo a lista colada: dá para pausar, e pausada para retomar", () => {
    expect(card(job("resolving", { reading }))).toContain(">Pausar<");
    expect(card(job("paused", { reading }))).toContain(">Retomar<");
  });
});

describe("barra do celular: os mesmos botões, com o desenho de sempre", () => {
  it("Pausar com o texto, Cancelar só o ícone; pausado, Continuar", () => {
    const html = bar(job("running"));
    expect(html).toContain('class="act-btn with-label"');
    expect(html).toContain('<span class="act-label">Pausar</span>');
    expect(html).toContain('class="act-btn"');
    expect(html).not.toContain(">Cancelar<");
    expect(bar(job("paused"))).toContain('<span class="act-label">Continuar</span>');
    expect(bar(job("paused"))).toContain('aria-label="Continuar o download"');
  });
});

describe("o que cada botão chama", () => {
  it("baixando pausa, pausado retoma, e Cancelar cancela o download certo", async () => {
    const pause = vi.spyOn(api, "pause").mockResolvedValue({} as Job);
    const resume = vi.spyOn(api, "resume").mockResolvedValue({} as Job);
    const cancel = vi.spyOn(api, "cancel").mockResolvedValue({ ok: true });
    await jobControls(job("running"))?.toggle?.();
    expect(pause).toHaveBeenCalledWith("j1");
    expect(resume).not.toHaveBeenCalled();
    await jobControls(job("paused"))?.toggle?.();
    expect(resume).toHaveBeenCalledWith("j1");
    await jobControls(job("running"))?.cancel();
    expect(cancel).toHaveBeenCalledWith("j1");
  });

  it("terminado não tem o que chamar; preparando não tem pausa", () => {
    expect(jobControls(job("done"))).toBeNull();
    expect(jobControls(job("resolving"))?.toggle).toBeNull();
  });
});
