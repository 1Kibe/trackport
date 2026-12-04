import { useEffect, useState } from "react";

/** Acompanha uma media query (`(max-width: 520px)`). Sem matchMedia (testes), vale `false`. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => (typeof matchMedia === "function" ? matchMedia(query).matches : false));
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia(query);
    const sync = () => setOn(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [query]);
  return on;
}
