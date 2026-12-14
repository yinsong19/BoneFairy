'use strict';
/** Global reference price settings. Actual payments and posted records never change here. */
const Prices = (() => {
  const ledger =
    typeof Ledger !== 'undefined' ? Ledger : require('./ledger.js');
  const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const valid = (value) =>
    value === null || (Number.isSafeInteger(value) && value >= 0);

  // Ledger IDs and historical records remain mode-specific. Only prices share keys.
  const catalog =
    typeof Dictionary !== 'undefined' ? Dictionary : require('./catalog.js');
  function key(typeId, item) {
    if (typeId === 'food_drug' && item) {
      const type = catalog.lookup(item)?.type;
      if (type === '烹饪') return 'food';
      if (type === '三级药') return 'drug';
    }
    return (typeId || '').replace(/_3$/, '');
  }
  const types = [];
  for (const mode of ['pet', 'chain']) {
    for (const type of ledger.types(mode)) {
      const id = key(type.id);
      let row = types.find((entry) => entry.id === id);
      if (!row) {
        const name = id === 'food_drug' ? '烹饪/三药（未细分）' : type.name;
        row = { id, name, icon: type.id, modes: [] };
        types.push(row);
      }
      row.modes.push(mode);
    }
  }
  for (const row of types)
    if (['food', 'drug'].includes(row.id)) row.modes.unshift('pet');

  const order = [
    'weapon60',
    'armor60',
    'weapon70',
    'armor70',
    'weapon80',
    'armor80',
    'food',
    'drug',
    'food_drug',
  ];
  const rank = (row) =>
    order.includes(row.id) ? order.indexOf(row.id) : order.length;
  types.sort((a, b) => rank(a) - rank(b));
  function get(state, typeId, item) {
    const value = state.globalPrices?.[key(typeId, item)];
    return valid(value) ? value : null;
  }

  function reprice(next) {
    for (const run of next.runs) {
      if (run.status !== 'active') continue;
      for (const draft of Object.values(run.drafts)) {
        if (run.records[draft.n] || owns(draft, 'editReferenceCost')) continue;
        draft.referenceCost = get(
          next,
          draft.editTypeId ?? draft.typeId,
          draft.editItem ?? draft.item,
        );
      }
    }
    return next;
  }
  // Never import old per-role settings. Keep those fields intact for rollback.
  function initialize(state) {
    if (owns(state, 'globalPrices')) return state;
    const next = clone(state);
    next.globalPrices = {};
    return reprice(next);
  }

  /** Reclassify exact, unedited legacy OCR drafts only; never change posted records. */
  function splitDrafts(state, lookup) {
    let next = state;
    for (const [index, run] of state.runs.entries()) {
      if (run.status !== 'active') continue;
      for (const draft of Object.values(run.drafts)) {
        if (
          run.records[draft.n] ||
          owns(draft, 'editTypeId') ||
          owns(draft, 'editItem')
        )
          continue;
        const old = /^equip(60|70|80)(_3)?$/.exec(draft.typeId);
        if (!old || (old[2] || '') !== (run.mode === 'chain' ? '_3' : ''))
          continue;
        const item = lookup(draft.item);
        if (
          !item ||
          item.level !== +old[1] ||
          !['武器', '防具'].includes(item.type)
        )
          continue;
        if (next === state) next = clone(state);
        const target = next.runs[index].drafts[draft.n];
        target.typeId =
          (item.type === '武器' ? 'weapon' : 'armor') + old[1] + (old[2] || '');
        if (!owns(draft, 'editReferenceCost'))
          target.referenceCost = get(state, target.typeId);
      }
    }
    return next;
  }
  function save(state, values) {
    for (const [id, value] of Object.entries(values)) {
      if (!types.some((type) => type.id === id) || !valid(value))
        throw Error('参考价格必须为非负整数两，未知请留空');
    }
    const next = clone(state);
    next.globalPrices = { ...next.globalPrices, ...values };
    return reprice(next);
  }
  return { get, initialize, save, splitDrafts, types, key };
})();
if (typeof module !== 'undefined') module.exports = Prices;
