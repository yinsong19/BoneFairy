'use strict';
/** Role/mode reference price settings. Actual payments and posted records never change here. */
const Prices = (() => {
  const ledger =
    typeof Ledger !== 'undefined' ? Ledger : require('./ledger.js');
  const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const valid = (value) =>
    value === null || (Number.isSafeInteger(value) && value >= 0);

  function get(state, mode, typeId, roleId = state.activeRoleId) {
    const row = state.referencePrices?.find(
      (row) => row.roleId === roleId && row.mode === mode,
    );
    const oldId = ledger.legacyEquipmentId(typeId);
    if (row && owns(row.values, typeId)) return row.values[typeId];
    if (row && oldId && owns(row.values, oldId)) return row.values[oldId];
    return ledger.defaultReference(mode, typeId);
  }

  /** One-time read-only import; never delete legacy settings or re-import over a saved edit. */
  function initialize(state, storage) {
    if (Array.isArray(state.referencePrices)) return state;
    const next = clone(state);
    next.referencePrices = [];
    for (const role of state.roles)
      for (const mode of ['pet', 'chain']) {
        const key =
          (mode === 'pet' ? 'mhxy_prices_' : 'mhxy3_prices_') + role.id;
        let old;
        try {
          old = JSON.parse(storage.getItem(key) || '{}');
        } catch {
          old = {};
        }
        const values = {};
        for (const type of ledger.legacyTypes(mode)) {
          const value = old && owns(old, type.id) ? old[type.id] : undefined;
          // Missing/invalid legacy values use defaults; explicit zero/null remain meaningful.
          if (valid(value)) values[type.id] = value;
        }
        next.referencePrices.push({ roleId: role.id, mode, values });
      }
    return next;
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
          target.referenceCost = get(
            state,
            run.mode,
            target.typeId,
            run.roleId,
          );
      }
    }
    return next;
  }
  function save(state, mode, roleId, values, now = Date.now()) {
    const types = ledger.types(mode);
    if (!state.roles.some((role) => role.id === roleId))
      throw Error('价格所属角色不存在');
    for (const [id, value] of Object.entries(values)) {
      if (!types.some((type) => type.id === id) || !valid(value))
        throw Error('参考价格必须为非负整数两，未知请留空');
    }
    const next = clone(state);
    next.referencePrices ??= [];
    const index = next.referencePrices.findIndex(
      (row) => row.roleId === roleId && row.mode === mode,
    );
    // Retain the old combined value for unclassified historical drafts.
    const oldValues = next.referencePrices[index]?.values || {};
    const legacy = Object.fromEntries(
      Object.entries(oldValues).filter(([id]) =>
        /^equip(60|70|80)(?:_3)?$/.test(id),
      ),
    );
    const setting = { roleId, mode, values: { ...legacy, ...clone(values) } };
    if (index < 0) next.referencePrices.push(setting);
    else next.referencePrices[index] = setting;
    // Explicit settings edits may reprice unposted drafts, including locked content.
    // Locks protect recognized content, not the separately editable reference valuation.
    for (const run of next.runs) {
      if (run.mode !== mode || run.roleId !== roleId || run.status !== 'active')
        continue;
      for (const draft of Object.values(run.drafts)) {
        if (run.records[draft.n] || owns(draft, 'editReferenceCost')) continue;
        draft.referenceCost = get(
          next,
          mode,
          draft.editTypeId ?? draft.typeId,
          roleId,
        );
        run.updatedAt = now;
      }
    }
    return next;
  }
  return { get, initialize, save, splitDrafts };
})();
if (typeof module !== 'undefined') module.exports = Prices;
