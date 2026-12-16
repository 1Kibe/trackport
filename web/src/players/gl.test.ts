import { describe, expect, it } from "vitest";
import { type GL, programs } from "./gl";

// Montar os shaders dos players: perguntar se um programa ligou faz a placa terminar de montá-lo ali, parando a
// página inteira. Aqui, a placa falsa conta quando cada pergunta chega.

const COMPLETION = 0x91b1;

function fakeGl(opts: { parallel: boolean; slow?: number; broken?: string }) {
  const log: string[] = [];
  let n = 0;
  const polls = new Map<object, number>();
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    LINK_STATUS: 3,
    COMPILE_STATUS: 4,
    createShader: () => ({ src: "" }),
    shaderSource: (s: { src: string }, src: string) => {
      s.src = src;
    },
    compileShader: () => {},
    createProgram: () => ({ id: ++n }),
    attachShader: () => {},
    linkProgram: (p: { id: number }) => log.push(`liga ${p.id}`),
    deleteShader: () => {},
    deleteProgram: () => {},
    isContextLost: () => false,
    getExtension: (name: string) => (opts.parallel && name === "KHR_parallel_shader_compile" ? { COMPLETION_STATUS_KHR: COMPLETION } : null),
    getProgramParameter: (p: { id: number }, what: number) => {
      if (what === COMPLETION) {
        const k = (polls.get(p) ?? 0) + 1;
        polls.set(p, k);
        return k > (opts.slow ?? 2);
      }
      log.push(`confere ${p.id}${(polls.get(p) ?? 0) > (opts.slow ?? 2) || !opts.parallel ? "" : " ANTES DE PRONTO"}`);
      return !(opts.broken && p.id === 2); // o segundo programa leva o shader quebrado
    },
    getShaderParameter: (s: { src: string }) => !(opts.broken && s.src === opts.broken),
    getShaderInfoLog: () => "erro na linha 3",
    getProgramInfoLog: () => "não ligou",
  };
  return { gl: gl as unknown as GL, log };
}

describe("montar os shaders sem parar a tela", () => {
  it("com a montagem em paralelo, todos saem juntos e cada um só é conferido depois de pronto", async () => {
    const { gl, log } = fakeGl({ parallel: true, slow: 3 });
    const made = await programs(gl, { a: ["v", "f1"], b: ["v", "f2"], c: ["v", "f3"] });
    expect(Object.keys(made)).toEqual(["a", "b", "c"]);
    expect(log.slice(0, 3)).toEqual(["liga 1", "liga 2", "liga 3"]);
    expect(log.slice(3)).toEqual(["confere 1", "confere 2", "confere 3"]);
  });

  it("sem ela (Chrome do Android), um de cada vez, e a tela desenha entre um e outro", async () => {
    const { gl, log } = fakeGl({ parallel: false });
    const ticks = setInterval(() => log.push("tela"), 0);
    try {
      await programs(gl, { a: ["v", "f1"], b: ["v", "f2"], c: ["v", "f3"] });
    } finally {
      clearInterval(ticks);
    }
    const links = log.filter((x) => x !== "tela");
    expect(links).toEqual(["liga 1", "confere 1", "liga 2", "confere 2", "liga 3", "confere 3"]);
    // entre o fim de um e o começo do próximo, a tela teve a vez
    const at = (x: string) => log.indexOf(x);
    expect(log.slice(at("confere 1"), at("liga 2"))).toContain("tela");
    expect(log.slice(at("confere 2"), at("liga 3"))).toContain("tela");
  });

  it("shader com erro: a mensagem diz qual parte falhou, como antes", async () => {
    const { gl } = fakeGl({ parallel: true, broken: "f2" });
    await expect(programs(gl, { a: ["v", "f1"], b: ["v", "f2"] })).rejects.toThrow("shader: erro na linha 3");
  });
});
