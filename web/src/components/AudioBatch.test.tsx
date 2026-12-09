import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type PreviewCtx, PreviewContext } from "../preview/context";
import { IDLE, type PreviewState } from "../preview/controller";
import { ReviewContext, type ReviewCtx } from "../review/context";
import type { ReviewOption } from "../types";
import { renderPhone } from "./phoneTest";
import { ListenCurrent } from "./PreviewControl";

const { SongPanel, BatchNav } = await import("./AudioBatch");

// "Ouvir" de uma opção lê o player (para pausar a música); aqui ele só precisa existir
vi.mock("../player", async (orig) => ({
  ...(await orig<typeof import("../player")>()),
  usePlayer: () => ({ playing: false, toggle: () => undefined }),
}));

const SONG_ID = "0123456789abcdef";
const song = { id: SONG_ID, title: "Música Falsa", artist: "Artista Falso", sourceDuration: 262, fileDuration: 250 };

function preview(state: PreviewState = IDLE): PreviewCtx {
  const noop = () => undefined;
  return {
    local: true,
    state,
    clock: { playing: false, time: 0, duration: 0 },
    listen: noop,
    listenCurrent: noop,
    stop: noop,
    toggle: noop,
    seek: noop,
  };
}

function wrap(node: React.ReactNode, local = true, state?: PreviewState) {
  const review = { items: [], totals: null, trimmed: 0, local } as unknown as ReviewCtx;
  return renderToStaticMarkup(
    <ReviewContext.Provider value={review}>
      <PreviewContext.Provider value={preview(state)}>{node}</PreviewContext.Provider>
    </ReviewContext.Provider>,
  );
}

function panel(load: Parameters<typeof SongPanel>[0]["load"], local = true) {
  const noop = () => undefined;
  return wrap(
    <SongPanel
      song={song as never}
      load={load}
      extra={{ searched: [], linked: [], expanded: false }}
      selected=""
      onSelect={noop}
      onExtra={noop}
      onRetry={noop}
      say={noop}
    />,
    local,
  );
}

describe("Conferir áudios: ouvir o áudio atual no card da música", () => {
  it("aparece no card enquanto as opções ainda carregam", () => {
    const html = panel(undefined);
    expect(html).toContain("Ouvir o áudio atual");
    const card = html.slice(html.indexOf('aria-label="Na sua playlist"'), html.indexOf("</section>"));
    expect(card).toContain("Ouvir o áudio atual");
  });

  it("aparece mesmo quando as opções falharam ou a duração precisa ser conferida de novo", () => {
    expect(panel({ state: "error", error: "Sem resposta" })).toContain("Ouvir o áudio atual");
    expect(panel({ state: "ok", recheck: true })).toContain("Ouvir o áudio atual");
  });

  it("fora deste computador não aparece", () => {
    expect(panel(undefined, false)).not.toContain("Ouvir o áudio atual");
  });
});

describe("áudio atual que não toca", () => {
  it("mostra o motivo junto do botão da música", () => {
    const state: PreviewState = {
      phase: "error",
      target: null,
      code: "unsupported",
      message: "x",
      link: null,
      url: `/api/library/audio/${SONG_ID}?v=5`,
    };
    const html = wrap(<ListenCurrent songId={SONG_ID} label="Música Falsa" />, true, state);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Não consegui tocar o áudio atual desta música aqui.");
    expect(html).toContain("Ouvir o áudio atual");
  });

  it("o erro de outra música não aparece aqui", () => {
    const state: PreviewState = {
      phase: "error",
      target: null,
      code: "unsupported",
      message: "x",
      link: null,
      url: "/api/library/audio/fedcba9876543210?v=5",
    };
    expect(wrap(<ListenCurrent songId={SONG_ID} label="Música Falsa" />, true, state)).not.toContain('role="alert"');
  });
});

// ───────────── celular: o painel da música na folha ─────────────

const OPTS: ReviewOption[] = [
  { video_id: "aaaaaaaaaaa", title: "Opção A", channel: "Canal A", duration: 258, diff: 15, official: true, verdict: "sure", reasons: [] },
  { video_id: "bbbbbbbbbbb", title: "Opção B", channel: "Canal B", duration: 243, diff: 0, official: false, verdict: "rejected", reasons: ["artist"] },
];
const okLoad = { state: "ok" as const, data: { song: { id: SONG_ID, title: "Música Falsa", artist: "Artista Falso", album: "", duration: 250, source_duration: 262 }, current: null, options: OPTS } };

