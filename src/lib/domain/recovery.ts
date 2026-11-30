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
};

/** До трёх шагов, самые действенные первыми, и когда станет легче. Обычный текст без разметки. */
export function recoveryTips(input: RecoveryInput): string[] {
  if (input.shortfall <= 0) return [];
  const tips: string[] = [];

  const savings = [...input.savings].filter(s => s.balance > 0).sort((a, b) => b.balance - a.balance)[0];
  if (savings) {
    const covers = savings.balance >= input.shortfall;
    tips.push(`Перевести с «${savings.name}» — там ${formatMoney(savings.balance)}${covers ? ", этого хватит" : ""}`);
  }
  if (input.goalReserve > 0) tips.push(`Отложить взнос на цели до зарплаты — освободит ${formatMoney(input.goalReserve)}`);
  if (input.cushion > 0) tips.push(`Временно взять из неприкосновенного запаса — ${formatMoney(input.cushion)}`);
  const biggest = [...input.payments].sort((a, b) => b.amount - a.amount)[0];
  if (biggest) tips.push(`Договориться о переносе «${biggest.title}» — ${formatMoney(biggest.amount)}, ${formatDayKey(biggest.dueOn)}`);

  const result = tips.slice(0, 3);
  if (input.hasIncomeSchedule) result.push(`Станет легче ${formatDayKey(input.horizon)} — после зарплаты`);
  return result;
}
