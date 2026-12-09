import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { subscribeTopNotice } from "./topNotice";

/** A pílula de aviso no topo. Fica sempre na árvore (só o celular dispara): o texto antigo continua
 * enquanto ela some, para a saída não piscar vazia. */
export function TopNotice() {
  const [text, setText] = useState("");
  const [on, setOn] = useState(false);
  useEffect(
    () =>
      subscribeTopNotice((t) => {
        if (t !== null) setText(t);
        setOn(t !== null);
      }),
    [],
  );
  return (
    <div className="top-notice" data-on={on ? "" : undefined} role="status" aria-live="polite">
      <Icon name="queue" size={18} />
      <span>{text}</span>
    </div>
  );
}
