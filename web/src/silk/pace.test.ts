import { describe, expect, it } from "vitest";
import { createHandover, due, EARLY_MS, IDLE_AFTER_MS, movesPanes, nextFrameIn, noteVsync, onlyVarsChanged, PACE_STALE_MS, pacedTime, silkFps, silkTime, syncEq } from "./pace";

const base = { reduced: false, focused: true, idleMs: 0, reacting: false, touch: false };

describe("quadros por segundo da seda", () => {
  it("no computador: 30 enquanto a pessoa mexe e 15 depois de 5 s parada", () => {
    expect(silkFps(base)).toBe(30);
    expect(silkFps({ ...base, idleMs: IDLE_AFTER_MS - 1 })).toBe(30);
    expect(silkFps({ ...base, idleMs: IDLE_AFTER_MS })).toBe(15);
  });

  it("no celular: 20 enquanto a pessoa toca e 15 parada", () => {
    expect(silkFps({ ...base, touch: true })).toBe(20);
    expect(silkFps({ ...base, touch: true, idleMs: IDLE_AFTER_MS })).toBe(15);
  });

  it("reagindo à música que toca, fica no máximo mesmo parada", () => {
    expect(silkFps({ ...base, reacting: true, idleMs: 60_000 })).toBe(30);
    expect(silkFps({ ...base, reacting: true, touch: true, idleMs: 60_000 })).toBe(20);
  });

  it("congela sem foco e com movimento reduzido", () => {
    expect(silkFps({ ...base, focused: false })).toBe(0);
    expect(silkFps({ ...base, focused: false, reacting: true })).toBe(0);
    expect(silkFps({ ...base, reduced: true })).toBe(0);
  });
});

describe("hora do próximo quadro", () => {
  it("a 30 qps, desenha a cada 2 quadros de uma tela de 60 Hz e a cada 4 de uma de 120 Hz", () => {
    expect(due(16.7, 0, 30)).toBe(false); // 60 Hz: 1 quadro
    expect(due(33.3, 0, 30)).toBe(true); // 60 Hz: 2 quadros, ou 120 Hz: 4
    expect(due(25, 0, 30)).toBe(false); // 120 Hz: 3 quadros
  });

  it("a 15 qps, a cada 4 quadros de 60 Hz, mesmo com o quadro chegando um pouco adiantado", () => {
    expect(due(50, 0, 15)).toBe(false);
    expect(due(66.0, 0, 15)).toBe(true);
  });

  it("parada (0 qps) nunca avança", () => {
    expect(due(10_000, 0, 0)).toBe(false);
  });
});

// Rolar e trocar de capa redesenham só o vidro: a seda (o campo) fica como está até o próximo compasso.
describe("tempo da seda", () => {
  it("o tempo da seda só anda no compasso dela; com movimento reduzido fica em 45", () => {
    expect(silkTime({ tick: true, still: false, clock: 12.3, time: 12 })).toBe(12.3);
    expect(silkTime({ tick: false, still: false, clock: 12.3, time: 12 })).toBe(12);
    expect(silkTime({ tick: false, still: true, clock: 12.3, time: 12 })).toBe(45);
  });
});

