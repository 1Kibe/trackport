import { useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { Stage } from "../look/look";
import { samplesFrom } from "../nowplaying/coverSamples";
import { discLabel, formatBadge, pressKey } from "../nowplaying/npLogic";
import { coverUrl, usePlayer, usePlayerTime } from "../player";
import { CLASSIC_FRAME, frameOf, type StageFrame } from "../players/frames";
import { TAPE_FONTS, loadFonts } from "../players/fonts";
import { flatColors } from "../players/flat/colors";
import { FLAT } from "../players/flat";
import { placeFlat } from "../players/flat/place";
import { coverSource, latestOnly, loadCover } from "../players/flat/source";
import type { FlatPlayer } from "../players/flat/types";
import { div } from "../players/flat/paint";
import "../players/flat/flat.css";
import type { LibrarySong } from "../types";
import { useArtSwipe } from "./useArtSwipe";

/** A troca de música: o desenho novo entra por cima do velho, que sai depois (ms). */
const FADE_MS = 300;
/** O relógio do player: o braço, os rolos e o visor mudam de alvo poucas vezes por segundo. */
const TICK_MS = 250;
/** Um salto maior que isto entre dois tiques é um pulo na música, não o andar normal (s). */
const SEEK_JUMP = 1.5;
/** Redimensionar: espera a janela parar antes de redesenhar no tamanho novo (ms). */
const RESIZE_MS = 150;

interface Item {
  el: HTMLElement;
  player: FlatPlayer;
}

/**
 * O player escolhido desenhado chapado (Simples e Econômico): canvas 2D pintado uma vez por música, com as camadas
 * girando por Web Animations. Ocupa a mesma caixa dos players de volume. `still` (Econômico) é o mesmo desenho
 * parado. `onFail`: não deu para montar (fica a capa parada).
 */
export function FlatPlayerView({ song, playing, stage, still, onFail, frame }: { song: LibrarySong; playing: boolean; stage: Stage; still: boolean; onFail: () => void; frame?: StageFrame }) {
  const host = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion() ?? false;
  const player = usePlayer();
  const { time, duration } = usePlayerTime();
  const label = discLabel(song.title, stage);
  // o que o desenho já montado precisa saber, sempre o mais novo
  const live = useRef({ playing, still, time, duration, song, stage, frame, reduced, onFail, player });
  live.current = { playing, still, time, duration, song, stage, frame, reduced, onFail, player };
  const cur = useRef<Item | null>(null);
  const rebuild = useRef<(mode: "cut" | "fade") => void>(() => {});
  // a troca por gesto espera, com o player fora da tela, a capa nova ficar pronta
  const ready = useRef<Promise<void> | undefined>(undefined);
  useArtSwipe(host, song.id, () => ready.current);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const items = new Set<Item>();
    let alive = true;
    const latest = latestOnly();
    const drop = (item: Item) => {
      item.player.dispose();
      item.el.remove();
      items.delete(item);
    };
    const mount = (made: { cover: HTMLCanvasElement; samples: ReturnType<typeof samplesFrom>; box: number }, mode: "cut" | "fade") => {
      const l = live.current;
      const kind = FLAT[l.stage.kind];
      const standing = l.stage.kind === "tape" && l.stage.standing;
      const fr = l.frame ?? frameOf(l.stage) ?? CLASSIC_FRAME;
      const at = placeFlat(made.box, fr, kind);
      const tape = l.stage.kind === "tape" ? l.stage.style : "auto";
      const p = kind.create({
        k: at.k,
        dpr: Math.min(window.devicePixelRatio || 1, 2),
        cover: made.cover,
        colors: flatColors(made.samples, tape),
        song: { title: l.song.title, artist: l.song.artist, duration: l.song.duration, format: formatBadge(l.song.size, l.song.duration), track: l.player.index >= 0 ? l.player.index + 1 : 1 },
        reduced: l.reduced,
        onKey: (key) => pressKey(key, live.current.player),
      });
      // o apoio leva o objeto ao lugar; em pé (fita no celular) gira em volta da âncora, sem tocar na animação do objeto
      const holder = div("flat-item");
      Object.assign(holder.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${kind.size[0] * at.k}px`, height: `${kind.size[1] * at.k}px` });
      if (standing) {
        holder.style.transformOrigin = `${kind.anchor[0] * at.k}px ${kind.anchor[1] * at.k}px`;
        holder.style.transform = "rotate(-90deg)";
      }
      holder.append(p.el);
      const root = div("flat-layer");
      root.append(holder);
      el.append(root);
      const item: Item = { el: root, player: p };
      const old = cur.current;
      // um desenho que ainda esperava sair some na hora: só o de agora fica por baixo do novo
      for (const it of [...items]) if (it !== old) drop(it);
      items.add(item);
      cur.current = item;
      const clock = live.current;
      p.play(clock.playing, clock.still);
      p.time(clock.duration ? clock.time / clock.duration : 0, clock.time, clock.playing, true);
      if (old && mode === "fade" && !l.reduced) {
        root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: "ease-out" }).finished.then(
          () => drop(old),
          () => drop(old),
        );
      } else if (old) drop(old);
    };
    const build = (mode: "cut" | "fade") => {
      const box = el.clientWidth;
      if (box < 8) return;
      const source = coverSource(live.current.song, coverUrl);
      const made = loadCover(source).then(async (cover) => {
        await loadFonts(TAPE_FONTS);
        return { cover, samples: samplesFrom(cover), box };
      });
      const shown = latest(made, (m) => {
        if (!alive) return;
        try {
          mount(m, mode);
        } catch {
          live.current.onFail();
        }
      }).catch(() => {
        if (alive) live.current.onFail();
      });
      ready.current = shown;
      void shown.then(() => {
        if (ready.current === shown) ready.current = undefined;
      });
    };
    rebuild.current = build;
    build("cut");
    // redimensionar: redesenha no tamanho novo quando a janela fica quieta
    let timer = 0;
    let lastBox = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastBox) return;
      lastBox = el.clientWidth;
      clearTimeout(timer);
      timer = window.setTimeout(() => build("cut"), RESIZE_MS);
    });
    ro.observe(el);
    return () => {
      alive = false;
      clearTimeout(timer);
      ro.disconnect();
      for (const it of [...items]) drop(it);
      cur.current = null;
      rebuild.current = () => {};
    };
    // o nível e o player trocam pela `key` do pai: aqui só o movimento reduzido remonta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);

  // música nova: o desenho dela entra por cima do velho
  const lastSong = useRef(song.id);
  useEffect(() => {
    if (lastSong.current === song.id) return;
    lastSong.current = song.id;
    rebuild.current("fade");
  }, [song.id]);

  // tocar, pausar, trocar o nível (Simples e Econômico): sem montar de novo
  useEffect(() => {
    const it = cur.current;
    if (!it) return;
    it.player.play(playing, still);
    it.player.time(duration ? time / duration : 0, time, playing, true);
    // o tempo vale só por agora: o relógio abaixo cuida do resto
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, still]);

  // o relógio: a cada TICK_MS, e na hora num pulo da música
  const tick = useRef({ at: 0, time: 0 });
  useEffect(() => {
    const it = cur.current;
    if (!it) return;
    const now = performance.now();
    const jump = Math.abs(time - tick.current.time) > SEEK_JUMP;
    if (!jump && now - tick.current.at < TICK_MS) return;
    tick.current = { at: now, time };
    it.player.time(duration ? time / duration : 0, time, playing, jump);
  }, [time, duration, playing]);

  return (
    <span
      ref={host}
      className="flat-player-host"
      role="group"
      aria-label={label}
      onClick={(e) => {
        const t = e.target as Element;
        if (t.closest?.(".flat-obj")) void cur.current?.player.tap?.(t);
      }}
    />
  );
}
