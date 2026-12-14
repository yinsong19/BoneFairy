'use strict';
/** Per-ring recognition, separate from task completion and accounting. */
const Recognition = (() => {
  const quest = typeof Quest !== 'undefined' ? Quest : require('./classify.js');
  const dictionary =
    typeof Dictionary !== 'undefined' ? Dictionary : require('./catalog.js');
  const lexicon =
    typeof Lexicon !== 'undefined' ? Lexicon : require('./lexicon.js');
  const ledger =
    typeof Ledger !== 'undefined' ? Ledger : require('./ledger.js');
  const clone = (value) => JSON.parse(JSON.stringify(value));

  const MAX_ATTEMPTS = 10;
  function attempts(run, n) {
    return run.drafts[n]?.recognition?.attempts ?? run.ocrAttempts?.[n] ?? 0;
  }
  function finished(run, n) {
    return (
      !!run.records[n] ||
      run.drafts[n]?.recognition?.phase === 'locked' ||
      attempts(run, n) >= MAX_ATTEMPTS
    );
  }

  function qualification(parsed) {
    if (
      !parsed.n ||
      !quest.taskId(parsed) ||
      parsed.typeConflict ||
      parsed.colorConflict ||
      parsed.reasons.includes('OCR 文字待核') ||
      parsed.reasons.includes('替代说明未读全')
    )
      return null;
    if (parsed.inferences.some((item) => item.field === 'type')) return null;
    if (
      parsed.candidates.filter(
        (item) => item.field === 'target' && item.compatible,
      ).length > 1 ||
      parsed.candidates.filter(
        (item) => item.field === 'npc' && item.compatible,
      ).length > 1
    )
      return null;
    if (parsed.npc && !lexicon.npc(parsed.npc)) return null;
    if (parsed.kind === '寻人' || parsed.kind === '战斗') {
      if (!parsed.npc || !lexicon.npc(parsed.npc)) return null;
    } else {
      const variant = parsed.type === '变异召唤兽';
      const row = dictionary.lookup(
        variant ? parsed.name.replace(/^变异/, '') : parsed.name,
      );
      if (
        !row ||
        row.type !== (variant ? '召唤兽' : parsed.type) ||
        (parsed.level != null && row.level !== parsed.level)
      )
        return null;
    }
    return parsed.inferences.length ? 'inferred' : 'exact';
  }
  function evidence(prior, entry) {
    const rows = clone(prior?.observations || []);
    // Preserve older versions' original and variant text during an in-place upgrade.
    for (const text of [
      prior?.source?.text,
      ...(prior?.variants || []),
      entry.text,
    ].filter(Boolean)) {
      if (!rows.some((row) => row.text === text))
        rows.push({
          text,
          at: text === entry.text ? entry.at : prior?.source?.at || null,
        });
    }
    return rows;
  }
  function createTracker({
    referenceFor = (run, typeId) => ledger.defaultReference(run.mode, typeId),
  } = {}) {
    function observe(run, entry, now = Date.now()) {
      const n = quest.round(entry.text, entry.mode);
      if (!n) return { changed: false, invalid: true };
      const prior = run.drafts[n];
      // Only the ring number is needed to skip posted or already locked rings.
      if (finished(run, n)) return { changed: false };
      const parsed = quest.parse(
        entry.text,
        entry.mode,
        entry.uncertain,
        {},
        entry.colors,
      );
      const match = qualification(parsed);
      const locked = !!match;
      const count = attempts(run, n) + 1;
      const phase = locked
        ? 'locked'
        : count >= MAX_ATTEMPTS
          ? 'exhausted'
          : parsed.inferences.length || parsed.candidates.length
            ? 'inferring'
            : 'observing';
      const observations = evidence(prior, entry);
      const typeId = quest.taskId(parsed);
      const next = {
        ...clone(prior || {}),
        n: parsed.n,
        typeId,
        item: parsed.name || parsed.npc || '',
        actualCost: prior?.actualCost ?? null,
        referenceCost: referenceFor(run, prior?.editTypeId ?? typeId),
        observations,
        variants: observations
          .map((row) => row.text)
          .filter((text) => text !== entry.text),
        recognition: {
          phase,
          match,
          attempts: count,
          lockedAt: locked ? now : null,
        },
        source: {
          kind: 'ocr',
          text: entry.text,
          ...(entry.colors?.length ? { colors: entry.colors } : {}),
          at: entry.at,
          inferences: parsed.inferences,
          basis: parsed.basis,
          reasons: parsed.reasons,
          uncertain: !!entry.uncertain,
        },
      };
      // Spread prior first: editItem/editTypeId/editActualCost/editReferenceCost remain human-owned.
      return { parsed, draft: next, changed: true, locked };
    }
    return { observe };
  }
  return { createTracker, MAX_ATTEMPTS, finished };
})();
if (typeof module !== 'undefined') module.exports = Recognition;
