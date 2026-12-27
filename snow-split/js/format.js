/** 金額の表示形式。画面と共有文で共通に使う。 */

/** 3 桁区切りの数字にする（例: 12000 → "12,000"）。 */
export function formatNumber(amount) {
  return amount.toLocaleString('ja-JP');
}

/** 円記号つきの金額にする（例: 12000 → "¥12,000"）。 */
export function formatYen(amount) {
  return `¥${formatNumber(amount)}`;
}
