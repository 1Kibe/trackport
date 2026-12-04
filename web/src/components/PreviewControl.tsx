// Controles do "Ouvir" dentro da janela: tocar e pausar, barra de tempo, "Preparando…", o motivo do
// erro e "Abrir no YouTube Music" (ou "Abrir no SoundCloud"). Uma prévia por vez para o app inteiro (ver
// preview/context.tsx).
import { clock as fmt } from "../format";
import type { Target } from "../preview/controller";
import { type PreviewCtx, usePreview } from "../preview/context";
import { audioServiceName, videoUrl } from "../review/logic";
import { songIdOfUrl } from "../swapGuard";
import { Icon } from "./Icon";

const sameTarget = (a: Target | null, b: Target) => !!a && a.kind === b.kind && a.id === b.id && a.videoId === b.videoId;

/** A barra de tempo e o relógio da prévia que está pronta. */
function Seek({ pv, label }: { pv: PreviewCtx; label: string }) {
  const max = Math.max(1, Math.round(pv.clock.duration || (pv.state.phase === "ready" ? pv.state.seconds : 0)));
  const now = Math.min(pv.clock.time, max);
  return (
    <div className="player-progress ac-seek">
      <span className="mono faint small">{fmt(now)}</span>
      <input
        type="range"
        className="player-range"
        min={0}
        max={max}
        step={1}
        value={now}
        style={{ "--fill": `${(now / max) * 100}%` } as React.CSSProperties}
        aria-label={`Posição de ${label}`}
        aria-valuetext={`${fmt(now)} de ${fmt(max)}`}
        onChange={(e) => pv.seek(Number(e.target.value))}
      />
      <span className="mono faint small">{fmt(max)}</span>
    </div>
  );
}

interface Props {
  /** nome da música ou da opção, para os leitores de tela */
  label: string;
  /** o id do áudio (vídeo do YouTube ou `artista/faixa` do SoundCloud), para "Abrir no ..." */
  videoId: string;
}

/** "Ouvir" de uma opção, tocando na janela (só neste computador). */
export function ListenInline({ label, videoId, target }: Props & { target: Target }) {
  const pv = usePreview();
  const mine = pv.state.phase !== "idle" && sameTarget(pv.state.target, target);
  const phase = mine ? pv.state.phase : "idle";
  const url = videoUrl(videoId);
  const playing = phase === "ready" && pv.clock.playing;

  const onClick = () => {
    if (phase === "preparing") pv.stop();
    else if (phase === "ready") pv.toggle();
    else pv.listen(target);
  };
  const text = phase === "preparing" ? "Cancelar" : phase === "ready" ? (playing ? "Pausar" : "Tocar") : "Ouvir";
  const icon = phase === "preparing" ? "close" : phase === "ready" && playing ? "pause" : "play";
  return (
    <>
      <button type="button" className="btn-ghost small-btn ac-listen" aria-label={`${text} ${label}`} onClick={onClick}>
        <Icon name={icon} size={13} /> {text}
      </button>
      {phase !== "idle" && (
        <div className="ac-preview">
          {phase === "preparing" && (
            <p className="small muted" role="status">
              <Icon name="loader" size={13} className="spin" /> Preparando…
            </p>
          )}
          {phase === "ready" && <Seek pv={pv} label={label} />}
          {pv.state.phase === "error" && (
            <p className="small tone-danger" role="alert">
              <Icon name="alert" size={13} /> {pv.state.message}
            </p>
          )}
          {url && (
            <a className="link-btn small" href={url} target="_blank" rel="noreferrer">
              Abrir no {audioServiceName(videoId)}
            </a>
          )}
        </div>
      )}
    </>
  );
}

/** "Ouvir o áudio atual" da música (rota de áudio da biblioteca, pelo id, sem caminho). Só neste computador,
 * onde a troca é possível. Divide a prévia com as opções: tocar um para o outro. */
export function ListenCurrent({ songId, label }: { songId: string; label: string }) {
  const pv = usePreview();
  const s = pv.state;
  const ofThisSong = (url: string | undefined) => !!url && songIdOfUrl(url) === songId;
  const mine = s.phase === "ready" && s.target === null && ofThisSong(s.url);
  const failed = s.phase === "error" && s.target === null && ofThisSong(s.url);
  const playing = mine && pv.clock.playing;
  return (
    <div className="ac-current-audio">
      <button
        type="button"
        className="btn-ghost small-btn"
        aria-label={`${mine ? (playing ? "Pausar" : "Tocar") : "Ouvir"} o áudio atual de ${label}`}
        onClick={() => (mine ? pv.toggle() : pv.listenCurrent(songId))}
      >
        <Icon name={playing ? "pause" : "play"} size={13} /> {mine ? (playing ? "Pausar" : "Tocar") : "Ouvir o áudio atual"}
      </button>
      {mine && <Seek pv={pv} label={`o áudio atual de ${label}`} />}
      {failed && (
        <p className="small tone-danger" role="alert">
          <Icon name="alert" size={13} /> Não consegui tocar o áudio atual desta música aqui. O arquivo pode ter saído da
          pasta ou estar num formato que o navegador não toca.
        </p>
      )}
    </div>
  );
}
