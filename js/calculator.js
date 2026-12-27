/**
 * SnowSplit の精算計算。
 *
 * DOM、localStorage、日時、乱数に依存しない純粋関数だけを置く。
 * 金額は 1 円単位の整数で扱う。割り算の結果は「分子と共通分母」の整数の組で持ち、
 * 最大剰余法で整数にするため、途中の計算に小数を使わない。
 * 計算式と計算例は docs/calculation.md にある。
 */

/** 会社補助率（%）。初期バージョンでは 50% 固定。 */
export const SUBSIDY_PERCENT = 50;

/** 1 件の金額の上限（円）。画面の入力欄は 8 桁まで受け付ける。 */
export const MAX_AMOUNT = 99_999_999;

/** 自家用車提供者の負担軽減ルール。 */
export const DISCOUNT_MODES = Object.freeze({
  NONE: 'none', // 傾斜なし
  FULL: 'full', // 全額免除
  HALF: 'half', // 半額免除
  FIXED: 'fixed', // 定額割引
});

/** 精算を確定できない理由。calculateSettlement の issues に入る。 */
export const ISSUES = Object.freeze({
  NO_MEMBERS: 'NO_MEMBERS', // 参加者が 0 人
  EXPENSE_PAYER_MISSING: 'EXPENSE_PAYER_MISSING', // 金額のある共通費用に立替者がいない
  LIFT_BUYER_MISSING: 'LIFT_BUYER_MISSING', // リフト券の一括購入者がいない
  ORGANIZER_MISSING: 'ORGANIZER_MISSING', // 会社補助を受け取る幹事がいない
});

/**
 * @typedef {object} SettlementInput
 * @property {{ id: string, isCarOwner?: boolean }[]} members 参加者（登録順）
 * @property {{ amount: unknown, payerId?: string | null, isTransport?: boolean }[]} [expenses]
 *   共通費用。isTransport が true の費用を交通費（自家用車提供者の負担軽減の対象）として扱う
 * @property {{ mode?: string, fixedAmount?: unknown }} [carDiscount] 自家用車提供者の負担軽減
 * @property {{ unitPrice?: unknown, buyerId?: string | null }} [lift] リフト券
 * @property {string | null} [organizerId] 幹事（会社補助を後日受け取る人）
 */

/**
 * @typedef {object} MemberSettlement
 * @property {string} id
 * @property {number} commonShare 共通費用の負担額
 * @property {number} liftShare リフト券の負担額（補助適用後）
 * @property {number} due 最終負担額（commonShare + liftShare）
 * @property {number} paid 立替総額
 * @property {number} subsidyReceivable 会社補助金の受取予定額（幹事だけが 0 以外）
 * @property {number} balance 精算金額。プラスは受取、マイナスは支払い
 */

/**
 * @typedef {object} Settlement
 * @property {number} memberCount 参加人数 N
 * @property {number} carOwnerCount 自家用車提供者の人数 K
 * @property {number} commonTotal 共通費用総額 C
 * @property {number} transportTotal 交通費総額 T（C の内数。負担軽減の対象）
 * @property {number} liftGross リフト券購入総額 L
 * @property {number} subsidy 会社補助金総額 S
 * @property {number} liftNet 補助適用後のリフト券代（L − S）
 * @property {number} grandTotal 補助適用後の総額（C + L − S）
 * @property {number} averagePerPerson 1 人あたりの平均負担額（四捨五入）
 * @property {MemberSettlement[]} members 個人別の結果（登録順）
 * @property {{ fromId: string, toId: string, amount: number }[]} transfers 送金の提案
 * @property {string[]} issues 精算を確定できない理由（ISSUES の値）
 * @property {boolean} isComplete issues が空で、transfers を算出できたか
 */

const sum = (values) => values.reduce((total, value) => total + value, 0);

/**
 * 入力値を 0 以上 MAX_AMOUNT 以下の整数（円）にする。
 * 数値と、数字だけの文字列（全角数字と桁区切りのカンマを含む）を受け付ける。
 * それ以外の値、負の値、NaN、Infinity は 0 にする。1 円未満は切り捨てる。
 *
 * @param {unknown} value
 * @returns {number}
 */
export function toYen(value) {
  let amount = NaN;
  if (typeof value === 'number') {
    amount = value;
  } else if (typeof value === 'string') {
    const text = value.normalize('NFKC').replace(/[,\s]/g, '');
    if (/^\d+(\.\d+)?$/.test(text)) amount = Number(text);
  }
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.min(Math.floor(amount), MAX_AMOUNT);
}

