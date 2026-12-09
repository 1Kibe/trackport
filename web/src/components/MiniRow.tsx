import { useEffect, useRef, useState } from "react";
import { coverUrl } from "../player";
import type { LibrarySong } from "../types";
import { Icon } from "./Icon";
import { IconSwap } from "./IconSwap";
import { COVERS } from "./TrackList";
import { usePhone } from "./phone";
import { useDrag } from "./useDrag";
import { MINI_SLIDE_IN, MINI_SLIDE_MS, MINI_SLIDE_OUT, miniSwipe } from "./miniLogic";
import { reducedMotion } from "../motion/tokens";

function MiniCover({ song }: { song: LibrarySong }) {
  const [broken, setBroken] = useState(false);
  if (song.has_cover && !broken) return <img className="mini-cover" src={coverUrl(song.id)} alt="" onError={() => setBroken(true)} />;
  const [a, b] = COVERS[parseInt(song.id.slice(0, 4), 16) % COVERS.length];
  return <span className="mini-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

interface Props {
  song: LibrarySong;
  playing: boolean;
  favorite: boolean;
  /** 0 a 1 */
  progress: number;
  onOpen: () => void;
  /** arrastar para a esquerda / direita */
  onNext?: () => void;
  onPrev?: () => void;
  onToggle: () => void;
  onFavorite: () => void;
}

/** A linha do mini player na barra de baixo do celular: sem estado próprio, a `PlayerBar` entrega os dados. */
export function MiniRow({ song, playing, favorite, progress, onOpen, onNext, onPrev, onToggle, onFavorite }: Props) {
  const phone = usePhone();
  const row = useRef<HTMLDivElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  // a troca em andamento (saindo ou voltando): `finish` a conclui na hora, se um dedo novo a interromper
  const slide = useRef<{ timers: number[]; finish: () => void; cancel: () => void } | null>(null);
  const songId = useRef(song.id);
  songId.current = song.id;

  const settle = () => {
    slide.current?.finish();
    slide.current = null;
  };
  // desmontou no meio da troca: solta os temporizadores e os estilos, sem trocar de música
  useEffect(
    () => () => {
      slide.current?.cancel();
      slide.current = null;
    },
    [],
  );

  // Arraste 1:1 por transform e opacity escritos direto (sem estado do React a cada movimento).
  useDrag(row, {
    enabled: phone && !!song,
    axes: "xy",
    edge: true, // a faixa da esquerda fica com o gesto voltar do Android; o toque ali ainda abre pelo clique
    ignore: ".mini-btn",
    onStart: settle,
    onMove: (dx, _dy, axis) => {
      const el = open.current;
      if (!el || axis !== "x") return;
      el.style.transform = `translateX(${dx}px)`;
      el.style.opacity = String(1 - Math.min(0.7, Math.abs(dx) / 260));
    },
    onEnd: (r) => {
      const el = open.current;
      const act = miniSwipe(r);
      if (el) {
        el.style.transform = "";
        el.style.opacity = "";
      }
      if (act === "open") return onOpen();
      if (!el || (act !== "next" && act !== "prev")) return;
      const go = act === "next" ? onNext : onPrev;
      if (reducedMotion()) return go?.();
      // sai para o lado do gesto; troca a música; volta do lado oposto
      const sign = act === "next" ? -1 : 1;
      let fired = false;
      const shownId = song.id;
      const fire = () => {
        if (fired) return;
        fired = true;
        // a música já mudou por fora (acabou, outro controle): não pula mais uma
        if (songId.current === shownId) go?.();
      };
      const clear = () => {
        el.style.transition = "";
        el.style.transform = "";
        el.style.opacity = "";
      };
      const timers: number[] = [];
      el.style.transform = `translateX(${sign * MINI_SLIDE_OUT}px)`;
      el.style.opacity = "0";
      timers.push(
        window.setTimeout(() => {
          fire();
          el.style.transition = "none";
          el.style.transform = `translateX(${-sign * MINI_SLIDE_IN}px)`;
          void el.offsetWidth; // fixa o ponto de partida antes de religar a transição
          el.style.transition = "";
          el.style.transform = "";
          el.style.opacity = "";
          timers.push(window.setTimeout(() => (slide.current = null), MINI_SLIDE_MS));
        }, MINI_SLIDE_MS),
      );
      slide.current = {
        timers,
        finish: () => {
          timers.forEach(window.clearTimeout);
          fire();
          clear();
        },
        cancel: () => {
          timers.forEach(window.clearTimeout);
          clear();
        },
      };
    },
  });
  return (
    <div className="mini-row" ref={row}>
      <button type="button" ref={open} className="mini-open player-open" onClick={onOpen} aria-label="Abrir Tocando agora" title="Tocando agora">
        <MiniCover song={song} />
        <span className="mini-text">
          <span className="mini-title">{song.title}</span>
          <span className="mini-artist muted small">{song.artist || "Artista desconhecido"}</span>
        </span>
      </button>
      <button
        type="button"
        className={`mini-btn ${favorite ? "is-on" : ""}`}
        aria-label={favorite ? "Tirar das favoritas" : "Adicionar às favoritas"}
        aria-pressed={favorite}
        onClick={onFavorite}
      >
        <Icon name={favorite ? "heartFill" : "heart"} size={20} />
      </button>
      <button type="button" className="mini-btn mini-play" aria-label={playing ? "Pausar" : "Tocar"} onClick={onToggle}>
        <IconSwap off="play" on="pause" active={playing} size={20} />
      </button>
      <span className="mini-progress" aria-hidden="true">
        <span className="mini-progress-fill" style={{ transform: `scaleX(${progress})` }} />
      </span>
    </div>
  );
}
