'use strict';
/** Process ledger. Money is an integer count of game 两; null means unknown. */
const Ledger = (() => {
  const SCHEMA_VERSION = 11;
  const STORAGE_KEY = typeof HOSTED_MANUAL !== 'undefined' && HOSTED_MANUAL
    ? 'chonghuan2_process_ledger_v11' : 'mhxy_process_ledger_v11';
  const PET_TYPES = [
    ['find_npc', '找人', 0],
    ['equip60', '60环装', 180000],
    ['equip70', '70环装', 120000],
    ['food_drug', '烹饪/三药', 20000],
    ['furniture1', '1级家具', 30000],
    ['flower', '花卉', 50000],
    ['instrument', '乐器', 80000],
    ['equip80', '80环装', 450000],
    ['furniture2', '2级家具', 50000],
    ['variant_nonspecific', '非指定变异', 2500000],
    ['variant_specific', '指定变异', 6000000],
    ['variant_substitute', '普通宠替变异', 10000],
    ['skip', '跳过任务', 0],
  ];
  const CHAIN_TYPES = [
    ['find_npc', '寻人', 0],
    ['battle', '战斗', 0],
    ['capture', '寻宠', 0],
    ['equip60_3', '60环装', 80000],
    ['equip70_3', '70环装', 120000],
    ['equip80_3', '80环装', 450000],
    ['food_3', '烹饪', 15000],
    ['drug_3', '三药', 20000],
    ['flower_3', '花卉', 50000],
    ['instrument_3', '乐器', 60000],
    ['beast_book', '兽诀', 800000],
    ['gem', '宝石', 50000],
    ['c66', '金柳露', 80000],
  ];
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const owns = (object, key) =>
    Object.prototype.hasOwnProperty.call(object, key);
  function assertMode(mode) {
    if (!['pet', 'chain'].includes(mode))
      throw new Error('玩法必须为 pet 或 chain');
    return mode;
  }
  function legacyTypes(mode) {
    return (assertMode(mode) === 'pet' ? PET_TYPES : CHAIN_TYPES).map(
      ([id, name, cost]) => ({ id, name, cost }),
    );
  }
  function types(mode) {
    return legacyTypes(mode).flatMap((type) => {
      const match = /^equip(60|70|80)(_3)?$/.exec(type.id);
      if (!match) return [type];
      const [, level, suffix = ''] = match;
      return [
        {
          id: 'weapon' + level + suffix,
          name: level + '武器',
          cost: type.cost,
        },
        { id: 'armor' + level + suffix, name: level + '装备', cost: type.cost },
      ];
    });
  }
  function legacyEquipmentId(typeId) {
    return /^(?:weapon|armor)(?:60|70|80)(?:_3)?$/.test(typeId)
      ? typeId.replace(/^(weapon|armor)/, 'equip')
      : null;
  }
  function typeInfo(mode, typeId) {
    return (
      types(mode).find((type) => type.id === typeId) ||
      legacyTypes(mode).find((type) => type.id === typeId)
    );
  }
  function maxRings(mode) {
    return assertMode(mode) === 'pet' ? 100 : 300;
  }
  function defaultReference(mode, typeId) {
    return typeInfo(mode, typeId)?.cost ?? null;
  }
  function money(value, field) {
    if (value == null || value === '') return null;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
      throw new Error(field + '必须为非负整数两或 null');
    return value;
  }
  function time(value, fallback = 0) {
    if (value == null) return fallback;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
      throw new Error('时间须为毫秒整数');
    return value;
  }
  function ringNumber(run, n) {
    if (!Number.isInteger(n) || n < 1 || n > maxRings(run.mode))
      throw new Error('环号超出当前玩法范围');
    return n;
  }
  function requireActive(run) {
    if (run.status !== 'active')
      throw new Error('该轮已结束，不能再写入识别草稿');
  }
  function emptyState() {
    return {
      version: SCHEMA_VERSION,
      activeRoleId: 'default',
      roles: [{ id: 'default', name: '默认角色' }],
      runs: [],
      migration: null,
    };
  }
  function createRun(mode, options = {}) {
    assertMode(mode);
    const startedAt = time(options.startedAt);
    const roleId = String(options.roleId ?? 'default');
    return {
      id: String(options.id ?? `${mode}:${roleId}:${startedAt}`),
      roleId,
      mode,
      status: 'active',
      startedAt,
      endedAt: null,
      updatedAt: startedAt,
      records: {},
      results: [],
      drafts: {},
      discardedDrafts: [],
    };
  }
  function getActiveRun(state, mode, roleId = state.activeRoleId) {
    assertMode(mode);
    return (
      state.runs
        .filter(
          (run) =>
            run.mode === mode &&
            run.status === 'active' &&
            (roleId == null || run.roleId === String(roleId)),
        )
        .slice()
        .sort((a, b) => b.startedAt - a.startedAt)[0] ?? null
    );
  }
  function startRun(state, mode, options = {}) {
    assertMode(mode);
    if (state.runs.some((run) => run.mode === mode && run.status === 'active'))
      throw new Error('当前玩法已有进行中的轮次，请先结束，不会覆盖旧轮次');
    const run = createRun(mode, {
      ...options,
      roleId: options.roleId ?? state.activeRoleId,
    });
    if (state.runs.some((existing) => existing.id === run.id))
      throw new Error('轮次 ID 已存在');
    const next = clone(state);
    next.runs.push(run);
    return next;
  }
  /** Patch fields intentionally; omitted values preserve existing fields. */
  // Progress-only markers are not transactions or evidence of a score.
  function markPrevious(run, first, last, clear = false, now = Date.now()) {
    requireActive(run);
    ringNumber(run, first);
    ringNumber(run, last);
    if (last < first) throw Error('结束环号不能小于起始环号');
    const next = clone(run);
    next.previousRings ??= {};
    for (let n = first; n <= last; n++) {
      if (clear) delete next.previousRings[n];
      else if (!next.records[n] && !next.drafts[n]) next.previousRings[n] = true;
    }
    next.updatedAt = time(now, run.updatedAt);
    return next;
  }

  function upsertRecord(run, input, now) {
    const n = ringNumber(run, input.n);
    const previous = run.records[n];
    const typeId = owns(input, 'typeId') ? input.typeId : previous?.typeId;
    if (!typeInfo(run.mode, typeId))
      throw new Error('请选择当前玩法的任务类型');
    const updatedAt = time(now, run.updatedAt);
    const changedType = previous && previous.typeId !== typeId;
    const referenceCost = owns(input, 'referenceCost')
      ? money(input.referenceCost, '参考成本')
      : previous && !changedType
        ? previous.referenceCost
        : defaultReference(run.mode, typeId);
    const record = {
      n,
      typeId,
      item: String(input.item ?? previous?.item ?? '').trim(),
      actualCost: owns(input, 'actualCost')
        ? money(input.actualCost, '实付成本')
        : (previous?.actualCost ?? null),
      referenceCost,
      source: clone(input.source ?? previous?.source ?? { kind: 'manual' }),
      createdAt: previous?.createdAt ?? updatedAt,
      updatedAt,
    };
    const next = clone(run);
    if (next.previousRings) delete next.previousRings[n];
    next.records[n] = record;
    next.updatedAt = updatedAt;
    return next;
  }
  function removeRecord(run, n, now) {
    ringNumber(run, n);
    const next = clone(run);
    delete next.records[n];
    next.updatedAt = time(now, run.updatedAt);
    return next;
  }
  /** actualIncome/referenceIncome are TOTAL amounts for this result line, not unit prices. */
  function resultStage(mode, stage) {
    if (stage == null || stage === '') return null;
    if (mode !== 'chain' || ![100, 200, 300].includes(stage))
      throw new Error('任务链结果阶段须为100、200、300或空');
    return stage;
  }
  function upsertResult(run, input, now) {
    const updatedAt = time(now, run.updatedAt);
    let generatedIndex = run.results.length;
    while (
      run.results.some(
        (result) => result.id === `result:${updatedAt}:${generatedIndex}`,
      )
    )
      generatedIndex++;
    const id = String(input.id ?? `result:${updatedAt}:${generatedIndex}`);
    const old = run.results.find((result) => result.id === id);
    const quantity = input.quantity ?? old?.quantity ?? 1;
    if (!Number.isSafeInteger(quantity) || quantity <= 0)
      throw new Error('物品数量必须是正整数');
    const item = String(input.item ?? old?.item ?? '').trim();
    if (!item) throw new Error('请填写结果物品名称');
    const result = {
      id,
      item,
      quantity,
      details: String(input.details ?? old?.details ?? '').trim(),
      stage: owns(input, 'stage')
        ? resultStage(run.mode, input.stage)
        : (old?.stage ?? null),
      actualIncome: owns(input, 'actualIncome')
        ? money(input.actualIncome, '实际收入')
        : (old?.actualIncome ?? null),
      referenceIncome: owns(input, 'referenceIncome')
        ? money(input.referenceIncome, '参考收入')
        : (old?.referenceIncome ?? null),
      source: clone(input.source ?? old?.source ?? { kind: 'manual' }),
      createdAt: old?.createdAt ?? updatedAt,
      updatedAt,
    };
    const next = clone(run);
    const position = next.results.findIndex((value) => value.id === id);
    if (position < 0) next.results.push(result);
    else next.results[position] = result;
    next.updatedAt = updatedAt;
    return next;
  }
  function removeResult(run, id, now) {
    const next = clone(run);
    next.results = next.results.filter((result) => result.id !== String(id));
    next.updatedAt = time(now, run.updatedAt);
    return next;
  }
  // The tracker reports the score BEFORE completing the visible ring.
  // Never infer completed rounds from the number of posted receipts.
  function scoreReading(n, text) {
    const match = /任务积分[:：]?(\d{1,3})分/.exec(
      String(text ?? '').normalize('NFKC').replace(/\s/g, ''),
    );
    if (!match || n < 1 || n > 100 || !Number.isInteger(n)) return null;
    return { done: n - 1, points: Number(match[1]) };
  }

  function petScore(run) {
    if (run.mode !== 'pet') return null;
    let reading = run.scoreReading ?? null;
    // Also support existing ledgers without a stored snapshot.
    for (const row of [...Object.values(run.drafts), ...Object.values(run.records)]) {
      if (reading && row.n <= reading.done + 1) continue;
      const value = scoreReading(row.n, row.source?.text);
      if (value) reading = value;
    }
    const manual = run.scoreOverride;
    if (manual && (!reading || manual.done >= reading.done))
      return { ...manual, manual: true };
    return reading;
  }

  function predictScore(level, reading, average) {
    const done = reading?.done ?? 0;
    const points = reading?.points ?? 0;
    const remaining = 100 - done;
    const mean = done ? points / done : null;
    const pace = average ?? mean;
    const total = pace == null ? null : Math.round(points + remaining * pace);
    const offset = 130 - Math.floor(level / 3);
    const tier = total == null ? null :
      Math.max(80, Math.min(150, Math.floor((total - offset) / 10) * 10));
    const targets = [];
    for (let grade = 80; grade <= 150; grade += 10) {
      const required = grade === 80 ? 0 : grade + offset;
      const gap = Math.max(0, required - points);
      targets.push({
        grade, required, gap,
        pace: remaining ? Math.ceil(gap * 100 / remaining) / 100 : null,
      });
    }
    const next = targets.find((target) => tier != null && target.grade > tier);
    return { total, mean, tier, remaining, targets, next };
  }

  function upsertDraft(run, input, now) {
    requireActive(run);
    const n = ringNumber(run, input.n);
    const next = clone(run),
      old = next.drafts[n];
    if (run.mode === 'pet' && input.source?.kind === 'ocr') {
      const reading = scoreReading(n, input.source.text);
      if (reading && reading.done >= (run.scoreReading?.done ?? 0))
        next.scoreReading = reading;
    }
    if (next.previousRings) delete next.previousRings[n];
    next.drafts[n] = {
      ...clone(input),
      n,
      createdAt: old?.createdAt ?? time(now, run.updatedAt),
      updatedAt: time(now, run.updatedAt),
    };
    next.updatedAt = time(now, run.updatedAt);
    return next;
  }
  function removeDraft(run, n, now) {
    ringNumber(run, n);
    const next = clone(run);
    delete next.drafts[n];
    next.updatedAt = time(now, run.updatedAt);
    return next;
  }
  function finishRun(run, options = {}) {
    if (run.status === 'completed') return clone(run);
    if (Object.keys(run.drafts).length && !options.discardDrafts)
      throw new Error('还有未处理的识别草稿，请先核对或明确丢弃');
    const next = clone(run),
      endedAt = time(options.endedAt, run.updatedAt);
    if (endedAt < run.startedAt) throw new Error('结束时间不能早于开始时间');
    next.discardedDrafts = [
      ...(run.discardedDrafts || []),
      ...Object.values(run.drafts).map((draft) => ({
        ...draft,
        discardedAt: endedAt,
      })),
    ];
    next.drafts = {};
    next.status = 'completed';
    next.endedAt = endedAt;
    next.updatedAt = endedAt;
    return next;
  }
  function removeArchivedRun(state, id) {
    const matches = state.runs.filter((run) => run.id === id);
    if (!id || matches.length !== 1 || matches[0].status !== 'completed')
      throw Error('无法唯一确定已结束的轮次，未删除');
    return { ...state, runs: state.runs.filter((run) => run.id !== id) };
  }

  function sumField(rows, field) {
    let total = 0,
      unknown = 0;
    for (const row of rows) {
      const value = money(row[field], field);
      if (value === null) unknown++;
      else total += value;
      if (!Number.isSafeInteger(total))
        throw new Error('金额合计超过安全整数范围');
    }
    return { total, unknown };
  }
  function summarize(run) {
    const previousCount = Object.keys(run.previousRings ?? {}).length;
    const records = Object.values(run.records),
      results = run.results;
    const actualCost = sumField(records, 'actualCost'),
      referenceCost = sumField(records, 'referenceCost');
    const actualIncome = sumField(results, 'actualIncome'),
      referenceIncome = sumField(results, 'referenceIncome');
    return {
      recordCount: records.length,
      previousCount,
      progressCount: records.length + previousCount,
      maxRings: maxRings(run.mode),
      draftCount: Object.keys(run.drafts).length,
      resultCount: results.length,
      actualCost: actualCost.total,
      actualCostUnknown: actualCost.unknown,
      referenceCost: referenceCost.total,
      referenceCostUnknown: referenceCost.unknown,
      actualIncome: actualIncome.total,
      actualIncomeUnknown: actualIncome.unknown,
      referenceIncome: referenceIncome.total,
      referenceIncomeUnknown: referenceIncome.unknown,
      knownNet: actualIncome.total - actualCost.total,
      actualNet:
        actualCost.unknown || actualIncome.unknown
          ? null
          : actualIncome.total - actualCost.total,
    };
  }
  function readLegacy(storage, key, fallback, warnings) {
    try {
      const text = storage.getItem(key);
      return text == null ? fallback : JSON.parse(text);
    } catch (error) {
      warnings.push(`旧数据 ${key} 无法读取：${error.message}`);
      return fallback;
    }
  }
  function legacyMoney(value) {
    return typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0
      ? value
      : null;
  }
  function legacyTime(value, fallback = 0) {
    return typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0
      ? value
      : fallback;
  }
  function migrateRun(
    old,
    roleId,
    mode,
    isHistory,
    prices,
    storage,
    warnings,
    sourceKey,
    index,
  ) {
    if (!old || typeof old !== 'object' || !Array.isArray(old.rings)) {
      warnings.push(sourceKey + '：跳过无效轮次');
      return null;
    }
    const oldId = String(old.id ?? 'missing-' + index);
    let run = createRun(mode, {
      id: `legacy:${roleId}:${mode}:${oldId}`,
      roleId,
      startedAt: legacyTime(old.startedAt),
    });
    run.legacy = { key: sourceKey, id: oldId, original: clone(old) };
    for (let i = 0; i < Math.min(old.rings.length, maxRings(mode)); i++) {
      const ring = old.rings[i];
      if (!ring || !ring.t) continue;
      const explicitReference = owns(ring, 'reference');
      const referenceCost = explicitReference
        ? legacyMoney(ring.reference)
        : (legacyMoney(prices?.[ring.t]) ?? defaultReference(mode, ring.t));
      const record = {
        n: i + 1,
        typeId: String(ring.t),
        item: String(ring.item ?? ''),
        actualCost: legacyMoney(ring.paid),
        referenceCost,
        createdAt: run.startedAt,
        updatedAt: run.startedAt,
        source: {
          kind: 'legacy',
          legacyKey: sourceKey,
          text: ring.formOrigin?.text ?? '',
          inference: clone(ring.formOrigin ?? null),
        },
      };
      run.records[i + 1] = record;
      if (!typeInfo(mode, ring.t))
        warnings.push(
          `${sourceKey} 第${i + 1}环类型未识别，保留原值 ${ring.t}`,
        );
    }
    const formKey = `mhxy_form_v5_${roleId}_${mode}_${oldId}`;
    const forms = readLegacy(storage, formKey, {}, warnings);
    for (const [key, draft] of Object.entries(
      forms && typeof forms === 'object' ? forms : {},
    )) {
      const n = Number(key);
      if (
        !draft ||
        draft.dismissed ||
        !Number.isInteger(n) ||
        n < 1 ||
        n > maxRings(mode)
      )
        continue;
      if (old.rings[n - 1]?.formOrigin?.text === draft.text && !draft.conflict)
        continue;
      run.drafts[n] = {
        ...clone(draft),
        n,
        typeId: draft.editTid ?? draft.tid ?? '',
        item: draft.editItem ?? draft.item ?? '',
        source: {
          kind: 'legacy-ocr',
          text: draft.text ?? '',
          inference: clone(draft),
        },
      };
    }
    for (const [key, draft] of Object.entries(old.ocrRows || {})) {
      const n = Number(key);
      if (
        !draft ||
        draft.posted ||
        run.drafts[n] ||
        !Number.isInteger(n) ||
        n < 1 ||
        n > maxRings(mode)
      )
        continue;
      run.drafts[n] = {
        n,
        typeId: draft.t ?? '',
        item: String(draft.item ?? ''),
        source: {
          kind: 'legacy-ocr',
          text: draft.source ?? '',
          inference: clone(draft),
        },
      };
    }
    const kindNames = {
      book: '制造指南书',
      iron: '百炼精铁',
      zhanpo: '战魄',
      lingshi_book: '灵饰指南书',
      lingshi_stone: '元灵晶石',
      xiulian_guo: '修炼果',
      xiulian_200: '修炼点',
      furniture3: '3级家具设计图',
    };
    const rewardLabels =
      mode === 'chain'
        ? Object.entries(old.rewards || {}).flatMap(([stage, labels]) =>
            (Array.isArray(labels) ? labels : []).map((label) => ({
              label,
              stage: [100, 200, 300].includes(Number(stage))
                ? Number(stage)
                : null,
              used: false,
            })),
          )
        : (Array.isArray(old.reward)
            ? old.reward
            : old.reward
              ? [old.reward]
              : []
          ).map((label) => ({ label, stage: null, used: false }));
    const incomes = Array.isArray(old.incomeItems) ? old.incomeItems : [];
    function appendLegacyResult(result, index, stage = null) {
      const raw = typeof result === 'string' ? { name: result } : result;
      if (
        !raw ||
        typeof raw !== 'object' ||
        ['无', '未记录'].includes(raw.name)
      )
        return;
      if (['自定义收入', '补录收入'].includes(raw.name)) {
        (run.legacy.unallocatedIncomeItems ||= []).push(clone(raw));
        warnings.push(
          sourceKey + '：旧汇总收入不是结果物品，保留原始收入信息但不生成物品',
        );
        return;
      }
      const knownName = raw.name || kindNames[raw.kind];
      const item = knownName ? String(knownName) : '待核对旧奖励';
      const details = [
        raw.details,
        raw.level != null ? String(raw.level) + '级' : '',
        raw.subType || raw.subtype || '',
      ]
        .filter(Boolean)
        .join(' · ');
      const quantity =
        Number.isSafeInteger(raw.qty) && raw.qty > 0 ? raw.qty : 1;
      const amount =
        legacyMoney(raw.amount) ??
        legacyMoney(
          legacyMoney(raw.unitPrice) === null ? null : raw.unitPrice * quantity,
        );
      if (!knownName)
        warnings.push(
          sourceKey + '：旧奖励没有可确认的物品名称，保留原始对象待核',
        );
      const explicitStage =
        mode === 'chain' && [100, 200, 300].includes(raw.stage)
          ? raw.stage
          : null;
      const canonicalName =
        raw.kind === 'book'
          ? `${raw.level}级制造指南书${raw.subType || raw.subtype ? '-' + (raw.subType || raw.subtype) : ''}`
          : raw.kind === 'iron'
            ? `${raw.level}级百炼精铁`
            : raw.kind === 'lingshi_book'
              ? `${raw.level}灵饰指南书`
              : raw.kind === 'lingshi_stone'
                ? `${raw.level}元灵晶石`
                : raw.kind === 'zhanpo'
                  ? '160级战魄'
                  : kindNames[raw.kind];
      const match = rewardLabels.find(
        (entry) =>
          !entry.used &&
          (entry.label === raw.name ||
            entry.label === canonicalName ||
            JSON.stringify(entry.label) === JSON.stringify(result)),
      );
      if (match) match.used = true;
      run.results.push({
        id: 'legacy-result:' + index,
        item,
        quantity,
        details,
        stage: explicitStage ?? stage ?? match?.stage ?? null,
        actualIncome: null,
        referenceIncome: amount,
        source: {
          kind: 'legacy-estimate',
          review: !knownName,
          inference: clone(result),
        },
        createdAt: run.startedAt,
        updatedAt: run.startedAt,
      });
    }
    if (incomes.length) {
      incomes.forEach((result, index) => appendLegacyResult(result, index));
      // Keep result-stage information even when historical valuation omitted an item.
      for (const [index, entry] of rewardLabels.entries())
        if (!entry.used)
          appendLegacyResult(entry.label, 'stage-' + index, entry.stage);
    } else if (mode === 'chain') {
      rewardLabels.forEach((entry, index) =>
        appendLegacyResult(entry.label, index, entry.stage),
      );
    } else {
      const labels = Array.isArray(old.reward)
        ? old.reward
        : old.reward
          ? [old.reward]
          : [];
      labels.forEach((result, index) => appendLegacyResult(result, index));
    }
    if (legacyMoney(old.extraCost)) {
      run.legacy.unallocatedExtraCost = old.extraCost;
      warnings.push(
        `${sourceKey} 另有旧附加成本 ${old.extraCost} 两，未归属物品，需手工核对；未混入本轮逐环合计`,
      );
    }
    if (old.income != null || old.totalCost != null || old.profit != null) {
      run.legacy.aggregate = {
        income: old.income ?? null,
        totalCost: old.totalCost ?? null,
        profit: old.profit ?? null,
      };
    }
    if (isHistory || old.done) {
      run.status = 'completed';
      run.endedAt = legacyTime(old.doneAt ?? old.settledAt, run.startedAt);
    }
    run.updatedAt = run.endedAt ?? run.startedAt;
    return run;
  }
  /** Reads ONLY old keys. It does not write, delete, or touch the new namespace. */
  function migrateLegacy(storage) {
    const warnings = [],
      state = emptyState();
    const oldRoles = readLegacy(storage, 'mhxy_users', [], warnings);
    const validRoles = Array.isArray(oldRoles)
      ? oldRoles
          .filter((role) => role && role.id != null)
          .map((role) => ({
            id: String(role.id),
            name: String(role.name ?? role.id),
          }))
      : [];
    state.roles = validRoles.length
      ? [...new Map(validRoles.map((role) => [role.id, role])).values()]
      : state.roles;
    const active = readLegacy(storage, 'mhxy_active', null, warnings);
    state.activeRoleId =
      state.roles.find((role) => role.id === String(active))?.id ??
      state.roles[0].id;
    for (const role of state.roles) {
      for (const mode of ['pet', 'chain']) {
        const prefix = mode === 'pet' ? 'mhxy_' : 'mhxy3_';
        const prices = readLegacy(
          storage,
          prefix + 'prices_' + role.id,
          {},
          warnings,
        );
        let currentKey = prefix + 'cur_' + role.id,
          historyKey = prefix + 'runs_' + role.id;
        if (!validRoles.length && mode === 'pet') {
          currentKey =
            storage.getItem('mhxy_cur') != null
              ? 'mhxy_cur'
              : 'mhxy_pet_ring_current';
          historyKey =
            storage.getItem('mhxy_runs') != null
              ? 'mhxy_runs'
              : 'mhxy_pet_ring_runs';
        }
        const current = readLegacy(storage, currentKey, null, warnings),
          history = readLegacy(storage, historyKey, [], warnings);
        const candidates = [
          ...(current
            ? [{ old: current, key: currentKey, historic: false }]
            : []),
          ...(Array.isArray(history)
            ? history.map((old) => ({ old, key: historyKey, historic: true }))
            : []),
        ];
        const collected = new Map();
        candidates.forEach((candidate, index) => {
          const run = migrateRun(
            candidate.old,
            role.id,
            mode,
            candidate.historic,
            prices,
            storage,
            warnings,
            candidate.key,
            index,
          );
          if (!run) return;
          if (collected.has(run.id)) {
            warnings.push(run.id + ' 重复旧轮次，仅保留首条');
            return;
          }
          collected.set(run.id, run);
        });
        state.runs.push(...collected.values());
      }
    }
    state.migration = {
      source: 'legacy-v3-to-v10',
      warnings: [...warnings],
      importedRuns: state.runs.length,
    };
    return { state, warnings };
  }
  return {
    SCHEMA_VERSION,
    STORAGE_KEY,
    types,
    legacyTypes,
    typeInfo,
    legacyEquipmentId,
    maxRings,
    defaultReference,
    emptyState,
    createRun,
    getActiveRun,
    startRun,
    markPrevious,
    upsertRecord,
    removeRecord,
    upsertResult,
    removeResult,
    petScore,
    predictScore,
    upsertDraft,
    removeDraft,
    finishRun,
    removeArchivedRun,
    summarize,
    migrateLegacy,
  };
})();
if (typeof module !== 'undefined') module.exports = Ledger;
