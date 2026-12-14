import { usePlayer, usePlayerVolume } from "../player";
import { Icon } from "./Icon";

/**
 * O mudo e o slider de volume (Tocando agora no desktop e painel lateral). Componente à parte: o volume
 * muda a cada passo do arraste, e só ele é redesenhado, não a tela em volta nem o resto do app.
 */
export function VolumeControl() {
  const { setVolume, toggleMute } = usePlayer();
  const volume = usePlayerVolume();
  const muted = volume === 0;
  return (
    <>
      <button type="button" className="player-btn" aria-label={muted ? "Ativar som" : "Silenciar"} title={muted ? "Ativar som (M)" : "Silenciar (M)"} onClick={toggleMute}>
        <Icon name={muted ? "volumeOff" : "volume"} size={19} />
      </button>
      <input
        type="range"
        className="player-range"
        min={0}
        max={1}
        step={0.02}
        value={volume}
        style={{ "--fill": `${volume * 100}%` } as React.CSSProperties}
        aria-label="Volume"
        onChange={(e) => setVolume(Number(e.target.value))}
      />
    </>
  );
}