/**
 * 最大剰余法で total 円を配分する。
 *
 * i 番目の理論上の取り分は numerators[i] / denominator 円で、その合計が total に等しいことを前提とする。
 * 各自の取り分を 1 円未満切り捨てにし、余った円を端数の大きい人から 1 円ずつ配る。
 * 端数が同じ場合は配列の先頭側（登録順）を優先する。
 *
 * @param {number} total 配分する総額（円）
 * @param {number[]} numerators 取り分の分子
 * @param {number} denominator 共通分母
 * @returns {number[]} 合計が total になる整数の配列
 */
export function allocateByLargestRemainder(total, numerators, denominator) {
  const remainders = numerators.map((numerator) => numerator % denominator);
  const shares = numerators.map((numerator, i) => (numerator - remainders[i]) / denominator);
  const order = numerators
    .map((_, i) => i)
    .sort((a, b) => remainders[b] - remainders[a] || a - b);
  const leftover = total - sum(shares);
  for (let i = 0; i < leftover && i < order.length; i++) shares[order[i]] += 1;
  return shares;
}

/**
 * total 円を count 人で均等に分ける。割り切れない分は登録順に 1 円ずつ足す。
 *
 * @param {number} total
 * @param {number} count
 * @returns {number[]}
 */
export function splitEvenly(total, count) {
  return allocateByLargestRemainder(total, new Array(count).fill(total), count);
}

/**
 * 共通費用を、自家用車提供者の負担軽減ルールに従って分ける。
 *
 * 負担軽減の対象は、共通費用のうち交通費だけである。B = total / N を共通費用の均等負担額、
 * Bt = transportTotal / N を交通費の均等負担額、D を提供者 1 人あたりの軽減額とすると、
 * D は Bt から決まり（全額免除は Bt、半額免除は Bt / 2、定額割引は min(指定金額, Bt)）、
 * 提供者は B − D、それ以外は B + K × D / (N − K) を負担する。
 * 交通費以外の共通費用は、提供者も含めた全員が均等に負担する。
 * 提供者が 0 人または全員の場合と、交通費が 0 円の場合は均等割りにする。
 *
 * @param {number} total 共通費用総額 C（0 以上の整数）
 * @param {number} transportTotal 交通費総額 T（C の内数。total を超える値は total として扱う）
 * @param {boolean[]} ownerFlags 参加者ごとの「自家用車提供者か」（登録順）
 * @param {string} mode DISCOUNT_MODES の値。それ以外は傾斜なしとして扱う
 * @param {number} [fixedAmount] 定額割引の指定金額（0 以上の整数）
 * @returns {number[]} 参加者ごとの負担額。合計は total に等しい
 */
export function splitCommonCost(total, transportTotal, ownerFlags, mode, fixedAmount = 0) {
  const n = ownerFlags.length;
  const k = ownerFlags.filter(Boolean).length;
  const transport = Math.max(0, Math.min(transportTotal, total));

  // 軽減額 D を 1/(2N) 円単位の整数で持つ（doubledReduction = D × 2N）。
  // 半額免除の D = T / 2N まで整数で表せる。
  let doubledReduction = 0;
  if (k > 0 && k < n) {
    if (mode === DISCOUNT_MODES.FULL) doubledReduction = 2 * transport;
    else if (mode === DISCOUNT_MODES.HALF) doubledReduction = transport;
    else if (mode === DISCOUNT_MODES.FIXED) doubledReduction = 2 * Math.min(fixedAmount * n, transport);
  }
  if (doubledReduction === 0) return splitEvenly(total, n);

  // 共通分母 2N(N − K) の上で、提供者とそれ以外の負担額を整数の分子にする。
  const denominator = 2 * n * (n - k);
  const ownerNumerator = (2 * total - doubledReduction) * (n - k);
  const otherNumerator = 2 * total * (n - k) + k * doubledReduction;
  return allocateByLargestRemainder(
    total,
    ownerFlags.map((isOwner) => (isOwner ? ownerNumerator : otherNumerator)),
    denominator,
  );
}

/**
 * 精算金額から送金の組み合わせを作る。
 *
 * 支払額が最大の人から受取額が最大の人へ、どちらかの残高が 0 になる金額を送る操作を繰り返す。
 * 1 回の送金で少なくとも 1 人の残高が 0 になるため、送金件数は
 * 「残高が 0 でない人数 − 1」以下になる。件数の厳密な最小化はしない。
 *
 * @param {number[]} balances 精算金額（プラスは受取、マイナスは支払い）。合計は 0
 * @returns {{ from: number, to: number, amount: number }[]} from と to は balances の添字
 */
