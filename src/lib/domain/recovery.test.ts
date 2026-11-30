import { describe, expect, it } from "vitest";
import { recoveryTips } from "./recovery";

const base = { shortfall: 50_000_00, horizon: "2026-12-10", hasIncomeSchedule: true, goalReserve: 0, cushion: 0, savings: [], payments: [] };

describe("recoveryTips", () => {
  it("без минуса подсказок нет", () => {
    expect(recoveryTips({ ...base, shortfall: 0 })).toEqual([]);
  });

  it("депозит, который закрывает разрыв, идёт первым", () => {
    const tips = recoveryTips({ ...base, savings: [{ name: "Kaspi Депозит", balance: 80_000_00 }], goalReserve: 10_000_00 });
    expect(tips[0]).toContain("Kaspi Депозит");
    expect(tips[0]).toContain("этого хватит");
    expect(tips[1]).toContain("взнос на цели");
  });

  it("не больше трёх шагов, плюс когда станет легче", () => {
    const tips = recoveryTips({
      ...base,
      savings: [{ name: "Депозит", balance: 1_000_00 }],
      goalReserve: 5_000_00,
      cushion: 20_000_00,
      payments: [{ title: "Каспи", amount: 237_000_00, dueOn: "2026-12-05" }],
    });
    expect(tips).toHaveLength(4);
    expect(tips.at(-1)).toBe("Станет легче 10 декабря — после зарплаты");
  });

  it("без расписания зарплаты не обещает, когда станет легче", () => {
    expect(recoveryTips({ ...base, hasIncomeSchedule: false, cushion: 1_000_00 })).toHaveLength(1);
  });
});
