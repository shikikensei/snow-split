import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  allocateByLargestRemainder,
  calculateSettlement,
  DISCOUNT_MODES,
  ISSUES,
  MAX_AMOUNT,
  splitCommonCost,
  splitEvenly,
  suggestTransfers,
  toYen,
} from '../js/calculator.js';
import { assertInvariants, makeInput, mulberry32, sum } from './helpers.js';

const { NONE, FULL, HALF, FIXED } = DISCOUNT_MODES;

const pick = (result, key) => result.members.map((member) => member[key]);

describe('toYen（金額の正規化）', () => {
  test('0 以上の整数はそのまま返す', () => {
    assert.equal(toYen(0), 0);
    assert.equal(toYen(1), 1);
    assert.equal(toYen(14000), 14000);
  });

  test('数字の文字列、全角数字、桁区切りを受け付ける', () => {
    assert.equal(toYen('9000'), 9000);
    assert.equal(toYen('14,000'), 14000);
    assert.equal(toYen('１２，０００'), 12000);
    assert.equal(toYen(' 800 '), 800);
  });

  test('1 円未満は切り捨てる', () => {
    assert.equal(toYen(1500.9), 1500);
    assert.equal(toYen('300.5'), 300);
    assert.equal(toYen(0.99), 0);
  });

  test('不正な値、未入力、負の値は 0 にする', () => {
    for (const value of [undefined, null, '', '   ', 'abc', '12abc', '1e5', '-500', -500, NaN, Infinity, -Infinity, true, {}, [], [100]]) {
      assert.equal(toYen(value), 0, `入力: ${String(value)}`);
    }
  });

  test('上限を超える金額は上限にそろえる', () => {
    assert.equal(toYen(MAX_AMOUNT), MAX_AMOUNT);
    assert.equal(toYen(MAX_AMOUNT + 1), MAX_AMOUNT);
    assert.equal(toYen('999999999999'), MAX_AMOUNT);
  });
});

describe('allocateByLargestRemainder（最大剰余法）', () => {
  test('割り切れる場合は理論値どおりに配る', () => {
    assert.deepEqual(allocateByLargestRemainder(12000, [12000, 12000, 12000, 12000], 4), [3000, 3000, 3000, 3000]);
  });

  test('余りは端数の大きい人から 1 円ずつ配る', () => {
    // 理論値は 1.5 円、2.75 円、0.75 円。切り捨てると 1、2、0 で 2 円余る。
    assert.deepEqual(allocateByLargestRemainder(5, [6, 11, 3], 4), [1, 3, 1]);
  });

  test('端数が同じなら登録順に配る', () => {
    assert.deepEqual(allocateByLargestRemainder(10, [10, 10, 10], 3), [4, 3, 3]);
    assert.deepEqual(allocateByLargestRemainder(11, [11, 11, 11], 3), [4, 4, 3]);
  });

  test('0 円と 0 人を扱える', () => {
    assert.deepEqual(allocateByLargestRemainder(0, [0, 0], 2), [0, 0]);
    assert.deepEqual(allocateByLargestRemainder(0, [], 0), []);
  });
});

describe('splitEvenly（均等割り）', () => {
  test('合計が一致し、差は 1 円以内になる', () => {
    assert.deepEqual(splitEvenly(10000, 3), [3334, 3333, 3333]);
    assert.deepEqual(splitEvenly(7502, 3), [2501, 2501, 2500]);
    assert.deepEqual(splitEvenly(1, 4), [1, 0, 0, 0]);
    assert.deepEqual(splitEvenly(500, 1), [500]);
  });
});

