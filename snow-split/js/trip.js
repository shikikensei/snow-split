/**
 * 走行会データ（Trip）の生成、検査、更新。
 *
 * DOM にも localStorage にも依存しない。更新用の関数は引数を書き換えず、新しい Trip を返す。
 * 参加者と費用は配列の位置ではなく id で参照する。参加者を削除しても、
 * 残った参加者を指す立替者、一括購入者、幹事の指定は変わらない。
 */

import { DISCOUNT_MODES, toYen } from './calculator.js';

/** 保存データの形式の版。形式を変えるときは storage.js に移行処理を足す。 */
export const TRIP_SCHEMA = 1;

export const TRIP_NAME_MAX = 35;
export const MEMBER_NAME_MAX = 18;
export const EXPENSE_TITLE_MAX = 30;

/** 費目の入力候補。候補にない費目も自由に入力できる。 */
export const EXPENSE_PRESETS = Object.freeze([
  '高速道路代',
  'ガソリン代',
  '駐車場代',
  'レンタカー代',
  '1day保険',
]);

/** 参加者名に関する入力不備。 */
export const NAME_ISSUES = Object.freeze({
  EMPTY: 'MEMBER_NAME_EMPTY',
  DUPLICATE: 'MEMBER_NAME_DUPLICATE',
});

/**
 * @typedef {object} Member
 * @property {string} id
 * @property {string} name
 * @property {boolean} isCarOwner 自家用車提供者か
 */

/**
 * @typedef {object} Expense
 * @property {string} id
 * @property {string} title 費目
 * @property {number} amount 金額（円）
 * @property {string | null} payerId 立替者。未選択は null
 */

/**
 * @typedef {object} Trip
 * @property {number} schema
 * @property {string} name 走行会名称
 * @property {Member[]} members
 * @property {{ mode: string, fixedAmount: number }} carDiscount 自家用車提供者の負担軽減
 * @property {Expense[]} expenses 共通費用
 * @property {{ unitPrice: number, buyerId: string | null }} lift リフト券の単価と一括購入者
 * @property {string | null} organizerId 幹事（会社補助を後日受け取る人）
 */

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 既存の id と重ならない id を作る（例: m1, m2, …）。 */
function nextId(prefix, existingIds) {
  let max = 0;
  for (const id of existingIds) {
    if (typeof id === 'string' && id.startsWith(prefix)) {
      const number = Number(id.slice(prefix.length));
      if (Number.isInteger(number) && number > max) max = number;
    }
  }
  return `${prefix}${max + 1}`;
}

const cleanText = (value, maxLength) => (typeof value === 'string' ? value.slice(0, maxLength) : '');

/**
 * 項目ごとの id を決める。「接頭辞 + 数字」の形で重複のない id はそのまま使い、
 * それ以外には、元データのどの id とも重ならない id を振り直す。
 */
function assignIds(items, prefix) {
  const pattern = new RegExp(`^${prefix}\\d{1,9}$`);
  const isUsable = (id) => typeof id === 'string' && pattern.test(id);
  const reserved = items.map((item) => item.id).filter(isUsable);
  const used = new Set();
  return items.map((item) => {
    const id = isUsable(item.id) && !used.has(item.id) ? item.id : nextId(prefix, [...reserved, ...used]);
    used.add(id);
    return id;
  });
}

/** 新規作成時の走行会。参加者 2 人と、金額が未入力の費用 2 件から始める。 */
export function createBlankTrip() {
  return {
    schema: TRIP_SCHEMA,
    name: '',
    members: [
      { id: 'm1', name: '', isCarOwner: false },
      { id: 'm2', name: '', isCarOwner: false },
    ],
    carDiscount: { mode: DISCOUNT_MODES.NONE, fixedAmount: 0 },
    expenses: [
      { id: 'e1', title: '高速道路代', amount: 0, payerId: 'm1' },
      { id: 'e2', title: 'ガソリン代', amount: 0, payerId: 'm1' },
    ],
    lift: { unitPrice: 0, buyerId: 'm1' },
    organizerId: 'm1',
  };
}

/** サンプルデータ。氏名は架空のもの。 */
export function createSampleTrip() {
  return {
    schema: TRIP_SCHEMA,
    name: 'ネコマ走行会',
    members: [
      { id: 'm1', name: '佐藤', isCarOwner: false },
      { id: 'm2', name: '鈴木', isCarOwner: true },
      { id: 'm3', name: '田中', isCarOwner: false },
      { id: 'm4', name: '高橋', isCarOwner: false },
    ],
    carDiscount: { mode: DISCOUNT_MODES.HALF, fixedAmount: 3000 },
    expenses: [
      { id: 'e1', title: '高速道路代', amount: 14000, payerId: 'm2' },
      { id: 'e2', title: 'ガソリン代', amount: 9000, payerId: 'm2' },
      { id: 'e3', title: '駐車場代', amount: 1000, payerId: 'm1' },
      { id: 'e4', title: '1day保険', amount: 800, payerId: 'm1' },
      { id: 'e5', title: '1day保険', amount: 800, payerId: 'm3' },
    ],
    lift: { unitPrice: 6000, buyerId: 'm1' },
    organizerId: 'm1',
  };
}

