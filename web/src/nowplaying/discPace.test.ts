import { describe, expect, it } from "vitest";
import loop from "./discLoop.ts?raw";
import gpuTs from "./holoDisc.ts?raw";
import glTs from "./holoDiscGL.ts?raw";
import tapeTs from "../players/tape/tape.ts?raw";
import vinylTs from "../players/vinyl/vinyl.ts?raw";
import { atRest, changed, EPS, FRAME_MS, frameDue, refineBudget } from "./discPace";

// O CD parado mandava 60 comandos vazios por segundo à GPU e pedia 120 quadros por segundo à tela.
describe("ritmo do CD holográfico", () => {
  it("60 passos por segundo também numa tela de 120 Hz", () => {
    const vsync = 1000 / 120;
    let last: number | undefined;
    let steps = 0;
    for (let i = 0; i < 120; i++) {
      // horário do quadro da tela com uns décimos de ms de variação, como no navegador
      const t = i * vsync + (i % 2 ? 0.3 : -0.3);
      if (frameDue(t, last)) {
        last = t;
        steps++;
      }
    }
    expect(steps).toBe(60);
    expect(frameDue(1000, undefined)).toBe(true);
    expect(frameDue(1000 + FRAME_MS - 0.5, 1000)).toBe(true);
  });

  it("desenha só quando a imagem muda", () => {
    expect(changed([0, 1], [])).toBe(true);
    expect(changed([0, 1], [0, 1 + EPS / 2])).toBe(false);
    expect(changed([0, 1], [0, 1 + EPS * 2])).toBe(true);
  });

  it("dorme só quando nenhum passo seguinte mudaria a imagem", () => {
    // o valor ainda está a caminho de um ponto longe do quadro desenhado: continua
    expect(atRest([0.2, 0], [0.5, 0])).toBe(false);
    // chegou (ou quase): dorme
    expect(atRest([0.5, 0], [0.5 + EPS / 2, 0])).toBe(true);
    // nunca desenhou
    expect(atRest([], [0, 0])).toBe(false);
  });

  it("o laço do CD não é o frameLoop e acorda nos eventos", () => {
    for (const ts of [loop, gpuTs, glTs]) expect(ts).not.toContain("frameLoop(");
    // o desenho do WebGPU continua sendo um comando por quadro desenhado
    expect(gpuTs).toContain("frame(gpu, (f) => f.pass(output, disc))");
    const sites = [`targetHover = near * near * (3 - 2 * near);\n      wake();`, `targetHover = 0;\n      wake();`, `dirty = true;\n        wake();`];
    for (const at of sites) {
      expect(loop).toContain(at);
    }
  });

  it("sem foco, o disco desacelera e para como pausado (a música continua); com foco, volta a girar", () => {
    expect(loop).toContain("const turning = playing && watched && !still;");
    expect(loop).toContain("if (!turning && speed < 0.03) speed = 0;");
    expect(loop).toMatch(/setWatched\(on\) \{\s*if \(on === watched\) return;\s*watched = on;\s*dirty = true;[^\n]*\s*wake\(\);/);
    // o vinil e a fita giram por `turning`, não por `playing`
    expect(loop).toContain("turning: turning ? 1 : 0,");
    expect(tapeTs).toContain("playing = p.turning > 0;");
    expect(vinylTs).toContain("turning = p.turning > 0;");
    expect(vinylTs).toContain("speed = stepSpeed(speed, turning && !still, dt);");
    expect(vinylTs).toContain("const settled = () => speed === (turning && !still ? 1 : 0)");
  });

  it("os dois desenhos usam o mesmo laço, sem repetir o ritmo", () => {
    for (const ts of [gpuTs, glTs]) {
      expect(ts).toContain("createDiscLoop(");
      expect(ts).not.toContain("requestAnimationFrame");
      expect(ts).not.toContain("frameDue");
    }
    expect(loop).toContain("cadence.due(ts)");
    expect(loop).toContain("changed(state, drawn)");
    expect(loop).toContain("atRest(drawn, ends)");
  });
});

// Amostras inteiras paravam a GPU do celular por 70–100 ms a cada quadro: o refino vai em partes, pelo atraso da GPU.
describe("orçamento do refino", () => {
  it("sobe uma parte por quadro a tempo, até o teto, e cai à metade a cada quadro atrasado", () => {
    let late = 0;
    const take = refineBudget({ late: () => late }, 6);
    expect([take(), take(), take(), take(), take(), take(), take()]).toEqual([2, 3, 4, 5, 6, 6, 6]);
    late = 1;
    expect(take()).toBe(3);
    late = 2;
    expect(take()).toBe(1);
    expect(take()).toBe(1);
    late = 0;
    expect(take()).toBe(2);
  });
});
