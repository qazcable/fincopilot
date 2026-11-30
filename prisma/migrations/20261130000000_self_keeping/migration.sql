-- Платежи: вопрос «Оплатили?», «Ещё нет» и предположенная оплата
ALTER TABLE "ScheduledPayment" ADD COLUMN "askedOn" TEXT;
ALTER TABLE "ScheduledPayment" ADD COLUMN "snoozedUntil" TEXT;
ALTER TABLE "ScheduledPayment" ADD COLUMN "assumed" BOOLEAN NOT NULL DEFAULT false;

-- Пользователь: активность, напоминание о выписке
ALTER TABLE "User" ADD COLUMN "statementReminders" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "lastStatementReminderOn" TEXT;

-- Последняя активность по уже известным следам: записи, импорты, вопросы советнику, отзывы
UPDATE "User" u SET "lastActiveAt" = GREATEST(
  u."onboardedAt",
  (SELECT MAX(t."createdAt") FROM "Transaction" t WHERE t."userId" = u."id"),
  (SELECT MAX(b."createdAt") FROM "ImportBatch" b WHERE b."userId" = u."id"),
  (SELECT MAX(a."createdAt") FROM "AdvisorMessage" a WHERE a."userId" = u."id"),
  (SELECT MAX(f."createdAt") FROM "Feedback" f WHERE f."userId" = u."id")
);
