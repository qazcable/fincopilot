// «Как выбраться из минуса»: вместо голого «не хватает N» — конкретные шаги из данных человека
import { formatDayKey, type DayKey } from "./dates";
import { formatMoney } from "./money";

export type RecoveryInput = {
  shortfall: number;
  horizon: DayKey;
  hasIncomeSchedule: boolean;
  goalReserve: number;
  cushion: number;
  // Счета вне лимита (депозит, накопления) с положительным остатком
  savings: { name: string; balance: number }[];
  // Неоплаченные платежи до дохода
  payments: { title: string; amount: number; dueOn: DayKey }[];
  // Баланс давно не сверяли с банком — минус может быть просто устаревшей цифрой
  balanceUnverified?: boolean;
};

// Источник, закрывающий меньше пятой части нехватки, советовать бессмысленно
const WORTH_SHARE = 0.2;

/** До трёх шагов, самые действенные первыми, и когда станет легче. Обычный текст без разметки. */
export function recoveryTips(input: RecoveryInput): string[] {
  if (input.shortfall <= 0) return [];
  const tips: string[] = [];
  const worth = (amount: number) => amount >= input.shortfall * WORTH_SHARE;

  if (input.balanceUnverified) tips.push("Сверить баланс: пришлите свежую выписку банка — если на карте больше, минус исчезнет");
  const savings = [...input.savings].filter(s => worth(s.balance)).sort((a, b) => b.balance - a.balance)[0];
  if (savings) {
    const covers = savings.balance >= input.shortfall;
    tips.push(`Перевести с «${savings.name}» — там ${formatMoney(savings.balance)}${covers ? ", этого хватит" : ""}`);
  }
  if (worth(input.goalReserve)) tips.push(`Отложить взнос на цели до зарплаты — освободит ${formatMoney(input.goalReserve)}`);
  if (worth(input.cushion)) tips.push(`Временно взять из неприкосновенного запаса — ${formatMoney(input.cushion)}`);
  const biggest = [...input.payments].sort((a, b) => b.amount - a.amount)[0];
  if (biggest) tips.push(`Договориться о переносе «${biggest.title}» — ${formatMoney(biggest.amount)}, ${formatDayKey(biggest.dueOn)}`);

  const result = tips.slice(0, 3);
  if (input.hasIncomeSchedule) result.push(`Станет легче ${formatDayKey(input.horizon)} — после зарплаты`);
  return result;
}
