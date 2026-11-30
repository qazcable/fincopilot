import "server-only";
import { prisma } from "./prisma";
import { isOwner } from "./access-rules";
import { isRecentlyActive } from "@/lib/domain/engagement";

// Время последнего действия достаточно знать с точностью до часа — не пишем в базу на каждое сообщение
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

export function activityIsStale(lastActiveAt: Date | null) {
  return lastActiveAt === null || Date.now() - lastActiveAt.getTime() > TOUCH_INTERVAL_MS;
}

export async function touchActivity(where: { id: string } | { telegramId: bigint }) {
  const before = new Date(Date.now() - TOUCH_INTERVAL_MS);
  await prisma.user.updateMany({
    where: { ...where, OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: before } }] },
    data: { lastActiveAt: new Date() },
  });
}

export function isActiveUser(user: { telegramId: bigint; lastActiveAt: Date | null; onboardedAt: Date | null }) {
  return isRecentlyActive({ lastActiveAt: user.lastActiveAt, onboardedAt: user.onboardedAt, isOwner: isOwner(user.telegramId) });
}
