// Uma opção dos grupos de Personalização: o rádio de verdade cobre a área (toque, setas do teclado e leitor de
// tela) e o destaque claro desliza de uma para a outra (ActiveMark), como nos outros grupos do app.
import type { ReactNode } from "react";
import { ActiveMark } from "../components/ActiveMark";

interface Props {
  group: string;
  value: string;
  on: boolean;
  /** o nome do destaque: o mesmo no grupo, e só nele */
  mark: string;
  radius: number;
  className: string;
  onPick: () => void;
  children: ReactNode;
}

export function Choice({ group, value, on, mark, radius, className, onPick, children }: Props) {
  return (
    <label className={`look-choice ${className}`}>
      <input type="radio" className="bg-radio" name={group} value={value} checked={on} onChange={onPick} />
      <span className="look-face">
        <ActiveMark on={on} layoutId={mark} className="look-active" radius={radius} />
        {children}
      </span>
    </label>
  );
}
