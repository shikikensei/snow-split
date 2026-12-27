import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { loadTrip, saveTrip, STORAGE_KEY } from '../js/storage.js';
import { createSampleTrip, normalizeTrip } from '../js/trip.js';

/** localStorage の代わりに使う、メモリ上の保存先。 */
function memoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    items,
  };
}

describe('saveTrip と loadTrip', () => {
  test('保存したデータを同じ内容で復元できる', () => {
    const storage = memoryStorage();
    const trip = createSampleTrip();
    assert.equal(saveTrip(trip, storage), true);
    assert.deepEqual(loadTrip(storage), trip);
    assert.deepEqual([...storage.items.keys()], [STORAGE_KEY]);
  });

  test('保存データがなければ null を返す', () => {
    assert.equal(loadTrip(memoryStorage()), null);
    assert.equal(loadTrip(memoryStorage({ [STORAGE_KEY]: '' })), null);
  });

  test('壊れた保存データは null を返す', () => {
    for (const text of ['{broken', 'null', '[]', '"text"', '42']) {
      assert.equal(loadTrip(memoryStorage({ [STORAGE_KEY]: text })), null, `保存内容: ${text}`);
    }
  });

  test('形の崩れた保存データは、有効な形に直して復元する', () => {
    const raw = { name: '白馬', members: [{ id: 'm1', name: '佐藤' }], expenses: [{ amount: 'abc', payerId: 'm7' }] };
    const trip = loadTrip(memoryStorage({ [STORAGE_KEY]: JSON.stringify(raw) }));
    assert.deepEqual(trip, normalizeTrip(raw));
    assert.equal(trip.name, '白馬');
    assert.deepEqual(trip.expenses, [{ id: 'e1', title: '', amount: 0, payerId: null }]);
  });

  test('保存先が使えない場合は、例外を出さずに失敗を返す', () => {
    const broken = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(loadTrip(broken), null);
    assert.equal(saveTrip(createSampleTrip(), broken), false);
    assert.equal(loadTrip(null), null);
    assert.equal(saveTrip(createSampleTrip(), null), false);
  });
});