describe('splitCommonCost（共通費用の分担）', () => {
  // 引数は (共通費用総額, うち交通費, 提供者かどうか, 負担軽減ルール, 定額割引の金額)。
  describe('共通費用がすべて交通費の場合', () => {
    test('傾斜なしは均等割りになる', () => {
      assert.deepEqual(splitCommonCost(12000, 12000, [false, true, false, false], NONE), [3000, 3000, 3000, 3000]);
    });

    test('全額免除は提供者の負担を 0 円にし、残りの参加者で分ける', () => {
      assert.deepEqual(splitCommonCost(12000, 12000, [false, true, false, false], FULL), [4000, 0, 4000, 4000]);
    });

    test('半額免除は提供者の負担を均等負担額の 50% にする', () => {
      assert.deepEqual(splitCommonCost(12000, 12000, [false, true, false, false], HALF), [3500, 1500, 3500, 3500]);
    });

    test('定額割引は指定金額だけ提供者の負担を減らす', () => {
      assert.deepEqual(splitCommonCost(12000, 12000, [true, false, false, false], FIXED, 1500), [1500, 3500, 3500, 3500]);
    });

    test('定額割引は均等負担額を上限とする', () => {
      assert.deepEqual(splitCommonCost(12000, 12000, [true, false, false, false], FIXED, 3000), [0, 4000, 4000, 4000]);
      assert.deepEqual(splitCommonCost(12000, 12000, [true, false, false, false], FIXED, 5000), [0, 4000, 4000, 4000]);
      // 均等負担額が 3333.33… 円でも、提供者の負担はマイナスにならない。
      assert.deepEqual(splitCommonCost(10000, 10000, [true, false, false], FIXED, 5000), [0, 5000, 5000]);
      assert.deepEqual(splitCommonCost(10000, 10000, [true, false, false], FIXED, 3334), [0, 5000, 5000]);
    });

    test('定額割引が均等負担額をわずかに下回る場合は、端数の大きい側に 1 円を配る', () => {
      // C = 10000: 提供者 0.33… 円、それ以外 4999.83… 円。余り 2 円は端数の大きい 2 人に配る。
      assert.deepEqual(splitCommonCost(10000, 10000, [true, false, false], FIXED, 3333), [0, 5000, 5000]);
      // C = 10001: 提供者 0.66… 円、それ以外 5000.16… 円。余り 1 円は提供者に配る。
      assert.deepEqual(splitCommonCost(10001, 10001, [true, false, false], FIXED, 3333), [1, 5000, 5000]);
    });

    test('定額割引が 0 円なら均等割りになる', () => {
      assert.deepEqual(splitCommonCost(12000, 12000, [true, false, false, false], FIXED, 0), [3000, 3000, 3000, 3000]);
    });

    test('提供者が複数人でも同じ軽減ルールを全員に適用する', () => {
      // B = 4000、D = 2000。提供者以外は 4000 + 2 × 2000 / 3 = 5333.33… 円。
      assert.deepEqual(splitCommonCost(20000, 20000, [true, true, false, false, false], HALF), [2000, 2000, 5334, 5333, 5333]);
      assert.deepEqual(splitCommonCost(30000, 30000, [true, false, false, true, false, false], FULL), [0, 7500, 7500, 0, 7500, 7500]);
      assert.deepEqual(splitCommonCost(30000, 30000, [true, false, false, true, false, false], FIXED, 1000), [4000, 5500, 5500, 4000, 5500, 5500]);
    });

    test('割り切れない金額でも合計が一致する', () => {
      // B = 6400、D = 3200。提供者以外は 6400 + 3200 / 3 = 7466.66… 円。
      assert.deepEqual(splitCommonCost(25600, 25600, [false, true, false, false], HALF), [7467, 3200, 7467, 7466]);
      // B = 3333.66…、D = 1666.83…。提供者は 1666.83…、それ以外は 4167.08… 円。
      assert.deepEqual(splitCommonCost(10001, 10001, [true, false, false], HALF), [1667, 4167, 4167]);
    });
  });

  describe('交通費以外の共通費用がある場合', () => {
    test('全額免除で 0 円になるのは交通費の負担だけで、それ以外は提供者も均等に負担する', () => {
      // 交通費 12000、それ以外 4000。提供者は 4000 / 4 = 1000 円、ほかは 1000 + 12000 / 3 = 5000 円。
      assert.deepEqual(splitCommonCost(16000, 12000, [false, true, false, false], FULL), [5000, 1000, 5000, 5000]);
    });

    test('半額免除は交通費の均等負担額の 50% を軽減する（サンプルデータ）', () => {
      // 交通費 23000、それ以外 2600。B = 6400、交通費の均等負担額 5750、D = 2875。
      // 提供者は 6400 − 2875 = 3525 円、ほかは 6400 + 2875 / 3 = 7358.33… 円。
      assert.deepEqual(splitCommonCost(25600, 23000, [false, true, false, false], HALF), [7359, 3525, 7358, 7358]);
    });

    test('定額割引は交通費の均等負担額を上限とする', () => {
      // 交通費 8000（均等負担額 2000）、それ以外 8000。指定 5000 円でも軽減は 2000 円まで。
      assert.deepEqual(splitCommonCost(16000, 8000, [true, false, false, false], FIXED, 5000), [2000, 4667, 4667, 4666]);
      assert.deepEqual(splitCommonCost(16000, 8000, [true, false, false, false], FIXED, 2000), [2000, 4667, 4667, 4666]);
      assert.deepEqual(splitCommonCost(16000, 8000, [true, false, false, false], FIXED, 1500), [2500, 4500, 4500, 4500]);
    });

    test('交通費が 0 円なら、どのルールでも均等割りになる', () => {
      for (const mode of [NONE, FULL, HALF, FIXED]) {
        assert.deepEqual(splitCommonCost(12000, 0, [false, true, false, false], mode, 2000), [3000, 3000, 3000, 3000]);
      }
    });

    test('提供者の負担は、交通費以外の均等負担額を下回らない', () => {
      // 交通費 9000、それ以外 3000。全額免除でも提供者は 3000 / 3 = 1000 円を負担する。
      assert.deepEqual(splitCommonCost(12000, 9000, [true, false, false], FULL), [1000, 5500, 5500]);
    });

    test('交通費が共通費用総額を超える指定は、総額までとして扱う', () => {
      assert.deepEqual(splitCommonCost(12000, 99999, [false, true, false, false], FULL), [4000, 0, 4000, 4000]);
    });
  });

  test('提供者が 0 人または全員なら、どのルールでも均等割りになる', () => {
    for (const mode of [NONE, FULL, HALF, FIXED]) {
      assert.deepEqual(splitCommonCost(9000, 9000, [false, false, false], mode, 2000), [3000, 3000, 3000]);
      assert.deepEqual(splitCommonCost(9000, 9000, [true, true, true], mode, 2000), [3000, 3000, 3000]);
    }
  });

  test('知らないルール名は傾斜なしとして扱う', () => {
    assert.deepEqual(splitCommonCost(9000, 9000, [true, false, false], 'unknown'), [3000, 3000, 3000]);
    assert.deepEqual(splitCommonCost(9000, 9000, [true, false, false], undefined), [3000, 3000, 3000]);
  });
});

