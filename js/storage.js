/**
 * 走行会データの保存と復元。保存先は、このブラウザの localStorage だけ。
 *
 * GitHub Pages では同じアカウントの別ページと保存領域を共有するため、
 * キーには接頭辞 "snowsplit:" を付ける。
 *
 * 保存データの形式の版（TRIP_SCHEMA）が上がっても、キーは変えない。
 * 古い版のデータは、読み込み時に normalizeTrip が現在の形式に直す。
 */

import { normalizeTrip } from './trip.js';

export const STORAGE_KEY = 'snowsplit:trip:v1';

/** localStorage を返す。ブラウザの設定で使えない場合は null。 */
function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * 保存済みの走行会を読み込む。
 * 保存データがない場合、読めない場合、壊れている場合は null を返す。
 * 読めたデータは normalizeTrip で有効な形にして返す。
 *
 * @param {Pick<Storage, 'getItem'> | null} [storage]
 * @returns {import('./trip.js').Trip | null}
 */
export function loadTrip(storage = defaultStorage()) {
  try {
    const text = storage?.getItem(STORAGE_KEY);
    if (!text) return null;
    const data = JSON.parse(text);
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
    return normalizeTrip(data);
  } catch {
    return null;
  }
}

/**
 * 走行会を保存する。
 *
 * @param {import('./trip.js').Trip} trip
 * @param {Pick<Storage, 'setItem'> | null} [storage]
 * @returns {boolean} 保存できたら true。容量不足や設定で保存できなければ false
 */
export function saveTrip(trip, storage = defaultStorage()) {
  try {
    if (!storage) return false;
    storage.setItem(STORAGE_KEY, JSON.stringify(trip));
    return true;
  } catch {
    return false;
  }
}
