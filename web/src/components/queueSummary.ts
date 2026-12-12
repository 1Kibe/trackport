/**
 * O resumo do que falta na fila, no topo dela: quantas músicas vêm depois da atual e quanto tempo dão.
 * O tempo só aparece quando todas têm duração conhecida (senão ficaria menor do que é).
 */
export function queueSummary(queue: readonly { duration?: number | null }[], index: number): string {
  const rest = queue.slice(Math.max(0, index + 1));
  if (!rest.length) return index >= 0 && queue.length ? "Esta é a última da fila" : "";
  const count = rest.length === 1 ? "1 música a seguir" : `${rest.length} músicas a seguir`;
  if (rest.some((s) => !s.duration)) return count;
  const minutes = Math.max(1, Math.round(rest.reduce((t, s) => t + (s.duration ?? 0), 0) / 60));
  const time = minutes < 60 ? `${minutes} min` : minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
  return `${count} · ${time}`;
}
