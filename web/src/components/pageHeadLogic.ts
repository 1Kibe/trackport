import type { IconName } from "./Icon";

/** Um atalho da linha de filtros (e um item do menu do seletor). */
export interface ChipItem {
  id: string;
  label: string;
  icon?: IconName;
  /** o atalho nunca encolhe (nomes curtos) */
  fixedWidth?: boolean;
  /** pode encolher até quase só o ícone (o atalho da última playlist) */
  shrink?: boolean;
  /** o ícone gira (algo em andamento) */
  spin?: boolean;
  /** quantos itens há ("Todas 8") ou o andamento ("12/40"): aparece depois do nome, mais apagado */
  count?: number | string;
  /** texto curto à direita, só no menu ("8 de 14", "pronta") */
  note?: string;
  /** 0 a 1: barra fininha de progresso, só no menu */
  progress?: number;
}

/** O menu aceita separadores (null). */
export type MenuEntry = ChipItem | null;

export interface ChipRow {
  /** id do item escolhido */
  selected: string;
  /** os atalhos que ficam sempre à vista */
  fixed: ChipItem[];
  /** tudo o que o seletor oferece */
  menu: MenuEntry[];
  /** texto do seletor quando o escolhido já está à vista ("Filtrar", "Mais") */
  label: string;
}

export interface MenuKeyResult {
  /** índice do item que recebe o foco */
  focus?: number;
  /** fecha o menu: devolvendo o foco ao seletor, ou deixando o foco onde ele vai */
  close?: "refocus" | "keep";
  /** a tecla é do menu: não pode chegar aos atalhos da janela (volume, pular, mudo) */
  stop: boolean;
}

/** O que o teclado faz dentro do menu do seletor (setas em volta, Home/End, Esc, Tab). */
export function menuKeyAction(key: string, at: number, count: number): MenuKeyResult {
  const around = (i: number) => (count ? (i + count) % count : 0);
  switch (key) {
    case "ArrowDown":
      return { focus: around(at + 1), stop: true };
    case "ArrowUp":
      return { focus: around(at - 1), stop: true };
    case "Home":
      return { focus: 0, stop: true };
    case "End":
      return { focus: Math.max(count - 1, 0), stop: true };
    case "ArrowLeft":
    case "ArrowRight":
      return { stop: true };
    case "Escape":
      return { close: "refocus", stop: true };
    case "Tab":
      return { close: "keep", stop: false };
    default:
      // letras e números (o "m" muta o player): com o menu em foco, não são atalhos da janela
      // (o espaço fica de fora: é ele que aciona o item em foco)
      return { stop: key.length === 1 && key !== " " };
  }
}

/** Nome acessível do seletor: só o rótulo, ou o rótulo e o item escolhido que mora no menu. */
export function selectorAria(label: string, view: { text: string; on: boolean; count?: number | string }): string {
  return view.on ? `${label}: ${view.text}${view.count === undefined ? "" : ` ${view.count}`}` : label;
}

/** O seletor mostra o item escolhido (em destaque) quando ele só existe no menu. */
export function selectorView(row: ChipRow): { text: string; on: boolean; icon?: IconName; spin?: boolean; count?: number | string } {
  const hidden = row.menu.find((m): m is ChipItem => !!m && m.id === row.selected && !row.fixed.some((f) => f.id === m.id));
  return hidden ? { text: hidden.label, on: true, icon: hidden.icon, spin: hidden.spin, count: hidden.count } : { text: row.label, on: false };
}
