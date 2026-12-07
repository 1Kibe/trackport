import { describe, expect, it } from "vitest";
import ts from "./holoDisc.ts?raw";
import { atRest, changed, EPS, FRAME_MS, frameDue } from "./discPace";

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

  it("o laço do CD não é o frameLoop do vgpu e acorda nos eventos", () => {
    expect(ts).not.toContain("frameLoop(");
    expect(ts).toContain("frame(gpu, (f) => f.pass(output, disc))");
    for (const at of ["targetHover = near * near * (3 - 2 * near);\n      wake();", "targetHover = 0;\n      wake();", "dirty = true;\n          wake();"]) {
      expect(ts).toContain(at);
    }
  });
});
