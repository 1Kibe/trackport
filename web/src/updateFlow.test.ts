import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Updater } from "./update";
import { ANDROID_HIDE_MS, CHECK_EVERY_MS, FIRST_CHECK_MS, POLL_MS, RECHECK_MS, createUpdateFlow, loadNotice, saveNotice, toastView, waitingTitle } from "./updateFlow";

const PAGE = "https://github.com/1Kibe/trackport/releases/tag/v0.4.0";
const found = (install = true) => JSON.stringify({ latest: "0.4.0", url: PAGE, install });
const status = (state: string, done = 0, total = 0) => ({ state, version: "0.4.0", done, total });

function fake(over: Partial<Updater> & { checkJson?: string } = {}) {
  const u = {
    check: vi.fn(async () => over.checkJson ?? found()),
    install: vi.fn(async () => true),
    status: null as Updater["status"],
    ...over,
  };
  return u as Updater & { check: ReturnType<typeof vi.fn>; install: ReturnType<typeof vi.fn> };
}

/** Página falsa: visível ou escondida, com quem ouve a troca. */
function fakePage() {
  const listeners = new Set<() => void>();
  const page = {
    visibilityState: "visible" as DocumentVisibilityState,
    listeners,
    addEventListener: (_type: "visibilitychange", l: () => void) => void listeners.add(l),
    removeEventListener: (_type: "visibilitychange", l: () => void) => void listeners.delete(l),
    show() {
      page.visibilityState = "visible";
      listeners.forEach((l) => l());
    },
    hide() {
      page.visibilityState = "hidden";
      listeners.forEach((l) => l());
    },
  };
  return page;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("preferência de aviso", () => {
  it("vem ligada e guarda a escolha", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    expect(loadNotice()).toBe(true);
    saveNotice(false);
    expect(loadNotice()).toBe(false);
    saveNotice(true);
    expect(loadNotice()).toBe(true);
  });

  it("sem armazenamento, fica ligada", () => {
    expect(loadNotice()).toBe(true);
  });
});

describe("busca automática", () => {
  it("procura 8 s depois da partida e a cada hora", async () => {
    const u = fake();
    const flow = createUpdateFlow(() => u);
    const stop = flow.startAuto();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS - 1);
    expect(u.check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(u.check).toHaveBeenCalledTimes(1);
    expect(flow.get().state).toMatchObject({ kind: "found", latest: "0.4.0" });
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(u.check).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(u.check).toHaveBeenCalledTimes(2);
  });

  it("sem ponte (navegador ou janela sem a API), não faz nada", async () => {
    const flow = createUpdateFlow(() => null);
    flow.startAuto();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
    expect(flow.get().state).toEqual({ kind: "idle" });
  });

  it("é silenciosa: já em dia ou com erro, o estado não muda", async () => {
    const flow = createUpdateFlow(() => fake({ checkJson: '{"latest":null}' }));
    flow.startAuto();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
    expect(flow.get().state).toEqual({ kind: "idle" });
    const bad = createUpdateFlow(() => fake({ check: async () => Promise.reject(new Error("rede")) }));
    bad.startAuto();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
    expect(bad.get().state).toEqual({ kind: "idle" });
  });

  it("ao voltar para o app, procura de novo se a última busca foi há 15 min ou mais", async () => {
    // o app ficou aberto desde antes de a versão sair: sem isto, a próxima busca era dali a até 12 h
    const u = fake({ checkJson: '{"latest":null}' });
    const flow = createUpdateFlow(() => u);
    const page = fakePage();
    const stop = flow.startAuto(page);
    // antes da primeira busca, voltar não adianta nada: ela já vem
    page.show();
    expect(u.check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
    expect(u.check).toHaveBeenCalledTimes(1);
    page.hide();
    await vi.advanceTimersByTimeAsync(RECHECK_MS - 1);
    page.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(u.check).toHaveBeenCalledTimes(1);
    page.hide();
    await vi.advanceTimersByTimeAsync(1);
    expect(u.check).toHaveBeenCalledTimes(1); // escondida, não procura
    page.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(u.check).toHaveBeenCalledTimes(2);
    // a versão saiu enquanto o app estava aberto: a volta seguinte, 15 min depois, a encontra
    u.check.mockImplementation(async () => found());
    page.hide();
    await vi.advanceTimersByTimeAsync(RECHECK_MS);
    page.show();
    await vi.advanceTimersByTimeAsync(0);
    expect(u.check).toHaveBeenCalledTimes(3);
    expect(flow.get().state).toMatchObject({ kind: "found", latest: "0.4.0" });
    stop();
    expect(page.listeners.size).toBe(0);
  });

  it("não atropela uma instalação em andamento", async () => {
    const u = fake({ status: async () => status("downloading", 1, 10) });
    const flow = createUpdateFlow(() => u);
    await flow.check();
    await flow.install();
    expect(flow.get().state.kind).toBe("progress");
    flow.startAuto();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS);
    expect(u.check).toHaveBeenCalledTimes(1);
    expect(flow.get().state.kind).toBe("progress");
  });
});

