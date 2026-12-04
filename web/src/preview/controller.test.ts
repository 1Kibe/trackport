import { describe, expect, it, vi } from "vitest";
import { PREPARE_LIMIT_MS, type PreviewApi, PreviewController, type PreviewSnap, listenMode } from "./controller";
import { songIdOfUrl } from "../swapGuard";

const snap = (id: string, over: Partial<PreviewSnap> = {}): PreviewSnap => ({
  id,
  video: "aaaaaaaaaaa",
  state: "preparing",
  stage: "downloading",
  bytes: 0,
  code: null,
  message: null,
  audio: null,
  link: "https://music.youtube.com/watch?v=aaaaaaaaaaa",
  ...over,
});

function fake() {
  let n = 0;
  const api = {
    start: vi.fn(async (_kind: string, _id: string, video: string) => snap(`p${++n}`, { video })),
    status: vi.fn(async (id: string) => snap(id)),
    cancel: vi.fn(async (_id: string) => ({ cancelled: true })),
  } satisfies PreviewApi;
  const ctl = new PreviewController(api);
  return { api, ctl };
}
const target = (video: string, id = "0123456789abcdef") => ({ kind: "swap" as const, id, videoId: video });
const ready = { token: "tok123", type: "audio/mp4", size: 10, seconds: 12.5 };

describe("Ouvir: dentro da janela ou no YouTube Music", () => {
  it("neste computador toca na janela", () => {
    expect(listenMode(true, "aaaaaaaaaaa")).toBe("inline");
  });
  it("fora deste computador abre o YouTube Music", () => {
    expect(listenMode(false, "aaaaaaaaaaa")).toBe("link");
  });
  it("faixa do SoundCloud também toca na janela ou abre o SoundCloud", () => {
    expect(listenMode(true, "tv-fm/teku-ising")).toBe("inline");
    expect(listenMode(false, "tv-fm/teku-ising")).toBe("link");
    expect(listenMode(true, "tv-fm/sets")).toBe("none");
  });
  it("id de vídeo fora do formato não toca nem abre", () => {
    expect(listenMode(true, "x")).toBe("none");
    expect(listenMode(false, "")).toBe("none");
  });
});

