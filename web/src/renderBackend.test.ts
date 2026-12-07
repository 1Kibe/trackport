import { describe, expect, it } from "vitest";
import { chooseRender, renderOrder, type RenderEnv } from "./renderBackend";

const env = (over: Partial<RenderEnv> = {}): RenderEnv => ({ search: "", hasWebGPU: true, hasWebGL2: true, touch: false, ...over });

describe("escolha do desenho da GPU", () => {
  it("no computador, WebGPU, com WebGL2 de reserva", () => {
    expect(chooseRender(env())).toBe("webgpu");
    expect(renderOrder(env())).toEqual(["webgpu", "webgl"]);
  });

  it("no toque, WebGL2 primeiro, com WebGPU de reserva", () => {
    expect(chooseRender(env({ touch: true }))).toBe("webgl");
    expect(renderOrder(env({ touch: true }))).toEqual(["webgl", "webgpu"]);
  });

  it("sem WebGL2, o toque usa o WebGPU; sem WebGPU, o computador usa o WebGL2", () => {
    expect(renderOrder(env({ touch: true, hasWebGL2: false }))).toEqual(["webgpu"]);
    expect(renderOrder(env({ hasWebGPU: false }))).toEqual(["webgl"]);
    expect(renderOrder(env({ touch: true, hasWebGPU: false }))).toEqual(["webgl"]);
  });

  it("sem nenhuma GPU, CSS", () => {
    expect(renderOrder(env({ hasWebGPU: false, hasWebGL2: false }))).toEqual([]);
    expect(chooseRender(env({ hasWebGPU: false, hasWebGL2: false }))).toBe("css");
  });

  it("?render= força o modo, mesmo no toque e mesmo sem a API", () => {
    expect(renderOrder(env({ search: "?render=webgpu", touch: true }))).toEqual(["webgpu"]);
    expect(renderOrder(env({ search: "?x=1&render=webgl" }))).toEqual(["webgl"]);
    expect(renderOrder(env({ search: "?render=css" }))).toEqual(["css"]);
    expect(chooseRender(env({ search: "?render=webgpu", hasWebGPU: false }))).toBe("webgpu");
  });

  it("?render= com valor desconhecido é ignorado", () => {
    expect(chooseRender(env({ search: "?render=vulkan", touch: true }))).toBe("webgl");
    expect(chooseRender(env({ search: "?render=vulkan" }))).toBe("webgpu");
  });
});
