import { useEffect, useRef } from "react";
import { backStack } from "./backStack";
import { usePhone } from "./phone";

/** No celular, o voltar do aparelho fecha esta camada (aberta = `open`) antes de voltar de aba. No desktop não faz nada. */
export function useBackLayer(id: string, open: boolean, close: () => void): void {
  const phone = usePhone();
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!phone || !open) return;
    const stack = backStack();
    stack.open(id, () => closeRef.current());
    return () => stack.closed(id);
  }, [id, open, phone]);
}