describe('suggestTransfers（送金の提案）', () => {
  test('支払額が最大の人から受取額が最大の人へ送る', () => {
    assert.deepEqual(suggestTransfers([3333, 16800, -9667, -10466]), [
      { from: 3, to: 1, amount: 10466 },
      { from: 2, to: 1, amount: 6334 },
      { from: 2, to: 0, amount: 3333 },
    ]);
  });

  test('全員の残高が 0 なら送金は不要', () => {
    assert.deepEqual(suggestTransfers([0, 0, 0]), []);
    assert.deepEqual(suggestTransfers([]), []);
  });

  test('金額が一致する相手同士は 1 回の送金で済む', () => {
    assert.deepEqual(suggestTransfers([5000, 3000, -5000, -3000]), [
      { from: 2, to: 0, amount: 5000 },
      { from: 3, to: 1, amount: 3000 },
    ]);
  });

  test('送金件数は、残高が 0 でない人数 − 1 以下になる', () => {
    const balances = [9000, 1, -3000, -3000, -3001, 0];
    const transfers = suggestTransfers(balances);
    assert.ok(transfers.length <= 4);
    assert.equal(sum(transfers.map((transfer) => transfer.amount)), 9001);
  });
});

describe('calculateSettlement（精算）', () => {
  test('通常の均等割り', () => {
    const result = calculateSettlement(makeInput({ count: 4, expenses: [[12000, 1]] }));
    assertInvariants(result);
    assert.equal(result.commonTotal, 12000);
    assert.equal(result.grandTotal, 12000);
    assert.equal(result.averagePerPerson, 3000);
    assert.deepEqual(pick(result, 'due'), [3000, 3000, 3000, 3000]);
    assert.deepEqual(pick(result, 'balance'), [9000, -3000, -3000, -3000]);
    assert.deepEqual(result.transfers, [
      { fromId: 'm2', toId: 'm1', amount: 3000 },
      { fromId: 'm3', toId: 'm1', amount: 3000 },
      { fromId: 'm4', toId: 'm1', amount: 3000 },
    ]);
    assert.equal(result.isComplete, true);
    assert.deepEqual(result.issues, []);
  });

  test('自家用車提供者の全額免除', () => {
    const result = calculateSettlement(makeInput({ count: 4, owners: [2], mode: FULL, expenses: [[12000, 2]] }));
    assertInvariants(result);
    assert.equal(result.carOwnerCount, 1);
    assert.deepEqual(pick(result, 'commonShare'), [4000, 0, 4000, 4000]);
    assert.deepEqual(pick(result, 'balance'), [-4000, 12000, -4000, -4000]);
    assert.equal(result.transfers.length, 3);
  });

  test('自家用車提供者の半額免除（サンプルデータ）', () => {
    const result = calculateSettlement(
      makeInput({
        count: 4,
        owners: [2],
        mode: HALF,
        expenses: [[14000, 2, true], [9000, 2, true], [1000, 1, false], [800, 1, false], [800, 3, false]],
        unitPrice: 6000,
        buyer: 1,
        organizer: 1,
      }),
    );
    assertInvariants(result);
    assert.equal(result.commonTotal, 25600);
    assert.equal(result.transportTotal, 23000); // 高速道路代 14000 + ガソリン代 9000
    assert.equal(result.liftGross, 24000);
    assert.equal(result.subsidy, 12000);
    assert.equal(result.liftNet, 12000);
    assert.equal(result.grandTotal, 37600);
    assert.equal(result.averagePerPerson, 9400);
    assert.deepEqual(pick(result, 'commonShare'), [7359, 3525, 7358, 7358]);
    assert.deepEqual(pick(result, 'liftShare'), [3000, 3000, 3000, 3000]);
    assert.deepEqual(pick(result, 'due'), [10359, 6525, 10358, 10358]);
  });

  test('自家用車提供者の定額割引', () => {
    const result = calculateSettlement(
      makeInput({ count: 4, owners: [1], mode: FIXED, fixedAmount: 1500, expenses: [[12000, 1]] }),
    );
    assertInvariants(result);
    assert.deepEqual(pick(result, 'commonShare'), [1500, 3500, 3500, 3500]);
    assert.deepEqual(pick(result, 'balance'), [10500, -3500, -3500, -3500]);
  });

  test('定額割引が均等負担額を超える場合は全額免除と同じ結果になる', () => {
    const fixed = calculateSettlement(
      makeInput({ count: 4, owners: [1], mode: FIXED, fixedAmount: 5000, expenses: [[12000, 1]] }),
    );
    const full = calculateSettlement(makeInput({ count: 4, owners: [1], mode: FULL, expenses: [[12000, 1]] }));
    assertInvariants(fixed);
    assert.deepEqual(pick(fixed, 'commonShare'), [0, 4000, 4000, 4000]);
    assert.deepEqual(pick(fixed, 'commonShare'), pick(full, 'commonShare'));
  });

  test('自家用車提供者が複数人の場合', () => {
    const result = calculateSettlement(
      makeInput({ count: 5, owners: [1, 2], mode: HALF, expenses: [[12000, 1], [8000, 2]] }),
    );
    assertInvariants(result);
    assert.equal(result.carOwnerCount, 2);
    assert.deepEqual(pick(result, 'commonShare'), [2000, 2000, 5334, 5333, 5333]);
    assert.deepEqual(pick(result, 'balance'), [10000, 6000, -5334, -5333, -5333]);
  });

  test('全員が自家用車提供者の場合は均等割りになる', () => {
    const result = calculateSettlement(
      makeInput({ count: 3, owners: [1, 2, 3], mode: FULL, expenses: [[9000, 1]] }),
    );
    assertInvariants(result);
    assert.equal(result.carOwnerCount, 3);
    assert.deepEqual(pick(result, 'commonShare'), [3000, 3000, 3000]);
  });

  test('立替者が複数人の場合（サンプルデータ）', () => {
    const result = calculateSettlement(
      makeInput({
        count: 4,
        owners: [2],
        mode: HALF,
        expenses: [[14000, 2, true], [9000, 2, true], [1000, 1, false], [800, 1, false], [800, 3, false]],
        unitPrice: 6000,
        buyer: 1,
        organizer: 1,
      }),
    );
    assertInvariants(result);
    // 佐藤（m1）はリフト券 24000 円、駐車場代、保険を立て替え、会社補助 12000 円を後日受け取る。
    assert.deepEqual(pick(result, 'paid'), [25800, 23000, 800, 0]);
    assert.deepEqual(pick(result, 'subsidyReceivable'), [12000, 0, 0, 0]);
    assert.deepEqual(pick(result, 'balance'), [3441, 16475, -9558, -10358]);
    assert.deepEqual(result.transfers, [
      { fromId: 'm4', toId: 'm2', amount: 10358 },
      { fromId: 'm3', toId: 'm2', amount: 6117 },
      { fromId: 'm3', toId: 'm1', amount: 3441 },
    ]);
  });

  test('リフト券購入者と幹事が異なる場合、幹事は補助金の分を購入者に支払う', () => {
    const result = calculateSettlement(makeInput({ count: 3, unitPrice: 5000, buyer: 2, organizer: 1 }));
    assertInvariants(result);
    assert.equal(result.liftGross, 15000);
    assert.equal(result.subsidy, 7500);
    assert.deepEqual(pick(result, 'liftShare'), [2500, 2500, 2500]);
    assert.deepEqual(pick(result, 'paid'), [0, 15000, 0]);
    assert.deepEqual(pick(result, 'subsidyReceivable'), [7500, 0, 0]);
    // 幹事（m1）: 0 − 2500 − 7500、購入者（m2）: 15000 − 2500、m3: 0 − 2500
    assert.deepEqual(pick(result, 'balance'), [-10000, 12500, -2500]);
    assert.deepEqual(result.transfers, [
      { fromId: 'm1', toId: 'm2', amount: 10000 },
      { fromId: 'm3', toId: 'm2', amount: 2500 },
    ]);
  });

  test('リフト券代が 0 円の場合は、購入者と幹事が未選択でも精算できる', () => {
    const result = calculateSettlement(
      makeInput({ count: 3, expenses: [[9000, 1]], unitPrice: 0, buyer: null, organizer: null }),
    );
    assertInvariants(result);
    assert.equal(result.liftGross, 0);
    assert.equal(result.subsidy, 0);
    assert.equal(result.liftNet, 0);
    assert.deepEqual(pick(result, 'liftShare'), [0, 0, 0]);
    assert.deepEqual(pick(result, 'due'), [3000, 3000, 3000]);
    assert.equal(result.isComplete, true);
  });

  test('割り切れない金額の場合も合計が一致する', () => {
    const result = calculateSettlement(
      makeInput({ count: 3, expenses: [[10000, 1]], unitPrice: 5001, buyer: 1, organizer: 1 }),
    );
    assertInvariants(result);
    assert.deepEqual(pick(result, 'commonShare'), [3334, 3333, 3333]);
    // L = 15003、S = floor(15003 × 0.5) = 7501、補助適用後は 7502 円。
    assert.equal(result.liftGross, 15003);
    assert.equal(result.subsidy, 7501);
    assert.equal(result.liftNet, 7502);
    assert.deepEqual(pick(result, 'liftShare'), [2501, 2501, 2500]);
    assert.deepEqual(pick(result, 'due'), [5835, 5834, 5833]);
    assert.equal(result.grandTotal, 17502);
    assert.equal(result.averagePerPerson, 5834);
    assert.deepEqual(pick(result, 'balance'), [11667, -5834, -5833]);
  });

  test('参加者が 1 人の場合は全額を本人が負担し、送金は発生しない', () => {
    const result = calculateSettlement(
      makeInput({ count: 1, owners: [1], mode: FULL, expenses: [[5000, 1]], unitPrice: 6000, buyer: 1, organizer: 1 }),
    );
    assertInvariants(result);
    assert.equal(result.memberCount, 1);
    assert.deepEqual(pick(result, 'commonShare'), [5000]);
    assert.deepEqual(pick(result, 'liftShare'), [3000]);
    assert.deepEqual(pick(result, 'due'), [8000]);
    assert.deepEqual(pick(result, 'paid'), [11000]);
    assert.deepEqual(pick(result, 'balance'), [0]);
    assert.deepEqual(result.transfers, []);
  });

  test('費用がすべて 0 円の場合は負担も送金も 0 になる', () => {
    const result = calculateSettlement(makeInput({ count: 3, owners: [1], mode: HALF, expenses: [[0, 1], [0, null]] }));
    assertInvariants(result);
    assert.equal(result.grandTotal, 0);
    assert.deepEqual(pick(result, 'due'), [0, 0, 0]);
    assert.deepEqual(result.transfers, []);
    assert.equal(result.isComplete, true);
  });

  test('リフト券代には自家用車提供者の傾斜を適用しない', () => {
    const result = calculateSettlement(
      makeInput({ count: 4, owners: [2], mode: FULL, expenses: [[12000, 2]], unitPrice: 6000 }),
    );
    assertInvariants(result);
    assert.deepEqual(pick(result, 'liftShare'), [3000, 3000, 3000, 3000]);
    assert.deepEqual(pick(result, 'due'), [7000, 3000, 7000, 7000]);
  });

  test('会社補助金の受取予定額は幹事だけに計上する', () => {
    const result = calculateSettlement(makeInput({ count: 4, unitPrice: 6000, buyer: 1, organizer: 3 }));
    assertInvariants(result);
    assert.deepEqual(pick(result, 'subsidyReceivable'), [0, 0, 12000, 0]);
  });
});