describe("quando o aviso aparece", () => {
  it("só se dá para instalar pelo app", async () => {
    const flow = createUpdateFlow(() => fake({ checkJson: found(false) }));
    await flow.check();
    expect(toastView(flow.get())).toBeNull();
    const ok = createUpdateFlow(() => fake());
    await ok.check();
    expect(toastView(ok.get())).toEqual({ mode: "found", version: "0.4.0", url: PAGE });
  });

  it("pelo terminal: a linha que atualiza, e Depois esconde", async () => {
    const command = "curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh";
    const flow = createUpdateFlow(() => fake({ checkJson: JSON.stringify({ latest: "0.4.0", url: PAGE, install: false, command }) }));
    await flow.check();
    expect(toastView(flow.get())).toEqual({ mode: "command", version: "0.4.0", url: PAGE, command });
    flow.dismiss();
    expect(toastView(flow.get())).toBeNull();
  });

  it("Depois esconde a versão até a próxima partida, mesmo achando de novo", async () => {
    const flow = createUpdateFlow(() => fake());
    await flow.check();
    flow.dismiss();
    expect(toastView(flow.get())).toBeNull();
    await flow.check();
    expect(toastView(flow.get())).toBeNull();
  });

  it("uma versão mais nova volta a avisar", async () => {
    let json = found();
    const flow = createUpdateFlow(() => fake({ check: async () => json }));
    await flow.check();
    flow.dismiss();
    json = JSON.stringify({ latest: "0.5.0", url: null, install: true });
    await flow.check();
    expect(toastView(flow.get())).toEqual({ mode: "found", version: "0.5.0", url: null });
  });
});

describe("andamento no Windows", () => {
  async function at(s: unknown) {
    const u = fake({ status: async () => s });
    const flow = createUpdateFlow(() => u);
    await flow.check();
    await flow.install();
    return { flow, u };
  }

  it("baixando: megabytes e porcentagem", async () => {
    const { flow } = await at(status("downloading", 25 * 1048576, 100 * 1048576));
    expect(toastView(flow.get())).toEqual({ mode: "downloading", version: "0.4.0", detail: "25,0 de 100,0 MB · 25%", percent: 25 });
  });

  it("baixando sem tamanho: barra sem fim e sem números", async () => {
    const { flow } = await at(status("downloading"));
    expect(toastView(flow.get())).toEqual({ mode: "downloading", version: "0.4.0", detail: null, percent: null });
  });

  it("esperando: frase com o singular e o plural", async () => {
    const { flow } = await at(status("waiting"));
    expect(toastView(flow.get(), 2)).toEqual({ mode: "waiting", title: "Esperando 2 downloads", detail: "Instala quando os downloads terminarem" });
    expect(waitingTitle(1)).toBe("Esperando 1 download");
    expect(waitingTitle(0)).toBe("Esperando os downloads");
  });

  it("instalando e falhou", async () => {
    expect(toastView((await at(status("installing"))).flow.get())).toEqual({ mode: "installing", version: "0.4.0" });
    expect(toastView((await at(status("failed"))).flow.get())).toEqual({ mode: "failed" });
  });

  it("não começou: mostra a falha", async () => {
    const flow = createUpdateFlow(() => fake({ install: async () => false, status: async () => status("idle") }));
    await flow.check();
    await flow.install();
    expect(toastView(flow.get())).toEqual({ mode: "failed" });
  });

  it("pergunta o andamento a cada 500 ms e para quando falha", async () => {
    const answers = [status("downloading", 1, 4), status("downloading", 3, 4), status("failed", 4, 4)];
    const ask = vi.fn(async () => answers.shift() ?? status("failed", 4, 4));
    const flow = createUpdateFlow(() => fake({ status: ask }));
    await flow.check();
    await flow.install(); // a primeira pergunta
    expect(ask).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(toastView(flow.get())?.mode).toBe("failed");
    const calls = ask.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS * 4);
    expect(ask).toHaveBeenCalledTimes(calls);
  });

  it("fechar o andamento sem versão para de perguntar", async () => {
    const ask = vi.fn(async () => ({ state: "downloading", version: null, done: 1, total: 4 }));
    const flow = createUpdateFlow(() => fake({ status: ask }));
    await flow.check();
    await flow.install();
    flow.dismiss();
    expect(flow.get().state).toEqual({ kind: "idle" });
    const calls = ask.mock.calls.length;
    await vi.advanceTimersByTimeAsync(POLL_MS * 4);
    expect(ask).toHaveBeenCalledTimes(calls);
  });

  it("um clique só: instalar duas vezes seguidas chama o instalador uma vez", async () => {
    const u = fake({ status: async () => status("downloading", 1, 4) });
    const flow = createUpdateFlow(() => u);
    await flow.check();
    await Promise.all([flow.install(), flow.install()]);
    expect(u.install).toHaveBeenCalledTimes(1);
  });

  it("Tentar de novo depois de falhar chama o instalador de novo", async () => {
    let n = 0;
    const flow = createUpdateFlow(() => fake({ install: async () => true, status: async () => status(n++ === 0 ? "failed" : "downloading", 1, 4) }));
    await flow.check();
    await flow.install();
    expect(toastView(flow.get())).toEqual({ mode: "failed" });
    await flow.install();
    expect(toastView(flow.get())?.mode).toBe("downloading");
  });
});

describe("Android", () => {
  it("não consulta o andamento: mostra a barra sem fim e some em 8 s", async () => {
    const u = fake({ status: null });
    const flow = createUpdateFlow(() => u);
    await flow.check();
    await flow.install();
    expect(u.install).toHaveBeenCalledTimes(1);
    expect(toastView(flow.get())).toEqual({ mode: "android", version: "0.4.0" });
    await vi.advanceTimersByTimeAsync(ANDROID_HIDE_MS - 1);
    expect(toastView(flow.get())).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(toastView(flow.get())).toBeNull();
  });
});
