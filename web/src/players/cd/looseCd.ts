// Só o CD: o disco novo dos mockups (capa impressa na prata, centro de uma cor, letras da música) solto
// sobre a seda, em WebGL2 sem biblioteca. O laço, o ponteiro e as animações são os do CD de hoje
// (discLoop.ts, com o mesmo compasso da seda); a base do desenho (capa, letras, passadas) é a de discStage.ts.
import type { DiscLoop, DiscParams } from "../../nowplaying/discLoop";
import { STAGE_FRAMES } from "../frames";
import { createDiscStage, discCamera, discColors, mixDiscColors, roomLights, type StageOptions } from "./discStage";

export { DEFAULT_BACKDROP, type DiscColors, discCamera, discColors, PASSES_PER_FRAME } from "./discStage";

/** A pose do disco: descansa um pouco de lado, balança devagar enquanto toca e segue o ponteiro; `flip` = meias voltas. */
export function discPose(p: Pick<DiscParams, "tilt" | "flip" | "spin">) {
  // o balanço anda com o giro: parado, o disco para no lugar (sem pulo quando volta a tocar)
  const t = p.spin / 0.8;
  // a face vira para o ponteiro, como no mockup e no CD de hoje (tilt[1] do laço é positivo com o ponteiro em cima)
  const yaw = -0.1 + 0.032 * Math.sin(t * 0.43) + p.tilt[0] + p.flip * Math.PI;
  const pitch = -0.09 + 0.026 * Math.cos(t * 0.36) - p.tilt[1];
  const ca = Math.cos(pitch);
  const sa = Math.sin(pitch);
  const cb = Math.cos(yaw);
  const sb = Math.sin(yaw);
  // colunas de Rx(pitch) * Ry(yaw)
  return {
    x: [cb, sa * sb, -ca * sb],
    y: [0, ca, sa],
    z: [sb, -sa * cb, ca * cb],
    origin: [0, 0.6 * Math.sin(t * 0.5), 0],
  };
}

const IDENTITY3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function createLooseCd(canvas: HTMLCanvasElement | OffscreenCanvas, opts: StageOptions): Promise<DiscLoop> {
  const frame = STAGE_FRAMES.cd;
  const L = roomLights();
  return createDiscStage(canvas, opts, () => ({
    device: false,
    colors: discColors,
    mix: mixDiscColors,
    uniforms(p, shown, set, w, h) {
      const pose = discPose(p);
      const cam = discCamera(w, h, frame);
      set.f4("uRay", cam.ray);
      set.f1("uCamZ", cam.camZ);
      set.f3("uO", pose.origin);
      set.f3("uX", pose.x);
      set.f3("uY", pose.y);
      set.f3("uZ", pose.z);
      set.m3("uTurn", IDENTITY3);
      set.f3v("uLC", L.flatMap((l) => l.C));
      set.f3v("uLA", L.flatMap((l) => l.A));
      set.f3v("uLB", L.flatMap((l) => l.B));
      set.f3v("uLK", [...L[0].K, ...L[1].K, ...shown.lamp]);
    },
  }));
}
