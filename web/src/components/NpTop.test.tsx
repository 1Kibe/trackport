import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePopover } from "./usePopover";

// O espaço num botão em foco aciona o botão (ver os atalhos em player.tsx): se o foco volta ao ⋯ depois de um
// clique, o próximo espaço reabre o menu em vez de tocar ou pausar. Aqui não há DOM: os hooks viram valores
// simples e o alto da tela cheia é chamado como função, para exercitar os cliques de verdade.

const hooks = vi.hoisted(() => ({ open: false, setOpen: (() => {}) as (v: unknown) => void, effects: [] as (() => unknown)[] }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: () => [hooks.open, hooks.setOpen],
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => unknown) => void hooks.effects.push(effect),
}));
vi.mock("../player", () => ({ usePlayer: () => ({}), usePlayerTime: () => ({}), coverUrl: () => "" }));
vi.mock("./PlayerBar", () => ({ Progress: () => null }));
vi.mock("./LyricsView", () => ({ LyricsView: () => null, useLyrics: () => ({}), activeLine: () => -1 }));
vi.mock("./QueuePanel", () => ({ QueuePanel: () => null, SleepMenu: () => null, popoverMotion: {} }));
vi.mock("../library", () => ({ useLibrary: () => ({}) }));
vi.mock("../review/context", () => ({ useReview: () => ({}) }));
vi.mock("./TrackList", () => ({ COVERS: [["#111111", "#222222"]] }));

const { NpTop } = await import("./NowPlaying");

type Props = Record<string, any>;
const kids = (el: ReactElement<Props>) => el.props.children as ReactElement<Props>[];

/** O alto da tela cheia com o menu aberto ou fechado, e o que há de DOM em volta dele. */
function mount(open: boolean) {
  hooks.open = open;
  const setOpen = vi.fn();
  hooks.setOpen = setOpen;
  const [onDetails, onLyrics, onMini] = [vi.fn(), vi.fn(), vi.fn()];
  const anchor = kids(NpTop({ onDetails, onLyrics, onMini }))[1];
  const [button, presence] = kids(anchor);
  /** o ⋯ */
  const trigger = { focus: vi.fn(), blur: vi.fn() };
  /** o que está em foco na hora do clique (um item do menu) */
  const focused = { blur: vi.fn() };
  const handlers: Record<string, (e: unknown) => void> = {};
  button.props.ref.current = trigger;
  anchor.props.ref.current = { contains: (n: unknown) => n === focused || n === trigger };
  vi.stubGlobal("document", { activeElement: focused, body: {}, addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn), removeEventListener: () => {} });
  vi.stubGlobal("window", { setTimeout: (fn: () => void) => fn(), addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn), removeEventListener: () => {} });
  hooks.effects.splice(0).forEach((effect) => effect());
  const menu = presence.props.children as ReactElement<Props>;
  return { setOpen, onDetails, onLyrics, onMini, button, menu, trigger, focused, handlers };
}

beforeEach(() => hooks.effects.splice(0));
afterEach(() => vi.unstubAllGlobals());

describe("⋯ da tela cheia: o foco só volta pelo teclado", () => {
  it("item escolhido com o ponteiro: o menu fecha e o foco não fica em botão nenhum", () => {
    for (const item of ["onDetails", "onLyrics", "onMini"] as const) {
      const ui = mount(true);
      ui.menu.props[item](false);
      expect(ui.setOpen).toHaveBeenCalledWith(false);
      expect(ui.trigger.focus).not.toHaveBeenCalled();
      expect(ui.focused.blur).toHaveBeenCalledOnce();
      expect(ui[item]).toHaveBeenCalledOnce();
    }
    const ui = mount(true);
    ui.menu.props.onDetails(false);
    expect(ui.onDetails).toHaveBeenCalledWith(null); // os Detalhes não têm para quem devolver o foco
  });
  it("item escolhido pelo teclado: o foco volta ao ⋯, que também o recebe quando os Detalhes fecham", () => {
    const ui = mount(true);
    ui.menu.props.onDetails(true);
    expect(ui.trigger.focus).toHaveBeenCalledOnce();
    expect(ui.focused.blur).not.toHaveBeenCalled();
    expect(ui.onDetails).toHaveBeenCalledWith(ui.trigger);
    const lyrics = mount(true);
    lyrics.menu.props.onLyrics(true);
    expect(lyrics.trigger.focus).toHaveBeenCalledOnce();
    expect(lyrics.onLyrics).toHaveBeenCalledWith(true);
  });
  it("clique fora: fecha sem puxar o foco para o ⋯", () => {
    const ui = mount(true);
    ui.handlers.pointerdown({ target: {} });
    expect(ui.setOpen).toHaveBeenCalledWith(false);
    expect(ui.trigger.focus).not.toHaveBeenCalled();
    expect(ui.focused.blur).toHaveBeenCalledOnce();
  });
  it("Esc: fecha e devolve o foco ao ⋯", () => {
    const ui = mount(true);
    ui.handlers.keydown({ key: "Escape", preventDefault: () => {}, stopPropagation: () => {}, stopImmediatePropagation: () => {} });
    expect(ui.setOpen).toHaveBeenCalledWith(false);
    expect(ui.trigger.focus).toHaveBeenCalledOnce();
  });
  it("clique no ⋯ com o menu aberto: fecha e solta o foco; pelo teclado ele fica", () => {
    const click = mount(true);
    const target = { blur: vi.fn() };
    vi.stubGlobal("document", { activeElement: target });
    click.button.props.onClick({ detail: 1 });
    expect(click.setOpen).toHaveBeenCalledWith(false);
    expect(target.blur).toHaveBeenCalledOnce();
    const key = mount(true);
    key.button.props.onClick({ detail: 0 });
    expect(key.focused.blur).not.toHaveBeenCalled();
    expect(key.setOpen).toHaveBeenCalledOnce();
  });
  it("clique no ⋯ com o menu fechado: abre", () => {
    const ui = mount(false);
    ui.button.props.onClick({ detail: 1 });
    expect(ui.setOpen).toHaveBeenCalledOnce();
    expect((ui.setOpen.mock.calls[0][0] as (o: boolean) => boolean)(false)).toBe(true);
  });
});

// o timer para dormir usa o mesmo popover e não mudou
describe("usePopover sem opção", () => {
  it("clique fora que não levou o foco a outro lugar: volta ao botão", () => {
    const trigger = { focus: vi.fn() };
    const handlers: Record<string, (e: unknown) => void> = {};
    const body = {};
    vi.stubGlobal("document", { activeElement: body, body, addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn), removeEventListener: () => {} });
    vi.stubGlobal("window", { setTimeout: (fn: () => void) => fn(), addEventListener: () => {}, removeEventListener: () => {} });
    usePopover(true, () => {}, { current: { contains: () => false } as unknown as HTMLElement }, { current: trigger as unknown as HTMLElement });
    hooks.effects.splice(0).forEach((effect) => effect());
    handlers.pointerdown({ target: {} });
    expect(trigger.focus).toHaveBeenCalledOnce();
  });
});
