/**
 * 起動処理。保存済みの走行会を復元し、なければサンプルデータを表示する。
 */

import { loadTrip, saveTrip } from './storage.js';
import { createSampleTrip } from './trip.js';
import { mountApp } from './ui.js';

mountApp({
  trip: loadTrip() ?? createSampleTrip(),
  persist: saveTrip,
});
