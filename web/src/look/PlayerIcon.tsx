// Os ícones dos players, no traço dos outros ícones do app e numa grade maior (48), para caber o detalhe que faz
// reconhecer cada um. A parte que gira é um grupo à parte (`.pi-turn`): ao escolher, ela dá uma volta e para.
import type { ReactNode } from "react";

export type PlayerIconName = "cd" | "cdPlayer" | "vinyl" | "tape";

/** O cubo da fita: o anel e os seis dentes para dentro. */
function Reel({ x }: { x: number }) {
  const teeth = Array.from({ length: 6 }, (_, i) => {
    const a = (i * Math.PI) / 3;
    const p = (r: number) => `${(x + r * Math.cos(a)).toFixed(2)} ${(22.5 + r * Math.sin(a)).toFixed(2)}`;
    return `M${p(4.6)}L${p(2.9)}`;
  }).join("");
  return (
    <g className="pi-turn" style={{ transformOrigin: `${x}px 22.5px` }}>
      <circle cx={x} cy={22.5} r={4.6} />
      <path d={teeth} />
    </g>
  );
}

const DRAWINGS: Record<PlayerIconName, ReactNode> = {
  cd: (
    <>
      <circle cx={24} cy={24} r={19} />
      <circle cx={24} cy={24} r={6.6} />
      <circle cx={24} cy={24} r={2.6} />
      {/* o brilho do disco: dois feixes opostos, cada um com dois arcos */}
      <g className="pi-turn" style={{ transformOrigin: "24px 24px" }}>
        <path d="M13.2 17.4A12.7 12.7 0 0 1 19.6 12.1M9.6 14.6A17.2 17.2 0 0 1 12.2 11.5" />
        <path d="M34.8 30.6A12.7 12.7 0 0 1 28.4 35.9M38.4 33.4A17.2 17.2 0 0 1 35.8 36.5" />
      </g>
    </>
  ),
  cdPlayer: (
    <>
      <rect x={6} y={4} width={36} height={40} rx={5} />
      <circle cx={24} cy={19.5} r={12.2} />
      <circle cx={24} cy={19.5} r={2.9} />
      <g className="pi-turn" style={{ transformOrigin: "24px 19.5px" }}>
        <path d="M16.6 17A7.8 7.8 0 0 1 21.5 12.1M31.4 22A7.8 7.8 0 0 1 26.5 26.9" />
      </g>
      {/* o visor e as teclas */}
      <path d="M6 35.2h36M11 39.6h7" />
      <path className="pi-fill" d="M26.4 37.4v4.4l3.6-2.2zM33.2 37.4v4.4l3.6-2.2z" />
    </>
  ),
  vinyl: (
    <>
      <circle cx={21} cy={25.5} r={17} />
      <circle cx={21} cy={25.5} r={5.4} />
      <circle className="pi-dot" cx={21} cy={25.5} r={1.1} />
      <g className="pi-turn" style={{ transformOrigin: "21px 25.5px" }}>
        <path d="M11.4 22.4A10.1 10.1 0 0 1 17.9 15.9M7.9 21.2A13.8 13.8 0 0 1 12.6 14.5" />
        <path d="M30.6 28.6A10.1 10.1 0 0 1 24.1 35.1M34.1 29.8A13.8 13.8 0 0 1 29.4 36.5" />
      </g>
      {/* o braço: sai do pivô, dobra perto da agulha e pousa no disco */}
      <g className="pi-arm" style={{ transformOrigin: "40.5px 8.5px" }}>
        <circle cx={40.5} cy={8.5} r={3.4} />
        <path d="M40.8 12 40.2 24.6 34 31.2" />
        <path d="M35.5 32.7 32.2 29.6" />
      </g>
    </>
  ),
  tape: (
    <>
      <rect x={3.5} y={9} width={41} height={30} rx={4.5} />
      <path d="M9 14h30" />
      {/* a janela em volta dos dois cubos */}
      <rect x={8.6} y={16.6} width={30.8} height={11.8} rx={5.9} />
      <Reel x={15.4} />
      <Reel x={32.6} />
      <path d="M21.6 22.5h4.8" />
      {/* o pé, onde a cabeça de leitura encosta */}
      <path d="M12.4 39l2.2-6.4h18.8l2.2 6.4" />
    </>
  ),
};

export function PlayerIcon({ name, size = 48 }: { name: PlayerIconName; size?: number }) {
  return (
    <svg className={`player-icon pi-${name}`} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      {DRAWINGS[name]}
    </svg>
  );
}
