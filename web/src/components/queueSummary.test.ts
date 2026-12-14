import { describe, expect, it } from "vitest";
import { queueSummary } from "./queueSummary";

const songs = (...minutes: number[]) => minutes.map((m) => ({ duration: m * 60 }));

describe("fila: resumo do que falta", () => {
  it("conta só as que vêm depois da atual, com o tempo delas", () => {
    expect(queueSummary(songs(3, 4, 5, 6), 1)).toBe("2 músicas a seguir · 11 min");
    expect(queueSummary(songs(3, 4), 0)).toBe("1 música a seguir · 4 min");
  });

  it("passa de uma hora em horas e minutos", () => {
    expect(queueSummary(songs(0, 40, 40), 0)).toBe("2 músicas a seguir · 1 h 20 min");
    expect(queueSummary(songs(0, 30, 30), 0)).toBe("2 músicas a seguir · 1 h");
  });

  it("sem a duração de alguma, mostra só quantas", () => {
    expect(queueSummary([{ duration: 180 }, { duration: 0 }, { duration: 200 }], 0)).toBe("2 músicas a seguir");
  });

  it("na última, avisa; sem fila, nada", () => {
    expect(queueSummary(songs(3, 4), 1)).toBe("Esta é a última da fila");
    expect(queueSummary([], -1)).toBe("");
  });
});
