import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { createTransaction, resolveCategoryId } from "./ledger";
import { addDays, dayKeyOf, type DayKey } from "@/lib/domain/dates";
import { fromDb, toDb } from "@/lib/domain/money";
import { planPayments } from "@/lib/domain/schedule";
import { DEBT_CATEGORY_KEY } from "@/lib/domain/constants";
import { paymentNudge, snoozeUntil } from "@/lib/domain/engagement";

type Tx = Prisma.TransactionClient;
type PaymentWithObligation = Prisma.ScheduledPaymentGetPayload<{ include: { obligation: true } }>;

// Что было у обязательства до оплаты — чтобы отмена вернула остаток долга
export type PrincipalBefore = { obligationId: string; principalLeft: string | null; completedAt: string | null };

/** Оплата уменьшает остаток долга; при нуле обязательство закрывается */
async function reducePrincipal(tx: Tx, payment: { obligationId: string; amount: bigint }): Promise<PrincipalBefore> {
  // Читаем заново: несколько платежей одного кредита могут закрываться подряд в одной операции
  const obligation = await tx.obligation.findUniqueOrThrow({ where: { id: payment.obligationId } });
  const before: PrincipalBefore = {
    obligationId: obligation.id,
    principalLeft: obligation.principalLeft?.toString() ?? null,
    completedAt: obligation.completedAt?.toISOString() ?? null,
  };
  if (obligation.principalLeft !== null) {
    const left = fromDb(obligation.principalLeft) - fromDb(payment.amount);
    await tx.obligation.update({
      where: { id: obligation.id },
      data: { principalLeft: toDb(Math.max(0, left)), completedAt: left <= 0 ? new Date() : null },
    });
  }
  return before;
}

export async function restorePrincipal(tx: Tx, before: PrincipalBefore) {
  // updateMany: обязательство могли удалить — тогда возвращать нечего
  await tx.obligation.updateMany({
    where: { id: before.obligationId },
    data: {
      principalLeft: before.principalLeft === null ? null : BigInt(before.principalLeft),
      completedAt: before.completedAt === null ? null : new Date(before.completedAt),
    },
  });
}

export const SCHEDULE_HORIZON_DAYS = 62;

/** Досоздаёт платежи по всем активным обязательствам на ~2 месяца вперёд. Идемпотентно. */
export async function ensureSchedule(user: { id: string; timezone: string }) {
  const horizon = addDays(dayKeyOf(new Date(), user.timezone), SCHEDULE_HORIZON_DAYS);
  const obligations = await prisma.obligation.findMany({
    where: { userId: user.id, completedAt: null },
    include: { payments: { select: { dueOn: true, amount: true, status: true } } },
  });

  const rows = obligations.flatMap(obligation =>
    planPayments(
      {
        monthlyAmount: fromDb(obligation.monthlyAmount),
        dueDay: obligation.dueDay,
        startsOn: obligation.startsOn,
        principalLeft: obligation.principalLeft === null ? null : fromDb(obligation.principalLeft),
      },
      obligation.payments.map(p => ({ dueOn: p.dueOn, amount: fromDb(p.amount), status: p.status })),
      horizon
    ).map(p => ({ userId: user.id, obligationId: obligation.id, dueOn: p.dueOn, amount: toDb(p.amount) }))
  );

  // Уникальный ключ (obligationId, dueOn) защищает от дублей при параллельных запросах
  if (rows.length > 0) await prisma.scheduledPayment.createMany({ data: rows, skipDuplicates: true });
}

/** Отметить платёж оплаченным: операция расхода + уменьшение долга */
export async function markPaymentPaid(userId: string, paymentId: string, accountId?: string | null) {
  return prisma.$transaction(async tx => {
    const payment = await tx.scheduledPayment.findFirst({
      where: { id: paymentId, userId, status: "PENDING" },
      include: { obligation: true },
    });
    if (!payment) return null;

    const categoryId = await resolveCategoryId(userId, "EXPENSE", DEBT_CATEGORY_KEY, tx);
    await createTransaction(userId, {
      kind: "EXPENSE",
      amount: fromDb(payment.amount),
      note: payment.obligation.title,
      categoryId,
      accountId,
      source: "PAYMENT",
      scheduledPaymentId: payment.id,
    }, tx);

    await tx.scheduledPayment.update({ where: { id: payment.id }, data: { status: "PAID", paidAt: new Date() } });
    await reducePrincipal(tx, payment);
    return payment;
  });
}