describe('calculateSettlement（割引の対象は交通費）', () => {
  test('割引の対象は交通費だけで、それ以外の共通費用は全員で均等に分ける', () => {
    // 交通費 12000 円（m2 が立替）、それ以外 4000 円（m1 が立替）。m2 が提供者で全額免除。
    const result = calculateSettlement(
      makeInput({ count: 4, owners: [2], mode: FULL, expenses: [[12000, 2, true], [4000, 1, false]] }),
    );
    assertInvariants(result);
    assert.equal(result.commonTotal, 16000);
    assert.equal(result.transportTotal, 12000);
    assert.deepEqual(pick(result, 'commonShare'), [5000, 1000, 5000, 5000]);
    assert.deepEqual(pick(result, 'paid'), [4000, 12000, 0, 0]);
    assert.deepEqual(pick(result, 'balance'), [-1000, 11000, -5000, -5000]);
  });

  test('交通費に指定した費用がなければ、提供者がいても均等割りになる', () => {
    for (const mode of [FULL, HALF, FIXED]) {
      const result = calculateSettlement(
        makeInput({ count: 4, owners: [2], mode, fixedAmount: 2000, expenses: [[12000, 2, false]] }),
      );
      assertInvariants(result);
      assert.equal(result.transportTotal, 0);
      assert.deepEqual(pick(result, 'commonShare'), [3000, 3000, 3000, 3000]);
    }
  });

  test('定額割引は交通費の均等負担額を上限とする', () => {
    const result = calculateSettlement(
      makeInput({
        count: 4,
        owners: [1],
        mode: FIXED,
        fixedAmount: 5000,
        expenses: [[8000, 1, true], [8000, 2, false]],
      }),
    );
    assertInvariants(result);
    assert.deepEqual(pick(result, 'commonShare'), [2000, 4667, 4667, 4666]);
  });

  test('金額が 0 円の交通費だけなら均等割りになる', () => {
    const result = calculateSettlement(
      makeInput({ count: 3, owners: [1], mode: FULL, expenses: [[0, 1, true], [9000, 2, false]] }),
    );
    assertInvariants(result);
    assert.equal(result.transportTotal, 0);
    assert.deepEqual(pick(result, 'commonShare'), [3000, 3000, 3000]);
  });

  test('交通費の指定は true のときだけ有効とし、それ以外の値は交通費にしない', () => {
    for (const isTransport of [undefined, null, 'true', 1, {}, false]) {
      const result = calculateSettlement({
        members: [{ id: 'm1' }, { id: 'm2', isCarOwner: true }, { id: 'm3' }],
        carDiscount: { mode: FULL },
        expenses: [{ amount: 9000, payerId: 'm2', isTransport }],
      });
      assertInvariants(result);
      assert.equal(result.transportTotal, 0, `isTransport: ${String(isTransport)}`);
      assert.deepEqual(pick(result, 'commonShare'), [3000, 3000, 3000]);
    }
  });
});

