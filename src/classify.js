'use strict';
const Quest = (() => {
  const d =
    typeof Dictionary !== 'undefined' ? Dictionary : require('./catalog.js');
  const lex =
    typeof Lexicon !== 'undefined' ? Lexicon : require('./lexicon.js');
  const norm = (t) =>
    String(t ?? '')
      .normalize('NFKC')
      .replace(/[\s\u200b]/g, '');
  const clean = (s) =>
    s
      .replace(/^[◆◇★☆:：、]+/, '')
      .replace(/[。.!！,，;；]+$/, '')
      .replace(/^[【「\[]|[】」\]]$/g, '');
  const round = (t, mode) => {
    const ns = [
      ...new Set(
        [
          ...norm(t).matchAll(
            /(?:当前)?第(\d{1,3})环|(?:环号|环数):?(\d{1,3})(?!\d)/g,
          ),
        ].map((x) => +(x[1] || x[2])),
      ),
    ];
    return ns.length === 1 && ns[0] > 0 && ns[0] <= (mode === 'pet' ? 100 : 300)
      ? ns[0]
      : null;
  };
  // This is the existing ledger mapping, not a new task/scoring system.
  function taskId(c) {
    if (c.typeConflict) return '';
    const pet = c.mode === 'pet',
      t = c.type;
    if (['武器', '防具'].includes(t) && [60, 70, 80].includes(c.level))
      return (t === '武器' ? 'weapon' : 'armor') + c.level + (pet ? '' : '_3');
    return (
      (pet
        ? {
            寻人: 'find_npc',
            烹饪: 'food_drug',
            三级药: 'food_drug',
            '烹饪/三级药': 'food_drug',
            一级家具: 'furniture1',
            二级家具: 'furniture2',
            花卉: 'flower',
            乐器: 'instrument',
          }
        : {
            寻人: 'find_npc',
            战斗: 'battle',
            召唤兽: 'capture',
            变异召唤兽: 'capture',
            烹饪: 'food_3',
            三级药: 'drug_3',
            花卉: 'flower_3',
            乐器: 'instrument_3',
            兽诀: 'beast_book',
            宝石: 'gem',
            金柳露: 'c66',
          })[t] || ''
    );
  }
  function parse(raw, mode, uncertain = false, custom = {}, colors = []) {
    const t = norm(raw),
      n = round(t, mode),
      reasons = [];
    let body = clean(
      t.split(
        /(?:。|[,，])?当前第\d|(?:。|[,，])?(?:环数|环号):?\d|任务积分/,
      )[0],
    );
    body = body
      .replace(/^(?:宠环|任务链|召唤兽修炼任务)[:：]?/, '')
      .replace(/^第\d{1,3}环[:：]?/, '')
      .replace(/第\d{1,3}环[。.]?$/, '');
    const alts = [];
    body = body.replace(
      /[(（]?(?:提交|上交|使用)([^()。，,]{1,25}?)(?:也可以|也可|也能)(?:以)?完成任务[)）]?/g,
      (_, s) => {
        alts.push(clean(s));
        return '';
      },
    );
    if (/也可|也能|宝匣.{1,12}完成/.test(body)) reasons.push('替代说明未读全');
    // The green marker can wrap between 已拥 and 有 on a narrow panel.
    const green = colors.filter((r) => r.color === 'green')
      .map((r) => r.confidence >= 0.9 ? norm(r.text) : '□').join('');
    const owned = /\(已拥有\)|【已拥有】/.test(body) ||
      (!body.includes('未拥有') && /^[(【]?已拥有[)】]?$/.test(green));
    body = clean(body.replace(/[（(【](?:已拥有|未拥有)[）)】]/g, ''));
    const qual = body.match(
      /(?:品质|品阶)(?:不低于|至少|达到|≥|>=|为)?\d+(?:以上)?|\d+(?:品质|品)(?:以上)?/,
    );
    if (qual) body = body.replace(qual[0], '').replace(/\(\)/g, '');
    let name = '',
      npc = '',
      type = '',
      kind = '寻物',
      detail = '',
      level = null,
      basis = '',
      url = '',
      targetScope = 'both',
      m;
    const box = alts
      .map((v) => v.match(/^(\d+)级(武器|防具)宝匣$/))
      .find(Boolean);
    if (box) targetScope = 'item';
    const trimTarget = (s) =>
      clean(s)
        .replace(
          /^(?:(?:一个|一份|一朵|一只|一把|一件|一坛|一瓶|一本|一面|一支|一颗|一块|一张|一束|一枚)|的)+/,
          '',
        )
        .replace(/^【(.+)】$/, '$1');
    if ((m = body.match(/^(?:请)?(?:打败|战胜|击败|挑战)([^()。]{1,18})$/))) {
      kind = type = '战斗';
      npc = clean(m[1]);
      basis = '明确战斗指令';
    } else if (
      (m = body.match(
        /^(?:请)?(?:前往.{1,12}?)?(?:与|和)([^()。]{1,12})(?:交谈|对话|聊聊)$/,
      )) ||
      (m = body.match(
        /^(?:请)?(?:拜访|探望|寻人[:：]|找人[:：])([^()。]{1,12})$/,
      ))
    ) {
      kind = type = '寻人';
      npc = clean(m[1]);
      basis = '明确寻人指令';
    } else {
      if (
        (m = body.match(
          /^(?:请)?帮(?:助)?(.{1,12}?)(?:寻找|找来|找到|找)(.+)$/,
        ))
      ) {
        npc = clean(m[1]);
        name = trimTarget(m[2]);
        targetScope = 'item';
      } else if (
        (m = body.match(
          /^(?:请)?(?:寻找|找到|寻来|找来|将|把)(.+?)[,，]?(?:交给|送给|带给)(.{1,15})$/,
        ))
      ) {
        name = trimTarget(m[1]);
        npc = clean(m[2]);
        targetScope = 'item';
      } else if ((m = body.match(/^(.{1,12}?)(?:想要|需要)(.+)$/))) {
        npc = clean(m[1]);
        name = trimTarget(m[2]);
        targetScope = 'item';
      } else if (
        (m = body.match(/^(?:请)?(?:去)?(?:寻找|找到|找)(.+)$/)) &&
        targetScope !== 'item' &&
        lex.npc(trimTarget(m[1])) &&
        !d.lookup(trimTarget(m[1]))
      ) {
        kind = type = '寻人';
        npc = trimTarget(m[1]);
        basis = 'NPC 字典精确匹配';
        url = lex.npc(npc).url;
      } else if (
        (m = body.match(
          /^(?:请)?(?:上交|需要|寻找|找到|物品:|需求物品:|所需物品:|提交|找)(.+)$/,
        ))
      ) {
        name = trimTarget(m[1]);
        if (/^(?:请)?(?:上交|需要|提交|物品:|需求物品:|所需物品:)/.test(body))
          targetScope = 'item';
      } else if (
        (m = body.match(
          /^(?:请)?(?:捕捉|捕获|抓捕|捉|抓)(.+?)(?:(?:送给|交给)(.{1,12}))?$/,
        ))
      ) {
        name = trimTarget(m[1]);
        npc = m[2] || '';
        targetScope = 'summon';
        type = name.startsWith('变异') ? '变异召唤兽' : '召唤兽';
        kind = '寻宠';
        basis = '明确捕捉指令';
      }
      if (!type && name.startsWith('变异') && name.length >= 4) {
        type = '变异召唤兽';
        kind = '寻宠';
        basis = '原文指定变异';
      }
      if (!type && name) {
        const rule = Object.hasOwn(custom, name) ? custom[name] : null;
        const row =
          rule && d.types.includes(rule.type)
            ? {
                type: rule.type,
                detail: '',
                level: rule.level ?? null,
                url: '',
              }
            : d.lookup(name);
        if (row) {
          ({ type, detail, level, url } = row);
          if (type.includes('召唤兽')) kind = '寻宠';
          basis = rule ? '本角色已确认词条' : '物品字典精确匹配';
        } else if ((m = name.match(/^(50|60|70|80)级(武器|防具)$/))) {
          type = m[2];
          level = +m[1];
          basis = '原文明确指定类别';
        } else if (
          (m = name.match(
            /^(?:任意)?(一级家具|二级家具|三级药|烹饪|花卉|乐器|宝石|暗器)$/,
          ))
        ) {
          type = m[1];
          basis = '原文明确指定类别';
        } else reasons.push('物品未收录或名称有误');
      }
    }
    const rawName = name,
      rawNpc = npc,
      candidates = [],
      inferences = [];
    const variant = name.startsWith('变异'),
      summon = kind === '寻宠',
      lookupName = variant && summon ? name.slice(2) : name;
    const pool = summon ? d.rows.filter((r) => r.type === '召唤兽') : d.rows;
    function addCandidates(value, scope, field, rows) {
      for (const r of lex.suggest(value, scope, rows)) {
        const c = {
          ...r,
          field,
          input: field === 'npc' ? rawNpc : rawName || rawNpc,
        };
        if (summon && field === 'target' && r.kind === 'item') {
          c.name = (variant ? '变异' : '') + r.name;
          c.type = variant ? '变异召唤兽' : '召唤兽';
        }
        c.compatible =
          field === 'npc' ||
          !box ||
          (c.kind === 'item' && c.type === box[2] && c.level === +box[1]);
        candidates.push(c);
      }
    }
    if (name && (!type || (summon && !d.lookup(lookupName))))
      addCandidates(lookupName, summon ? 'item' : targetScope, 'target', pool);
    if (npc && !lex.npc(npc))
      addCandidates(npc, 'npc', name ? 'npc' : 'target', d.rows);
    // Never take a ring number or a price from a coloured span. Require
    // agreement with the task slot, dictionary, and measured glyph width.
    const highlighted = colors.filter((r) => r.color === 'red' && r.confidence >= 0.9)
      .map((r) => ({ name: norm(r.text), cells: r.cells }))
      .filter((r) => /^\p{Script=Han}{2,18}$/u.test(r.name) &&
        Math.abs(r.cells - r.name.length) <= 0.38);
    let colorConflict = false;
    function corroborate(field, input, scope) {
      if (!input || input.length < 2 || !highlighted.length) return;
      const known = (s) => (scope !== 'npc' && d.lookup(s)) ||
        (scope !== 'item' && lex.npc(s));
      const hits = [...new Set(highlighted.map((r) => r.name).filter((s) =>
        (s === input || lex.oneEdit(input, s)) && known(s)))];
      if (!hits.length || hits.includes(input)) return;
      if (known(input) || hits.length !== 1) {
        colorConflict = true;
        return;
      }
      const choices = candidates.filter((c) => c.field === field && c.compatible);
      const selected = choices.filter((c) => c.name === hits[0]);
      if (selected.length !== 1) {
        if (choices.length) colorConflict = true;
        return;
      }
      for (const c of choices) c.compatible = c === selected[0];
      selected[0].reason += '，红字、字宽与字典一致';
    }
    if (!summon && name) corroborate('target', rawName, targetScope);
    if (npc) corroborate(name ? 'npc' : 'target', rawNpc, 'npc');
    if (colorConflict) reasons.push('红字与全文识别不一致，请核对');
    const targets = candidates.filter(
        (r) => r.field === 'target' && r.compatible,
      ),
      recipients = candidates.filter((r) => r.field === 'npc' && r.compatible);
    function infer(field, input, value, why) {
      inferences.push({ field, input, value, reason: why });
    }
    if (targets.length === 1) {
      const c = targets[0];
      if (c.kind === 'npc') {
        npc = c.name;
        if (name) {
          name = '';
          type = kind = '寻人';
        } // bare 找到 X may be a person
      } else {
        name = c.name;
        ({ type, detail, level, url } = c);
        kind = type.includes('召唤兽') ? '寻宠' : '寻物';
      }
      if (c.kind === 'npc' && type === '待核') type = kind = '寻人';
      url = c.url;
      basis = '任务槽位与字典唯一近似匹配';
      infer(
        'target',
        rawName || rawNpc,
        c.name,
        c.reason + (box ? '，等级/类别与替代说明一致' : ''),
      );
    } else if (targets.length > 1) {
      const ids = targets.map((c) =>
        taskId({ ...c, mode, type: c.kind === 'npc' ? '寻人' : c.type }),
      );
      if (!type && ids[0] && ids.every((x) => x === ids[0])) {
        const sameType = targets.every((c) => c.type === targets[0].type);
        type = sameType
          ? targets[0].kind === 'npc'
            ? '寻人'
            : targets[0].type
          : '烹饪/三级药';
        level = targets.every((c) => c.level === targets[0].level)
          ? targets[0].level
          : null;
        kind =
          type === '寻人' ? '寻人' : type.includes('召唤兽') ? '寻宠' : '寻物';
        basis = '多个近似名称对应同一账本类型';
        infer(
          'type',
          rawName,
          taskId({ type, level, mode }),
          '名称未确定，仅预填候选共同的任务类型',
        );
      }
      reasons.push('存在多个近似名称，目标名称保留识别值');
    }
    if (recipients.length === 1) {
      npc = recipients[0].name;
      infer('npc', rawNpc, npc, recipients[0].reason);
    } else if (recipients.length > 1)
      reasons.push('交付 NPC 有多个候选，保留识别值');
    if (!type && box && name) {
      type = box[2];
      level = +box[1];
      kind = '寻物';
      basis = '原文替代宝匣的类别与等级';
      infer(
        'type',
        rawName,
        level + '级' + type,
        '名称未确认，依据替代说明预填类型',
      );
    }
    if (inferences.length) {
      const unknown = reasons.indexOf('物品未收录或名称有误');
      if (unknown >= 0 && type) reasons.splice(unknown, 1);
      reasons.push('已自动推断并预填，请核对');
    } else if (candidates.length) reasons.push('存在字典匹配候选，需人工确认');
    if (!type && !name) reasons.push('未匹配任务句式');
    if (uncertain || t.includes('□')) reasons.push('OCR 文字待核');
    if (!n) reasons.push('环号待核');
    const typeConflict = !!(
      box &&
      type &&
      (box[2] !== type || (level != null && +box[1] !== level))
    );
    if (typeConflict) reasons.push('物品与替代提示不一致，任务类型暂不预选');
    return {
      version: 3,
      colorConflict,
      candidates,
      inferences,
      rawName,
      rawNpc,
      typeConflict,
      mode,
      n,
      kind: type ? kind : name ? '寻物' : '待核',
      name,
      npc,
      type: type || '待核',
      detail,
      level,
      basis: basis || '未自动确认',
      url,
      alternatives: alts,
      owned,
      quality: qual?.[0] || '',
      reasons,
      review: reasons.length > 0,
    };
  }
  function label(c) {
    return [
      c.level != null ? c.level + '级' : '',
      c.type,
      c.detail ? '· ' + c.detail : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  return { parse, round, label, norm, taskId };
})();
if (typeof module !== 'undefined') module.exports = Quest;
