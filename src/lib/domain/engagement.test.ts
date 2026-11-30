import { describe, expect, it } from "vitest";
import { isRecentlyActive, matchPayments, paymentNudge } from "./engagement";

const due = (dueOn: string, askedOn: string | null = null, snoozedUntil: string | null = null) => ({ dueOn, askedOn, snoozedUntil });

describe("paymentNudge", () => {
  it("напоминает за 2 дня и в день платежа, раньше — молчит", () => {
    expect(paymentNudge(due("2026-12-22"), "2026-12-19")).toBe("wait");
    expect(paymentNudge(due("2026-12-22"), "2026-12-20")).toBe("upcoming");
    expect(paymentNudge(due("2026-12-22"), "2026-12-22")).toBe("upcoming");
  });

  it("на следующий день спрашивает «Оплатили?» один раз, а через 3 дня без ответа считает оплаченным", () => {
    expect(paymentNudge(due("2026-12-22"), "2026-12-23")).toBe("ask");
    expect(paymentNudge(due("2026-12-22", "2026-12-23"), "2026-12-24")).toBe("wait");
    expect(paymentNudge(due("2026-12-22", "2026-12-23"), "2026-12-25")).toBe("wait");
    expect(paymentNudge(due("2026-12-22", "2026-12-23"), "2026-12-26")).toBe("assume");
  });

  it("«Ещё нет» откладывает вопрос, потом спрашивает снова", () => {
    expect(paymentNudge(due("2026-12-22", null, "2026-12-27"), "2026-12-25")).toBe("wait");
    expect(paymentNudge(due("2026-12-22", null, "2026-12-27"), "2026-12-27")).toBe("ask");
  });

  it("без права спрашивать — молча считает оплаченным через 4 дня после даты", () => {
    expect(paymentNudge(due("2026-12-22"), "2026-12-25", false)).toBe("wait");
    expect(paymentNudge(due("2026-12-22"), "2026-12-26", false)).toBe("assume");
  });

  it("платёж, просроченный два месяца назад, сразу спрашивается — а не висит в минусе", () => {
    expect(paymentNudge(due("2026-09-22"), "2026-11-30")).toBe("ask");
  });
});

describe("isRecentlyActive", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

  it("владелец активен всегда", () => {
    expect(isRecentlyActive({ lastActiveAt: daysAgo(60), onboardedAt: daysAgo(70), isOwner: true }, now)).toBe(true);
  });

  it("неделя без действий — неактивен; новичок первую неделю — активен", () => {
    expect(isRecentlyActive({ lastActiveAt: daysAgo(6), onboardedAt: daysAgo(70), isOwner: false }, now)).toBe(true);
    expect(isRecentlyActive({ lastActiveAt: daysAgo(8), onboardedAt: daysAgo(70), isOwner: false }, now)).toBe(false);
    expect(isRecentlyActive({ lastActiveAt: null, onboardedAt: daysAgo(2), isOwner: false }, now)).toBe(true);
    expect(isRecentlyActive({ lastActiveAt: null, onboardedAt: null, isOwner: false }, now)).toBe(false);
  });
});

describe("matchPayments", () => {
  const payment = { id: "p1", dueOn: "2026-12-22", amount: 237_000_00 };

  it("одна строка выписки с той же суммой рядом с датой", () => {
    expect(matchPayments([payment], [{ id: "t1", day: "2026-12-22", amount: 237_000_00 }]))
      .toEqual([{ paymentId: "p1", primaryId: "t1", transactionIds: ["t1"] }]);
  });

  it("сумма отличается на копейки процентов — всё равно платёж", () => {
    expect(matchPayments([payment], [{ id: "t1", day: "2026-12-21", amount: 236_100_00 }])).toHaveLength(1);
  });

  it("Kaspi: несколько договоров в один день складываются в платёж, привязка — к самой крупной строке", () => {
    const rows = [
      { id: "a", day: "2026-12-22", amount: 120_000_00 },
      { id: "b", day: "2026-12-22", amount: 80_000_00 },
      { id: "c", day: "2026-12-22", amount: 37_000_00 },
      { id: "x", day: "2026-12-05", amount: 5_000_00 },
    ];
    expect(matchPayments([payment], rows)).toEqual([{ paymentId: "p1", primaryId: "a", transactionIds: ["a", "b", "c"] }]);
  });

  it("далеко по дате или другая сумма — не платёж", () => {
    expect(matchPayments([payment], [{ id: "t1", day: "2026-11-30", amount: 237_000_00 }])).toEqual([]);
    expect(matchPayments([payment], [{ id: "t1", day: "2026-12-22", amount: 150_000_00 }])).toEqual([]);
  });

  it("одна строка не закрывает два платежа", () => {
    const two = [payment, { id: "p2", dueOn: "2026-12-25", amount: 237_000_00 }];
    expect(matchPayments(two, [{ id: "t1", day: "2026-12-23", amount: 237_000_00 }])).toHaveLength(1);
  });
});
