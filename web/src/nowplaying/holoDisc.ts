// CD holográfico com vgpu (WebGPU). Fundo transparente: o disco fica por cima do cartão de vidro.
// Inclina seguindo o ponteiro, vira com um clique (lado do rótulo / lado de dados), gira tocando e
// desacelera ao pausar. Sem WebGPU, createHoloDisc levanta erro e a tela usa o CD em CSS.
import { effect, frameLoop, init, sampler, surface, texture, type Gpu } from "vgpu";
import shader from "./holoDisc.wgsl";

export interface HoloDisc {
  setCover(url: string | null, colors: [string, string]): void;
  setPlaying(playing: boolean): void;
  setProgress(progress: number): void;
  flip(): void;
  dispose(): void;
}

const COVER = 512; // a capa vira uma textura quadrada desse tamanho
const SPIN = 1.25; // rad/s tocando (devagar: dá para ver a capa)

/** Desenha a capa (ou o gradiente) num canvas quadrado e devolve a imagem pronta para a GPU. */
async function coverBitmap(url: string | null, colors: [string, string]): Promise<ImageBitmap> {
  const c = new OffscreenCanvas(COVER, COVER);
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, COVER, COVER);
  grad.addColorStop(0, colors[0]);
  grad.addColorStop(1, colors[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, COVER, COVER);
  if (url) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const img = await createImageBitmap(await res.blob());
        g.drawImage(img, 0, 0, COVER, COVER);
        img.close();
      }
    } catch {
      /* sem capa: fica o gradiente */
    }
  }
  return c.transferToImageBitmap();
}

export async function createHoloDisc(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }): Promise<HoloDisc> {
  if (!("gpu" in navigator)) throw new Error("WebGPU indisponível");
  const gpu: Gpu = await init();
  let disposed = false;
  try {
    const output = surface(gpu, canvas, { dpr: [1, 2], alphaMode: "premultiplied", clearColor: [0, 0, 0, 0], autoResize: true });
    const makeTexture = (bitmap: ImageBitmap) => {
      const t = texture(gpu, {
        kind: "2d",
        size: [bitmap.width, bitmap.height],
        format: "rgba8unorm",
        usage: ["texture_binding", "copy_dst", "render_attachment"],
        label: "capa",
      });
      gpu.gpu.queue.copyExternalImageToTexture({ source: bitmap }, { texture: t.gpu }, [bitmap.width, bitmap.height]);
      bitmap.close();
      return t;
    };
    let coverTex = makeTexture(await coverBitmap(null, ["#3a3f8f", "#f2ae2a"]));
    const disc = effect(gpu, shader, {
      label: "cd-holografico",
      set: {
        params: { resolution: output.size, tilt: [0, 0], pointer: [0, 0], hover: 0, spin: 0, flip: 0, time: 0, progress: 0, playing: 0 },
        cover: coverTex,
        linear: sampler(gpu, { minFilter: "linear", magFilter: "linear" }),
      },
    });
    await disc.compile({ colors: [output.format] });
    const stopResize = output.onResize(() => disc.set({ params: { resolution: output.size } }));

    // ponteiro: perto do disco, ele inclina e a luz segue
    let targetHover = 0;
    let px = 0;
    let py = 0;
    let lx = -0.45;
    let ly = -0.55;
    let tiltX = 0;
    let tiltY = 0;
    let hover = 0;
    const move = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      const r = canvas.getBoundingClientRect();
      const s = Math.max(1, Math.min(r.width, r.height));
      px = ((e.clientX - r.left - r.width / 2) / s) * 2.5;
      py = ((e.clientY - r.top - r.height / 2) / s) * 2.5;
      const out = Math.max(0, Math.hypot(px, py) - 1);
      const near = Math.max(0, 1 - out / 1.2);
      targetHover = near * near * (3 - 2 * near);
    };
    const leave = () => {
      targetHover = 0;
    };
    let flipTarget = 0;
    let flip = 0;
    const click = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const s = Math.max(1, Math.min(r.width, r.height));
      const x = ((e.clientX - r.left - r.width / 2) / s) * 2.5;
      const y = ((e.clientY - r.top - r.height / 2) / s) * 2.5;
      if (Math.hypot(x, y) <= 1.02) flipTarget = flipTarget ? 0 : 1;
    };
    canvas.addEventListener("pointermove", move, { passive: true });
    canvas.addEventListener("pointerdown", move, { passive: true });
    canvas.addEventListener("pointerleave", leave);
    canvas.addEventListener("pointercancel", leave);
    canvas.addEventListener("click", click as unknown as EventListener);

    let playing = false;
    let progress = 0;
    let spin = 0;
    let speed = 0;
    let time = 0;
    let last = performance.now();
    const loop = frameLoop(
      gpu,
      (f) => {
        const now = performance.now();
        const dt = Math.min((now - last) / 1000, 0.1);
        last = now;
        time += dt;
        const still = opts.reducedMotion;
        const k = still ? 1 : 1 - Math.exp(-9 * dt);
        tiltX += ((still ? 0 : Math.max(-1, Math.min(1, px)) * 0.28 * targetHover) - tiltX) * k;
        tiltY += ((still ? 0 : -Math.max(-1, Math.min(1, py)) * 0.22 * targetHover) - tiltY) * k;
        hover += (targetHover - hover) * k;
        if (targetHover > 0) {
          lx += (px - lx) * k;
          ly += (py - ly) * k;
        }
        speed += ((playing && !still ? SPIN : 0) - speed) * (1 - Math.exp(-(playing ? 1.8 : 1.2) * dt));
        spin += speed * dt;
        flip += (flipTarget - flip) * (still ? 1 : 1 - Math.exp(-5 * dt));
        disc.set({
          params: {
            tilt: [tiltX, tiltY],
            pointer: [lx, ly],
            hover,
            spin,
            flip,
            time,
            progress,
            playing: playing ? 1 : 0,
          },
        });
        f.pass(output, disc);
      },
      { fps: 60 },
    );

    let coverId = 0;
    return {
      setCover(url, colors) {
        const id = ++coverId;
        void coverBitmap(url, colors).then((bitmap) => {
          if (disposed || id !== coverId) return bitmap.close();
          const old = coverTex;
          coverTex = makeTexture(bitmap);
          disc.set({ cover: coverTex });
          old.dispose();
        });
      },
      setPlaying(p) {
        playing = p;
      },
      setProgress(v) {
        progress = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
      },
      flip() {
        flipTarget = flipTarget ? 0 : 1;
      },
      dispose() {
        disposed = true;
        loop.stop();
        stopResize();
        canvas.removeEventListener("pointermove", move);
        canvas.removeEventListener("pointerdown", move);
        canvas.removeEventListener("pointerleave", leave);
        canvas.removeEventListener("pointercancel", leave);
        canvas.removeEventListener("click", click as unknown as EventListener);
        disc.dispose();
        coverTex.dispose();
        gpu.dispose();
      },
    };
  } catch (err) {
    gpu.dispose();
    throw err;
  }
}
