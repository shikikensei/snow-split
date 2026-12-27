/**
 * 画面の描画と操作。
 *
 * 入力欄（#edit）は、参加者や費用の追加と削除など、構造が変わる操作のときだけ作り直す。
 * 文字や金額の入力中は作り直さず、計算結果だけを更新する。入力欄を作り直すと、
 * フォーカスと日本語入力の変換中の文字が失われるためである。
 *
 * 操作はイベント委譲で受け取る。ボタンは data-action、入力欄は data-field で役割を示す。
 */

import { calculateSettlement, DISCOUNT_MODES, ISSUES, SUBSIDY_PERCENT, TRANSFER_UNIT } from './calculator.js';
import { formatNumber, formatYen } from './format.js';
import { buildShareText } from './share.js';
import {
  addExpense,
  addMember,
  createBlankTrip,
  createSampleTrip,
  displayNames,
  EXPENSE_PRESETS,
  EXPENSE_TITLE_MAX,
  findNameIssue,
  MEMBER_NAME_MAX,
  NAME_ISSUES,
  removeExpense,
  removeMember,
  setExpenseTitle,
  updateExpense,
  updateMember,
} from './trip.js';

/** 金額の入力欄が受け付ける桁数。 */
const AMOUNT_DIGITS = 8;

const MODE_OPTIONS = [
  [DISCOUNT_MODES.NONE, 'なし'],
  [DISCOUNT_MODES.FULL, '全額免除'],
  [DISCOUNT_MODES.HALF, '半額免除'],
  [DISCOUNT_MODES.FIXED, '定額割引'],
];

const ICON_PATHS = {
  car: 'M3 11l3-6h12l3 6v7H3zM3 11h18M6 18v2m12-2v2M6 14h2m8 0h2',
  user: 'M15 21v-2a6 5 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7m1 4q4 1 4 6',
  bill: 'M5 2h14v20l-4-2-3 2-3-2-4 2zM9 7h6m-6 5h6m-6 4h3',
  pay: 'M3 7h17l-4-4m5 14H4l4 4',
  ticket: 'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM15 6v2m0 3v2m0 3v2',
  copy: 'M9 8h12v14H9zM5 16H3V2h12v2',
};

const icon = (name) =>
  `<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON_PATHS[name]}"/></svg>`;

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]);

const pair = (label, value) => `<div class="pair"><span>${label}</span><b>${value}</b></div>`;

/** 精算金額の表示。プラスは受取、マイナスは支払いとして書く。 */
const signedYen = (amount) => `${amount > 0 ? '受取 ' : amount < 0 ? '支払 ' : ''}${formatYen(Math.abs(amount))}`;

/** 送金額をそろえる単位の表示（「100円単位」）。 */
const UNIT_TEXT = `${formatNumber(TRANSFER_UNIT)}円単位`;

/**
 * 画面を組み立て、操作を受け付ける。
 *
 * @param {object} options
 * @param {import('./trip.js').Trip} options.trip 最初に表示する走行会
 * @param {(trip: import('./trip.js').Trip) => boolean} options.persist 走行会を保存し、成否を返す関数
 */
