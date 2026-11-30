// Правила, по которым бот сам держит картину в порядке: напоминания о платежах, вопрос «Оплатили?»,
// предположенная оплата, связь платежей с выпиской и тишина для тех, кто давно не заходил.
import { addDays, daysBetween, type DayKey } from "./dates";

export const UPCOMING_DAYS = 2;
export const ASK_AFTER_DAYS = 1;
export const ASSUME_AFTER_DAYS = 3;
export const SNOOZE_DAYS = 3;
export const ACTIVE_DAYS = 7;
export const PAYMENT_MATCH_DAYS = 10;

export type PaymentNudge = "upcoming" | "ask" | "assume" | "wait";

export type NudgePayment = { dueOn: DayKey; askedOn: DayKey | null; snoozedUntil: DayKey | null };

/**
 * Что делать с неоплаченным платежом сегодня: напомнить заранее, спросить «Оплатили?» после даты
 * или, если ответа нет, считать оплаченным — чтобы просрочка не копилась в минус месяцами.
 * Тем, кому вопросы не задаём (`canAsk = false`), платёж молча считается оплаченным в тот же срок.
 */
export function paymentNudge(payment: NudgePayment, today: DayKey, canAsk = true): PaymentNudge {
  const diff = daysBetween(today, payment.dueOn);
  if (diff >= 0) return diff <= UPCOMING_DAYS ? "upcoming" : "wait";
  if (payment.snoozedUntil && today < payment.snoozedUntil) return "wait";
  if (!canAsk) return -diff >= ASK_AFTER_DAYS + ASSUME_AFTER_DAYS ? "assume" : "wait";
  if (!payment.askedOn) return -diff >= ASK_AFTER_DAYS ? "ask" : "wait";
  return daysBetween(payment.askedOn, today) >= ASSUME_AFTER_DAYS ? "assume" : "wait";
}

export const snoozeUntil = (today: DayKey) => addDays(today, SNOOZE_DAYS);

/** Пользуется ли человек ботом: владелец — всегда, новичок — первую неделю, остальные — если заходили за неделю */
export function isRecentlyActive(
  user: { lastActiveAt: Date | null; onboardedAt: Date | null; isOwner: boolean },
  now = new Date(),
  days = ACTIVE_DAYS
) {
  if (user.isOwner) return true;
  const since = now.getTime() - days * 24 * 60 * 60 * 1000;
  return [user.lastActiveAt, user.onboardedAt].some(date => date !== null && date.getTime() >= since);
}

export type MatchPayment = { id: string; dueOn: DayKey; amount: number };
export type MatchTransaction = { id: string; day: DayKey; amount: number };
// primaryId — к какой операции привязать платёж; transactionIds — все строки, из которых он сложился
export type PaymentMatch = { paymentId: string; primaryId: string; transactionIds: string[] };

/**
 * Какие строки выписки — это платежи по графику. Сумма может отличаться на 3% (не меньше 100 ₸), дата — на 10 дней.
 * Kaspi списывает каждый договор отдельной строкой, поэтому платёж может сложиться из нескольких строк одного дня.
 */
export function matchPayments(payments: MatchPayment[], transactions: MatchTransaction[], windowDays = PAYMENT_MATCH_DAYS): PaymentMatch[] {
  const used = new Set<string>();
  const matches: PaymentMatch[] = [];
  const close = (value: number, target: number) => Math.abs(value - target) <= Math.max(target * 0.03, 100_00);

  for (const payment of [...payments].sort((a, b) => a.dueOn.localeCompare(b.dueOn))) {
    const distance = (t: MatchTransaction) => Math.abs(daysBetween(payment.dueOn, t.day));
    const near = transactions.filter(t => !used.has(t.id) && distance(t) <= windowDays);

    const single = near.filter(t => close(t.amount, payment.amount)).sort((a, b) => distance(a) - distance(b))[0];
    if (single) {
      used.add(single.id);
      matches.push({ paymentId: payment.id, primaryId: single.id, transactionIds: [single.id] });
      continue;
    }

    const byDay = new Map<DayKey, MatchTransaction[]>();
    for (const t of near) byDay.set(t.day, [...(byDay.get(t.day) ?? []), t]);
    const group = [...byDay.values()]
      .filter(rows => rows.length > 1 && close(rows.reduce((sum, t) => sum + t.amount, 0), payment.amount))
      .sort((a, b) => distance(a[0]) - distance(b[0]))[0];
    if (group) {
      group.forEach(t => used.add(t.id));
      const primary = [...group].sort((a, b) => b.amount - a.amount)[0];
      matches.push({ paymentId: payment.id, primaryId: primary.id, transactionIds: group.map(t => t.id) });
    }
  }
  return matches;
}
