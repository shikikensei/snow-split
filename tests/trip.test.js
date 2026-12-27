import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { calculateSettlement, DISCOUNT_MODES, ISSUES } from '../js/calculator.js';
import {
  addExpense,
  addMember,
  createBlankTrip,
  createSampleTrip,
  displayNames,
  EXPENSE_PRESETS,
  findNameIssue,
  isTransportTitle,
  NAME_ISSUES,
  normalizeTrip,
  removeExpense,
  removeMember,
  setExpenseTitle,
  TRANSPORT_PRESETS,
  TRIP_SCHEMA,
  updateExpense,
  updateMember,
} from '../js/trip.js';
import { assertInvariants } from './helpers.js';

const pick = (result, key) => result.members.map((member) => member[key]);

describe('初期データ', () => {
  test('新規作成のデータは、参加者 2 人と金額未入力の費用 2 件で、そのまま精算できる', () => {
    const trip = createBlankTrip();
    assert.deepEqual(normalizeTrip(trip), trip);
    assert.equal(trip.members.length, 2);
    assert.deepEqual(trip.expenses.map((expense) => expense.title), ['高速道路代', 'ガソリン代']);
    assert.deepEqual(trip.expenses.map((expense) => expense.isTransport), [true, true]);

    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.equal(result.grandTotal, 0);
    assert.equal(result.isComplete, true);
  });

  test('サンプルデータは有効な形で、高速道路代とガソリン代だけが交通費になっている', () => {
    const trip = createSampleTrip();
    assert.deepEqual(normalizeTrip(trip), trip);
    assert.equal(findNameIssue(trip), null);
    assert.deepEqual(
      trip.expenses.map((expense) => [expense.title, expense.isTransport]),
      [['高速道路代', true], ['ガソリン代', true], ['駐車場代', false], ['1day保険', false], ['1day保険', false]],
    );

    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.equal(result.grandTotal, 37600);
    assert.equal(result.transportTotal, 23000);
    assert.deepEqual(pick(result, 'due'), [10359, 6525, 10358, 10358]);
    assert.deepEqual(result.transfers, [
      { fromId: 'm4', toId: 'm2', amount: 10358 },
      { fromId: 'm3', toId: 'm2', amount: 6117 },
      { fromId: 'm3', toId: 'm1', amount: 3441 },
    ]);
  });

  test('生成するたびに独立したデータを返す', () => {
    const first = createSampleTrip();
    first.members[0].name = '変更';
    first.expenses.pop();
    assert.equal(createSampleTrip().members[0].name, '佐藤');
    assert.equal(createSampleTrip().expenses.length, 5);
  });
});

