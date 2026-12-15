// Os ícones do fundo, na mesma grade de 48 dos players. Os três partem da seda: sozinha, com as cores da capa
// caindo nela, e com a capa no lugar dela.
import type { ReactNode } from "react";

export type BackdropIconName = "silk" | "colors" | "cover";

const DRAWINGS: Record<BackdropIconName, ReactNode> = {
  silk: (
    <>
      <path className="bi-wave" d="M5 14.5C10.5 8.5 16 8.5 22 13.5S35.5 20.5 43 13" />
      <path className="bi-wave" d="M5 24.5C10.5 18.5 16 18.5 22 23.5S35.5 30.5 43 23" />
      <path className="bi-wave" d="M5 34.5C10.5 28.5 16 28.5 22 33.5S35.5 40.5 43 33" />
    </>
  ),
  colors: (
    <>
      <rect x={12.5} y={3.5} width={23} height={20} rx={3.6} />
      <circle cx={19} cy={10} r={2.2} />
      <path d="M12.5 20 18.2 15.4 22.6 18.8 28.6 12.8 35.5 19" />
      <circle className="bi-drop" cx={13} cy={30.5} r={2.5} />
      <circle className="bi-drop" cx={24} cy={30.5} r={2.5} />
      <circle className="bi-drop" cx={35} cy={30.5} r={2.5} />
      <path d="M5 41C10.5 35.8 16 36 22 39.6S35.5 44.4 43 39" />
    </>
  ),
  cover: (
    <g className="bi-flag">
      <path d="M6 12.5C11.5 7.5 17 7.6 23 11.4S36 16.4 42 11.5V35.5C36 40.4 29 39.2 23 35.4S11.5 31.5 6 36.5Z" />
      <circle cx={15.6} cy={17.6} r={3.1} />
      <path d="M6 30.2 14.2 23.6 21.4 29.2 29.6 21.4 42 30.6" />
    </g>
  ),
};

export function BackdropIcon({ name, size = 48 }: { name: BackdropIconName; size?: number }) {
  return (
    <svg className={`player-icon bi-${name}`} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      {DRAWINGS[name]}
    </svg>
  );
}
