import assert from 'node:assert/strict';

import { TRANSFER_UNIT } from '../js/calculator.js';

export const sum = (values) => values.reduce((total, value) => total + value, 0);

/**
 * calculateSettlement の入力を作る。参加者は m1、m2、… の順に登録し、
 * 番号（1 始まり）で提供者、立替者、一括購入者、幹事を指定する。
 *
 * @param {object} [options]
 * @param {number} [options.count] 参加人数
 * @param {number[]} [options.owners] 自家用車提供者の番号
 * @param {string} [options.mode] 負担軽減ルール
 * @param {number} [options.fixedAmount] 定額割引の金額
 * @param {[unknown, number | null, boolean?][]} [options.expenses]
 *   [金額, 立替者の番号, 交通費か] の配列。3 番目を省略した費用は交通費（割引の対象）として登録する
 * @param {unknown} [options.unitPrice] リフト券の単価
 * @param {number | null} [options.buyer] 一括購入者の番号
 * @param {number | null} [options.organizer] 幹事の番号
 */
export function makeInput({
  count = 4,
  owners = [],
  mode = 'none',
  fixedAmount = 0,
  expenses = [],
  unitPrice = 0,
  buyer = 1,
  organizer = 1,
} = {}) {
  const id = (number) => (number === null || number === undefined ? null : `m${number}`);
  return {
    members: Array.from({ length: count }, (_, i) => ({ id: id(i + 1), isCarOwner: owners.includes(i + 1) })),
    carDiscount: { mode, fixedAmount },
    expenses: expenses.map(([amount, payer, isTransport = true]) => ({ amount, payerId: id(payer), isTransport })),
    lift: { unitPrice, buyerId: id(buyer) },
    organizerId: id(organizer),
  };
}

/** 種を固定した疑似乱数（0 以上 1 未満）。テストの再現性のために使う。 */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 精算結果が満たすべき不変条件を検証する。
 *
 * - 金額に NaN、Infinity、小数が現れない
 * - 個人別負担額がマイナスにならない
 * - 個人別負担額の合計が補助適用後の総額と一致する
 * - 精算を確定できた場合、個人別精算金額の総和が 0 円になる
 * - 100 円単位にそろえた精算金額も総和が 0 円で、そろえる前との差は 1 人あたり 100 円未満になる
 * - 精算金額の大小は、そろえた後も逆転しない
 * - 送金額は 100 円単位で、送金総額と受取総額が一致する
 * - 提案された送金を実行すると、そろえた精算金額の残高が全員 0 円になる
 *
 * @param {import('../js/calculator.js').Settlement} result
 */
export function assertInvariants(result) {
  const { members, transfers } = result;

  const amounts = [
    result.memberCount,
    result.carOwnerCount,
    result.commonTotal,
    result.transportTotal,
    result.liftGross,
    result.subsidy,
    result.liftNet,
    result.grandTotal,
    result.averagePerPerson,
    ...members.flatMap((m) => [m.commonShare, m.liftShare, m.due, m.paid, m.subsidyReceivable, m.balance, m.roundedBalance]),
    ...transfers.map((transfer) => transfer.amount),
  ];
  for (const amount of amounts) {
    assert.ok(Number.isSafeInteger(amount), `整数でない金額がある: ${amount}`);
  }

  assert.equal(result.memberCount, members.length);
  assert.ok(result.transportTotal >= 0 && result.transportTotal <= result.commonTotal, '交通費は共通費用の内数');
  assert.equal(result.liftNet, result.liftGross - result.subsidy);
  assert.equal(result.grandTotal, result.commonTotal + result.liftNet);
  assert.equal(result.isComplete, result.issues.length === 0);
  assert.equal(result.isRounded, members.some((m) => m.roundedBalance !== m.balance));

  for (const member of members) {
    assert.ok(member.commonShare >= 0, '共通費用の負担額がマイナス');
    assert.ok(member.liftShare >= 0, 'リフト券の負担額がマイナス');
    assert.ok(member.due >= 0, '最終負担額がマイナス');
    assert.ok(member.paid >= 0, '立替額がマイナス');
    assert.equal(member.due, member.commonShare + member.liftShare);
    assert.equal(member.balance, member.paid - member.due - member.subsidyReceivable);
  }

  if (members.length > 0) {
    assert.equal(sum(members.map((m) => m.commonShare)), result.commonTotal, '共通費用の負担額の合計');
    assert.equal(sum(members.map((m) => m.liftShare)), result.liftNet, 'リフト券の負担額の合計');
    assert.equal(sum(members.map((m) => m.due)), result.grandTotal, '個人別負担額の合計');
  }

  if (!result.isComplete) {
    assert.deepEqual(transfers, [], '精算を確定できないときは送金を提案しない');
    for (const member of members) {
      assert.equal(member.roundedBalance, member.balance, '精算を確定できないときは精算金額をそろえない');
    }
    return;
  }

  assert.equal(sum(members.map((m) => m.balance)), 0, '精算金額の総和');

  // 100 円単位にそろえた精算金額
  assert.equal(sum(members.map((m) => m.roundedBalance)), 0, 'そろえた精算金額の総和');
  for (const member of members) {
    const { id, balance, roundedBalance } = member;
    assert.equal(Math.abs(roundedBalance) % TRANSFER_UNIT, 0, `${id} のそろえた精算金額が 100 円単位でない`);
    assert.ok(Math.abs(roundedBalance - balance) < TRANSFER_UNIT, `${id} のそろえる前との差が 100 円以上`);
    assert.ok(Math.sign(roundedBalance) === 0 || Math.sign(roundedBalance) === Math.sign(balance), `${id} の受取と支払が入れ替わった`);
    if (Math.abs(balance) % TRANSFER_UNIT === 0) assert.equal(roundedBalance, balance, `${id} は 100 円単位なのに金額が変わった`);
    for (const other of members) {
      assert.ok(!(balance < other.balance && roundedBalance > other.roundedBalance), `${id} と ${other.id} の大小が逆転した`);
    }
  }

  const rest = new Map(members.map((m) => [m.id, m.roundedBalance]));
  for (const { fromId, toId, amount } of transfers) {
    assert.ok(amount > 0, '送金額は 1 円以上');
    assert.equal(amount % TRANSFER_UNIT, 0, '送金額は 100 円単位');
    assert.notEqual(fromId, toId, '自分自身への送金はない');
    assert.ok(rest.has(fromId) && rest.has(toId), '送金元と送金先は参加者');
    rest.set(fromId, rest.get(fromId) + amount);
    rest.set(toId, rest.get(toId) - amount);
  }
  for (const [id, balance] of rest) {
    assert.equal(balance, 0, `送金後に ${id} の残高が残っている`);
  }

  const transferTotal = sum(transfers.map((transfer) => transfer.amount));
  const receivable = sum(members.filter((m) => m.roundedBalance > 0).map((m) => m.roundedBalance));
  const payable = sum(members.filter((m) => m.roundedBalance < 0).map((m) => -m.roundedBalance));
  assert.equal(transferTotal, payable, '送金総額は支払側の合計に等しい');
  assert.equal(transferTotal, receivable, '送金総額は受取側の合計に等しい');

  const unsettled = members.filter((m) => m.roundedBalance !== 0).length;
  assert.ok(transfers.length <= Math.max(0, unsettled - 1), '送金件数は、そろえた精算金額が 0 でない人数 − 1 以下');
}