/** Привязать платёж к операции из выписки: она и есть оплата, новая не создаётся */
export async function settlePaymentWithTransaction(tx: Tx, payment: PaymentWithObligation, transactionId: string, paidAt: Date) {
  await tx.transaction.update({ where: { id: transactionId }, data: { scheduledPaymentId: payment.id } });
  await tx.scheduledPayment.update({ where: { id: payment.id }, data: { status: "PAID", paidAt, assumed: false } });
  return reducePrincipal(tx, payment);
}

/**
 * Платежи, о которых человек так и не ответил, считаются оплаченными (без операции — деньги ушли,
 * но бот этого не видел). Иначе просрочка копится в минус и лимит месяцами показывает ноль.
 */
export async function assumeStalePayments(user: { id: string; timezone: string }, canAsk: boolean) {
  const today = dayKeyOf(new Date(), user.timezone);
  const pending = await prisma.scheduledPayment.findMany({
    where: { userId: user.id, status: "PENDING", dueOn: { lt: today } },
    include: { obligation: true },
    orderBy: { dueOn: "asc" },
  });
  const stale = pending.filter(p => paymentNudge(p, today, canAsk) === "assume");
  const assumed: PaymentWithObligation[] = [];
  for (const payment of stale) {
    const done = await prisma.$transaction(async tx => {
      const { count } = await tx.scheduledPayment.updateMany({
        where: { id: payment.id, status: "PENDING" },
        data: { status: "PAID", paidAt: new Date(), assumed: true },
      });
      if (count === 0) return false;
      await reducePrincipal(tx, payment);
      return true;
    });
    if (done) assumed.push(payment);
  }
  return assumed;
}

/** «Не оплачен» после предположенной оплаты: платёж снова ждёт, остаток долга возвращается, вопрос — через несколько дней */
export async function reopenAssumedPayment(userId: string, paymentId: string, today: DayKey) {
  return prisma.$transaction(async tx => {
    const payment = await tx.scheduledPayment.findFirst({
      where: { id: paymentId, userId, status: "PAID", assumed: true },
      include: { obligation: true },
    });
    if (!payment) return null;
    await tx.scheduledPayment.update({
      where: { id: payment.id },
      data: { status: "PENDING", paidAt: null, assumed: false, askedOn: null, snoozedUntil: snoozeUntil(today) },
    });
    if (payment.obligation.principalLeft !== null) {
      await tx.obligation.update({
        where: { id: payment.obligationId },
        data: { principalLeft: { increment: payment.amount }, completedAt: null },
      });
    }
    return payment;
  });
}

/** «Ещё нет» — спросить снова через несколько дней */
export async function snoozePayment(userId: string, paymentId: string, today: DayKey) {
  const payment = await prisma.scheduledPayment.findFirst({ where: { id: paymentId, userId, status: "PENDING" }, include: { obligation: true } });
  if (!payment) return null;
  await prisma.scheduledPayment.update({ where: { id: payment.id }, data: { askedOn: null, snoozedUntil: snoozeUntil(today) } });
  return payment;
}

export async function markPaymentsAsked(ids: string[], today: DayKey) {
  if (ids.length > 0) await prisma.scheduledPayment.updateMany({ where: { id: { in: ids }, status: "PENDING" }, data: { askedOn: today } });
}

export async function skipPayment(userId: string, paymentId: string) {
  const { count } = await prisma.scheduledPayment.updateMany({
    where: { id: paymentId, userId, status: "PENDING" },
    data: { status: "SKIPPED" },
  });
  return count > 0;
}

/** Пересобрать будущие неоплаченные платежи после изменения обязательства */
export async function rebuildPendingPayments(user: { id: string; timezone: string }, obligationId: string) {
  const today = dayKeyOf(new Date(), user.timezone);
  await prisma.scheduledPayment.deleteMany({
    where: { obligationId, userId: user.id, status: "PENDING", dueOn: { gte: today } },
  });
  await ensureSchedule(user);
}