/**
 * 外部から来た値（保存データなど）を、必ず有効な Trip にする。
 *
 * 型の合わない項目は既定値にし、金額は 0 以上の整数にする。
 * 存在しない参加者を指す立替者、一括購入者、幹事は未選択（null）にする。
 * 参加者が 1 人もいなければ、名前が空の参加者を 1 人入れる。
 *
 * @param {unknown} raw
 * @returns {Trip}
 */
export function normalizeTrip(raw) {
  const source = isObject(raw) ? raw : {};

  const memberItems = (Array.isArray(source.members) ? source.members : []).filter(isObject);
  const memberIds = assignIds(memberItems, 'm');
  const members = memberItems.map((item, i) => ({
    id: memberIds[i],
    name: cleanText(item.name, MEMBER_NAME_MAX),
    isCarOwner: item.isCarOwner === true,
  }));
  if (members.length === 0) members.push({ id: 'm1', name: '', isCarOwner: false });
  const knownMember = (id) => (typeof id === 'string' && members.some((member) => member.id === id) ? id : null);

  const expenseItems = (Array.isArray(source.expenses) ? source.expenses : []).filter(isObject);
  const expenseIds = assignIds(expenseItems, 'e');
  const expenses = expenseItems.map((item, i) => ({
    id: expenseIds[i],
    title: cleanText(item.title, EXPENSE_TITLE_MAX),
    amount: toYen(item.amount),
    payerId: knownMember(item.payerId),
  }));

  const discount = isObject(source.carDiscount) ? source.carDiscount : {};
  const lift = isObject(source.lift) ? source.lift : {};
  return {
    schema: TRIP_SCHEMA,
    name: cleanText(source.name, TRIP_NAME_MAX),
    members,
    carDiscount: {
      mode: Object.values(DISCOUNT_MODES).includes(discount.mode) ? discount.mode : DISCOUNT_MODES.NONE,
      fixedAmount: toYen(discount.fixedAmount),
    },
    expenses,
    lift: { unitPrice: toYen(lift.unitPrice), buyerId: knownMember(lift.buyerId) },
    organizerId: knownMember(source.organizerId),
  };
}

/**
 * 画面と共有文で使う表示名。名前が未入力の参加者は「参加者N」（N は登録順）にする。
 *
 * @param {Trip} trip
 * @returns {string[]} members と同じ順の表示名
 */
export function displayNames(trip) {
  return trip.members.map((member, i) => member.name.trim() || `参加者${i + 1}`);
}

/**
 * 参加者名の入力不備を 1 つ返す。未入力を重複より先に報告する。不備がなければ null。
 *
 * @param {Trip} trip
 * @returns {string | null} NAME_ISSUES の値
 */
export function findNameIssue(trip) {
  if (trip.members.some((member) => !member.name.trim())) return NAME_ISSUES.EMPTY;
  const names = displayNames(trip);
  if (new Set(names).size < names.length) return NAME_ISSUES.DUPLICATE;
  return null;
}

/** 参加者を末尾に追加する。 */
export function addMember(trip, name = '') {
  const id = nextId('m', trip.members.map((member) => member.id));
  return {
    ...trip,
    members: [...trip.members, { id, name: cleanText(name, MEMBER_NAME_MAX), isCarOwner: false }],
  };
}

/** 参加者の項目（name、isCarOwner）を更新する。 */
export function updateMember(trip, memberId, patch) {
  return {
    ...trip,
    members: trip.members.map((member) => (member.id === memberId ? { ...member, ...patch } : member)),
  };
}

/**
 * 参加者を削除する。削除した人を指していた立替者、一括購入者、幹事は未選択（null）に戻す。
 * 参加者が 1 人のときは削除しない。
 */
export function removeMember(trip, memberId) {
  if (trip.members.length <= 1 || !trip.members.some((member) => member.id === memberId)) return trip;
  const clear = (id) => (id === memberId ? null : id);
  return {
    ...trip,
    members: trip.members.filter((member) => member.id !== memberId),
    expenses: trip.expenses.map((expense) => ({ ...expense, payerId: clear(expense.payerId) })),
    lift: { ...trip.lift, buyerId: clear(trip.lift.buyerId) },
    organizerId: clear(trip.organizerId),
  };
}

/** 共通費用を末尾に追加する。費目は空、金額は 0 円、立替者は未選択から始める。 */
export function addExpense(trip, expense = {}) {
  const id = nextId('e', trip.expenses.map((item) => item.id));
  return {
    ...trip,
    expenses: [
      ...trip.expenses,
      {
        id,
        title: cleanText(expense.title, EXPENSE_TITLE_MAX),
        amount: toYen(expense.amount),
        payerId: expense.payerId ?? null,
      },
    ],
  };
}

/** 共通費用の項目（title、amount、payerId）を更新する。 */
export function updateExpense(trip, expenseId, patch) {
  return {
    ...trip,
    expenses: trip.expenses.map((expense) => (expense.id === expenseId ? { ...expense, ...patch } : expense)),
  };
}

/** 共通費用を削除する。 */
export function removeExpense(trip, expenseId) {
  return { ...trip, expenses: trip.expenses.filter((expense) => expense.id !== expenseId) };
}
