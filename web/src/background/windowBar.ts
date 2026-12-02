// Barra de título do app do Windows: no tema escuro ela acompanha a cor Base da combinação. Aqui
// ficam a escolha do que enviar e o envio; o desktop.ts liga isso à ponte do pywebview.
import type { Theme } from "../theme";
import { type Prefs, resolve } from "./palette";

/**
 * A cor Base que a interface manda para a barra de título, ou null para valer a barra de sempre.
 * A Original não manda cor: a barra dela (#05061a) é diferente da Base e precisa ficar como hoje. No
 * tema claro a barra continua branca. O Python valida o código de novo (só #rrggbb).
 */
export function titleBarBase(theme: Theme, prefs: Prefs): string | null {
  if (theme !== "dark") return null;
  const dark = resolve(prefs.dark, "dark");
  return dark.original ? null : dark.hex[0];
}

/**
 * Cria o envio da barra para a ponte. Cada chamada da ponte do pywebview roda numa thread própria, e
 * duas seguidas (o seletor de cor manda uma por movimento) poderiam terminar fora de ordem e deixar a
 * barra numa cor velha. Aqui vai uma chamada por vez, e só a escolha mais nova espera a sua vez.
 *
 * `send` devolve se a janela recebeu (false: a ponte ainda não chegou). O que não chegou é enviado de
 * novo na próxima vez; o que já chegou não se repete.
 */
export function createLatestSender(send: (theme: Theme, base: string | null) => Promise<boolean>) {
  let delivered: { theme: Theme; base: string | null } | null = null;
  let waiting: { theme: Theme; base: string | null } | null = null;
  let busy = false;

  const drain = async () => {
    busy = true;
    try {
      while (waiting) {
        const next = waiting;
        waiting = null;
        if (delivered && delivered.theme === next.theme && delivered.base === next.base) continue;
        try {
          if (await send(next.theme, next.base)) delivered = next;
        } catch {
          /* ponte fora do ar: a próxima escolha tenta de novo */
        }
      }
    } finally {
      busy = false;
    }
  };

  return (theme: Theme, base: string | null) => {
    waiting = { theme, base };
    if (!busy) void drain();
  };
}