describe('calculateSettlement（不正入力と未入力）', () => {
  test('不正な金額は 0 円として扱い、NaN や Infinity を出さない', () => {
    const result = calculateSettlement({
      members: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }],
      expenses: [
        { amount: null, payerId: 'm1' },
        { amount: undefined, payerId: 'm1' },
        { amount: '', payerId: 'm1' },
        { amount: 'abc', payerId: 'm1' },
        { amount: NaN, payerId: 'm1' },
        { amount: -500, payerId: 'm1' },
        { amount: Infinity, payerId: 'm1' },
        { amount: {}, payerId: 'm1' },
        { amount: '１，５００', payerId: 'm1' },
        { amount: 1500.9, payerId: 'm2' },
        null,
        'x',
      ],
      carDiscount: { mode: 'unknown', fixedAmount: NaN },
      lift: { unitPrice: 'abc', buyerId: 'm1' },
      organizerId: 'm1',
    });
    assertInvariants(result);
    assert.equal(result.commonTotal, 3000);
    assert.equal(result.liftGross, 0);
    assert.deepEqual(pick(result, 'commonShare'), [1000, 1000, 1000]);
    assert.deepEqual(pick(result, 'paid'), [1500, 1500, 0]);
    assert.equal(result.isComplete, true);
  });

  test('金額のある共通費用に立替者がいなければ、送金を提案しない', () => {
    for (const payerId of [null, undefined, 'zz', 3]) {
      const result = calculateSettlement({
        members: [{ id: 'm1' }, { id: 'm2' }],
        expenses: [{ amount: 4000, payerId }],
      });
      assertInvariants(result);
      assert.deepEqual(result.issues, [ISSUES.EXPENSE_PAYER_MISSING]);
      assert.equal(result.isComplete, false);
      assert.deepEqual(result.transfers, []);
      // 負担額は立替者に関係なく決まるため、未選択でも返す。
      assert.deepEqual(pick(result, 'due'), [2000, 2000]);
    }
  });

  test('金額が 0 円の共通費用は、立替者が未選択でも不備にしない', () => {
    const result = calculateSettlement({
      members: [{ id: 'm1' }, { id: 'm2' }],
      expenses: [{ amount: 0, payerId: null }, { amount: '', payerId: 'zz' }],
    });
    assertInvariants(result);
    assert.equal(result.isComplete, true);
  });

  test('リフト券代があるのに一括購入者または幹事がいなければ、送金を提案しない', () => {
    const noBuyer = calculateSettlement(makeInput({ count: 2, unitPrice: 6000, buyer: null, organizer: 1 }));
    assertInvariants(noBuyer);
    assert.deepEqual(noBuyer.issues, [ISSUES.LIFT_BUYER_MISSING]);
    assert.deepEqual(noBuyer.transfers, []);

    const noOrganizer = calculateSettlement(makeInput({ count: 2, unitPrice: 6000, buyer: 1, organizer: null }));
    assertInvariants(noOrganizer);
    assert.deepEqual(noOrganizer.issues, [ISSUES.ORGANIZER_MISSING]);
    assert.deepEqual(noOrganizer.transfers, []);

    const neither = calculateSettlement(makeInput({ count: 2, unitPrice: 6000, buyer: null, organizer: null }));
    assert.deepEqual(neither.issues, [ISSUES.LIFT_BUYER_MISSING, ISSUES.ORGANIZER_MISSING]);
    assert.deepEqual(pick(neither, 'liftShare'), [3000, 3000]);
  });

  test('入力そのものが欠けていても例外を出さず、すべて 0 で返す', () => {
    for (const input of [undefined, null, {}, { members: 'x' }, { members: [] }, { members: [null], expenses: 'x' }]) {
      const result = calculateSettlement(input);
      assertInvariants(result);
      assert.equal(result.memberCount, 0);
      assert.equal(result.grandTotal, 0);
      assert.equal(result.averagePerPerson, 0);
      assert.deepEqual(result.members, []);
      assert.deepEqual(result.transfers, []);
      assert.deepEqual(result.issues, [ISSUES.NO_MEMBERS]);
    }
  });

  test('参加者以外の項目が省略されていても計算できる', () => {
    const result = calculateSettlement({ members: [{ id: 'm1' }, { id: 'm2' }] });
    assertInvariants(result);
    assert.equal(result.isComplete, true);
    assert.deepEqual(pick(result, 'due'), [0, 0]);
  });

  test('上限の金額でも整数のまま計算できる', () => {
    const result = calculateSettlement(
      makeInput({
        count: 7,
        owners: [1, 4],
        mode: HALF,
        expenses: Array.from({ length: 30 }, (_, i) => [MAX_AMOUNT, (i % 7) + 1]),
        unitPrice: MAX_AMOUNT,
      }),
    );
    assertInvariants(result);
    assert.equal(result.commonTotal, MAX_AMOUNT * 30);
    assert.equal(result.liftGross, MAX_AMOUNT * 7);
  });
});

