// O texto do balão da barra lateral (ViewScrollbar) enquanto ela é arrastada: quem tem uma lista longa
// na área diz o que há em cada altura dela ("M", "2 semanas", "120 de 266"). Um por vez.

/** O texto para a altura `y` da rolagem de `box` (o topo da parte à vista), ou null sem nada ali. */
export type ScrollLabeler = (y: number) => string | null;

let current: { box: Element; at: ScrollLabeler } | null = null;

/** Liga o texto da rolagem `box`; a função devolvida desliga (só se ainda for este). */
export function setScrollLabel(box: Element, at: ScrollLabeler): () => void {
  const mine = { box, at };
  current = mine;
  return () => {
    if (current === mine) current = null;
  };
}

export function scrollLabelAt(box: Element, y: number): string | null {
  return current && current.box === box ? current.at(y) : null;
}
