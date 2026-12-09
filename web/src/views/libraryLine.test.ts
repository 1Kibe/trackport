import { expect, it } from "vitest";
import { libraryLine } from "./libraryLine";

it("linha da biblioteca", () => {
  const songs = Array.from({ length: 8 }, () => ({ duration: 217.5, size: 537_395 }));
  expect(libraryLine(songs)).toBe("8 músicas · 29 min · 4,1 MB");
});

it("uma música", () => expect(libraryLine([{ duration: 60, size: 1024 ** 2 }])).toBe("1 música · 1 min · 1 MB"));