describe('不変条件（乱数で作った入力）', () => {
  const MODES = [NONE, FULL, HALF, FIXED];

  test('有効な入力 5000 件で不変条件が成り立ち、精算を確定できる', () => {
    const random = mulberry32(20261227);
    const int = (min, max) => min + Math.floor(random() * (max - min + 1));
    for (let i = 0; i < 5000; i++) {
      const count = int(1, 12);
      const owners = [];
      for (let m = 1; m <= count; m++) if (random() < 0.3) owners.push(m);
      const expenses = Array.from({ length: int(0, 8) }, () => [
        random() < 0.1 ? 0 : random() < 0.6 ? int(1, 300) * 100 : int(1, 2_000_000),
        int(1, count),
        random() < 0.6,
      ]);
      const input = makeInput({
        count,
        owners,
        mode: MODES[int(0, 3)],
        fixedAmount: int(0, 20000),
        expenses,
        unitPrice: random() < 0.2 ? 0 : int(1, 20000),
        buyer: int(1, count),
        organizer: int(1, count),
      });
      const result = calculateSettlement(input);
      assertInvariants(result);
      assert.equal(result.isComplete, true);

      // 提供者の負担額は、提供者以外の負担額を上回らない。
      const ownerShares = result.members.filter((_, m) => owners.includes(m + 1)).map((member) => member.commonShare);
      const otherShares = result.members.filter((_, m) => !owners.includes(m + 1)).map((member) => member.commonShare);
      if (ownerShares.length > 0 && otherShares.length > 0) {
        assert.ok(Math.max(...ownerShares) <= Math.min(...otherShares) + 1);
      }
      // 同じ立場の参加者同士の負担額の差は 1 円以内になる。
      for (const shares of [ownerShares, otherShares, pick(result, 'liftShare')]) {
        if (shares.length > 0) assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
      }
    }
  });

  test('不正な値や未選択を混ぜた入力 5000 件でも不変条件が成り立つ', () => {
    const random = mulberry32(42);
    const int = (min, max) => min + Math.floor(random() * (max - min + 1));
    const junk = [undefined, null, '', 'abc', NaN, -1, Infinity, -Infinity, {}, [], '12,345', '５００', 0.5, 1e20];
    const amount = () => (random() < 0.3 ? junk[int(0, junk.length - 1)] : int(0, 500000));
    for (let i = 0; i < 5000; i++) {
      const count = int(0, 8);
      const ids = Array.from({ length: count }, (_, m) => `m${m + 1}`);
      const someone = () => (random() < 0.2 || count === 0 ? [null, undefined, 'zz'][int(0, 2)] : ids[int(0, count - 1)]);
      const result = calculateSettlement({
        members: ids.map((id) => ({ id, isCarOwner: random() < 0.3 })),
        expenses: Array.from({ length: int(0, 6) }, () => ({
          amount: amount(),
          payerId: someone(),
          isTransport: [true, false, undefined, 'x'][int(0, 3)],
        })),
        carDiscount: { mode: random() < 0.2 ? 'bogus' : MODES[int(0, 3)], fixedAmount: amount() },
        lift: { unitPrice: amount(), buyerId: someone() },
        organizerId: someone(),
      });
      assertInvariants(result);
    }
  });
});

