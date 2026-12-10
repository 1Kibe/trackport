import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type PreviewCtx, PreviewContext } from "../preview/context";
import { IDLE, type PreviewState } from "../preview/controller";
import { ReviewContext, type ReviewCtx } from "../review/context";
import type { ReviewOption } from "../types";
import { renderPhone } from "./phoneTest";
import { ListenCurrent } from "./PreviewControl";

const { AudioBatch, SongPanel, BatchNav, SummaryRows } = await import("./AudioBatch");

// a janela vai por portal para o body, que não existe aqui: o portal devolve o próprio conteúdo
vi.mock("react-dom", async (orig) => ({
  ...(await orig<typeof import("react-dom")>()),
  createPortal: (node: unknown) => node,
}));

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
  it("no desktop não tem esqueleto nem linha de origem do celular; o arquivo que foge fica em âmbar", () => {
    const html = panel({ state: "loading" });
    expect(html).not.toContain("ac-skel");
    expect(html).toContain('Na origem: 4:22 · No arquivo: <span class="ac-dur is-off">4:10</span>');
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
  it("no desktop: chevrons com o mesmo nome acessível, sem o chip Lista (a lista fica sempre à vista)", () => {
    const html = nav(false);
    expect(html).toContain('aria-label="Anterior"');
    expect(html).toContain('aria-label="Próxima"');
    expect(html).toMatch(/ab-pos">2 de 5</);
    expect(html).not.toContain("ab-nav-phone");
    expect(html).not.toContain("Lista");
    expect(nav(false, { first: true })).toMatch(/aria-label="Anterior" disabled/);
  });
});

// ───────────── desktop: a janela "Conferir" ─────────────

const SONGS = [1, 2, 3, 4, 5].map((n) => ({ id: `000000000000000${n}`, title: `Faixa ${n}`, artist: "Artista Falso", sourceDuration: 262, fileDuration: n === 2 ? 250 : 262 }));

function conferir() {
  vi.stubGlobal("document", { body: {} });
  try {
    return wrap(<AudioBatch songs={SONGS as never} options={{ startId: SONGS[1].id }} opener={null} onClose={() => undefined} />);
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("desktop: janela Conferir", () => {
  it("duas colunas: a lista à esquerda, a navegação e a música aberta à direita", () => {
    const html = conferir();
    const layout = html.indexOf('class="ab-layout"');
    const list = html.indexOf('class="ab-list"');
    const main = html.indexOf('class="ab-main"');
    expect(layout).toBeGreaterThan(-1);
    expect(list).toBeGreaterThan(layout);
    expect(main).toBeGreaterThan(list);
    expect(html.indexOf('aria-label="Anterior"')).toBeGreaterThan(main);
    expect(html).toContain('aria-label="Próxima"');
    expect(html).toContain(">2 de 5<");
  });
  it("a lista traz o rótulo, a capa e as duas durações; o arquivo que foge fica em âmbar", () => {
    const html = conferir();
    const list = html.slice(html.indexOf('class="ab-list"'), html.indexOf('class="ab-main"'));
    expect(list).toContain("Músicas · origem e arquivo");
    expect(list.match(/class="ac-cover"/g)).toHaveLength(5);
    expect(list).toContain('4:22 · <span class="ac-dur is-off">4:10</span>');
    expect(list).toContain("4:22 · <span>4:22</span>");
  });
  it("as durações da lista são números alinhados", () => {
    const html = conferir();
    expect(html.match(/class="small muted ab-item-times num"/g)).toHaveLength(5);
  });
  it("o rodapé diz quantas foram escolhidas e tem as três ações", () => {
    const html = conferir();
    const foot = html.slice(html.indexOf("ab-actions"));
    for (const t of ["0 escolhidas de 5", "Decidir depois", "Está certa", "Revisar trocas"]) expect(foot).toContain(t);
  });
  it("o cabeçalho tem Esc e o X, e nenhum botão mostra Enter", () => {
    const html = conferir();
    expect(html).toMatch(/<kbd class="ac-esc"[^>]*>Esc<\/kbd><button[^>]*aria-label="Fechar"/);
    expect(html).not.toContain("Enter");
  });
  it("janela do desktop: o topo da música e o rodapé ficam fora da parte que rola", () => {
    const html = conferir();
    expect(html).toContain('class="modal glass ac-modal au-modal ab-modal"');
    const head = html.indexOf('class="ac-song ac-song-desk"');
    const scroll = html.indexOf('class="ac-scroll"');
    expect(head).toBeGreaterThan(-1);
    expect(scroll).toBeGreaterThan(head);
    expect(html.indexOf("ab-actions")).toBeGreaterThan(scroll);
  });
});

// ───────────── "Revisar trocas": uma linha por música ─────────────

const ROWS = [{ song: SONGS[0], pick: { videoId: "aaaaaaaaaaa", title: "Opção A", channel: "Canal A", duration: 262, diff: 0 } }];

describe("Revisar trocas", () => {
  it("no desktop cada linha tem a capa da música e o texto ao lado", () => {
    const html = renderToStaticMarkup(<SummaryRows rows={ROWS as never} phone={false} />);
    expect(html).toMatch(/<li><img class="ac-cover"[^>]*><span class="ab-sum-text">/);
    expect(html).toContain("Artista Falso - Faixa 1");
    expect(html).toContain("Novo áudio: Opção A");
  });
  it("no celular a linha continua só com o texto", () => {
    const html = renderPhone(<SummaryRows rows={ROWS as never} phone />);
    expect(html).not.toContain("ac-cover");
    expect(html).not.toContain("ab-sum-text");
    expect(html).toContain("<li><strong");
    expect(html).toContain("Novo áudio: Opção A");
  });
});
