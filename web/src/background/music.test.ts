import { describe, expect, it, vi } from "vitest";
import {
  createMusicStore,
  DEFAULT_INTENSITY,
  DEFAULT_MODE,
  loadLastSong,
  loadMusicPrefs,
  pickBackdrop,
  saveLastSong,
  saveMusicPrefs,
} from "./music";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("loadMusicPrefs", () => {
  it("sem nada guardado: capa na seda e intensidade 0,8", () => {
    expect(loadMusicPrefs(memory())).toEqual({ mode: DEFAULT_MODE, intensity: DEFAULT_INTENSITY });
    expect(DEFAULT_MODE).toBe("cover");
    expect(DEFAULT_INTENSITY).toBe(0.8);
    expect(loadMusicPrefs(null)).toEqual({ mode: "cover", intensity: 0.8 });
  });

  it("modo desconhecido volta para o padrão", () => {
    expect(loadMusicPrefs(memory({ "trackport-bg-music-mode": "neon" })).mode).toBe("cover");
  });

  it("desligado escolhido pela pessoa continua desligado", () => {
    expect(loadMusicPrefs(memory({ "trackport-bg-music-mode": "off" })).mode).toBe("off");
  });

  it.each([
    ["abc", 0.8],
    ["", 0.8],
    ["-1", 0],
    ["7", 1],
    ["0.35", 0.35],
    ["NaN", 0.8],
  ])("intensidade guardada %j vale %s", (raw, expected) => {
    expect(loadMusicPrefs(memory({ "trackport-bg-music-intensity": raw })).intensity).toBe(expected);
  });

  it("guarda e relê", () => {
    const s = memory();
    saveMusicPrefs(s, { mode: "cover", intensity: 0.5 });
    expect(loadMusicPrefs(s)).toEqual({ mode: "cover", intensity: 0.5 });
  });

  it("armazenamento que falha não derruba", () => {
    const broken = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    };
    expect(loadMusicPrefs(broken).mode).toBe("cover");
    expect(() => saveMusicPrefs(broken, { mode: "palette", intensity: 1 })).not.toThrow();
    expect(loadLastSong(broken)).toBeNull();
    expect(() => saveLastSong(broken, "a")).not.toThrow();
  });
});

describe("última música", () => {
  it("guarda e relê o id", () => {
    const s = memory();
    expect(loadLastSong(s)).toBeNull();
    saveLastSong(s, "abc123");
    expect(loadLastSong(s)).toBe("abc123");
  });
});

describe("pickBackdrop", () => {
  const withCover = { id: "a", has_cover: true };
  const noCover = { id: "b", has_cover: false };
  const library = new Map([
    ["a", withCover],
    ["b", noCover],
    ["c", { id: "c", has_cover: true }],
  ]);

  it("desligado: nada", () => {
    expect(pickBackdrop("off", withCover, "c", library)).toBeNull();
  });

  it("música aberta com capa: ela", () => {
    expect(pickBackdrop("cover", withCover, "c", library)).toBe(withCover);
    expect(pickBackdrop("palette", withCover, null, library)).toBe(withCover);
  });

  it("música aberta sem capa: seda padrão, sem cair na última", () => {
    expect(pickBackdrop("cover", noCover, "c", library)).toBeNull();
  });

  it("sem música: a última, desde que esteja na biblioteca e tenha capa", () => {
    expect(pickBackdrop("cover", null, "c", library)).toEqual({ id: "c", has_cover: true });
  });

  it("sem música e a última saiu da biblioteca ou perdeu a capa: padrão", () => {
    expect(pickBackdrop("cover", null, "zzz", library)).toBeNull();
    expect(pickBackdrop("cover", null, "b", library)).toBeNull();
    expect(pickBackdrop("cover", null, null, library)).toBeNull();
  });

  it("biblioteca ainda não carregada: padrão até carregar", () => {
    expect(pickBackdrop("cover", null, "c", null)).toBeNull();
  });
});

describe("createMusicStore", () => {
  it("avisa uma vez por mudança e prende a intensidade em 0 a 1", () => {
    const s = memory();
    const store = createMusicStore(s);
    const fn = vi.fn();
    store.subscribe(fn);
    store.setMode("palette");
    expect(fn).toHaveBeenCalledTimes(1);
    store.setMode("palette");
    expect(fn).toHaveBeenCalledTimes(1);
    store.setIntensity(3);
    expect(store.get().intensity).toBe(1);
    store.setIntensity(-2);
    expect(store.get().intensity).toBe(0);
    expect(loadMusicPrefs(s)).toEqual({ mode: "palette", intensity: 0 });
  });

  it("get devolve o mesmo objeto até algo mudar", () => {
    const store = createMusicStore(memory());
    const a = store.get();
    expect(store.get()).toBe(a);
    store.setMode("palette");
    expect(store.get()).not.toBe(a);
  });

  it("remember só grava um id novo", () => {
    const s = memory();
    const store = createMusicStore(s);
    store.remember("x");
    s.data.delete("trackport-bg-music-last");
    store.remember("x");
    expect(s.data.has("trackport-bg-music-last")).toBe(false);
    store.remember("y");
    expect(store.last()).toBe("y");
    expect(loadLastSong(s)).toBe("y");
  });
});