describe("quando o laço desenha de novo", () => {
  it("com algo mudando, no próximo quadro da tela", () => {
    expect(nextFrameIn({ busy: true, now: 1000, last: 990, fps: 0 })).toBe(0);
  });

  it("com nada mudando, dorme até perto do próximo compasso da seda", () => {
    // compasso em 1046 (50 ms menos a folga de 4): acorda 12 ms antes
    expect(nextFrameIn({ busy: false, now: 1010, last: 1000, fps: 20 })).toBe(36 - EARLY_MS);
  });

  it("perto do compasso, segue quadro a quadro da tela para não perdê-lo", () => {
    expect(nextFrameIn({ busy: false, now: 1046 - EARLY_MS, last: 1000, fps: 20 })).toBe(0);
    expect(nextFrameIn({ busy: false, now: 1100, last: 1000, fps: 20 })).toBe(0);
  });

  it("com a seda no worker, acorda no compasso, sem os quadros de espera", () => {
    expect(nextFrameIn({ busy: false, now: 1010, last: 1000, fps: 20, early: 0 })).toBe(36);
    expect(nextFrameIn({ busy: false, now: 1046, last: 1000, fps: 20, early: 0 })).toBe(0);
  });

  it("com a seda parada e nada mudando, só quando algo acordar o laço", () => {
    expect(nextFrameIn({ busy: false, now: 1000, last: 0, fps: 0 })).toBeNull();
  });

  it("sabendo o quadro da tela, acorda só no quadro do passo", () => {
    // tela a `hz`, seda a `fps`; o pedido de quadro feito em `ask` é atendido no primeiro quadro depois dele
    const run = (hz: number, fps: number, late = 0) => {
      const v = 1000 / hz;
      let last = -Infinity;
      let steps = 0;
      let wakes = 0;
      let ask = -1;
      for (let i = 0; i < hz * 2; i++) {
        const t = i * v + (i % 2 ? 0.2 : -0.2); // o horário do quadro varia uns décimos de ms
        if (t <= ask) continue;
        wakes++;
        if (due(t, last, fps)) {
          last = t;
          steps++;
        }
        const now = t + 2; // o quadro gastou 2 ms
        ask = now + (nextFrameIn({ busy: false, now, last, fps, vsync: v - 0.3 }) ?? Infinity) + late;
      }
      return { steps: steps / 2, wakes: wakes / 2 };
    };
    for (const hz of [60, 90, 120]) {
      expect(run(hz, 30)).toEqual({ steps: 30, wakes: 30 });
      expect(run(hz, 20).wakes).toBe(run(hz, 20).steps);
      expect(run(hz, 15).wakes).toBe(run(hz, 15).steps);
    }
    expect(run(120, 20).steps).toBe(20);
    expect(run(120, 15).steps).toBe(15);
    // timer atrasado ~3 ms: a 120 Hz ainda pega o quadro do passo
    expect(run(120, 30, 3)).toEqual({ steps: 30, wakes: 30 });
    // sem saber o quadro da tela, como antes: mais de um quadro da página por passo a 120 Hz
    expect(nextFrameIn({ busy: false, now: 1010, last: 1000, fps: 30 })).toBe(1000 + 1000 / 30 - 4 - 12 - 1010);
  });

  it("o intervalo da tela é o menor entre quadros seguidos", () => {
    expect(noteVsync(0, 8.4)).toBe(8.4);
    expect(noteVsync(8.4, 16.7)).toBe(8.4);
    expect(noteVsync(16.7, 8.3)).toBe(8.3);
    expect(noteVsync(8.3, 33)).toBe(8.3); // dois ou mais quadros: não conta
    expect(noteVsync(8.3, 1)).toBe(8.3);
  });

  it("acorda antes do compasso do `due`, nunca depois", () => {
    const wait = nextFrameIn({ busy: false, now: 1010, last: 1000, fps: 20 }) ?? Infinity;
    expect(due(1010 + wait, 1000, 20)).toBe(false);
    expect(due(1010 + wait + EARLY_MS, 1000, 20)).toBe(true);
  });
});

describe("animações que mexem no vidro", () => {
  const el = (pane: boolean, hasPane = false) => ({
    classList: { contains: (c: string) => pane && c === "pane" },
    querySelector: (s: string) => (hasPane && s === ".pane" ? {} : null),
  });
  const anim = (o: { target: unknown; keys?: string[]; infinite?: boolean; state?: string }) =>
    ({
      playState: o.state ?? "running",
      effect: {
        target: o.target,
        getTiming: () => ({ iterations: o.infinite ? Infinity : 1 }),
        getKeyframes: () => [Object.fromEntries((o.keys ?? ["offset", "opacity"]).map((k) => [k, 1]))],
      },
    }) as unknown as Animation;

  it("o próprio painel ou algo em volta dele", () => {
    expect(movesPanes(anim({ target: el(true) }))).toBe(true);
    expect(movesPanes(anim({ target: el(false, true) }))).toBe(true);
  });

  it("um elemento de dentro só conta se mudar de tamanho ou lugar", () => {
    expect(movesPanes(anim({ target: el(false), keys: ["offset", "transform", "opacity"] }))).toBe(false);
    expect(movesPanes(anim({ target: el(false), keys: ["offset", "backgroundColor"] }))).toBe(false);
    expect(movesPanes(anim({ target: el(false), keys: ["offset", "height"] }))).toBe(true);
  });

  it("infinitas e paradas nunca contam", () => {
    expect(movesPanes(anim({ target: el(true), infinite: true }))).toBe(false);
    expect(movesPanes(anim({ target: el(true), state: "finished" }))).toBe(false);
    expect(movesPanes(anim({ target: null }))).toBe(false);
  });
});