describe('docs/calculation.md の計算例', () => {
  // 例1（サンプルデータ）の負担軽減ルールだけを変えた入力。
  const sample = (mode, fixedAmount = 0) =>
    calculateSettlement(
      makeInput({
        count: 4,
        owners: [2],
        mode,
        fixedAmount,
        expenses: [[14000, 2, true], [9000, 2, true], [1000, 1, false], [800, 1, false], [800, 3, false]],
        unitPrice: 6000,
        buyer: 1,
        organizer: 1,
      }),
    );

  test('例2 全額免除', () => {
    const result = sample(FULL);
    assertInvariants(result);
    assert.deepEqual(pick(result, 'commonShare'), [8317, 650, 8317, 8316]);
    assert.deepEqual(pick(result, 'due'), [11317, 3650, 11317, 11316]);
    assert.deepEqual(pick(result, 'balance'), [2483, 19350, -10517, -11316]);
    assert.deepEqual(result.transfers, [
      { fromId: 'm4', toId: 'm2', amount: 11316 },
      { fromId: 'm3', toId: 'm2', amount: 8034 },
      { fromId: 'm3', toId: 'm1', amount: 2483 },
    ]);
  });

  test('例3 定額割引', () => {
    const result = sample(FIXED, 3000);
    assertInvariants(result);
    assert.deepEqual(pick(result, 'commonShare'), [7400, 3400, 7400, 7400]);
    assert.deepEqual(pick(result, 'due'), [10400, 6400, 10400, 10400]);
    assert.deepEqual(pick(result, 'balance'), [3400, 16600, -9600, -10400]);
  });

  test('例4 交通費の均等負担額を超える定額割引', () => {
    assert.deepEqual(sample(FIXED, 10000), sample(FULL));
  });

  test('例5 交通費に指定する費用を増やした場合', () => {
    // 駐車場代 1000 円も交通費にする。D が例3と同じ 3000 円になり、個人別の金額も例3と一致する。
    const result = calculateSettlement(
      makeInput({
        count: 4,
        owners: [2],
        mode: HALF,
        expenses: [[14000, 2, true], [9000, 2, true], [1000, 1, true], [800, 1, false], [800, 3, false]],
        unitPrice: 6000,
        buyer: 1,
        organizer: 1,
      }),
    );
    assertInvariants(result);
    assert.equal(result.transportTotal, 24000);
    assert.deepEqual(pick(result, 'commonShare'), pick(sample(FIXED, 3000), 'commonShare'));
    assert.deepEqual(pick(result, 'balance'), [3400, 16600, -9600, -10400]);
  });

  test('例6 複数の自家用車提供者', () => {
    const result = calculateSettlement(
      makeInput({ count: 5, owners: [1, 2], mode: HALF, expenses: [[12000, 1], [8000, 2]] }),
    );
    assert.deepEqual(result.transfers, [
      { fromId: 'm3', toId: 'm1', amount: 5334 },
      { fromId: 'm4', toId: 'm2', amount: 5333 },
      { fromId: 'm5', toId: 'm1', amount: 4666 },
      { fromId: 'm5', toId: 'm2', amount: 667 },
    ]);
  });

  test('送金件数が最小にならない例', () => {
    // +10 を −6 と −4 から、+9 を −8 と −1 から受け取れば 4 件で済むが、この手順では 5 件になる。
    assert.equal(suggestTransfers([10, 9, -8, -6, -4, -1]).length, 5);
  });
});