export function suggestTransfers(balances) {
  const rest = balances.slice();
  const transfers = [];
  for (;;) {
    const min = Math.min(...rest);
    const max = Math.max(...rest);
    if (!(min < 0 && max > 0)) break;
    const from = rest.indexOf(min);
    const to = rest.indexOf(max);
    const amount = Math.min(-min, max);
    transfers.push({ from, to, amount });
    rest[from] += amount;
    rest[to] -= amount;
  }
  return transfers;
}

/**
 * 走行会 1 回分の精算を計算する。
 *
 * 金額は toYen で整数にしてから使うため、入力に不正な値があっても
 * 結果に NaN や Infinity は現れない。立替者、一括購入者、幹事が決まっておらず
 * 精算金額の合計が 0 にならない場合は、issues に理由を入れ、transfers を空にする。
 * その場合も共通費用とリフト券の負担額は返す。
 *
 * @param {SettlementInput} input
 * @returns {Settlement}
 */
export function calculateSettlement(input) {
  const members = Array.isArray(input?.members) ? input.members.filter(Boolean) : [];
  const n = members.length;
  const ids = members.map((member) => member.id);
  const indexOfMember = (id) => (id === null || id === undefined ? -1 : ids.indexOf(id));
  const ownerFlags = members.map((member) => member.isCarOwner === true);
  const issues = new Set();
  if (n === 0) issues.add(ISSUES.NO_MEMBERS);

  // 共通費用
  const expenses = (Array.isArray(input?.expenses) ? input.expenses : []).map((expense) => ({
    amount: toYen(expense?.amount),
    payer: indexOfMember(expense?.payerId),
    isTransport: expense?.isTransport === true,
  }));
  const commonTotal = sum(expenses.map((expense) => expense.amount));
  const transportTotal = sum(expenses.filter((expense) => expense.isTransport).map((expense) => expense.amount));
  const commonShares = splitCommonCost(
    commonTotal,
    transportTotal,
    ownerFlags,
    input?.carDiscount?.mode,
    toYen(input?.carDiscount?.fixedAmount),
  );

  // リフト券と会社補助
  const liftGross = toYen(input?.lift?.unitPrice) * n;
  const subsidy = Math.floor((liftGross * SUBSIDY_PERCENT) / 100);
  const liftNet = liftGross - subsidy;
  const liftShares = splitEvenly(liftNet, n);

  // 立替額
  const paid = new Array(n).fill(0);
  for (const expense of expenses) {
    if (expense.amount === 0) continue;
    if (expense.payer < 0) issues.add(ISSUES.EXPENSE_PAYER_MISSING);
    else paid[expense.payer] += expense.amount;
  }
  if (liftGross > 0) {
    const buyer = indexOfMember(input?.lift?.buyerId);
    if (buyer < 0) issues.add(ISSUES.LIFT_BUYER_MISSING);
    else paid[buyer] += liftGross;
  }

  // 会社補助金の受取予定額は幹事だけに計上する。
  const subsidyReceivable = new Array(n).fill(0);
  if (subsidy > 0) {
    const organizer = indexOfMember(input?.organizerId);
    if (organizer < 0) issues.add(ISSUES.ORGANIZER_MISSING);
    else subsidyReceivable[organizer] = subsidy;
  }

  const due = commonShares.map((share, i) => share + liftShares[i]);
  const balances = due.map((amount, i) => paid[i] - amount - subsidyReceivable[i]);
  const isComplete = issues.size === 0;
  const transfers = isComplete
    ? suggestTransfers(balances).map(({ from, to, amount }) => ({ fromId: ids[from], toId: ids[to], amount }))
    : [];
  const grandTotal = commonTotal + liftNet;

  return {
    memberCount: n,
    carOwnerCount: ownerFlags.filter(Boolean).length,
    commonTotal,
    transportTotal,
    liftGross,
    subsidy,
    liftNet,
    grandTotal,
    averagePerPerson: n > 0 ? Math.round(grandTotal / n) : 0,
    members: members.map((member, i) => ({
      id: member.id,
      commonShare: commonShares[i],
      liftShare: liftShares[i],
      due: due[i],
      paid: paid[i],
      subsidyReceivable: subsidyReceivable[i],
      balance: balances[i],
    })),
    transfers,
    issues: [...issues],
    isComplete,
  };
}
