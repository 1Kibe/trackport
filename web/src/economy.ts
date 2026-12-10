// Ajustes > Geral > Modo economia: fundo parado (a seda não roda, como sem GPU), a capa quadrada no lugar
// do CD e o vidro sem desfoque. Começa desligado e muda na hora, sem recarregar. A chave segue as outras
// preferências da interface para a pasta de dados (prefsSync.ts), então sobrevive a atualizar o app.
import { useSyncExternalStore } from "react";

export const ECONOMY_KEY = "trackport:economy";

export function loadEconomy(read: () => string | null = () => localStorage.getItem(ECONOMY_KEY)): boolean {
  try {
    return read() === "1";
  } catch {
    return false;
  }
}

function saveEconomy(on: boolean) {
  try {
    localStorage.setItem(ECONOMY_KEY, on ? "1" : "0");
  } catch {
    /* sem armazenamento: vale até recarregar */
  }
}

/** O modo economia de uma página: guarda, avisa quem ouve e marca o `<html>` (`data-economy`, para o CSS). */
export function createEconomy(initial: boolean, save: (on: boolean) => void = saveEconomy) {
  let on = initial;
  let root: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => on,
    set(next: boolean) {
      if (next === on) return;
      on = next;
      save(on);
      root?.toggleAttribute("data-economy", on);
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Liga o atributo no `<html>` antes do primeiro desenho (main.tsx) e o mantém igual à escolha. */
    bind(el: HTMLElement) {
      root = el;
      el.toggleAttribute("data-economy", on);
    },
  };
}

export const economy = createEconomy(loadEconomy());

/** O modo economia e como trocá-lo. */
export function useEconomy(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(economy.subscribe, economy.get, economy.get);
  return [on, economy.set];
}
