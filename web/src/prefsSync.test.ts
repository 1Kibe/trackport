import { describe, expect, it } from "vitest";
import { type Changes, createSync, FLUSH_MS, isSynced, MAX_VALUE, restore, watchWrites } from "./prefsSync";

/** Um localStorage de mentira, com os métodos no protótipo como o de verdade. */
class FakeStorage {
  data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, String(v));
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

function storage(entries: Record<string, string> = {}) {
  const s = new FakeStorage();
  for (const [k, v] of Object.entries(entries)) s.setItem(k, v);
  return s;
}

/** Relógio na mão: os temporizadores só disparam quando o teste manda. */
function manualTimers() {
  const due = new Map<number, () => void>();
  let next = 0;
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        expect(ms).toBe(FLUSH_MS);
        due.set(++next, fn);
        return next;
      },
      clear: (id: unknown) => void due.delete(id as number),
    },
    fire() {
      const fns = [...due.values()];
      due.clear();
      for (const fn of fns) fn();
    },
    get waiting() {
      return due.size;
    },
  };
}

describe("quais chaves acompanham", () => {
  it("as preferências da interface sim; a sessão do player e o contador do áudio não", () => {
    for (const key of [
      "trackport-theme",
      "trackport-bg-choice-dark",
      "trackport-bg-custom-light",
      "trackport-bg-music-mode",
      "trackport.menu",
      "trackport.settings.tab",
      "trackport:volume",
      "trackport:player-settings",
      "trackport:side-card",
      "trackport:update-notice",
      "trackport:last-playlist",
      "trackport.private-reminders",
    ]) {
      expect(isSynced(key), key).toBe(true);
    }
    for (const key of ["trackport:session", "trackport:audio-versions", "tema", "trackport-", "trackport-a/b"]) {
      expect(isSynced(key), key).toBe(false);
    }
  });
});

describe("restore", () => {
  it("porta nova, armazenamento vazio: tudo volta do servidor", () => {
    const s = storage();
    const onlyHere = restore(s, { "trackport-theme": "light", "trackport:volume": "0.4" });
    expect(Object.fromEntries(s.data)).toEqual({ "trackport-theme": "light", "trackport:volume": "0.4" });
    expect(onlyHere).toEqual({});
  });

  it("o servidor vale mais que um endereço antigo", () => {
    const s = storage({ "trackport-theme": "dark" });
    restore(s, { "trackport-theme": "light" });
    expect(s.getItem("trackport-theme")).toBe("light");
  });

  it("primeira abertura com esta versão: o que só existe aqui sobe", () => {
    const s = storage({ "trackport-theme": "dark", "trackport:session": "{}", outra: "x" });
    expect(restore(s, {})).toEqual({ "trackport-theme": "dark" });
  });

  it("servidor sem preferências (outro aparelho, servidor antigo): não mexe em nada", () => {
    const s = storage({ "trackport-theme": "dark" });
    expect(restore(s, null)).toBeNull();
    expect(s.getItem("trackport-theme")).toBe("dark");
  });

  it("chaves que não são da interface, vindas do servidor, ficam de fora", () => {
    const s = storage();
    restore(s, { "trackport:session": "{}", outra: "x", "trackport.menu": "rail" });
    expect(Object.fromEntries(s.data)).toEqual({ "trackport.menu": "rail" });
  });
});

describe("createSync", () => {
  function setup(entries: Record<string, string> = {}, answer = true) {
    const s = storage(entries);
    const sent: { changes: Changes; keepalive: boolean }[] = [];
    const clock = manualTimers();
    const sync = createSync(
      s,
      async (changes, keepalive) => {
        sent.push({ changes, keepalive });
        return answer;
      },
      clock.timers,
    );
    return { s, sent, clock, sync };
  }

  it("junta várias mudanças num pedido, com o valor de agora", async () => {
    const { s, sent, clock, sync } = setup();
    for (const v of ["0.1", "0.2", "0.3"]) {
      s.setItem("trackport:volume", v);
      sync.changed("trackport:volume");
    }
    s.setItem("trackport-theme", "light");
    sync.changed("trackport-theme");
    expect(clock.waiting).toBe(1);
    clock.fire();
    await sync.flush(false);
    expect(sent).toEqual([{ changes: { "trackport:volume": "0.3", "trackport-theme": "light" }, keepalive: false }]);
  });

  it("chave apagada vai como null", async () => {
    const { sent, sync } = setup();
    sync.changed("trackport.menu");
    await sync.flush(true);
    expect(sent).toEqual([{ changes: { "trackport.menu": null }, keepalive: true }]);
  });

  it("ignora o que não acompanha", async () => {
    const { sent, clock, sync } = setup({ "trackport:session": "{}" });
    sync.changed("trackport:session");
    sync.changed("outra");
    expect(clock.waiting).toBe(0);
    await sync.flush(false);
    expect(sent).toEqual([]);
  });

  it("valor grande demais fica só aqui e tira a cópia velha do servidor", async () => {
    const { sent, sync } = setup({ "trackport.private-reminders": "x".repeat(MAX_VALUE + 1) });
    sync.changed("trackport.private-reminders");
    await sync.flush(false);
    expect(sent[0].changes).toEqual({ "trackport.private-reminders": null });
  });

  it("sem resposta, a mudança vai de novo no próximo envio", async () => {
    const { s, sent, sync } = setup({ "trackport-theme": "light" }, false);
    sync.changed("trackport-theme");
    await sync.flush(false);
    s.setItem("trackport:volume", "0.5");
    sync.changed("trackport:volume");
    await sync.flush(false);
    expect(sent[1].changes).toEqual({ "trackport-theme": "light", "trackport:volume": "0.5" });
  });

  it("um pedido de cada vez, na ordem", async () => {
    const s = storage();
    const order: string[] = [];
    let release: () => void = () => {};
    const first = new Promise<void>((r) => (release = r));
    const sync = createSync(
      s,
      async (changes) => {
        const v = changes["trackport:volume"] ?? "";
        order.push(`começa ${v}`);
        if (v === "0.1") await first;
        order.push(`termina ${v}`);
        return true;
      },
      manualTimers().timers,
    );
    s.setItem("trackport:volume", "0.1");
    sync.changed("trackport:volume");
    const a = sync.flush(false);
    await Promise.resolve();
    s.setItem("trackport:volume", "0.2");
    sync.changed("trackport:volume");
    const b = sync.flush(false);
    release();
    await Promise.all([a, b]);
    expect(order).toEqual(["começa 0.1", "termina 0.1", "começa 0.2", "termina 0.2"]);
  });
});

describe("watchWrites", () => {
  it("avisa as gravações só do armazenamento vigiado", () => {
    // classe própria: o protótipo trocado não vaza para os outros testes
    class Watched extends FakeStorage {}
    const local = new Watched();
    const session = new Watched();
    const seen: string[] = [];
    watchWrites(local as unknown as Storage, (k) => seen.push(k));
    local.setItem("trackport-theme", "light");
    local.removeItem("trackport.menu");
    session.setItem("trackport-theme", "dark");
    expect(seen).toEqual(["trackport-theme", "trackport.menu"]);
    expect(local.getItem("trackport-theme")).toBe("light");
    expect(session.getItem("trackport-theme")).toBe("dark");
  });
});