function phonePanel(load: Parameters<typeof SongPanel>[0]["load"], selected = "") {
  const noop = () => undefined;
  const review = { items: [], totals: null, trimmed: 0, local: true } as unknown as ReviewCtx;
  return renderPhone(
    <ReviewContext.Provider value={review}>
      <PreviewContext.Provider value={preview()}>
        <SongPanel song={song as never} load={load as never} extra={{ searched: [], linked: [], expanded: false }} selected={selected} onSelect={noop} onExtra={noop} onRetry={noop} say={noop} />
      </PreviewContext.Provider>
    </ReviewContext.Provider>,
  );
}

describe("celular: opções de áudio na folha", () => {
  it("a escolhida tem o rádio marcado e a classe is-selected; nada vem marcado sozinho", () => {
    const html = phonePanel(okLoad, "aaaaaaaaaaa");
    expect(html).toContain("is-selected");
    expect(html.match(/checked/g)?.length).toBe(1);
    expect(phonePanel(okLoad)).not.toContain("is-selected");
    expect(phonePanel(okLoad)).not.toContain("checked");
  });
  it("cada opção tem um Ouvir com a fonte no aria-label", () => {
    const html = phonePanel(okLoad);
    const labels = [...html.matchAll(/aria-label="(Ouvir [^"]*)"/g)].map((m) => m[1]).filter((l) => l.includes("Opção"));
    expect(labels).toHaveLength(2);
    for (const l of labels) expect(l).toContain("YouTube Music");
  });
  it("sem vidro de shader dentro do painel", () => {
    const html = phonePanel(okLoad);
    expect(html).not.toMatch(/class="[^"]*(pane|glass)/);
  });
  it("carregando: três linhas-esqueleto e o texto de hoje", () => {
    const html = phonePanel({ state: "loading" });
    expect(html.match(/ac-skel"/g)?.length).toBe(3);
    expect(html).toContain("Procurando opções de áudio…");
  });
  it("o topo mostra origem e arquivo, e o arquivo que foge fica em is-off", () => {
    const html = phonePanel(undefined);
    expect(html).toContain("Origem 4:22");
    expect(html).toContain("Arquivo 4:10");
    expect(html).toContain("ac-dur is-off");
  });
  it("no desktop não tem esqueleto nem linha de origem do celular", () => {
    const html = panel({ state: "loading" });
    expect(html).not.toContain("ac-skel");
    expect(html).toContain("Na origem: 4:22 · No arquivo: 4:10");
  });
});

// ───────────── celular: navegação "‹ 2 de 5 ›" ─────────────

const nav = (phone: boolean, over: Partial<Parameters<typeof BatchNav>[0]> = {}) => {
  const el = <BatchNav phone={phone} first={false} last={false} position={2} total={5} listOpen={false} onPrev={() => undefined} onNext={() => undefined} onList={() => undefined} {...over} />;
  return phone ? renderPhone(el) : renderToStaticMarkup(el);
};

describe("celular: navegação do Conferir", () => {
  it("chevrons com o nome acessível, contador no meio e o chip Lista", () => {
    const html = nav(true);
    expect(html).toContain('aria-label="Anterior"');
    expect(html).toContain('aria-label="Próxima"');
    expect(html.match(/class="ab-step"/g)).toHaveLength(2);
    expect(html).toMatch(/ab-pos">2 de 5</);
    expect(html).toContain("ab-list-toggle");
    expect(html).toContain('aria-controls="ab-list"');
    expect(html).not.toContain("small-btn");
  });
  it("nas pontas o chevron fica desabilitado", () => {
    expect(nav(true, { first: true })).toMatch(/aria-label="Anterior" disabled/);
    expect(nav(true, { last: true })).toMatch(/aria-label="Próxima" disabled/);
    expect(nav(true)).not.toMatch(/aria-label="(Anterior|Próxima)" disabled/);
  });
  it("no desktop continua Anterior | posição | Próxima | Lista em texto", () => {
    const html = nav(false);
    expect(html).toContain("Anterior");
    expect(html).toContain("Próxima");
    expect(html).not.toContain("ab-step");
    expect(html).not.toContain("ab-nav-phone");
  });
});
