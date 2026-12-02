import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type PreviewCtx, PreviewContext } from "../preview/context";
import { IDLE, type PreviewState } from "../preview/controller";
import { ReviewContext, type ReviewCtx } from "../review/context";
import { SongPanel } from "./AudioBatch";
import { ListenCurrent } from "./PreviewControl";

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