describe("uma prévia por vez", () => {
  it("pedir tocar mostra 'preparando' e depois guarda o estado do servidor", async () => {
    const { ctl } = fake();
    const p = ctl.play(target("aaaaaaaaaaa"));
    expect(ctl.state.phase).toBe("preparing");
    await p;
    expect(ctl.state).toMatchObject({ phase: "preparing", id: "p1" });
  });

  it("pedir outra cancela a anterior", async () => {
    const { api, ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    await ctl.play(target("bbbbbbbbbbb"));
    expect(api.cancel).toHaveBeenCalledWith("p1");
    expect(ctl.state).toMatchObject({ phase: "preparing", id: "p2" });
  });

  it("a resposta atrasada de um pedido que já foi trocado por outro é cancelada e ignorada", async () => {
    const { api, ctl } = fake();
    let release: (s: PreviewSnap) => void = () => {};
    api.start.mockImplementationOnce(() => new Promise<PreviewSnap>((r) => (release = r)));
    const first = ctl.play(target("aaaaaaaaaaa"));
    const second = ctl.play(target("bbbbbbbbbbb"));
    await second;
    release(snap("late", { video: "aaaaaaaaaaa" }));
    await first;
    expect(api.cancel).toHaveBeenCalledWith("late");
    expect(ctl.state).toMatchObject({ phase: "preparing", id: "p1" });
    expect(ctl.state.phase === "preparing" && ctl.state.target.videoId).toBe("bbbbbbbbbbb");
  });

  it("parar cancela a prévia atual e volta ao repouso", async () => {
    const { api, ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    ctl.stop();
    expect(api.cancel).toHaveBeenCalledWith("p1");
    expect(ctl.state.phase).toBe("idle");
  });

  it("parar sem nada tocando não chama o servidor", () => {
    const { api, ctl } = fake();
    ctl.stop();
    expect(api.cancel).not.toHaveBeenCalled();
  });
});

describe("estado vindo do servidor", () => {
  it("pronta: guarda o endereço do áudio pelo código, sem caminho", async () => {
    const { ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    ctl.receive(snap("p1", { state: "ready", audio: ready }));
    expect(ctl.state).toMatchObject({ phase: "ready", url: "/api/preview/audio/tok123", seconds: 12.5 });
  });

  it("erro: guarda o motivo e o link do YouTube Music", async () => {
    const { ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    ctl.receive(snap("p1", { state: "error", code: "too_long", message: "Esse áudio passa de 20 minutos. Ouça no YouTube Music." }));
    expect(ctl.state).toMatchObject({ phase: "error", code: "too_long", link: "https://music.youtube.com/watch?v=aaaaaaaaaaa" });
  });

  it("ignora o evento de uma prévia que não é a atual", async () => {
    const { ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    ctl.receive(snap("outra", { state: "ready", video: "bbbbbbbbbbb", audio: ready }));
    expect(ctl.state).toMatchObject({ phase: "preparing", id: "p1" });
  });

  it("o evento que chega antes da resposta do pedido vale para o pedido", async () => {
    const { api, ctl } = fake();
    let release: (s: PreviewSnap) => void = () => {};
    api.start.mockImplementationOnce(() => new Promise<PreviewSnap>((r) => (release = r)));
    const p = ctl.play(target("aaaaaaaaaaa"));
    ctl.receive(snap("p9", { state: "ready", audio: ready }));
    release(snap("p9"));
    await p;
    expect(ctl.state.phase).toBe("ready");
  });

  it("depois de pronta ou com erro, não consulta mais o servidor", async () => {
    const { api, ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    ctl.receive(snap("p1", { state: "ready", audio: ready }));
    await ctl.poll();
    expect(api.status).not.toHaveBeenCalled();
  });

  it("enquanto prepara, consultar o estado atualiza", async () => {
    const { api, ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    api.status.mockResolvedValueOnce(snap("p1", { state: "error", code: "timeout", message: "A prévia demorou demais." }));
    await ctl.poll();
    expect(ctl.state.phase).toBe("error");
  });

  it("falha ao pedir a prévia vira erro com o motivo", async () => {
    const { api, ctl } = fake();
    api.start.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "not_allowed", userMessage: "Essa opção não está mais na lista. Abra as opções de novo." }));
    await ctl.play(target("aaaaaaaaaaa"));
    expect(ctl.state).toMatchObject({ phase: "error", message: "Essa opção não está mais na lista. Abra as opções de novo." });
  });
});

describe("áudio pronto que o navegador não toca", () => {
  it("vira erro com o motivo, e nunca fica 'tocando' sem som", async () => {
    const { ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    ctl.receive(snap("p1", { state: "ready", audio: ready }));
    ctl.fail("Não consegui tocar esse áudio aqui. Ouça no YouTube Music.");
    expect(ctl.state).toMatchObject({ phase: "error", message: "Não consegui tocar esse áudio aqui. Ouça no YouTube Music." });
  });

  it("sem texto, o aviso diz o serviço da opção (SoundCloud)", async () => {
    const { ctl } = fake();
    await ctl.play(target("tv-fm/teku-ising"));
    ctl.receive(snap("p1", { video: "tv-fm/teku-ising", state: "ready", audio: ready }));
    ctl.fail();
    expect(ctl.state).toMatchObject({ phase: "error", message: "Não consegui tocar esse áudio aqui. Ouça no SoundCloud." });
  });
});

describe("prazo da tela: 'Preparando…' nunca fica girando para sempre", () => {
  function clocked() {
    const clock = { now: 1_000 };
    const { api } = fake();
    const ctl = new PreviewController(api, () => clock.now);
    return { api, ctl, clock };
  }
  const late = "A prévia demorou demais. Tente de novo ou ouça no YouTube Music.";

  it("o pedido nunca volta: no prazo vira erro com o motivo, e a resposta atrasada é cancelada", async () => {
    const { api, ctl, clock } = clocked();
    let release: (s: PreviewSnap) => void = () => {};
    api.start.mockImplementationOnce(() => new Promise<PreviewSnap>((r) => (release = r)));
    const p = ctl.play(target("aaaaaaaaaaa"));
    clock.now += PREPARE_LIMIT_MS - 1;
    await ctl.poll();
    expect(ctl.state.phase).toBe("preparing");
    clock.now += 1;
    await ctl.poll();
    expect(ctl.state).toMatchObject({ phase: "error", code: "timeout", message: late });
    expect(ctl.state.phase === "error" && ctl.state.target?.videoId).toBe("aaaaaaaaaaa");
    release(snap("late", { video: "aaaaaaaaaaa" }));
    await p;
    expect(api.cancel).toHaveBeenCalledWith("late");
    expect(ctl.state.phase).toBe("error");
  });

  it("o servidor parou de responder (consultas falhando): no prazo vira erro e a prévia é cancelada", async () => {
    const { api, ctl, clock } = clocked();
    api.status.mockRejectedValue(new Error("sem servidor"));
    await ctl.play(target("aaaaaaaaaaa"));
    clock.now += PREPARE_LIMIT_MS;
    await ctl.poll();
    expect(ctl.state).toMatchObject({ phase: "error", code: "timeout", message: late });
    expect(api.cancel).toHaveBeenCalledWith("p1");
    ctl.receive(snap("p1", { state: "ready", audio: ready })); // o que chegar depois não vale mais
    expect(ctl.state.phase).toBe("error");
  });

  it("faixa do SoundCloud: o aviso do prazo manda ouvir no SoundCloud", async () => {
    const { api, ctl, clock } = clocked();
    api.status.mockRejectedValue(new Error("sem servidor"));
    await ctl.play(target("tv-fm/teku-ising"));
    clock.now += PREPARE_LIMIT_MS;
    await ctl.poll();
    expect(ctl.state).toMatchObject({ phase: "error", code: "timeout", message: "A prévia demorou demais. Tente de novo ou ouça no SoundCloud." });
  });

  it("o prazo conta de novo a cada Ouvir", async () => {
    const { ctl, clock } = clocked();
    await ctl.play(target("aaaaaaaaaaa"));
    clock.now += PREPARE_LIMIT_MS - 10;
    await ctl.play(target("bbbbbbbbbbb"));
    clock.now += 20;
    await ctl.poll();
    expect(ctl.state).toMatchObject({ phase: "preparing", id: "p2" });
  });
});

describe("áudio atual da música", () => {
  it("toca pela rota da biblioteca e cancela a prévia que estava tocando", async () => {
    const { api, ctl } = fake();
    await ctl.play(target("aaaaaaaaaaa"));
    ctl.playCurrent("0123456789abcdef");
    expect(api.cancel).toHaveBeenCalledWith("p1");
    expect(ctl.state.phase === "ready" && songIdOfUrl(ctl.state.url)).toBe("0123456789abcdef");
  });

  it("cada Ouvir pede o arquivo de novo: depois de uma troca, o cache não toca o áudio antigo", () => {
    const clock = { now: 1_000 };
    const ctl = new PreviewController(fake().api, () => clock.now);
    ctl.playCurrent("0123456789abcdef");
    const first = ctl.state.phase === "ready" ? ctl.state.url : "";
    ctl.stop();
    clock.now += 1;
    ctl.playCurrent("0123456789abcdef");
    const second = ctl.state.phase === "ready" ? ctl.state.url : "";
    expect(first).toMatch(/^\/api\/library\/audio\/0123456789abcdef\?v=/);
    expect(second).not.toBe(first);
    expect(songIdOfUrl(second)).toBe("0123456789abcdef");
  });

  it("Ouvir uma opção para o áudio atual (uma prévia por vez)", async () => {
    const { ctl } = fake();
    ctl.playCurrent("0123456789abcdef");
    const p = ctl.play(target("aaaaaaaaaaa"));
    expect(ctl.state).toMatchObject({ phase: "preparing", target: { videoId: "aaaaaaaaaaa" } });
    await p;
    expect(ctl.state.phase).toBe("preparing");
  });

  it("se o arquivo não toca, o erro guarda de qual música era", () => {
    const { ctl } = fake();
    ctl.playCurrent("0123456789abcdef");
    ctl.fail("Não consegui tocar esse áudio aqui.");
    expect(ctl.state).toMatchObject({ phase: "error", target: null });
    expect(ctl.state.phase === "error" && songIdOfUrl(ctl.state.url ?? "")).toBe("0123456789abcdef");
  });
});
