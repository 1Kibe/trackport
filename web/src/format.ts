const nf1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const nfInt = new Intl.NumberFormat("pt-BR", { useGrouping: true });

/** 125 → "2:05"; 3725 → "1:02:05" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Soma de durações em texto curto: "3 h 12 min" / "48 min" */
export function totalDuration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${nf1.format(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${nf1.format(n / 1024 ** 2)} MB`;
  return `${nf1.format(n / 1024 ** 3)} GB`;
}

/** Tamanho de uma playlist: "500 MB", "1,4 GB" */
export function folderSize(n: number): string {
  const mb = Math.round(n / 1024 ** 2);
  if (mb < 1) return bytes(n);
  return mb < 1024 ? `${mb} MB` : `${nf1.format(n / 1024 ** 3)} GB`;
}

/** Soma dos tamanhos, contando cada música uma vez e ignorando as que não estão na biblioteca. */
export function songsSize(ids: string[], byId: ReadonlyMap<string, { size: number }>): number {
  let total = 0;
  for (const id of new Set(ids)) total += byId.get(id)?.size ?? 0;
  return total;
}

export function speed(bytesPerSecond: number): string {
  return bytesPerSecond > 0 ? `${bytes(bytesPerSecond)}/s` : "—";
}

export function percent(fraction: number): string {
  return `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
}

export function quality(bitrate: string): string {
  return bitrate === "0" ? "MP3 · VBR V0 · ~245 kbps" : `MP3 · ${bitrate} kbps`;
}

export function plural(n: number, one: string, many: string): string {
  return `${nfInt.format(n)} ${n === 1 ? one : many}`;
}
