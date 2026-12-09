import { expect, it } from "vitest";

// lê o código-fonte, como no teste de mono (styles.test.ts)
const raw = import.meta.glob(["./*.tsx", "../components/Sidebar.tsx"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const src = (f: string) => raw[f];

it("Ajustes sem sobrelinha nem 'Configurações'", () => {
  expect(src("./Settings.tsx")).toContain('<PageHead title="Ajustes"');
  expect(src("../components/Sidebar.tsx")).toContain('label: "Ajustes"');
});
it("Biblioteca e Downloads sem a sobrelinha repetida", () => {
  expect(src("./Downloads.tsx")).not.toContain('eyebrow="Downloads"');
  expect(src("./Library.tsx")).not.toContain('"Suas músicas"');
});
