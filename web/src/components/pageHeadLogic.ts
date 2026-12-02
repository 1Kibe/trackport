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

/** O seletor mostra o item escolhido (em destaque) quando ele só existe no menu. */
export function selectorView(row: ChipRow): { text: string; on: boolean; icon?: IconName; spin?: boolean } {
  const hidden = row.menu.find((m): m is ChipItem => !!m && m.id === row.selected && !row.fixed.some((f) => f.id === m.id));
  return hidden ? { text: hidden.label, on: true, icon: hidden.icon, spin: hidden.spin } : { text: row.label, on: false };
}