describe("ícone da música tocando no compasso da seda", () => {
  const anim = (name: string) => ({ animationName: name, currentTime: 5 }) as unknown as Animation;

  it("leva todas as barras ao mesmo tempo e deixa as outras animações em paz", () => {
    const bars = [anim("eq"), anim("eq"), anim("eq")];
    const spin = anim("spin");
    expect(syncEq([...bars, spin], 1234.5)).toBe(true);
    for (const b of bars) expect(b.currentTime).toBe(1234.5);
    expect(spin.currentTime).toBe(5);
  });

  it("sem ícone na tela, avisa para a seda não precisar do compasso dele", () => {
    expect(syncEq([anim("spin")], 10)).toBe(false);
    expect(syncEq([], 10)).toBe(false);
  });
});

describe("mudança de style que não mexe em painel", () => {
  it("só variáveis CSS (a barra de progresso andando): não acorda o laço", () => {
    expect(onlyVarsChanged("--p: 10%", "--p: 11%")).toBe(true);
    expect(onlyVarsChanged("width: 4px; --p: 10%", "--p: 12%; width: 4px")).toBe(true);
    expect(onlyVarsChanged(null, "--p: 1%")).toBe(true);
  });

  it("qualquer outra propriedade mudando, entrando ou saindo: acorda", () => {
    expect(onlyVarsChanged("width: 4px; --p: 10%", "width: 5px; --p: 10%")).toBe(false);
    expect(onlyVarsChanged("--p: 10%", "--p: 10%; transform: translateY(2px)")).toBe(false);
    expect(onlyVarsChanged("height: 3px", null)).toBe(false);
  });
});

describe("compasso marcado pelo worker", () => {
  const p = { base: 10, at: 1000, period: 50, rate: 0.002 };

  it("anda desde a hora da cena, no ritmo dela", () => {
    expect(pacedTime(p, 1000)).toBe(10);
    expect(pacedTime(p, 1030)).toBeCloseTo(10.06);
    expect(pacedTime(p, 990)).toBe(10); // quadro com hora antes da chegada: não volta
  });

  it("sem cena nova, para um período e a folga depois dela", () => {
    const end = 10 + (50 + PACE_STALE_MS) * 0.002;
    expect(pacedTime(p, 1000 + 50 + PACE_STALE_MS)).toBeCloseTo(end);
    expect(pacedTime(p, 5000)).toBeCloseTo(end);
  });
});

describe("troca para o canvas do worker", () => {
  it("sem desenho novo durante o flush, troca", () => {
    const h = createHandover();
    expect(h.drew()).toBe(true); // manda a cena e o flush
    expect(h.landed()).toBe(true);
  });

  it("a página desenhou outra cena durante o flush: não troca e manda a nova", () => {
    const h = createHandover();
    expect(h.drew()).toBe(true);
    expect(h.drew()).toBe(false); // um flush por vez
    expect(h.landed()).toBe(false);
    expect(h.drew()).toBe(true); // a cena atual, com outro flush
    expect(h.landed()).toBe(true);
  });

  it("voltou para a página com o flush indo: ele não vale, e a próxima ida começa do zero", () => {
    const h = createHandover();
    expect(h.drew()).toBe(true);
    h.cancel();
    expect(h.landed()).toBe(false);
    expect(h.drew()).toBe(true);
    expect(h.landed()).toBe(true);
  });

  it("nova ida com o flush da anterior ainda indo: espera ele e manda a cena de agora", () => {
    const h = createHandover();
    expect(h.drew()).toBe(true);
    h.cancel();
    expect(h.drew()).toBe(false); // a ida nova desenhou; o flush velho ainda não voltou
    expect(h.landed()).toBe(false);
    expect(h.drew()).toBe(true);
    expect(h.landed()).toBe(true);
  });
});
