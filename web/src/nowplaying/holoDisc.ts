// CD holográfico com vgpu (WebGPU). Fundo transparente: o disco fica por cima do cartão de vidro.
// Inclina seguindo o ponteiro, vira com um clique (lado do rótulo / lado de dados), gira tocando e
// desacelera ao pausar. Sem WebGPU, createHoloDisc levanta erro e a tela usa o CD em CSS.
import { effect, frameLoop, init, sampler, surface, texture, type Gpu } from "vgpu";
import { generateMips, mipLevels } from "../silk/mips";
import shader from "./holoDisc.wgsl";

export interface HoloDisc {
  setCover(url: string | null, colors: [string, string]): void;
  setPlaying(playing: boolean): void;
  setProgress(progress: number): void;
  flip(): void;
  dispose(): void;
}

const COVER = 512; // a capa vira uma textura quadrada desse tamanho
const SPIN = 0.8; // rad/s tocando (devagar: dá para ver a capa)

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
    const output = surface(gpu, canvas, { dpr: [1, 1.5], alphaMode: "premultiplied", clearColor: [0, 0, 0, 0], autoResize: true });
    const makeTexture = (bitmap: ImageBitmap) => {
      const t = texture(gpu, {
        kind: "2d",
        size: [bitmap.width, bitmap.height],
        format: "rgba8unorm",
        mipLevelCount: mipLevels(bitmap.width, bitmap.height),
        usage: ["texture_binding", "copy_dst", "render_attachment"],
        label: "capa",
      });
      // a capa e as versões reduzidas dela (mipmaps): o rótulo girando não serrilha nem cintila
      gpu.gpu.queue.copyExternalImageToTexture({ source: bitmap }, { texture: t.gpu }, [bitmap.width, bitmap.height]);
      generateMips(gpu.gpu, t.gpu);
      bitmap.close();
      return t;
    };
    let coverTex = makeTexture(await coverBitmap(null, ["#3a3f8f", "#f2ae2a"]));
    const disc = effect(gpu, shader, {
      label: "cd-holografico",
      set: {
        params: { resolution: output.size, tilt: [0, 0], pointer: [0, 0], hover: 0, spin: 0, flip: 0, time: 0, progress: 0, playing: 0, fade: 1 },
        cover: coverTex,
        coverPrev: coverTex,
        linear: sampler(gpu, { minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" }),
      },
    });
    await disc.compile({ colors: [output.format] });
    // antes do onResize: ele já avisa uma vez na hora em que é registrado
    let dirty = true; // capa nova, tamanho novo ou play/pausa: desenha mesmo parado
    let drawn: number[] = [];
    const stopResize = output.onResize(() => {
      disc.set({ params: { resolution: output.size } });
      dirty = true;
    });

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
    // troca de capa: o disco dá uma volta (360°) e a impressão troca enquanto ele está de costas;
    // com movimento reduzido, a capa nova entra num fade
    let swap: { t: number; from: number; tex: ReturnType<typeof makeTexture> | null } | null = null;
    let fade = 1;
    let prevTex: ReturnType<typeof makeTexture> | null = null;
    const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
    const useTexture = (t: ReturnType<typeof makeTexture>) => {
      const old = coverTex;
      coverTex = t;
      disc.set({ cover: coverTex, coverPrev: coverTex });
      old.dispose();
    };
    const click = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const s = Math.max(1, Math.min(r.width, r.height));
      const x = ((e.clientX - r.left - r.width / 2) / s) * 2.5;
      const y = ((e.clientY - r.top - r.height / 2) / s) * 2.5;
      if (Math.hypot(x, y) <= 1.02 && !swap) flipTarget = flipTarget ? 0 : 1;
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
        if (!playing && speed < 0.03) speed = 0; // encosta no zero: parado, para de desenhar
        spin += speed * dt;
        if (swap) {
          swap.t = Math.min(1, swap.t + dt / 1.2);
          flip = swap.from + easeInOut(swap.t) * 2; // uma volta inteira, sem pressa
          // de costas (o lado de dados virado para a tela): troca a impressão sem ninguém ver
          const facingBack = Math.abs(((flip % 2) + 2) % 2 - 1) < 0.45;
          if (swap.tex && (facingBack || swap.from % 2 === 1)) {
            useTexture(swap.tex);
            swap.tex = null;
          }
          if (swap.t >= 1) {
            if (swap.tex) useTexture(swap.tex);
            flip = flipTarget = swap.from % 2;
            swap = null;
          }
        } else {
          flip += (flipTarget - flip) * (still ? 1 : 1 - Math.exp(-5 * dt));
          if (Math.abs(flipTarget - flip) < 1e-3) flip = flipTarget;
        }
        if (fade < 1) {
          fade = Math.min(1, fade + dt / 0.6);
          if (fade >= 1 && prevTex) {
            disc.set({ coverPrev: coverTex });
            prevTex.dispose();
            prevTex = null;
          }
        }
        if (targetHover === 0 && hover < 1e-3) hover = 0;
        // nada se mexeu desde o último quadro desenhado: pula (a imagem na tela continua a mesma)
        const state = [tiltX, tiltY, hover, spin, flip, lx, ly, playing ? progress : 0, fade];
        const moved = drawn.length === 0 || state.some((v, i) => Math.abs(v - drawn[i]) > 1e-4);
        if (!moved && !dirty) return;
        drawn = state;
        dirty = false;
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
            fade,
          },
        });
        f.pass(output, disc);
      },
      { fps: 60 },
    );

    let coverId = 0;
    let firstCover = true;
    return {
      setCover(url, colors) {
        const id = ++coverId;
        void coverBitmap(url, colors).then((bitmap) => {
          if (disposed || id !== coverId) return bitmap.close();
          const next = makeTexture(bitmap);
          dirty = true;
          if (firstCover) {
            firstCover = false;
            useTexture(next);
          } else if (opts.reducedMotion) {
            // fade: a capa atual vira a "anterior" e a nova aparece por cima
            prevTex?.dispose();
            prevTex = coverTex;
            coverTex = next;
            disc.set({ cover: coverTex, coverPrev: prevTex });
            fade = 0;
          } else if (swap) {
            swap.tex?.dispose();
            swap.tex = next; // troca no meio de outra volta: usa a mais nova
          } else {
            swap = { t: 0, from: Math.round(flip), tex: next };
          }
        });
      },
      setPlaying(p) {
        if (p !== playing) dirty = true;
        playing = p;
      },
      setProgress(v) {
        progress = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
      },
      flip() {
        if (!swap) flipTarget = flipTarget ? 0 : 1;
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
        prevTex?.dispose();
        swap?.tex?.dispose();
        gpu.dispose();
      },
    };
  } catch (err) {
    gpu.dispose();
    throw err;
  }
}
