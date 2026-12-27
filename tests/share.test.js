import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { calculateSettlement } from '../js/calculator.js';
import { buildShareText } from '../js/share.js';
import { createBlankTrip, createSampleTrip, updateExpense, updateMember } from '../js/trip.js';

const share = (trip) => buildShareText(trip, calculateSettlement(trip));

describe('buildShareText（LINE 用の文面）', () => {
  test('走行会名称、費用内訳、会社補助金額、個人別負担額、送金の一覧を含む', () => {
    assert.equal(
      share(createSampleTrip()),
      [
        '🏂 ネコマ走行会 精算のお願い',
        '',
        '高速道路代　¥14,000',
        'ガソリン代　¥9,000',
        '駐車場代　¥1,000',
        '1day保険　¥800',
        '1day保険　¥800',
        'リフト券　¥24,000',
        '会社補助　−¥12,000',
        '負担合計　¥37,600',
        '',
        '【個人負担額】',
        '佐藤　¥10,359',
        '鈴木　¥6,525',
        '田中　¥10,358',
        '高橋　¥10,358',
        '',
        '【当日の送金】',
        '高橋 → 鈴木　¥10,400',
        '田中 → 鈴木　¥6,100',
        '田中 → 佐藤　¥3,400',
        '※送金額は100円単位にそろえています',
        '',
        '後日 佐藤が会社補助 ¥12,000 を受領予定（精算に反映済み）',
      ].join('\n'),
    );
  });

  test('リフト券代が 0 円なら、リフト券と会社補助の行を出さない', () => {
    let trip = createBlankTrip();
    trip = updateMember(trip, 'm1', { name: '佐藤' });
    trip = updateMember(trip, 'm2', { name: '鈴木' });
    trip = updateExpense(trip, 'e1', { amount: 5000 });
    assert.equal(
      share(trip),
      [
        '🏂 走行会 精算のお願い',
        '',
        '高速道路代　¥5,000',
        '負担合計　¥5,000',
        '',
        '【個人負担額】',
        '佐藤　¥2,500',
        '鈴木　¥2,500',
        '',
        '【当日の送金】',
        '鈴木 → 佐藤　¥2,500',
      ].join('\n'),
    );
  });

  test('送金が不要なら「送金なし」と書く', () => {
    let trip = createBlankTrip();
    trip = updateMember(trip, 'm1', { name: '佐藤' });
    trip = updateMember(trip, 'm2', { name: '鈴木' });
    const text = share(trip);
    assert.ok(text.endsWith('【当日の送金】\n送金なし'));
  });

  test('費目が空の費用は「共通費用」、名前が空の参加者は「参加者N」と書く', () => {
    let trip = createBlankTrip();
    trip = updateExpense(trip, 'e1', { title: '', amount: 3000 });
    const text = share(trip);
    assert.ok(text.includes('共通費用　¥3,000'));
    assert.ok(text.includes('参加者1　¥1,500'));
    assert.ok(text.includes('参加者2 → 参加者1　¥1,500'));
  });

  test('精算金額が 100 円単位なら、送金額をそろえた旨の注記を出さない', () => {
    let trip = createBlankTrip();
    trip = updateExpense(trip, 'e1', { amount: 5000 });
    assert.ok(!share(trip).includes('100円単位'));
  });

  test('そろえた結果、送金がなくなった場合は「送金なし」の後に注記を出す', () => {
    // 60 円を 2 人で分けると 1 人 30 円。支払 30 円は 100 円単位にそろえると 0 円になる。
    let trip = createBlankTrip();
    trip = updateExpense(trip, 'e1', { amount: 60 });
    const text = share(trip);
    assert.ok(text.includes('参加者1　¥30'));
    assert.ok(text.endsWith('【当日の送金】\n送金なし\n※送金額は100円単位にそろえています'));
  });

  test('金額が 0 円の費用は内訳に出さない', () => {
    const text = share(updateExpense(createSampleTrip(), 'e3', { amount: 0 }));
    assert.ok(!text.includes('駐車場代'));
  });
});
