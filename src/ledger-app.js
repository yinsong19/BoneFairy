'use strict';
/** Application coordinator: persistence, capture routing and small ledger views. */
const LedgerApp = (() => {
  const hostedManual = typeof HOSTED_MANUAL !== 'undefined' && HOSTED_MANUAL;
  // getRandomValues is available on HTTP, unlike randomUUID.
  const newId = () => crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  const $ = (id) => document.getElementById(id);
  const modeName = (mode) => (mode === 'pet' ? '宠环' : '任务链');
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const money = (value) =>
    value == null ? '未填' : value.toLocaleString('zh-CN');
  const date = (value) =>
    value
      ? new Date(value).toLocaleString('zh-CN', { hour12: false })
      : '旧轮次';
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  let state,
    savedText,
    mode = 'pet',
    view = 'current',
    historyId = null;
  const selectedRuns = {},
    selectedRoles = {},
    selectedDrafts = {},
    selectedRings = {},
    ringSegments = {},
    ignored = new Set(),
    lastRead = new Map();
  let bindings = {},
    toastTimer,
    releaseWriter = () => {};

  function toast(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      $('toast').hidden = true;
    }, 5000);
  }
  function action(fn) {
    return (...args) => {
      try {
        return fn(...args);
      } catch (error) {
        toast(error.message);
      }
    };
  }
  function button(text, fn, className = 'secondary') {
    const element = node('button', text, className);
    element.type = 'button';
    element.onclick = action(fn);
    return element;
  }
  function byId(id) {
    return state.runs.find((run) => run.id === id);
  }
  function activeRun(forMode) {
    return (
      state.runs.find(
        (run) =>
          run.id === selectedRuns[forMode] &&
          run.mode === forMode &&
          run.status === 'active',
      ) ||
      state.runs
        .filter((run) => run.mode === forMode && run.status === 'active')
        .sort((a, b) => b.startedAt - a.startedAt)[0]
    );
  }
  function currentRun() {
    return view === 'history' ? byId(historyId) : activeRun(mode);
  }
  function roleName(run) {
    return state.roles.find((role) => role.id === run.roleId)?.name || '';
  }
  function typeName(run, id) {
    return Ledger.typeInfo(run.mode, id)?.name || id || '待核';
  }

  /** Optimistic locking prevents another tab from being silently overwritten. */
  function persist(next) {
    if (localStorage.getItem(Ledger.STORAGE_KEY) !== savedText) {
      capture.stop('数据已在其他页面更新');
      bindings = {};
      throw Error('数据已在另一页面更新，请刷新后继续');
    }
    const text = JSON.stringify(next);
    localStorage.setItem(Ledger.STORAGE_KEY, text);
    savedText = text;
    state = next;
  }
  function changeRun(id, transform) {
    const next = copy(state),
      index = next.runs.findIndex((run) => run.id === id);
    if (index < 0) throw Error('轮次不存在');
    next.runs[index] = transform(next.runs[index]);
    persist(next);
  }
  function log(text, details = []) {
    const list = $('log-lines');
    const row = node('div');
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    row.append(node('span', time + '　' + text, 'log-heading'), ...details);
    list.prepend(row);
    if (list.childElementCount > 100) list.lastElementChild.remove();
    $('log-count').textContent = String(list.childElementCount);
  }

  function logRead(entry, parsed, draft) {
    const fields = [];
    function add(label, value, color = '') {
      const line = node('div', null, 'log-field ' + color);
      line.append(node('strong', label), node('span', value));
      fields.push(line);
    }
    add('原文', entry.text);
    for (const [color, label] of [['red', '红字'], ['green', '绿字']]) {
      const spans = (entry.colors || []).filter((part) => part.color === color);
      const values = spans.map(({ text, confidence }) => {
        const percent = Number.isFinite(confidence) ? (confidence * 100).toFixed(1) + '%' : '—';
        return (text.trim() || '未读出') + ' ' + percent;
      });
      add(label, values.join('　·　') || '未检测到', 'log-' + color);
    }
    let heading = modeName(entry.mode) + ' · 环号待核';
    if (!parsed) {
      add('字典', '环号未确认，未填表');
    } else {
      heading = modeName(entry.mode) + ' · 第' + parsed.n + '环 · ' + recognitionLabel(draft);
      const match = draft.recognition.match;
      const status = match === 'exact' ? '精确匹配' : match === 'inferred' ? '推测匹配' : '待核';
      const result = [status, parsed.name, parsed.npc && 'NPC：' + parsed.npc,
        parsed.type !== '待核' && Quest.label(parsed)].filter(Boolean);
      add('字典', result.join(' · '));
      const corrections = parsed.inferences.filter((i) => i.field !== 'type')
        .map((i) => i.input + ' → ' + i.value + '（' + i.reason + '）');
      if (corrections.length) add('纠错', corrections.join('；'));
      if (!match) {
        const choices = parsed.candidates.filter((c) => c.compatible).map((c) => c.name);
        if (choices.length > 1) add('候选', [...new Set(choices)].join('、'));
        if (parsed.reasons.length) add('待核', parsed.reasons.join('；'));
      }
    }
    // An unreadable ring can recur on every frame; don't evict useful history.
    const key = JSON.stringify([heading, ...fields.map((line) => line.textContent)]);
    if (lastRead.get(entry.mode) === key) return;
    lastRead.set(entry.mode, key);
    log(heading, fields);
  }
  const browserOcr = typeof BROWSER_OCR !== 'undefined' && BROWSER_OCR;
  let manualOnly = hostedManual && (!browserOcr || !isSecureContext);
  async function showServerMode() {
    if (hostedManual) {
      if (browserOcr && isSecureContext) {
        setStatus({ state: 'idle', message: '浏览器本地 OCR · 未共享' });
      } else {
        setStatus({ state: 'idle', message: '网页手动版' });
        $('share').title = '共享窗口需要 HTTPS';
      }
      return;
    }
    try {
      const response = await fetch('/api/model', { signal: AbortSignal.timeout(3000) });
      if (!response.ok || (await response.json()).available !== false) return;
      manualOnly = true;
      setStatus({ state: 'idle', message: '手动模式 · 未启用 OCR' });
      $('share').title = '请配置本机模型后重启以使用识别';
    } catch {
      // Older local servers remain compatible; capture reports its own errors.
    }
  }
  function setStatus(status) {
    $('capture-status').textContent = status.message;
    if ($('overview-status')) $('overview-status').textContent = status.message;
    $('capture-status').dataset.state = status.state;
    $('stop').disabled = status.state === 'idle';
    $('share').disabled = manualOnly || status.state === 'choosing';
  }
  const referenceFor = (run, typeId) =>
    Prices.get(state, run.mode, typeId, run.roleId);
  const recognition = Recognition.createTracker({ referenceFor });
  const capture = createWindowCapture({
    onEntry: receive,
    onStatus: setStatus,
  });

  function bindCapture() {
    bindings = {};
    lastRead.clear();
    for (const forMode of ['pet', 'chain']) {
      const run = activeRun(forMode);
      if (run) bindings[forMode] = run.id;
    }
    if (!Object.keys(bindings).length) throw Error('请先开始一轮');
    ignored.clear();
  }
  function startCapture() {
    bindCapture();
    log('开始共享');
    capture.start();
  }
  function stopCapture() {
    capture.stop();
    bindings = {};
    log('已停止共享');
  }

  function receive(entry) {
    const run = byId(bindings[entry.mode]);
    if (!run || run.status !== 'active') {
      if (!ignored.has(entry.mode)) {
        log(modeName(entry.mode) + '没有绑定的进行中轮次，未填表');
        ignored.add(entry.mode);
      }
      return;
    }
    const result = recognition.observe(run, entry);
    const parsed = result.parsed;
    if (result.invalid) {
      logRead(entry);
      return;
    }
    if (!result.changed) return;
    const draft = result.draft;
    changeRun(run.id, (value) => Ledger.upsertDraft(value, draft, Date.now()));
    logRead(entry, parsed, draft);
    if (currentRun()?.id === run.id) renderRun(true);
  }

  function recognitionLabel(draft) {
    return (
      { locked: '内容已锁定', inferring: '推测中', observing: '识别中' }[
        draft.recognition?.phase
      ] || '待核'
    );
  }
  function sourceForRecord(draft, item, typeId) {
    return {
      ...draft.source,
      variants: draft.variants || [],
      observations: draft.observations || [],
      recognition: draft.recognition || null,
      edited: item !== draft.item || typeId !== draft.typeId,
    };
  }

  function createRun() {
    if (activeRun(mode)) throw Error('本玩法仍有进行中轮次，请先结束');
    const next = copy(state);
    const run = Ledger.createRun(mode, {
      id: newId(),
      roleId: selectedRoles[mode] || state.activeRoleId,
      startedAt: Date.now(),
    });
    next.runs.push(run);
    persist(next);
    selectedRuns[mode] = run.id;
    view = 'current';
    render();
  }
  function finishRun() {
    const run = currentRun();
    if (!run || run.status !== 'active') return;
    selectedRoles[mode] = run.roleId;
    const count = Object.keys(run.records).length,
      pending = pendingDrafts(run).length;
    const message =
      '结束本轮？已记录 ' +
      count +
      '/' +
      Ledger.maxRings(run.mode) +
      ' 环' +
      (pending ? '，另有 ' + pending + ' 条未核识别将移出待核列表' : '');
    if (!confirm(message)) return;
    changeRun(run.id, (value) =>
      Ledger.finishRun(value, { discardDrafts: true, endedAt: Date.now() }),
    );
    stopCapture();
    historyId = run.id;
    view = 'history';
    render();
  }

  const pendingDrafts = (run) =>
    Object.values(run.drafts).filter((draft) => !run.records[draft.n]);

  function renderSummary(run) {
    const host = $('summary');
    host.replaceChildren();
    host.hidden = !run;
    if (!run) return;
    const totals = Ledger.summarize(run);
    const entries = [
      [
        '已记录',
        totals.recordCount + ' / ' + totals.maxRings + ' 环',
        pendingDrafts(run).length + ' 条待核',
      ],
      [
        '已知实付 · 两',
        money(totals.actualCost),
        totals.actualCostUnknown
          ? totals.actualCostUnknown + ' 项实付未填'
          : '实付已填齐',
      ],
      [
        '参考合计 · 两',
        money(totals.referenceCost),
        totals.referenceCostUnknown
          ? totals.referenceCostUnknown + ' 项参考未填'
          : '参考已填齐',
      ],
      [
        '结果物品',
        run.results.reduce((count, item) => count + item.quantity, 0) + ' 件',
        run.results.length + ' 条记录',
      ],
    ];
    for (const [index, [label, value, secondary]] of entries.entries()) {
      const metric = node('div', null, 'metric'),
        title = node('span', null, 'metric-label');
      title.append(
        Visuals.icon(['grid', 'coins', 'tag', 'gift'][index]),
        document.createTextNode(label),
      );
      metric.append(title, node('strong', value), node('small', secondary));
      host.append(metric);
    }
  }
  function table(headers, rows) {
    const element = node('table'),
      head = node('thead'),
      headRow = node('tr'),
      body = node('tbody');
    for (const text of headers) {
      const cell = node('th', text);
      cell.scope = 'col';
      headRow.append(cell);
    }
    head.append(headRow);
    element.append(head, body);
    for (const cells of rows) {
      const row = node('tr');
      for (const content of cells) {
        const cell = node('td');
        if (content instanceof Node) cell.append(content);
        else cell.textContent = String(content);
        row.append(cell);
      }
      body.append(row);
    }
    return element;
  }
  function amount(value) {
    return node('span', money(value), value == null ? 'muted num' : 'num');
  }
  function itemCell(item, detail, type) {
    return Visuals.item(item, detail, type);
  }
  function empty(text) {
    const host = node('div', null, 'empty-state');
    host.append(Visuals.icon('archive'), node('span', text));
    return host;
  }

  function renderRecords(run) {
    const records = Object.values(run.records).sort((a, b) => a.n - b.n);
    $('records-table').replaceChildren(
      records.length
        ? table(
            ['环号', '物品 / 目标', '实付 · 两', '参考 · 两', '来源', '操作'],
            records.map((record) => {
              const operations = node('div', null, 'row-actions');
              operations.append(
                button('编辑', () => editRecord(run.id, record.n), 'quiet'),
                button(
                  '删除',
                  () => {
                    if (!confirm('删除第 ' + record.n + ' 环记录？')) return;
                    changeRun(run.id, (value) =>
                      Ledger.removeRecord(value, record.n, Date.now()),
                    );
                    renderRun();
                  },
                  'quiet danger',
                ),
              );
              const source = node(
                'span',
                record.source?.kind === 'ocr'
                  ? record.source.edited
                    ? '识别·已改'
                    : '识别'
                  : record.source?.kind === 'manual'
                    ? '手填'
                    : '旧记录',
                record.source?.kind === 'ocr' ? 'source-auto' : 'source-manual',
              );
              return [
                record.n,
                itemCell(
                  record.item,
                  typeName(run, record.typeId),
                  record.typeId,
                ),
                amount(record.actualCost),
                amount(record.referenceCost),
                source,
                operations,
              ];
            }),
          )
        : empty('尚无已确认记录'),
    );
  }
  function renderResults(run) {
    $('results-table').replaceChildren(
      run.results.length
        ? table(
            ['物品', '规格 / 阶段', '数量', '操作'],
            run.results.map((result) => {
              const operations = node('div', null, 'row-actions');
              operations.append(
                button('编辑', () => editResult(run.id, result.id), 'quiet'),
                button(
                  '删除',
                  () => {
                    if (!confirm('删除这条结果物品？')) return;
                    changeRun(run.id, (value) =>
                      Ledger.removeResult(value, result.id, Date.now()),
                    );
                    renderRun();
                  },
                  'quiet danger',
                ),
              );
              return [
                Visuals.item(result.item),
                [result.details, result.stage ? result.stage + ' 环' : '']
                  .filter(Boolean)
                  .join(' · ') || '—',
                result.quantity,
                operations,
              ];
            }),
          )
        : empty('还没有记录结果物品'),
    );
  }

  function field(form, label, id, value = '', options = {}) {
    const wrapper = node(
      'label',
      null,
      'field' + (options.full ? ' full' : ''),
    );
    const input = node(
      options.choices ? 'select' : options.multiline ? 'textarea' : 'input',
    );
    input.id = id;
    if (options.choices)
      input.append(
        ...options.choices.map(([name, key]) => new Option(name, key)),
      );
    else {
      input.type = options.type || 'text';
      if (input.type === 'number') {
        input.min = options.min ?? '0';
        input.step = '1';
      }
    }
    input.value = value ?? '';
    input.required = !!options.required;
    if (options.max != null) input.max = options.max;
    if (input.type === 'text') input.maxLength = 100;
    wrapper.append(node('span', label), input);
    form.append(wrapper);
    return input;
  }
  function readMoney(input) {
    if (input.value.trim() === '') return null;
    const value = Number(input.value);
    if (!Number.isSafeInteger(value) || value < 0)
      throw Error('金额必须为非负整数两，未知请留空');
    return value;
  }
  function entryFields(form, run, data, prefix, withRing = true) {
    const inputs = {};
    if (withRing)
      inputs.n = field(form, '环号', prefix + '-ring', data.n, {
        type: 'number',
        min: 1,
        max: Ledger.maxRings(run.mode),
        required: true,
      });
    const types = Ledger.types(run.mode);
    const selected = data.editTypeId ?? data.typeId;
    const legacyType =
      selected &&
      !types.some((type) => type.id === selected) &&
      Ledger.typeInfo(run.mode, selected);
    if (legacyType)
      types.push({ ...legacyType, name: legacyType.name + '（旧分类）' });
    inputs.type = field(
      form,
      '任务类型',
      prefix + '-type',
      data.editTypeId ?? data.typeId,
      {
        full: withRing,
        required: true,
        choices: [
          ['选择类型', ''],
          ...types.map((type) => [type.name, type.id]),
        ],
      },
    );
    inputs.item = field(
      form,
      '物品 / 目标',
      prefix + '-item',
      data.editItem ?? data.item,
      { full: withRing },
    );
    inputs.actual = field(
      form,
      '本条实付 · 两',
      prefix + '-actual',
      data.editActualCost !== undefined ? data.editActualCost : data.actualCost,
      { type: 'number' },
    );
    inputs.reference = field(
      form,
      '本条参考 · 两',
      prefix + '-reference',
      data.editReferenceCost !== undefined
        ? data.editReferenceCost
        : data.referenceCost,
      { type: 'number' },
    );
    return inputs;
  }
  function sourceDetails(source, variants = source?.variants || []) {
    const details = node('details', null, 'evidence');
    details.append(node('summary', '识别原文'));
    details.append(node('p', source?.text || '无识别原文'));
    if (source?.basis) details.append(node('p', source.basis, 'muted'));
    for (const text of variants) details.append(node('p', '另一次：' + text));
    return details;
  }
  function inferenceText(source) {
    return (source?.inferences || source?.inference?.inferences || [])
      .map((item) => item.input + ' → ' + item.value)
      .join('；');
  }
  function renderDraft(run, preserve) {
    const panel = $('entry-panel'),
      drafts = pendingDrafts(run).sort((a, b) => a.n - b.n);
    const selected =
      drafts.find((draft) => draft.n === selectedDrafts[run.id]) || drafts[0];
    if (
      preserve &&
      panel.dataset.run === run.id &&
      panel.dataset.ring === String(selected?.n) &&
      panel.querySelector('form')
    ) {
      updateDraftContext(run, selected, drafts);
      return;
    }
    panel.replaceChildren();
    panel.dataset.run = run.id;
    panel.dataset.ring = String(selected?.n);
    const header = node('div', null, 'panel-head');
    header.append(
      node('h3', run.status === 'active' ? '自动预填' : '本轮已结束'),
      node(
        'span',
        drafts.length ? drafts.length + ' 条待核' : '',
        'source-auto',
      ),
    );
    header.lastChild.id = 'draft-count';
    panel.append(header);
    if (run.status !== 'active') {
      panel.append(empty('可编辑过程记录或补记结果'));
      return;
    }
    if (!selected) {
      panel.append(empty('等待识别任务'));
      return;
    }
    selectedDrafts[run.id] = selected.n;
    const body = node('div', null, 'panel-body'),
      select = node('select');
    select.id = 'draft-select';
    select.setAttribute('aria-label', '待核环号');
    select.append(
      ...drafts.map(
        (draft) =>
          new Option(
            '#' + draft.n + ' 环' + (run.records[draft.n] ? ' · 已有记录' : ''),
            draft.n,
          ),
      ),
    );
    select.value = selected.n;
    select.onchange = () => {
      selectedDrafts[run.id] = Number(select.value);
      renderDraft(byId(run.id), false);
    };
    const picker = node('div', null, 'draft-picker'),
      portrait = node('span');
    portrait.id = 'draft-media';
    picker.append(portrait, select);
    body.append(picker);
    const form = node('form', null, 'form-grid');
    form.id = 'draft-form';
    const inputs = entryFields(form, run, selected, 'draft', false),
      occupied = !!run.records[selected.n];
    const notice = node('p', '', 'notice');
    notice.id = 'draft-warning';
    body.append(notice);
    form.oninput = action((event) => {
      const fields = new Map([
        [inputs.item, 'editItem'],
        [inputs.type, 'editTypeId'],
        [inputs.actual, 'editActualCost'],
        [inputs.reference, 'editReferenceCost'],
      ]);
      const fieldName = fields.get(event.target);
      if (!fieldName) return;
      changeRun(run.id, (current) => {
        const draft = current.drafts[selected.n];
        if (!draft) throw Error('草稿已变化');
        const value =
          event.target.type === 'number'
            ? event.target.value === ''
              ? null
              : Number(event.target.value)
            : event.target.value;
        return Ledger.upsertDraft(
          current,
          { ...draft, [fieldName]: value },
          Date.now(),
        );
      });
      syncDraftVisual(byId(run.id).drafts[selected.n]);
    });
    inputs.type.onchange = action(() => {
      changeRun(run.id, (current) => {
        const draft = current.drafts[selected.n];
        const next = { ...draft, editTypeId: inputs.type.value };
        if (!Object.hasOwn(draft, 'editReferenceCost')) {
          next.referenceCost = referenceFor(run, inputs.type.value);
          inputs.reference.value = next.referenceCost ?? '';
        }
        return Ledger.upsertDraft(current, next, Date.now());
      });
      syncDraftVisual(byId(run.id).drafts[selected.n]);
    });
    const actions = node('div', null, 'form-actions full'),
      save = node('button', '核对并记录', 'primary');
    save.type = 'submit';
    save.id = 'draft-save';
    save.disabled = occupied;
    actions.append(
      save,
      button(
        occupied ? '保留原记录' : '忽略本条',
        () => {
          changeRun(run.id, (current) =>
            Ledger.removeDraft(current, selected.n, Date.now()),
          );
          renderRun();
        },
        'quiet',
      ),
    );
    form.append(actions);
    form.onsubmit = action((event) => {
      event.preventDefault();
      if (occupied) throw Error('已有记录，请使用记录表的编辑入口');
      const latest = byId(run.id);
      if (
        latest.status !== 'active' ||
        latest.records[selected.n] ||
        !latest.drafts[selected.n]
      )
        throw Error('本环已变化，请重新核对');
      const latestDraft = latest.drafts[selected.n];
      if (panel.dataset.evidence !== JSON.stringify(latestDraft.variants || []))
        throw Error('原文已更新，请重新核对');
      const source = sourceForRecord(
        latestDraft,
        inputs.item.value,
        inputs.type.value,
      );
      changeRun(run.id, (current) =>
        Ledger.removeDraft(
          Ledger.upsertRecord(
            current,
            {
              n: selected.n,
              typeId: inputs.type.value,
              item: inputs.item.value,
              actualCost: readMoney(inputs.actual),
              referenceCost: readMoney(inputs.reference),
              source,
            },
            Date.now(),
          ),
          selected.n,
          Date.now(),
        ),
      );
      log(
        modeName(run.mode) +
          ' #' +
          selected.n +
          ' · 已确认：' +
          inputs.item.value,
      );
      renderRun();
    });
    for (const input of Object.values(inputs)) input.disabled = occupied;
    const evidence = sourceDetails(selected.source, selected.variants);
    evidence.id = 'draft-evidence';
    body.append(form, evidence);
    panel.append(body);
    updateDraftContext(run, selected, drafts);
  }

  function syncDraftVisual(draft) {
    const host = $('draft-media');
    if (!host || !draft) return;
    const name = draft.editItem ?? draft.item,
      type = draft.editTypeId ?? draft.typeId;
    const key = JSON.stringify([name, type]);
    if (host.dataset.key === key) return;
    host.dataset.key = key;
    host.replaceChildren(
      Visuals.media(name, type, { size: 'large', lazy: false }),
    );
  }
  function updateDraftContext(run, draft, drafts) {
    syncDraftVisual(draft);
    const panel = $('entry-panel'),
      select = $('draft-select'),
      evidence = $('draft-evidence');
    select.replaceChildren(
      ...drafts.map(
        (item) =>
          new Option(
            '#' + item.n + ' 环' + (run.records[item.n] ? ' · 已有记录' : ''),
            item.n,
          ),
      ),
    );
    select.value = draft.n;
    $('draft-count').textContent = drafts.length + ' 条待核';
    for (const [id, editKey, baseKey] of [
      ['draft-item', 'editItem', 'item'],
      ['draft-type', 'editTypeId', 'typeId'],
      ['draft-actual', 'editActualCost', 'actualCost'],
      ['draft-reference', 'editReferenceCost', 'referenceCost'],
    ]) {
      const input = $(id);
      if (!Object.hasOwn(draft, editKey)) input.value = draft[baseKey] ?? '';
    }
    const occupied = !!run.records[draft.n],
      inference = inferenceText(draft.source);
    $('draft-warning').textContent = [
      recognitionLabel(draft) +
        (draft.recognition?.phase === 'locked' ? '，已跳过本环后续识别' : ''),
      ['editItem', 'editTypeId', 'editActualCost', 'editReferenceCost'].some(
        (key) => Object.hasOwn(draft, key),
      )
        ? '人工修改已保留'
        : '',
      draft.postLockConflict ? '锁定后出现不同内容，请人工核对' : '',
      occupied ? '已有记录，识别不会覆盖' : '',
      draft.conflict ? '同环原文有变化，请核对' : '',
      inference
        ? '推断：' + inference
        : draft.source?.reasons?.length || draft.source?.uncertain
          ? '识别待核：' + (draft.source.reasons?.join('；') || '文字可能有误')
          : '',
    ]
      .filter(Boolean)
      .join('；');
    $('draft-warning').dataset.phase = draft.recognition?.phase || 'observing';
    $('draft-warning').hidden = !$('draft-warning').textContent;
    const nextEvidence = sourceDetails(draft.source, draft.variants);
    nextEvidence.id = 'draft-evidence';
    nextEvidence.open = evidence.open;
    evidence.replaceWith(nextEvidence);
    panel.dataset.evidence = JSON.stringify(draft.variants || []);
  }

  /** Every ring is directly addressable; recognition never moves this selection. */
  function openOverview(runId) {
    const run = byId(runId);
    if (!run) return;
    const { modal, body } = dialog(
      modeName(run.mode) +
        ' · ' +
        (run.mode === 'pet' ? '100' : '300') +
        ' 环总览',
      true,
    );
    modal.classList.add('ring-overview');
    modal.id = 'ring-overview';
    const panel = node('section', null, 'ring-panel'),
      header = node('div', null, 'panel-head');
    const title = node('h3', '', 'muted');
    title.id = 'ring-title';
    const segments = node('nav', null, 'ring-segments');
    segments.id = 'ring-segments';
    segments.setAttribute('aria-label', '任务链环号分段');
    const status = node(
      'span',
      $('capture-status').textContent,
      'capture-status',
    );
    status.id = 'overview-status';
    header.append(title, status, segments);
    const key = node('div', null, 'ring-key');
    key.append(
      node('span', '已记录', 'key-recorded'),
      node('span', '识别待核', 'key-pending'),
      node('span', '空白 · 未填写'),
    );
    const grid = node('div', null, 'ring-grid');
    grid.id = 'ring-grid';
    grid.dataset.run = runId;
    grid.setAttribute('aria-label', '环号与任务内容');
    panel.append(header, key, grid);
    body.append(panel);
    renderRings(run);
  }

  function renderRings(run) {
    const grid = $('ring-grid'),
      nav = $('ring-segments');
    if (!grid || !nav || grid.dataset.run !== run.id) return;
    const focused = grid.contains(document.activeElement)
      ? Number(document.activeElement.dataset.ring)
      : null;
    const segment = run.mode === 'pet' ? 0 : ringSegments[run.id] || 0;
    nav.replaceChildren();
    nav.hidden = run.mode === 'pet';
    if (run.mode === 'chain') {
      for (let index = 0; index < 3; index++) {
        const tab = button(
          index * 100 + 1 + '–' + (index + 1) * 100 + ' 环',
          () => {
            ringSegments[run.id] = index;
            renderRings(byId(run.id));
          },
          index === segment ? 'active' : '',
        );
        tab.dataset.segment = index;
        tab.setAttribute('aria-pressed', String(index === segment));
        nav.append(tab);
      }
    }
    $('ring-title').textContent =
      Object.keys(run.records).length +
      '/' +
      Ledger.maxRings(run.mode) +
      ' 环已记录 · ' +
      pendingDrafts(run).length +
      ' 条待核';
    grid.replaceChildren();
    for (let n = segment * 100 + 1; n <= (segment + 1) * 100; n++) {
      const record = run.records[n],
        draft = run.drafts[n];
      const name = record
        ? record.item || typeName(run, record.typeId)
        : draft
          ? (draft.editItem ?? draft.item) ||
            typeName(run, draft.editTypeId ?? draft.typeId)
          : '未填写';
      const status = record
        ? '已记录'
        : draft
          ? draft.recognition?.phase === 'locked'
            ? '已锁定'
            : '识别中'
          : '';
      const cell = button(
        '',
        () => {
          selectedRings[run.id] = n;
          renderRings(byId(run.id));
          editRecord(run.id, n);
        },
        'ring-cell',
      );
      cell.dataset.ring = n;
      cell.dataset.state = record
        ? 'recorded'
        : draft
          ? draft.recognition?.phase === 'locked'
            ? 'locked'
            : 'pending'
          : 'empty';
      cell.classList.toggle('selected', selectedRings[run.id] === n);
      cell.setAttribute(
        'aria-label',
        '第 ' + n + ' 环，' + (status || '空白') + '，' + name,
      );
      const heading = node('span', null, 'ring-cell-head');
      heading.append(
        node('span', String(n), 'ring-number'),
        node('span', status, 'ring-state'),
      );
      const content = node('span', null, 'ring-content');
      if (record || draft)
        content.append(
          Visuals.typeIcon(
            record?.typeId || draft?.editTypeId || draft?.typeId,
          ),
        );
      content.append(node('span', name));
      cell.append(heading, content);
      cell.title =
        '第 ' +
        n +
        ' 环 · ' +
        name +
        (record
          ? '\n' +
            typeName(run, record.typeId) +
            '\n实付：' +
            money(record.actualCost) +
            ' 两；参考：' +
            money(record.referenceCost) +
            ' 两'
          : draft
            ? '\n' + recognitionLabel(draft) + '，尚未入账'
            : '\n点击填写');
      grid.append(cell);
    }
    grid.onkeydown = (event) => {
      const offset = {
        ArrowLeft: -1,
        ArrowRight: 1,
        ArrowUp: -10,
        ArrowDown: 10,
      }[event.key];
      if (!offset || !event.target.dataset.ring) return;
      const target = grid.querySelector(
        '[data-ring="' + (Number(event.target.dataset.ring) + offset) + '"]',
      );
      if (target) {
        event.preventDefault();
        target.focus();
      }
    };
    if (focused)
      grid
        .querySelector('[data-ring="' + focused + '"]')
        ?.focus({ preventScroll: true });
  }

  function renderHistory() {
    const runs = state.runs
      .filter((run) => run.mode === mode && run.status === 'completed')
      .sort((a, b) => b.startedAt - a.startedAt);
    $('history-panel').replaceChildren(
      runs.length
        ? table(
            ['轮次', '已记录', '已知实付 · 两', '参考合计 · 两', '操作'],
            runs.map((run) => {
              const totals = Ledger.summarize(run);
              return [
                itemCell(date(run.startedAt), roleName(run)),
                totals.recordCount + ' 环',
                itemCell(
                  money(totals.actualCost),
                  totals.actualCostUnknown + ' 项未填',
                ),
                itemCell(
                  money(totals.referenceCost),
                  totals.referenceCostUnknown + ' 项未填',
                ),
                button(
                  historyId === run.id ? '查看中' : '查看',
                  () => {
                    historyId = run.id;
                    render();
                  },
                  'quiet',
                ),
              ];
            }),
          )
        : empty('暂无历史轮次'),
    );
  }
  function renderRun(preserveDraft = false) {
    if (view === 'history') renderHistory();
    const run = currentRun();
    renderSummary(run);
    $('run-panel').hidden = !run;
    $('run-panel').classList.toggle('is-history', run?.status === 'completed');
    if (!run) return;
    renderRings(run);
    renderDraft(run, preserveDraft);
    renderRecords(run);
    renderResults(run);
  }
  function render() {
    const run = currentRun();
    $('page-title').textContent = modeName(mode);
    $('overview-open').textContent =
      mode === 'pet' ? '100 环总览' : '300 环总览';
    $('overview-open').prepend(Visuals.icon('grid'));
    $('overview-open').disabled = !run;
    $('run-caption').textContent = run
      ? date(run.startedAt) + (roleName(run) ? ' · ' + roleName(run) : '')
      : '';
    for (const tab of document.querySelectorAll('[data-mode]'))
      tab.classList.toggle('active', tab.dataset.mode === mode);
    for (const tab of document.querySelectorAll('[data-view]'))
      tab.classList.toggle('active', tab.dataset.view === view);
    $('new-run').hidden = !!activeRun(mode) || view === 'history';
    $('finish-run').hidden =
      !run || run.status !== 'active' || view === 'history';
    const active = state.runs.filter(
      (item) => item.mode === mode && item.status === 'active',
    );
    $('run-select').hidden = active.length < 2 || view === 'history';
    $('run-select').replaceChildren(
      ...active.map(
        (item) =>
          new Option(date(item.startedAt) + ' · ' + roleName(item), item.id),
      ),
    );
    if (run) $('run-select').value = run.id;
    $('history-panel').hidden = view !== 'history';
    if (view === 'history') renderHistory();
    renderRun();
    if (!run && view === 'current') {
      $('history-panel').hidden = false;
      $('history-panel').replaceChildren(empty('开始一轮后，共享游戏窗口'));
    }
  }

  function closeDialog(modal) {
    modal.close();
    modal.remove();
  }
  function dialog(title, wide = false) {
    const modal = node('dialog', null, 'modal' + (wide ? ' wide' : ''));
    const header = node('div', null, 'modal-head');
    header.append(
      node('h3', title),
      button('关闭', () => closeDialog(modal), 'quiet'),
    );
    const body = node('div', null, 'modal-body');
    modal.append(header, body);
    modal.addEventListener('close', () => modal.remove());
    document.body.append(modal);
    modal.showModal();
    return { modal, body };
  }
  function editRecord(runId, number = null) {
    const run = byId(runId);
    if (!run) return;
    const old = number != null ? run.records[number] : null;
    const draft = number != null ? run.drafts[number] : null;
    let useDraft = !old && !!draft;
    const initial =
      old ||
      (draft
        ? { ...draft, n: number }
        : {
            n: number ?? '',
            typeId: '',
            item: '',
            actualCost: null,
            referenceCost: null,
          });
    const { modal, body } = dialog(
      number != null ? '第 ' + number + ' 环' : '手动补录',
    );
    const form = node('form', null, 'form-grid'),
      inputs = entryFields(form, run, initial, 'record');
    inputs.n.disabled = number != null;
    let referenceEdited = false;
    inputs.reference.oninput = () => {
      referenceEdited = true;
    };
    inputs.type.onchange = () => {
      if (!referenceEdited)
        inputs.reference.value = referenceFor(run, inputs.type.value) ?? '';
    };
    if (draft) {
      const note = node(
        'p',
        old ? '已有记录已保留，可对照识别草稿' : '识别辅助预填，保存前请核对',
        'notice',
      );
      body.append(note);
      if (old)
        body.append(
          button(
            '采用识别名称与类型',
            () => {
              inputs.item.value = draft.editItem ?? draft.item;
              inputs.type.value = draft.editTypeId ?? draft.typeId;
              useDraft = true;
              note.textContent = '已采用识别名称与类型，金额保留原值';
            },
            'secondary',
          ),
        );
    }
    const save = node('button', '保存本环', 'primary full');
    save.type = 'submit';
    form.append(save);
    form.onsubmit = action((event) => {
      event.preventDefault();
      const n = Number(inputs.n.value),
        current = byId(runId);
      if (!old && current.records[n])
        throw Error('该环已有记录，请从环格打开编辑');
      if (
        old &&
        JSON.stringify(current.records[number]) !== JSON.stringify(old)
      )
        throw Error('记录已变化，请重新打开');
      const latestDraft = current.drafts[n];
      if (
        useDraft &&
        (!latestDraft ||
          JSON.stringify([
            latestDraft.source.text,
            latestDraft.typeId,
            latestDraft.item,
            latestDraft.variants,
          ]) !==
            JSON.stringify([
              draft.source.text,
              draft.typeId,
              draft.item,
              draft.variants,
            ]))
      )
        throw Error('本环识别原文已更新，请重新打开核对');
      const source = useDraft
        ? sourceForRecord(latestDraft, inputs.item.value, inputs.type.value)
        : old?.source
          ? { ...old.source, edited: true }
          : { kind: 'manual' };
      changeRun(runId, (value) => {
        const updated = Ledger.upsertRecord(
          value,
          {
            n,
            typeId: inputs.type.value,
            item: inputs.item.value,
            actualCost: readMoney(inputs.actual),
            referenceCost: readMoney(inputs.reference),
            source,
          },
          Date.now(),
        );
        return useDraft ? Ledger.removeDraft(updated, n, Date.now()) : updated;
      });
      selectedRings[runId] = n;
      ringSegments[runId] = Math.floor((n - 1) / 100);
      closeDialog(modal);
      renderRun();
      $('ring-grid')
        ?.querySelector('[data-ring="' + n + '"]')
        ?.focus({ preventScroll: true });
    });
    body.append(form);
    if (old)
      body.append(
        button(
          '清除此环记录',
          () => {
            if (!confirm('清除第 ' + number + ' 环记录？')) return;
            if (
              JSON.stringify(byId(runId).records[number]) !==
              JSON.stringify(old)
            )
              throw Error('记录已变化，请重新打开');
            changeRun(runId, (value) =>
              Ledger.removeRecord(value, number, Date.now()),
            );
            closeDialog(modal);
            renderRun();
          },
          'quiet danger',
        ),
      );
    if (old?.source?.text) body.append(sourceDetails(old.source));
    if (draft?.source?.text)
      body.append(sourceDetails(draft.source, draft.variants));
    if (number == null) inputs.n.focus();
    else inputs.item.focus();
  }
  function editResult(runId, resultId = null) {
    const run = byId(runId),
      previous = run.results.find((result) => result.id === resultId);
    const { modal, body } = dialog(previous ? '编辑结果物品' : '添加结果物品'),
      form = node('form', null, 'form-grid');
    const item = field(form, '物品名称', 'result-item', previous?.item, {
      required: true,
      full: true,
    });
    const details = field(
      form,
      '等级 / 规格',
      'result-details',
      previous?.details,
      { full: true },
    );
    const quantity = field(
      form,
      '数量',
      'result-quantity',
      previous?.quantity ?? 1,
      { type: 'number', min: 1, required: true },
    );
    const stage =
      run.mode === 'chain'
        ? field(form, '阶段', 'result-stage', previous?.stage ?? '', {
            choices: [
              ['未指定', ''],
              ['100环', '100'],
              ['200环', '200'],
              ['300环', '300'],
            ],
          })
        : null;
    const save = node('button', '保存结果', 'primary full');
    save.type = 'submit';
    form.append(save);
    form.onsubmit = action((event) => {
      event.preventDefault();
      changeRun(runId, (value) =>
        Ledger.upsertResult(
          value,
          {
            id: resultId || newId(),
            item: item.value,
            details: details.value,
            stage: stage?.value ? Number(stage.value) : null,
            quantity: Number(quantity.value),
          },
          Date.now(),
        ),
      );
      closeDialog(modal);
      renderRun();
    });
    body.append(form);
    item.focus();
  }

  function exportData() {
    const oldStorage = {};
    for (let index = 0; !hostedManual && index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (/^mhxy/.test(key) && key !== Ledger.STORAGE_KEY)
        oldStorage[key] = localStorage.getItem(key);
    }
    const blob = new Blob(
      [
        JSON.stringify(
          { exportedAt: new Date().toISOString(), state, oldStorage, ...(hostedManual ? { dictionary: Lexicon.changes() } : {}) },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob),
      link = node('a');
    link.href = url;
    link.download =
      '跑环记录-' + new Date().toISOString().slice(0, 10) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openPrices() {
    const priceMode = mode;
    const roleId =
      currentRun()?.roleId || selectedRoles[mode] || state.activeRoleId;
    const role = state.roles.find((item) => item.id === roleId);
    const { modal, body } = dialog(modeName(priceMode) + ' · 物品参考价格');
    modal.id = 'prices-dialog';
    const caption = node('p', (role?.name || '') + ' · 单位：两', 'muted');
    const form = node('form');
    form.id = 'prices-form';
    const inputs = new Map();
    const rows = Ledger.types(priceMode).map((type) => {
      const input = node('input');
      input.type = 'number';
      input.min = '0';
      input.step = '1';
      input.id = 'price-' + type.id;
      input.dataset.typeId = type.id;
      input.value = Prices.get(state, priceMode, type.id, roleId) ?? '';
      input.placeholder = '未设置';
      input.setAttribute('aria-label', type.name + '参考价（两）');
      inputs.set(type.id, input);
      return [Visuals.typeLabel(type.id, type.name), input];
    });
    const listing = node('div', null, 'table-wrap price-table');
    listing.append(table(['物品 / 任务类型', '参考价 · 两'], rows));
    const note = node(
      'p',
      '识别到类型后自动带入参考价；不填实付，不改已有记录及人工参考价。',
      'muted price-note',
    );
    const actions = node('div', null, 'form-actions price-actions');
    const save = node('button', '保存价格', 'primary');
    save.type = 'submit';
    save.id = 'prices-save';
    actions.append(
      button(
        '恢复默认',
        () => {
          for (const type of Ledger.types(priceMode))
            inputs.get(type.id).value = type.cost ?? '';
        },
        'quiet',
      ),
      save,
    );
    form.append(listing, note, actions);
    body.append(caption, form);
    form.onsubmit = action((event) => {
      event.preventDefault();
      const values = Object.fromEntries(
        [...inputs].map(([id, input]) => [id, readMoney(input)]),
      );
      persist(Prices.save(state, priceMode, roleId, values));
      closeDialog(modal);
      renderRun(true);
      toast('参考价格已保存');
    });
  }

  function openDictionary() {
    const { modal, body } = dialog('识别字典', true);
    modal.id = 'dictionary-dialog';
    const filters = node('div', null, 'form-grid');
    const kind = field(filters, '字典', 'dict-kind', 'item', {
      choices: [
        ['物品', 'item'],
        ['NPC', 'npc'],
      ],
    });
    const search = field(filters, '搜索名称', 'dict-search', '');
    const category = field(filters, '物品类型', 'dict-type', '', {
      choices: [
        ['全部类型', ''],
        ...Dictionary.types.map((type) => [type, type]),
      ],
    });
    filters.classList.add('dictionary-filters');
    const listing = node('div', null, 'table-wrap'),
      pager = node('div', null, 'form-actions'),
      count = node('span', '', 'muted');
    let page = 0;
    function dictionarySource(row) {
      const label = row.userEdited ? '人工修改' : row.sourceKind === 'official' ? '网易官方' : '补充资料';
      if (!/^https:\/\//.test(row.url || '')) return node('span', label);
      const link = node('a', label);
      link.href = row.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return link;
    }
    function refresh() {
      const isItem = kind.value === 'item';
      const rows = (isItem ? Dictionary.rows : Lexicon.npcRows()).filter(
        (row) =>
          row.name.includes(search.value.trim()) &&
          (kind.value === 'npc' ||
            !category.value ||
            row.type === category.value),
      );
      page = Math.max(0, Math.min(page, Math.ceil(rows.length / 40) - 1));
      const results = table(
        ['图示', '名称', '类型', '等级', ...(isItem ? [] : ['来源']), '操作'],
        rows.slice(page * 40, (page + 1) * 40).map((row) => [
          Visuals.media(row.name, row.type, { entry: row }),
          node('span', row.name, 'item-name'),
          Visuals.typeLabel(row.type, row.type),
          row.level ?? '—',
          ...(isItem ? [] : [dictionarySource(row)]),
          button('编辑', () => editWord(row), 'quiet'),
        ]),
      );
      if (isItem) results.classList.add('dictionary-item-table');
      listing.replaceChildren(results);
      count.textContent =
        rows.length +
        ' 条 · ' +
        (page + 1) +
        '/' +
        Math.max(1, Math.ceil(rows.length / 40));
      previous.disabled = page === 0;
      next.disabled = (page + 1) * 40 >= rows.length;
    }
    function editWord(row = null) {
      const wordKind = kind.value;
      const child = dialog(row ? '编辑词条' : '新增词条'),
        form = node('form', null, 'form-grid');
      const name = field(form, '标准名称', 'word-name', row?.name, {
        required: true,
        full: true,
      });
      const type = field(
        form,
        '类型',
        'word-type',
        row?.type || (wordKind === 'npc' ? 'NPC' : '其他'),
        {
          choices: (wordKind === 'npc' ? ['NPC'] : Dictionary.types).map(
            (value) => [value, value],
          ),
        },
      );
      const level =
        wordKind === 'item'
          ? field(form, '等级', 'word-level', row?.level, {
              type: 'number',
              max: 200,
            })
          : null;
      const details =
        wordKind === 'item'
          ? field(form, '子类', 'word-detail', row?.detail)
          : null;
      const area =
        wordKind === 'npc'
          ? field(form, '场景', 'word-area', row?.locations?.[0]?.[0])
          : null;
      const location =
        wordKind === 'npc'
          ? field(form, '位置', 'word-location', row?.locations?.[0]?.[1])
          : null;
      const save = node('button', '保存词条', 'primary full');
      save.type = 'submit';
      form.append(save);
      form.onsubmit = action((event) => {
        event.preventDefault();
        Lexicon.save(wordKind, row?.name, {
          name: name.value,
          type: type.value,
          level: level?.value ? Number(level.value) : null,
          detail: details?.value || '',
          area: area?.value,
          location: location?.value,
          locations: row?.locations,
          url: row?.url || '',
        });
        closeDialog(child.modal);
        refresh();
      });
      if (row?.userEdited)
        form.append(
          button(
            '恢复基础词条',
            () => {
              if (!confirm('恢复该词条基础值？')) return;
              Lexicon.restore(wordKind, row.name);
              closeDialog(child.modal);
              refresh();
            },
            'quiet full',
          ),
        );
      child.body.append(form);
      name.focus();
    }
    const previous = button(
        '上一页',
        () => {
          page--;
          refresh();
        },
        'quiet',
      ),
      next = button(
        '下一页',
        () => {
          page++;
          refresh();
        },
        'quiet',
      );
    pager.append(
      count,
      previous,
      next,
      button('新增词条', () => editWord(), 'secondary'),
    );
    kind.onchange = () => {
      category.disabled = kind.value === 'npc';
      page = 0;
      refresh();
    };
    category.onchange = () => {
      page = 0;
      refresh();
    };
    search.oninput = () => {
      page = 0;
      refresh();
    };
    body.append(filters, listing, pager);
    refresh();
  }

  function decorateChrome() {
    const labels = {
      share: 'screen',
      'prices-open': 'coins',
      'dictionary-open': 'book',
      'export-data': 'download',
    };
    for (const [id, symbol] of Object.entries(labels))
      $(id).prepend(Visuals.icon(symbol));
    document.querySelector('.brand').prepend(Visuals.icon('book'));
    for (const tab of document.querySelectorAll('[data-mode]'))
      tab.prepend(Visuals.icon(tab.dataset.mode === 'pet' ? 'paw' : 'archive'));
  }
  async function acquireWriter() {
    if (!navigator.locks && hostedManual) return true; // HTTP: persist still checks for stale writes.
    if (!navigator.locks)
      throw Error('此浏览器不支持记录锁，请使用新版 Chrome');
    return new Promise((resolve, reject) => {
      navigator.locks
        .request(
          hostedManual ? 'chonghuan2-ledger-writer' : 'mhxy-ledger-v11-writer',
          { ifAvailable: true },
          async (lock) => {
            resolve(!!lock);
            if (lock)
              await new Promise((release) => {
                releaseWriter = release;
              });
          },
        )
        .catch(reject);
    });
  }
  async function init() {
    try {
      if (!(await acquireWriter()))
        throw Error('另一测试页正在编辑，请关闭旧页后刷新');
      savedText = localStorage.getItem(Ledger.STORAGE_KEY);
      if (savedText) {
        state = JSON.parse(savedText);
        if (
          state.version !== Ledger.SCHEMA_VERSION ||
          !Array.isArray(state.runs) ||
          !Array.isArray(state.roles)
        )
          throw Error('记录格式异常，未覆盖原存档');
      } else {
        state = hostedManual ? Ledger.emptyState() : Ledger.migrateLegacy(localStorage).state;
        persist(state);
      }
      const pricedState = Prices.splitDrafts(
        Prices.initialize(state, hostedManual ? { getItem: () => null } : localStorage),
        Dictionary.lookup,
      );
      if (pricedState !== state) persist(pricedState);
      if (state.migration?.warnings?.length) {
        $('notice').textContent =
          '旧数据核对：' + state.migration.warnings.join('；');
        $('notice').hidden = false;
      }
      $('share').onclick = action(startCapture);
      $('stop').onclick = stopCapture;
      $('new-run').onclick = action(createRun);
      $('finish-run').onclick = action(finishRun);
      $('manual-add').onclick = action(() => editRecord(currentRun().id));
      $('result-add').onclick = action(() => editResult(currentRun().id));
      $('overview-open').onclick = action(() => openOverview(currentRun().id));
      $('prices-open').onclick = action(openPrices);
      $('dictionary-open').onclick = action(openDictionary);
      $('export-data').onclick = action(exportData);
      for (const tab of document.querySelectorAll('[data-mode]'))
        tab.onclick = () => {
          mode = tab.dataset.mode;
          historyId = null;
          render();
        };
      for (const tab of document.querySelectorAll('[data-view]'))
        tab.onclick = () => {
          view = tab.dataset.view;
          historyId =
            view === 'history'
              ? state.runs
                  .filter(
                    (run) => run.mode === mode && run.status === 'completed',
                  )
                  .at(-1)?.id
              : null;
          render();
        };
      $('run-select').onchange = () => {
        stopCapture();
        selectedRuns[mode] = $('run-select').value;
        selectedRoles[mode] = activeRun(mode)?.roleId;
        render();
      };
      window.addEventListener('pagehide', () => {
        capture.stop();
        releaseWriter();
      });
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) location.reload();
      });
      window.addEventListener('storage', (event) => {
        if (event.key === Ledger.STORAGE_KEY) {
          stopCapture();
          $('notice').textContent = '数据已在其他页面更新，请刷新后继续';
          $('notice').hidden = false;
        }
      });
      if (hostedManual) {
        const message = navigator.locks
          ? (browserOcr ? '截图仅在浏览器内识别，不上传。首次使用需加载模型。' : '网页手动版 · 账本只保存在此浏览器')
          : '网页手动版（HTTP） · 不支持 OCR，请只用一个标签页编辑并定期导出';
        $('notice').before(node('p', message, 'notice'));
      }
      decorateChrome();
      render();
      void showServerMode();
    } catch (error) {
      releaseWriter();
      $('notice').textContent = '无法打开记录：' + error.message;
      $('notice').hidden = false;
      for (const button of document.querySelectorAll('button'))
        button.disabled = true;
    }
  }
  document.addEventListener('DOMContentLoaded', init);
  return {
    get state() {
      return state ? copy(state) : null;
    },
    receive,
    capture,
    bindCapture,
    render,
  };
})();
