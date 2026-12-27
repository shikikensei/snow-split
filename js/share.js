/**
 * LINE に貼り付ける精算結果の文面を作る。DOM に依存しない。
 */

import { toYen, TRANSFER_UNIT } from './calculator.js';
import { formatNumber, formatYen } from './format.js';
import { displayNames } from './trip.js';

/**
 * @param {import('./trip.js').Trip} trip
 * @param {import('./calculator.js').Settlement} settlement trip から計算した精算結果
 * @returns {string} 走行会名称、費用内訳、会社補助金額、個人別負担額、送金の一覧を含む文面。
 *   個人別負担額は 1 円単位、送金額は 100 円単位で書く。そろえて金額が変わった場合は、その旨を注記する
 */
export function buildShareText(trip, settlement) {
  const names = displayNames(trip);
  const nameOf = (id) => names[trip.members.findIndex((member) => member.id === id)];

  const lines = [`🏂 ${trip.name || '走行会'} 精算のお願い`, ''];
  for (const expense of trip.expenses) {
    const amount = toYen(expense.amount);
    if (amount > 0) lines.push(`${expense.title || '共通費用'}　${formatYen(amount)}`);
  }
  if (settlement.liftGross > 0) {
    lines.push(`リフト券　${formatYen(settlement.liftGross)}`);
    lines.push(`会社補助　−${formatYen(settlement.subsidy)}`);
  }
  lines.push(`負担合計　${formatYen(settlement.grandTotal)}`);

  lines.push('', '【個人負担額】');
  settlement.members.forEach((member, i) => lines.push(`${names[i]}　${formatYen(member.due)}`));

  lines.push('', '【当日の送金】');
  if (settlement.transfers.length === 0) lines.push('送金なし');
  for (const { fromId, toId, amount } of settlement.transfers) {
    lines.push(`${nameOf(fromId)} → ${nameOf(toId)}　${formatYen(amount)}`);
  }
  if (settlement.isRounded) lines.push(`※送金額は${formatNumber(TRANSFER_UNIT)}円単位にそろえています`);

  const organizerName = nameOf(trip.organizerId);
  if (settlement.subsidy > 0 && organizerName) {
    lines.push('', `後日 ${organizerName}が会社補助 ${formatYen(settlement.subsidy)} を受領予定（精算に反映済み）`);
  }
  return lines.join('\n');
}
