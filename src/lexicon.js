'use strict';
const Lexicon = (() => {
  const base = typeof NPCS !== 'undefined' ? NPCS : require('./npcs.json');
  const key = typeof HOSTED_MANUAL !== 'undefined' && HOSTED_MANUAL
      ? 'chonghuan2_dictionary_overrides_v1' : 'mhxy_dictionary_overrides_v1',
    norm = (s) =>
      String(s ?? '')
        .normalize('NFKC')
        .replace(/[\s\u200b]/g, '');
  function changes() {
    if (typeof localStorage === 'undefined') return {};
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v))
      throw Error('字典修改数据格式异常');
    return v;
  }
  function entries(kind, original) {
    const out = new Map(original.map((r) => [r.name, r]));
    for (const [id, v] of Object.entries(changes())) {
      if (!id.startsWith(kind + ':')) continue;
      const name = id.slice(kind.length + 1);
      if (v.disabled) out.delete(name);
      else out.set(name, { ...v, name, userEdited: true });
    }
    return [...out.values()];
  }
  function npcRows() {
    return entries('npc', base);
  }
  function npc(name) {
    return npcRows().find((r) => r.name === norm(name));
  }
  function oneEdit(a, b) {
    if (a === b) return false;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0,
      j = 0,
      e = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i++;
        j++;
        continue;
      }
      if (++e > 1) return false;
      if (a.length <= b.length) j++;
      if (a.length >= b.length) i++;
    }
    return e + (i < a.length || j < b.length ? 1 : 0) === 1;
  }
  function suggest(value, kind, items) {
    const v = norm(value);
    if (v.length < 2 || v.length > 18) return [];
    return (
      kind === 'npc'
        ? npcRows()
        : kind === 'item'
          ? items
          : [...npcRows(), ...items]
    )
      .filter((r) => r.name.length >= 3 && oneEdit(v, r.name))
      .map((r) => ({
        ...r,
        kind: r.type === 'NPC' ? 'npc' : 'item',
        reason:
          r.name.length === v.length + 1
            ? '疑似漏一字'
            : r.name.length === v.length
              ? '疑似错一字'
              : '疑似多一字',
      }));
  }
  function save(kind, original, row, disabled = false) {
    if (!['npc', 'item'].includes(kind)) throw Error('类别无效');
    const name = norm(row.name);
    if (!/^[\p{Script=Han}A-Za-z0-9·()]{1,30}$/u.test(name))
      throw Error('名称需为1—30个中英文、数字、间隔点或括号');
    if (kind === 'item' && !Dictionary.types.includes(row.type))
      throw Error('请选择物品类别');
    if (
      row.level != null &&
      (!Number.isInteger(row.level) || row.level < 0 || row.level > 200)
    )
      throw Error('等级需为0—200整数或留空');
    const v = changes();
    if (original && original !== name)
      v[kind + ':' + original] = { disabled: true };
    v[kind + ':' + name] = {
      name,
      type: kind === 'npc' ? 'NPC' : row.type,
      level: row.level ?? null,
      detail: String(row.detail || '').slice(0, 40),
      locations:
        kind === 'npc'
          ? [
              [
                String(row.area || '').slice(0, 60),
                String(row.location || '').slice(0, 60),
              ],
              ...(row.locations || []).slice(1),
            ]
          : [],
      url: row.url || '',
      disabled,
      userEdited: true,
    };
    localStorage.setItem(key, JSON.stringify(v));
  }
  function restore(kind, name) {
    const v = changes();
    delete v[kind + ':' + name];
    localStorage.setItem(key, JSON.stringify(v));
  }
  return {
    entries,
    npcRows,
    npc,
    suggest,
    save,
    restore,
    changes,
    base,
    oneEdit,
  };
})();
if (typeof module !== 'undefined') module.exports = Lexicon;
