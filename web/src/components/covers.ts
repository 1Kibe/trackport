// Capa de uma música pelo id: a imagem do arquivo ou um degradê tirado do começo do id. Sem React.

export const COVERS = [
  ["#F6C177", "#C2495B"], ["#9CCFD8", "#31748F"], ["#C4A7E7", "#3E2F5B"], ["#EBBCBA", "#7E4E60"],
  ["#A3BE8C", "#2E4A3A"], ["#E9D8A6", "#94775A"], ["#88C0D0", "#2E3440"], ["#F28FAD", "#5B2A4A"],
];

/** As duas cores do degradê de uma música sem capa. */
export const coverColors = (id: string): [string, string] => COVERS[parseInt(id.slice(0, 4), 16) % COVERS.length] as [string, string];

/** O `background` da capa de uma música: a imagem do arquivo, ou o degradê do id. */
export function coverBackground(id: string, hasCover: boolean): string {
  if (hasCover) return `center / cover url(/api/library/cover/${id})`;
  const [a, b] = coverColors(id);
  return `linear-gradient(135deg, ${a}, ${b})`;
}
