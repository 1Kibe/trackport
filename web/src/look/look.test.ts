import { describe, expect, it } from "vitest";
import { isSynced } from "../prefsSync";
import { AVAILABLE, CD_KEY, createLookStore, DEFAULT_LOOK, loadLook, PLAYER_KEY, stageKey, stageOf, TAPE_KEY } from "./look";

const memory = (init: Record<string, string> = {}) => {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

const ALL = {
  players: ["cd", "vinyl", "tape"],
  cdForms: ["loose", "player"],
  tapeStyles: ["auto", "crystal", "smoke", "neon", "homemade"],
} as const;

describe("escolha do player (Ajustes > Personalização)", () => {
  it("quem nunca escolheu fica com CD, Só o CD (e a fita no Automático)", () => {
    expect(loadLook(memory())).toEqual({ player: "cd", cd: "loose", tape: "auto" });
    expect(loadLook(null)).toEqual(DEFAULT_LOOK);
  });

  it("valor estragado, de outro app ou de um player que este app não tem vale o padrão, chave por chave", () => {
    const storage = memory({ [PLAYER_KEY]: "toca-discos", [CD_KEY]: "", [TAPE_KEY]: "neon" });
    expect(loadLook(storage, ALL)).toEqual({ player: "cd", cd: "loose", tape: "neon" });
    expect(loadLook(memory({ [PLAYER_KEY]: "tape", [TAPE_KEY]: "{}" }), ALL)).toEqual({ player: "tape", cd: "loose", tape: "auto" });
    // um player que ainda não existe neste app (preferência vinda de outro aparelho): o padrão
    expect(loadLook(memory({ [PLAYER_KEY]: "vinyl" }), { ...ALL, players: ["cd"] })).toEqual(DEFAULT_LOOK);
  });

  it("armazenamento que lança erro não derruba nada", () => {
    const broken = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    };
    const store = createLookStore(broken, ALL);
    expect(store.get()).toEqual(DEFAULT_LOOK);
    store.set({ player: "vinyl" });
    expect(store.get().player).toBe("vinyl");
  });

  it("guarda cada parte, avisa quem ouve e ignora valor fora da lista", () => {
    const storage = memory();
    const store = createLookStore(storage, ALL);
    let calls = 0;
    const stop = store.subscribe(() => calls++);
    const first = store.get();
    store.set({ player: "cd" });
    expect(store.get()).toBe(first); // nada mudou: o mesmo objeto, sem aviso
    store.set({ cd: "player" });
    store.set({ player: "tape", tape: "smoke" });
    store.set({ player: "laser" as never, tape: "ouro" as never });
    expect(store.get()).toEqual({ player: "tape", cd: "player", tape: "smoke" });
    expect(calls).toBe(2);
    expect(Object.fromEntries(storage.data)).toEqual({ [PLAYER_KEY]: "tape", [CD_KEY]: "player", [TAPE_KEY]: "smoke" });
    stop();
    store.set({ player: "cd" });
    expect(calls).toBe(2);
  });

  it("as chaves entram nas preferências sincronizadas", () => {
    for (const key of [PLAYER_KEY, CD_KEY, TAPE_KEY]) expect(isSynced(key)).toBe(true);
  });

  it("cada combinação vira um desenho próprio", () => {
    expect(stageOf({ player: "cd", cd: "loose", tape: "neon" })).toEqual({ kind: "cd" });
    expect(stageOf({ player: "cd", cd: "player", tape: "neon" })).toEqual({ kind: "cd-player" });
    expect(stageOf({ player: "vinyl", cd: "player", tape: "neon" })).toEqual({ kind: "vinyl" });
    expect(stageKey(stageOf({ player: "tape", cd: "loose", tape: "neon" }))).toBe("tape-neon");
  });

  it("o cartão Player só oferece o que este app desenha", () => {
    expect(AVAILABLE.players).toContain("cd");
    expect(AVAILABLE.cdForms).toContain("loose");
    // a chave "Só o CD / CD player" aparece: as duas formas existem
    expect(AVAILABLE.cdForms).toContain("player");
    expect(loadLook(memory({ [CD_KEY]: "player" }))).toEqual({ player: "cd", cd: "player", tape: "auto" });
  });
});