export function mountApp({ trip: initialTrip, persist }) {
  const $ = (id) => document.getElementById(id);
  const els = {
    saved: $('saved'),
    tripName: $('trip'),
    sum: $('sum'),
    edit: $('edit'),
    result: $('result'),
    jump: $('jump'),
    modal: $('modal'),
    modalBody: $('modal-body'),
    modalClose: $('modal-close'),
  };

  let trip = initialTrip;
  let settlement = calculateSettlement(trip);
  let shareText = '';
  let detailsOpen = false; // 「立替額と当日の精算額」の開閉状態。結果を描き直しても保つ。
  let onConfirm = null; // 確認ダイアログで「続ける」を押したときの処理。

  // ---------- 入力欄 ----------

  const memberOptions = (selectedId) =>
    `<option value="">選択</option>${displayNames(trip)
      .map((name, i) => {
        const { id } = trip.members[i];
        return `<option value="${esc(id)}"${id === selectedId ? ' selected' : ''}>${esc(name)}</option>`;
      })
      .join('')}`;

  const memberSelect = (field, selectedId, label, expenseId) =>
    `<select aria-label="${label}" data-field="${field}"${expenseId ? ` data-id="${esc(expenseId)}"` : ''}>${memberOptions(selectedId)}</select>`;

  const moneyInput = (field, amount, label, expenseId) =>
    `<input class="num" aria-label="${label}" inputmode="numeric" maxlength="10" placeholder="0" autocomplete="off" value="${amount ? formatNumber(amount) : ''}" data-field="${field}"${expenseId ? ` data-id="${esc(expenseId)}"` : ''}>`;

  function memberSection() {
    const { members, carDiscount } = trip;
    const people = members
      .map((member, i) => {
        const id = esc(member.id);
        const remove =
          members.length > 1
            ? `<button class="del" type="button" aria-label="参加者削除" data-action="remove-member" data-id="${id}">×</button>`
            : '';
        return `<div class="person${member.isCarOwner ? ' is-owner' : ''}"><input maxlength="${MEMBER_NAME_MAX}" value="${esc(member.name)}" placeholder="名前" aria-label="参加者${i + 1}" autocomplete="off" data-field="member-name" data-id="${id}"><button class="car${member.isCarOwner ? ' on' : ''}" type="button" title="車両提供" aria-label="車両提供" aria-pressed="${member.isCarOwner}" data-action="toggle-owner" data-id="${id}" data-key="owner:${id}">${icon('car')}</button>${remove}</div>`;
      })
      .join('');
    const modes = MODE_OPTIONS.map(
      ([mode, label]) =>
        `<button class="${carDiscount.mode === mode ? 'active' : ''}" type="button" aria-pressed="${carDiscount.mode === mode}" data-action="set-mode" data-mode="${mode}" data-key="mode:${mode}">${label}</button>`,
    ).join('');
    const fixedAmount =
      carDiscount.mode === DISCOUNT_MODES.FIXED
        ? `<label class="field">提供者1人あたりの割引額（円）${moneyInput('discount-amount', carDiscount.fixedAmount, '割引額')}</label>`
        : '';
    return `<section><h2>${icon('user')}参加メンバー（${members.length}人）<button class="link" type="button" data-action="add-member">＋ 追加</button></h2><div class="people">${people}</div><p class="muted">車のアイコンを押して、自家用車を出した人を選択</p><b>車両提供者の割引</b><div class="modes">${modes}</div>${fixedAmount}<small id="rule"></small></section>`;
  }

  function expenseSection() {
    const rows = trip.expenses
      .map((expense) => {
        const id = esc(expense.id);
        return `<div class="expense"><input aria-label="費目" maxlength="${EXPENSE_TITLE_MAX}" placeholder="費目" list="expense-presets" autocomplete="off" value="${esc(expense.title)}" data-field="expense-title" data-id="${id}">${moneyInput('expense-amount', expense.amount, '金額', expense.id)}${memberSelect('expense-payer', expense.payerId, '立替者', expense.id)}<button class="car${expense.isTransport ? ' on' : ''}" type="button" title="交通費（割引の対象）" aria-label="交通費（割引の対象）" aria-pressed="${expense.isTransport}" data-action="toggle-transport" data-id="${id}">${icon('car')}</button><button class="del" type="button" aria-label="費用削除" data-action="remove-expense" data-id="${id}">×</button></div>`;
      })
      .join('');
    const presets = EXPENSE_PRESETS.map((title) => `<option value="${esc(title)}"></option>`).join('');
    return `<section><h2>${icon('bill')}共通費用<small id="common"></small></h2><div class="expense muted"><span>費目</span><span>金額（円）</span><span>立替者</span></div>${rows}<button class="add" type="button" data-action="add-expense">＋ 費用を追加</button><p class="muted">車のアイコンを押して、割引の対象にする交通費を選択</p><datalist id="expense-presets">${presets}</datalist></section>`;
  }

  function liftSection() {
    const { lift, organizerId } = trip;
    return `<section><h2>${icon('ticket')}リフト券<small>会社補助 ${SUBSIDY_PERCENT}%</small></h2><div class="fields"><label>単価（円）${moneyInput('lift-price', lift.unitPrice, 'リフト券単価')}</label><label>一括購入者${memberSelect('lift-buyer', lift.buyerId, '購入者')}</label></div><p><label class="field">幹事（後日、会社補助を受領）${memberSelect('organizer', organizerId, '幹事')}</label></p><div id="lift"></div></section>`;
  }

  /** 入力欄を作り直す。作り直す前にフォーカスがあったボタンには、フォーカスを戻す。 */
  function renderEditor() {
    const focusKey = els.edit.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
    els.tripName.value = trip.name;
    els.edit.innerHTML = memberSection() + expenseSection() + liftSection();
    if (focusKey) {
      [...els.edit.querySelectorAll('[data-key]')].find((el) => el.dataset.key === focusKey)?.focus();
    }
    refresh();
  }

  // ---------- 計算結果 ----------

  /** 精算結果の代わりに表示する入力不備の文面。不備がなければ空文字。 */
  function findErrorMessage() {
    const nameIssue = findNameIssue(trip);
    if (nameIssue === NAME_ISSUES.EMPTY) return '参加者の名前を入力してください。';
    if (nameIssue === NAME_ISSUES.DUPLICATE) return '同じ名前を区別できるようにしてください。';
    if (settlement.issues.includes(ISSUES.EXPENSE_PAYER_MISSING)) return '共通費用の立替者を選択してください。';
    if (settlement.issues.includes(ISSUES.LIFT_BUYER_MISSING) || settlement.issues.includes(ISSUES.ORGANIZER_MISSING)) {
      return 'リフト券の購入者と幹事を選択してください。';
    }
    return '';
  }

  function ruleText() {
    const { memberCount, carOwnerCount, transportTotal } = settlement;
    if (carOwnerCount === 0) return '提供者未選択のため均等割り';
    if (carOwnerCount === memberCount) return '全員が提供者のため均等割り';
    if (transportTotal === 0) return '交通費が0円のため均等割り';
    const cap = trip.carDiscount.mode === DISCOUNT_MODES.FIXED ? '割引は交通費の均等負担額が上限。' : '';
    return `交通費 ${formatYen(transportTotal)} が対象。${cap}提供者 ${carOwnerCount}人`;
  }

  function renderResult(savedText) {
    const names = displayNames(trip);
    const nameOf = (id) => names[trip.members.findIndex((member) => member.id === id)];
    const { members, transfers, subsidy, isRounded } = settlement;
    const error = findErrorMessage();

    let transferBody;
    if (error) {
      transferBody = `<div class="error">${error}</div>`;
    } else {
      const rows = transfers
        .map(
          ({ fromId, toId, amount }) =>
            `<div class="pay"><span>${esc(nameOf(fromId))}</span><span class="arrow">→</span><span>${esc(nameOf(toId))}</span><b>${formatYen(amount)}</b></div>`,
        )
        .join('');
      // そろえて金額が変わった人がいるときだけ、その旨を出す。
      const rounding = isRounded ? `<p class="muted">送金額は${UNIT_TEXT}にそろえています。</p>` : '';
      const hint =
        subsidy > 0
          ? `<div class="hint">後日、${esc(nameOf(trip.organizerId))}が会社補助 <b>${formatYen(subsidy)}</b> を受領します。上の送金額に反映済みです。</div>`
          : '';
      transferBody = `${rows || '<p>送金はありません</p>'}${rounding}${hint}<button class="primary" type="button" data-action="copy-share">${icon('copy')}　LINE用にコピー</button>`;
    }

    const dueRows = members
      .map(
        (member, i) =>
          `<tr><td>${esc(names[i])}${trip.members[i].isCarOwner ? ` ${icon('car')}` : ''}</td><td>${formatYen(member.commonShare)}</td><td>${formatYen(member.liftShare)}</td><td><b>${formatYen(member.due)}</b></td></tr>`,
      )
      .join('');
    const balanceRows = members
      .map(
        (member, i) =>
          `<tr><td>${esc(names[i])}</td><td>${formatYen(member.paid)}</td><td>${signedYen(member.balance)}</td><td><b>${signedYen(member.roundedBalance)}</b></td></tr>`,
      )
      .join('');
    // 描き直す前の開閉状態を引き継ぐ。入力不備で明細を出していない間は、直前の状態を保つ。
    const currentDetails = els.result.querySelector('details');
    if (currentDetails) detailsOpen = currentDetails.open;
    const details = error
      ? ''
      : `<details${detailsOpen ? ' open' : ''}><summary>立替額と当日の精算額を見る</summary><table><tr><th>名前</th><th>立替額</th><th>精算額</th><th>${UNIT_TEXT}</th></tr>${balanceRows}</table><p class="muted">${UNIT_TEXT}の列は、精算額を四捨五入し、受取と支払の合計が一致するように調整した金額です。精算額が同じ人は、できるだけ同じ金額にしています。精算額との差は、1人あたり${formatNumber(TRANSFER_UNIT)}円未満です。</p></details>`;

    els.result.innerHTML = `<section><h2>${icon('pay')}当日の送金<small>${error ? '入力待ち' : `${transfers.length}件`}</small></h2>${transferBody}</section><section><h2>${icon('bill')}個人別の負担額</h2><table><tr><th>名前</th><th>共通費用</th><th>リフト券</th><th>合計</th></tr>${dueRows}</table><p class="muted">1円未満の端数は小数部分が大きい人から順に配分し、同率なら登録順とします。</p>${details}</section><div class="muted foot">${savedText} ・ このブラウザのみ</div>`;
    els.jump.textContent = `${error ? '入力を確認' : `送金 ${transfers.length}件　精算結果を見る`} ↓`;
    shareText = error ? '' : buildShareText(trip, settlement);
  }

  /** 走行会を保存し、計算し直して、金額の表示を更新する。入力欄は作り直さない。 */
  function refresh() {
    const savedText = persist(trip) ? '✓ 端末に保存済み' : '保存不可';
    els.saved.textContent = savedText;
    settlement = calculateSettlement(trip);

    const { memberCount, commonTotal, liftGross, subsidy, liftNet, grandTotal, averagePerPerson } = settlement;
    els.sum.innerHTML = `<span class="total">${formatYen(grandTotal)}</span><small>${memberCount}人　平均 ${formatYen(averagePerPerson)} / 人</small>`;
    $('common').textContent = `合計 ${formatYen(commonTotal)}`;
    $('rule').textContent = ruleText();
    $('lift').innerHTML =
      pair(`購入額（${memberCount}人分）`, formatYen(liftGross)) +
      pair('会社補助', `−${formatYen(subsidy)}`) +
      pair('当日の負担合計', formatYen(liftNet));
    renderResult(savedText);
  }

  // ---------- ダイアログ ----------

  function closeModal() {
    els.modal.close();
  }

  /** 確認ダイアログを出し、「続ける」が押されたら action を実行する。 */
  function ask(message, action) {
    els.modalBody.innerHTML = `<p>${esc(message)}</p><button class="primary" type="button" data-action="modal-ok">続ける</button>`;
    els.modalClose.textContent = 'キャンセル';
    onConfirm = action;
    els.modal.showModal();
  }

  /** 共有文をクリップボードにコピーし、文面をダイアログに表示する。コピーできない場合は手動でのコピーを促す。 */
  async function copyShareText() {
    const text = shareText;
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
    els.modalBody.innerHTML = `<b>${copied ? 'コピーしました。LINEに貼り付けてください。' : '下の文章を選択してコピーしてください。'}</b><p><textarea readonly id="share-text" aria-label="LINE用の文面"></textarea></p>`;
    const area = $('share-text');
    area.value = text;
    els.modalClose.textContent = '閉じる';
    onConfirm = null;
    els.modal.showModal();
    area.select();
    area.scrollTop = 0; // 選択すると末尾まで移動するため、文面の先頭を表示し直す。
  }

  // ---------- 操作 ----------

  /** 金額の入力欄の値を数字だけにして、金額（円）を返す。全角数字は半角にする。 */
  function readAmount(input) {
    const digits = input.value.normalize('NFKC').replace(/[^0-9]/g, '').slice(0, AMOUNT_DIGITS);
    if (input.value !== digits) input.value = digits;
    return Number(digits);
  }

  /** 費用の行にある交通費のボタンを、データの状態に合わせる。入力欄は作り直さない。 */
  function syncTransportButton(expenseId) {
    const expense = trip.expenses.find((item) => item.id === expenseId);
    const button = [...els.edit.querySelectorAll('[data-action="toggle-transport"]')].find(
      (el) => el.dataset.id === expenseId,
    );
    if (!expense || !button) return;
    button.classList.toggle('on', expense.isTransport);
    button.setAttribute('aria-pressed', String(expense.isTransport));
  }

  /** 選択欄に並ぶ参加者名を、入力中の名前に合わせる。 */
  function syncMemberLabels(memberId) {
    const name = displayNames(trip)[trip.members.findIndex((member) => member.id === memberId)];
    for (const option of els.edit.querySelectorAll('select option')) {
      if (option.value === memberId) option.textContent = name;
    }
  }

  const actions = {
    'new-trip': () =>
      ask('現在の入力を置き換えて新規作成しますか？', () => {
        trip = createBlankTrip();
        renderEditor();
        window.scrollTo(0, 0);
      }),
    'load-sample': () =>
      ask('現在の入力を置き換えてサンプルを読み込みますか？', () => {
        trip = createSampleTrip();
        renderEditor();
        window.scrollTo(0, 0);
      }),
    'add-member': () => {
      trip = addMember(trip);
      renderEditor();
      [...els.edit.querySelectorAll('.person input')].at(-1)?.focus();
    },
    'toggle-owner': ({ id }) => {
      const member = trip.members.find((item) => item.id === id);
      if (!member) return;
      trip = updateMember(trip, id, { isCarOwner: !member.isCarOwner });
      renderEditor();
    },
    'remove-member': ({ id }) =>
      ask('この参加者を削除しますか？ 該当する立替者・幹事は再選択が必要です。', () => {
        trip = removeMember(trip, id);
        renderEditor();
      }),
    'set-mode': ({ mode }) => {
      trip = { ...trip, carDiscount: { ...trip.carDiscount, mode } };
      renderEditor();
    },
    'add-expense': () => {
      trip = addExpense(trip);
      renderEditor();
      [...els.edit.querySelectorAll('.expense input[data-field="expense-title"]')].at(-1)?.focus();
    },
    'toggle-transport': ({ id }) => {
      const expense = trip.expenses.find((item) => item.id === id);
      if (!expense) return;
      trip = updateExpense(trip, id, { isTransport: !expense.isTransport });
      syncTransportButton(id);
      refresh();
    },
    'remove-expense': ({ id }) => {
      const expense = trip.expenses.find((item) => item.id === id);
      if (!expense) return;
      const remove = () => {
        trip = removeExpense(trip, id);
        renderEditor();
      };
      // 金額を入力済みの費用は、誤操作で消えないように確認する。
      if (expense.amount > 0) ask(`「${expense.title || '共通費用'}」を削除しますか？`, remove);
      else remove();
    },
    'copy-share': () => copyShareText(),
    jump: () => els.result.scrollIntoView({ behavior: 'smooth' }),
    'modal-ok': () => {
      const action = onConfirm;
      closeModal();
      action?.();
    },
    'modal-close': closeModal,
  };

  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (button) actions[button.dataset.action]?.(button.dataset);
  });

  els.modal.addEventListener('close', () => {
    onConfirm = null;
  });

  els.tripName.addEventListener('input', () => {
    trip = { ...trip, name: els.tripName.value };
    refresh();
  });

  els.edit.addEventListener('input', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const { field, id } = input.dataset;
    if (field === 'member-name') {
      trip = updateMember(trip, id, { name: input.value });
      syncMemberLabels(id);
    } else if (field === 'expense-title') {
      // 費目が入力候補と一致したときは、交通費かどうかも候補に合わせて切り替わる。
      trip = setExpenseTitle(trip, id, input.value);
      syncTransportButton(id);
    } else if (field === 'expense-amount') {
      trip = updateExpense(trip, id, { amount: readAmount(input) });
    } else if (field === 'discount-amount') {
      trip = { ...trip, carDiscount: { ...trip.carDiscount, fixedAmount: readAmount(input) } };
    } else if (field === 'lift-price') {
      trip = { ...trip, lift: { ...trip.lift, unitPrice: readAmount(input) } };
    } else {
      return;
    }
    refresh();
  });

  els.edit.addEventListener('change', (event) => {
    const select = event.target;
    if (!(select instanceof HTMLSelectElement)) return;
    const memberId = select.value || null;
    const { field, id } = select.dataset;
    if (field === 'expense-payer') trip = updateExpense(trip, id, { payerId: memberId });
    else if (field === 'lift-buyer') trip = { ...trip, lift: { ...trip.lift, buyerId: memberId } };
    else if (field === 'organizer') trip = { ...trip, organizerId: memberId };
    else return;
    refresh();
  });

  // 金額の入力欄は、フォーカス中は数字だけ、フォーカスを外すと 3 桁区切りで表示する。
  const isMoneyInput = (el) => el instanceof HTMLInputElement && el.classList.contains('num');
  els.edit.addEventListener('focusin', (event) => {
    const input = event.target;
    if (!isMoneyInput(input)) return;
    input.value = input.value.replaceAll(',', '');
    input.select();
  });
  els.edit.addEventListener('focusout', (event) => {
    const input = event.target;
    if (!isMoneyInput(input)) return;
    const amount = Number(input.value.replaceAll(',', ''));
    input.value = amount ? formatNumber(amount) : '';
  });

  // 精算結果が画面内にある間は、結果へ移動するボタンを隠す。
  new IntersectionObserver(([entry]) => {
    els.jump.classList.toggle('is-hidden', entry.isIntersecting);
  }).observe(els.result);

  renderEditor();
}