describe('参加者の追加と削除', () => {
  test('追加した参加者は末尾に入り、負担額が人数に合わせて変わる', () => {
    const before = createSampleTrip();
    const after = addMember(before, '伊藤');
    assert.equal(after.members.length, 5);
    assert.deepEqual(after.members.at(-1), { id: 'm5', name: '伊藤', isCarOwner: false });
    assert.equal(before.members.length, 4, '元のデータは書き換えない');

    const result = calculateSettlement(after);
    assertInvariants(result);
    // C = 25600、B = 5120。交通費 23000 の均等負担額は 4600、D = 2300。
    // 提供者は 5120 − 2300 = 2820 円、それ以外は 5120 + 2300 / 4 = 5695 円。リフト券は 5 人分。
    assert.deepEqual(pick(result, 'commonShare'), [5695, 2820, 5695, 5695, 5695]);
    assert.equal(result.liftGross, 30000);
    assert.equal(result.subsidy, 15000);
    assert.deepEqual(pick(result, 'liftShare'), [3000, 3000, 3000, 3000, 3000]);
    assert.equal(result.isComplete, true);
  });

  test('立替者だった参加者を削除すると、その費用の立替者は未選択に戻る', () => {
    const trip = removeMember(createSampleTrip(), 'm2'); // 鈴木（提供者、高速道路代とガソリン代の立替者）
    assert.deepEqual(trip.members.map((member) => member.name), ['佐藤', '田中', '高橋']);
    assert.deepEqual(trip.expenses.map((expense) => expense.payerId), [null, null, 'm1', 'm1', 'm3']);
    assert.equal(trip.lift.buyerId, 'm1');
    assert.equal(trip.organizerId, 'm1');

    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.equal(result.memberCount, 3);
    assert.equal(result.carOwnerCount, 0);
    assert.deepEqual(result.issues, [ISSUES.EXPENSE_PAYER_MISSING]);
    assert.deepEqual(result.transfers, []);
    // 提供者がいなくなったため均等割りになる。25600 / 3 = 8533.33… 円。
    assert.deepEqual(pick(result, 'commonShare'), [8534, 8533, 8533]);
  });

  test('立替者を選び直すと精算を確定できる', () => {
    let trip = removeMember(createSampleTrip(), 'm2');
    trip = updateExpense(trip, 'e1', { payerId: 'm1' });
    trip = updateExpense(trip, 'e2', { payerId: 'm4' });
    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.equal(result.isComplete, true);
    // 佐藤: 14000 + 1000 + 800 + リフト券 3 人分 18000、田中: 800、高橋: 9000
    assert.deepEqual(pick(result, 'paid'), [33800, 800, 9000]);
  });

  test('一括購入者と幹事だった参加者を削除すると、どちらも未選択に戻る', () => {
    const trip = removeMember(createSampleTrip(), 'm1'); // 佐藤
    assert.equal(trip.lift.buyerId, null);
    assert.equal(trip.organizerId, null);
    assert.deepEqual(trip.expenses.map((expense) => expense.payerId), ['m2', 'm2', null, null, 'm3']);

    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.deepEqual(result.issues, [
      ISSUES.EXPENSE_PAYER_MISSING,
      ISSUES.LIFT_BUYER_MISSING,
      ISSUES.ORGANIZER_MISSING,
    ]);
  });

  test('削除してから追加しても、残っている参加者と id が重ならない', () => {
    let trip = createSampleTrip();
    trip = removeMember(trip, 'm2');
    trip = addMember(trip, '渡辺');
    trip = removeMember(trip, 'm5');
    trip = addMember(trip, '山本');
    const ids = trip.members.map((member) => member.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(trip.members.map((member) => member.name), ['佐藤', '田中', '高橋', '山本']);

    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.equal(result.memberCount, 4);
  });

  test('追加と削除を繰り返しても不変条件が成り立つ', () => {
    let trip = createSampleTrip();
    for (let i = 0; i < 20; i++) {
      trip = addMember(trip, `追加${i}`);
      assertInvariants(calculateSettlement(trip));
      if (i % 3 === 0) {
        trip = removeMember(trip, trip.members[i % trip.members.length].id);
        assertInvariants(calculateSettlement(trip));
      }
    }
    assert.equal(trip.members.length, 17);
  });

  test('参加者が 1 人のときは削除しない', () => {
    let trip = createBlankTrip();
    trip = removeMember(trip, 'm2');
    assert.equal(trip.members.length, 1);
    assert.equal(removeMember(trip, 'm1'), trip);
    assert.equal(trip.members.length, 1);
    assertInvariants(calculateSettlement(trip));
  });

  test('存在しない参加者の削除は何も変えない', () => {
    const trip = createSampleTrip();
    assert.equal(removeMember(trip, 'm99'), trip);
  });

  test('名前と自家用車提供者の指定を更新できる', () => {
    let trip = createSampleTrip();
    trip = updateMember(trip, 'm3', { name: '田中（弟）', isCarOwner: true });
    assert.deepEqual(trip.members[2], { id: 'm3', name: '田中（弟）', isCarOwner: true });
    assert.equal(calculateSettlement(trip).carOwnerCount, 2);
  });
});

describe('共通費用の追加、編集、削除', () => {
  test('追加した費用は、費目が空、金額 0 円、立替者未選択、交通費以外から始まる', () => {
    const trip = addExpense(createSampleTrip());
    assert.deepEqual(trip.expenses.at(-1), { id: 'e6', title: '', amount: 0, payerId: null, isTransport: false });
    assert.equal(calculateSettlement(trip).isComplete, true);
  });

  test('費目を指定して追加した費用は、費目が交通費の候補なら交通費になる', () => {
    let trip = addExpense(createSampleTrip(), { title: 'ガソリン代', amount: 3000, payerId: 'm1' });
    trip = addExpense(trip, { title: '駐車場代', amount: 500, payerId: 'm1' });
    trip = addExpense(trip, { title: '買い出し', amount: 2000, payerId: 'm1', isTransport: true });
    assert.deepEqual(trip.expenses.slice(-3).map((expense) => expense.isTransport), [true, false, true]);
  });

  test('同じ費目を複数登録でき、金額は合算される', () => {
    let trip = createBlankTrip();
    trip = updateExpense(trip, 'e1', { amount: 3000 });
    trip = addExpense(trip, { title: '高速道路代', amount: 2500, payerId: 'm2' });
    assert.deepEqual(trip.expenses.map((expense) => expense.title), ['高速道路代', 'ガソリン代', '高速道路代']);
    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.equal(result.commonTotal, 5500);
    assert.deepEqual(pick(result, 'paid'), [3000, 2500]);
  });

  test('費用を削除すると総額から除かれる', () => {
    const trip = removeExpense(createSampleTrip(), 'e1'); // 高速道路代 14000 円
    assert.equal(trip.expenses.length, 4);
    const result = calculateSettlement(trip);
    assertInvariants(result);
    assert.equal(result.commonTotal, 11600);
  });
});

describe('交通費の指定', () => {
  test('交通費として扱う候補は高速道路代とガソリン代で、どちらも費目の候補に含まれる', () => {
    assert.deepEqual([...TRANSPORT_PRESETS], ['高速道路代', 'ガソリン代']);
    for (const title of TRANSPORT_PRESETS) assert.ok(EXPENSE_PRESETS.includes(title));
  });

  test('isTransportTitle は、交通費の候補と一致する費目だけを交通費と判定する', () => {
    assert.equal(isTransportTitle('高速道路代'), true);
    assert.equal(isTransportTitle(' ガソリン代 '), true);
    for (const title of ['駐車場代', 'レンタカー代', '1day保険', '高速', '高速道路代（往路）', '', undefined, null, 42]) {
      assert.equal(isTransportTitle(title), false, `費目: ${String(title)}`);
    }
  });

  test('費目を交通費の候補にすると交通費になり、それ以外の候補にすると交通費以外になる', () => {
    let trip = addExpense(createSampleTrip()); // e6: 費目は空、交通費以外
    trip = setExpenseTitle(trip, 'e6', 'ガソリン代');
    assert.deepEqual(trip.expenses.at(-1), { id: 'e6', title: 'ガソリン代', amount: 0, payerId: null, isTransport: true });
    trip = setExpenseTitle(trip, 'e6', '駐車場代');
    assert.equal(trip.expenses.at(-1).isTransport, false);
    trip = setExpenseTitle(trip, 'e6', '高速道路代');
    assert.equal(trip.expenses.at(-1).isTransport, true);
  });

  test('候補と一致しない費目では、交通費かどうかの指定を変えない', () => {
    let trip = createSampleTrip();
    // 入力の途中（候補と一致しない文字列）では切り替わらない。
    trip = setExpenseTitle(trip, 'e1', '高速道路代（往路）');
    assert.equal(trip.expenses[0].isTransport, true);
    trip = setExpenseTitle(trip, 'e3', '駐車');
    assert.equal(trip.expenses[2].isTransport, false);
    // 手動で交通費にした費用は、自由な費目に書き換えても交通費のままになる。
    trip = updateExpense(trip, 'e3', { isTransport: true });
    trip = setExpenseTitle(trip, 'e3', 'スキー場の駐車場');
    assert.deepEqual(trip.expenses[2], { id: 'e3', title: 'スキー場の駐車場', amount: 1000, payerId: 'm1', isTransport: true });
  });

  test('交通費の指定を切り替えると、提供者の負担額が変わる', () => {
    const before = calculateSettlement(createSampleTrip());
    // 駐車場代 1000 円も交通費にすると、交通費は 24000 円になる。
    const after = calculateSettlement(updateExpense(createSampleTrip(), 'e3', { isTransport: true }));
    assertInvariants(after);
    assert.equal(after.transportTotal, 24000);
    assert.deepEqual(pick(before, 'commonShare'), [7359, 3525, 7358, 7358]);
    // B = 6400、交通費の均等負担額 6000、D = 3000。提供者 3400 円、それ以外 6400 + 1000 = 7400 円。
    assert.deepEqual(pick(after, 'commonShare'), [7400, 3400, 7400, 7400]);
  });
});

describe('表示名と名前の検査', () => {
  test('名前が未入力の参加者は「参加者N」と表示する', () => {
    const trip = createBlankTrip();
    assert.deepEqual(displayNames(trip), ['参加者1', '参加者2']);
    assert.deepEqual(displayNames(updateMember(trip, 'm2', { name: '  鈴木 ' })), ['参加者1', '鈴木']);
  });

  test('名前の未入力を検出する', () => {
    assert.equal(findNameIssue(createBlankTrip()), NAME_ISSUES.EMPTY);
    assert.equal(findNameIssue(updateMember(createSampleTrip(), 'm1', { name: '   ' })), NAME_ISSUES.EMPTY);
  });

  test('同じ名前の参加者を検出する（前後の空白は無視する）', () => {
    const trip = updateMember(createSampleTrip(), 'm4', { name: ' 佐藤 ' });
    assert.equal(findNameIssue(trip), NAME_ISSUES.DUPLICATE);
  });

  test('名前がそろっていれば不備はない', () => {
    assert.equal(findNameIssue(createSampleTrip()), null);
  });
});

describe('normalizeTrip（保存データなどの検査）', () => {
  test('オブジェクトでない値は、参加者 1 人の空のデータになる', () => {
    for (const raw of [undefined, null, 'text', 42, [], true]) {
      const trip = normalizeTrip(raw);
      assert.equal(trip.schema, TRIP_SCHEMA);
      assert.equal(trip.name, '');
      assert.deepEqual(trip.members, [{ id: 'm1', name: '', isCarOwner: false }]);
      assert.deepEqual(trip.expenses, []);
      assert.deepEqual(trip.carDiscount, { mode: DISCOUNT_MODES.NONE, fixedAmount: 0 });
      assert.deepEqual(trip.lift, { unitPrice: 0, buyerId: null });
      assert.equal(trip.organizerId, null);
      assertInvariants(calculateSettlement(trip));
    }
  });

  test('型の合わない項目を既定値にし、金額を整数にする', () => {
    const trip = normalizeTrip({
      name: 12345,
      members: [{ id: 'm1', name: '佐藤', isCarOwner: 'yes' }, 'x', null, { id: 'm2', name: 99 }],
      carDiscount: { mode: 'bogus', fixedAmount: '３，０００' },
      expenses: [{ id: 'e1', title: null, amount: '14,000', payerId: 'm2' }, 7, { amount: -5, payerId: 'm9' }],
      lift: { unitPrice: 6000.7, buyerId: 'm9' },
      organizerId: 5,
    });
    assert.equal(trip.name, '');
    assert.deepEqual(trip.members, [
      { id: 'm1', name: '佐藤', isCarOwner: false },
      { id: 'm2', name: '', isCarOwner: false },
    ]);
    assert.deepEqual(trip.carDiscount, { mode: DISCOUNT_MODES.NONE, fixedAmount: 3000 });
    assert.deepEqual(trip.expenses, [
      { id: 'e1', title: '', amount: 14000, payerId: 'm2', isTransport: false },
      { id: 'e2', title: '', amount: 0, payerId: null, isTransport: false },
    ]);
    assert.deepEqual(trip.lift, { unitPrice: 6000, buyerId: null });
    assert.equal(trip.organizerId, null);
    assertInvariants(calculateSettlement(trip));
  });

  test('id の欠落や重複を、ほかの id と重ならない値で補う', () => {
    const trip = normalizeTrip({
      members: [{ name: 'A' }, { id: 'm1', name: 'B' }, { id: 'm1', name: 'C' }, { id: '<b>', name: 'D' }],
      expenses: [{ id: 'e3', amount: 100, payerId: 'm1' }, { id: 'e3', amount: 200, payerId: 'm1' }],
    });
    const memberIds = trip.members.map((member) => member.id);
    assert.equal(new Set(memberIds).size, 4);
    assert.ok(memberIds.every((id) => /^m\d+$/.test(id)));
    // 元データで m1 を持っていた最初の参加者（B）が m1 のままになる。
    assert.equal(trip.members.find((member) => member.id === 'm1').name, 'B');
    assert.deepEqual(trip.expenses.map((expense) => expense.id), ['e3', 'e4']);
    assert.deepEqual(trip.expenses.map((expense) => expense.payerId), ['m1', 'm1']);
  });

  test('交通費かどうかの指定がない費用は、費目から補う', () => {
    const trip = normalizeTrip({
      members: [{ id: 'm1', name: '佐藤' }],
      expenses: [
        { id: 'e1', title: '高速道路代', amount: 14000, payerId: 'm1' },
        { id: 'e2', title: 'ガソリン代', amount: 9000, payerId: 'm1', isTransport: 'yes' },
        { id: 'e3', title: '駐車場代', amount: 1000, payerId: 'm1' },
        { id: 'e4', title: '高速道路代', amount: 500, payerId: 'm1', isTransport: false },
        { id: 'e5', title: '買い出し', amount: 2000, payerId: 'm1', isTransport: true },
      ],
    });
    assert.deepEqual(trip.expenses.map((expense) => expense.isTransport), [true, true, false, false, true]);
  });

  test('長すぎる文字列は上限の長さに切り詰める', () => {
    const trip = normalizeTrip({
      name: 'あ'.repeat(100),
      members: [{ id: 'm1', name: 'い'.repeat(100) }],
      expenses: [{ id: 'e1', title: 'う'.repeat(100), amount: 1 }],
    });
    assert.equal(trip.name.length, 35);
    assert.equal(trip.members[0].name.length, 18);
    assert.equal(trip.expenses[0].title.length, 30);
  });
});
