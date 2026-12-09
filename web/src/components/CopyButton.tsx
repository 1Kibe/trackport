import { useState } from "react";
import { copyText } from "./previousSourceLogic";

/** Copia `text` e diz se deu certo. Só copia: nada é aberto nem rodado daqui. Quem usa passa `key={text}`,
 * para um texto novo voltar a "Copiar". */
export function CopyButton({ text, className }: { text: string; className: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <button type="button" className={className} onClick={() => void copyText(text).then(setCopied)}>
      <span aria-live="polite">{copied === null ? "Copiar" : copied ? "Copiado" : "Não deu para copiar"}</span>
    </button>
  );
}
