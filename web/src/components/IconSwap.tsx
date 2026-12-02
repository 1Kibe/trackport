import { Icon, type IconName } from "./Icon";

/**
 * Ícone de um botão que muda de estado (tocar/pausar, favorita, repetir uma): os dois ícones ficam no
 * mesmo lugar e o da vez aparece enquanto o outro some (styles.css, `.icon-swap`), em vez de trocar seco.
 */
export function IconSwap({ off, on, active, size }: { off: IconName; on: IconName; active: boolean; size?: number }) {
  return (
    <span className="icon-swap" data-on={active ? "" : undefined} aria-hidden="true">
      <Icon name={off} size={size} className="icon-swap-off" />
      <Icon name={on} size={size} className="icon-swap-on" />
    </span>
  );
}
