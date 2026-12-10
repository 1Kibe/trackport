import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { acceptsDrag, linkText } from "../dropLink";
import { targetKind } from "../shortcuts";
import { Icon } from "./Icon";
import "./droplink.css";

// o dragover se repete enquanto o arraste está sobre a página: sem um novo nesse prazo, ele saiu
const VEIL_MS = 400;

/** O que aparece sobre a janela enquanto um link é arrastado. */
export function DropVeil() {
  return (
    <div className="drop-veil" role="status">
      <span className="drop-veil-circle">
        <Icon name="download" size={34} />
      </span>
      <b>Solte para baixar</b>
      <span className="drop-veil-text">Link do Spotify, Deezer ou YouTube Music, ou uma lista de músicas</span>
    </div>
  );
}

/**
 * Soltar um link (ou uma lista de músicas) na janela. Não vale para o que é arrastado de dentro do app,
 * para arquivos, sobre um campo de texto (o navegador insere ali) nem com uma janela aberta por cima.
 */
export function DropLink({ onLink }: { onLink: (text: string) => void }) {
  const [over, setOver] = useState(false);
  const latest = useRef(onLink);
  latest.current = onLink;

  useEffect(() => {
    let inner = false;
    let timer = 0;
    const hide = () => {
      window.clearTimeout(timer);
      setOver(false);
    };
    /** o arraste que interessa; null deixa o navegador seguir como sempre */
    const outside = (e: DragEvent): DataTransfer | null => {
      const data = e.dataTransfer;
      if (inner || !data || !acceptsDrag(data.types)) return null;
      const node = e.target as Node | null;
      // há navegador que entrega o nó de texto, e não o elemento
      const el = (node?.nodeType === 3 ? node.parentElement : node) as HTMLInputElement | null;
      // campo só de leitura ou desligado não recebe o texto: aí quem pega é o app
      if (targetKind(el) === "text" && !el?.readOnly && !el?.disabled) return null;
      return data;
    };
    const blocked = () => document.querySelector('[aria-modal="true"]:not(.np-overlay)') !== null;
    const onOver = (e: DragEvent) => {
      const data = outside(e);
      if (!data) return;
      e.preventDefault(); // mesmo recusado: sem isso o navegador abriria o link no lugar do app
      if (blocked()) {
        data.dropEffect = "none";
        return;
      }
      // aceito, o dropEffect fica com o navegador: forçar "copy" recusaria a origem que só deixa "link"
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, VEIL_MS);
      setOver(true);
    };
    const onDrop = (e: DragEvent) => {
      const data = outside(e);
      inner = false;
      if (!data) return;
      e.preventDefault();
      hide();
      if (blocked()) return;
      const text = linkText(data.getData("text/plain"), data.getData("text/uri-list"));
      if (text !== null) latest.current(text);
    };
    const onEnd = () => {
      inner = false;
    };
    const onStart = (e: DragEvent) => {
      if (e.defaultPrevented) return; // cancelado: não há arraste, e o dragend nunca viria
      inner = true;
      // se a origem sair da página no meio do arraste, o dragend dela não chega até a window
      e.target?.addEventListener("dragend", onEnd, { once: true });
    };
    window.addEventListener("dragstart", onStart);
    window.addEventListener("dragend", onEnd);
    window.addEventListener("dragenter", onOver);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("dragstart", onStart);
      window.removeEventListener("dragend", onEnd);
      window.removeEventListener("dragenter", onOver);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return over ? createPortal(<DropVeil />, document.body) : null;
}
