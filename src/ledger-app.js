'use strict';
/** Application coordinator: persistence, capture routing and small ledger views. */
const LedgerApp = (() => {
  const hostedManual = typeof HOSTED_MANUAL !== 'undefined' && HOSTED_MANUAL;
  // getRandomValues is available on HTTP, unlike randomUUID.
  const newId = () =>
    crypto.randomUUID?.() ??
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
    return activeRun(mode);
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
    const raw = node('details');
    raw.append(node('summary', '原文'), node('p', entry.text));
    const modeLabel = modeName(entry.mode);
    if (!parsed) {
      if (lastRead.get(entry.mode) === entry.text) return;
      lastRead.set(entry.mode, entry.text);
      log(modeLabel + ' · 环号待核', [raw]);
      return;
    }
    lastRead.delete(entry.mode);
    const { attempts, match, phase } = draft.recognition;
    const heading =
      modeLabel +
      ' · 第' +
      parsed.n +
      '环 · ' +
      '第' +
      attempts +
      '/' +
      Recognition.MAX_ATTEMPTS +
      '次';
    const status = match
      ? (match === 'exact' ? '已锁定' : '推测锁定') + ' · ' + draft.item
      : phase === 'exhausted'
        ? '已达上限，待人工核对'
        : '未确认，等待新画面';
    log(heading, [node('div', status), raw]);
  }
  const manualOnly = !BROWSER_OCR || !isSecureContext;
  function setStatus(status) {
    $('capture-status').textContent = status.message;
    if ($('overview-status')) $('overview-status').textContent = status.message;
    $('capture-status').dataset.state = status.state;
    $('stop').disabled = status.state === 'idle';
    $('share').disabled = manualOnly || status.state === 'choosing';
  }
  const referenceFor = (run, typeId, item) => Prices.get(state, typeId, item);
  const recognition = Recognition.createTracker({ referenceFor });
  function boundRun(forMode) {
    const run = byId(bindings[forMode]);
    return run?.status === 'active' ? run : null;
  }
  const capture = createWindowCapture({
    boundRun,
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

  function receive(entry, readColors) {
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
    // The first pass is provisional. Commit exactly once, using the latest
    // draft in case a manual edit or a stop occurred during the worker call.
    if (!result.locked && readColors) {
      return readColors().then((colors) => {
        if (!colors || boundRun(entry.mode)?.id !== run.id) return;
        receive({ ...entry, colors });
      });
    }
    const draft = result.draft;
    // A pet 'food_drug' task can use the precise dictionary price without
    // changing the task classification or any of the OCR evidence.
    if ((draft.editTypeId ?? draft.typeId) === 'food_drug')
      draft.referenceCost = Prices.get(
        state,
        'food_drug',
        draft.editItem ?? draft.item,
      );
    changeRun(run.id, (value) => {
      const next = Ledger.upsertDraft(value, draft, Date.now());
      // Ignoring a draft must not reset the round's budget.
      next.ocrAttempts ??= {};
      next.ocrAttempts[draft.n] = draft.recognition.attempts;
      return next;
    });
    logRead(entry, parsed, draft);
    if (currentRun()?.id === run.id) renderRun(true);
  }

  function recognitionLabel(draft) {
    return (
      {
        locked: '内容已锁定',
        exhausted: '待人工核对',
        inferring: '推测中',
        observing: '识别中',
      }[draft.recognition?.phase] || '待核'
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
    if (Object.keys(bindings).length) bindings[mode] = run.id;
    view = 'current';
    render();
  }
  function finishRun() {
    const run = currentRun();
    if (!run || run.status !== 'active') return;
    selectedRoles[mode] = run.roleId;
    const totals = Ledger.summarize(run),
      pending = pendingDrafts(run).length;
    const message =
      '结束本轮？本轮进度 ' +
      totals.progressCount +
      '/' +
      Ledger.maxRings(run.mode) +
      ' 环' +
      previousLabel(totals) +
      (pending ? '，另有 ' + pending + ' 条未核识别将移出待核列表' : '');
    if (!confirm(message)) return;
    changeRun(run.id, (value) =>
      Ledger.finishRun(value, { discardDrafts: true, endedAt: Date.now() }),
    );
    stopCapture();
    navigate('history');
  }

  const pendingDrafts = (run) =>
    Object.values(run.drafts).filter((draft) => !run.records[draft.n]);

  function roleLevel(run) {
    return state.roles.find((role) => role.id === run.roleId)?.level ?? 175;
  }

  function editLevel(run) {
    const { body, modal } = dialog('角色等级');
    const input = field(body, roleName(run) || '角色', 'score-level', roleLevel(run),
      { type: 'number', min: 1, max: 175, required: true });
    body.append(button('保存', () => {
      if (!input.reportValidity()) return;
      const next = copy(state);
      const role = next.roles.find((item) => item.id === run.roleId);
      if (!role) throw Error('未找到本轮角色');
      role.level = input.valueAsNumber;
      persist(next);
      closeDialog(modal);
      renderSummary(currentRun());
    }, 'primary'));
  }

  function calibrate(run) {
    const reading = Ledger.petScore(run);
    const { body, modal } = dialog('校准当前积分');
    const options = { type: 'number', required: true };
    const done = field(body, '已完成环数（当前第 46 环时填 45）', 'score-done',
      reading?.done, { ...options, max: 100 });
    const points = field(body, '任务积分', 'score-points', reading?.points,
      { ...options, max: 999 });
    function save(value) {
      changeRun(run.id, (latest) => {
        if (value) latest.scoreOverride = value;
        else delete latest.scoreOverride;
        return latest;
      });
      closeDialog(modal);
      renderSummary(currentRun());
    }
    if (reading?.manual)
      body.append(button('恢复识别值', () => save(null), 'quiet'));
    body.append(button('保存', () => {
      if (!done.reportValidity() || !points.reportValidity()) return;
      save({ done: done.valueAsNumber, points: points.valueAsNumber });
    }, 'primary'));
  }

  function showPrediction(run) {
    const level = roleLevel(run);
    const reading = Ledger.petScore(run);
    const base = Ledger.predictScore(level, reading);
    const { body } = dialog('百环积分与书铁预测');
    const box = node('div', null, 'score-trial');
    const result = node('strong');
    const targets = node('div', null, 'table-wrap');
    body.append(node('p', '角色 ' + level + ' 级 · ' + (reading
      ? '已完成 ' + reading.done + ' 环 · 当前 ' + reading.points + ' 分'
      : '等待读取积分，可手动校准'), 'muted'));
    function draw(average) {
      const { total, tier, targets: rows } = Ledger.predictScore(level, reading, average);
      result.textContent = total == null ? '暂无预测' :
        (base.remaining ? '预计百环 ' : '百环积分 ') + total + ' 分　预计书铁 ' + tier + ' 级';
      const grid = table(['书铁等级', '所需总分', '还需积分', '剩余环均分'],
        rows.map(({ grade, required, gap, pace }) => [
          grade + ' 级' + (tier === grade ? ' · 预计' : ''),
          required || '保底', reading ? gap : '—',
          reading && pace != null ? pace.toFixed(2) : '—',
        ]));
      if (tier) grid.tBodies[0].rows[(tier - 80) / 10].className = 'score-hit';
      targets.replaceChildren(grid);
    }
    if (reading && base.remaining) {
      const caption = node('label');
      const slider = node('input');
      slider.type = 'range';
      slider.min = 0;
      slider.max = Math.max(5, Math.ceil(base.mean ?? 0));
      slider.step = '0.01';
      slider.id = caption.htmlFor = 'trial-pace';
      function update(value) {
        slider.value = value ?? 0;
        caption.textContent = '剩余 ' + base.remaining + ' 环平均得分：' +
          (value == null ? '拖动试算' : value.toFixed(2) + ' 分 / 环');
        draw(value);
      }
      slider.oninput = () => update(slider.valueAsNumber);
      box.append(caption, slider);
      if (base.mean != null)
        box.append(button('按当前均分重算', () => update(base.mean), 'quiet'));
      update(base.mean);
    } else draw();
    box.append(result);
    body.append(box, targets, node('small', '按旧版公式估算，试算不会修改本轮记录或实际奖励。', 'muted'));
  }

  function forecastMetrics(host, run) {
    function add(label, value, note, control) {
      const cell = node('div', null, 'metric forecast');
      const title = node('span', label, 'metric-label');
      if (control) title.append(control);
      cell.append(title, node('strong', value), node('small', note));
      host.append(cell);
    }
    if (run.mode === 'chain') {
      const last = Math.max(0, ...Object.keys(run.records).map(Number),
        ...Object.keys(run.previousRings ?? {}).map(Number));
      ['制造指南书', '百炼精铁', '书或铁'].forEach((item, index) => {
        const stage = (index + 1) * 100;
        const logged = run.results.some((row) => Number(row.stage) === stage);
        add(stage + ' 环 · 预计奖励', item, logged ? '已登记结果' :
          last >= stage ? '待核对结果' : '距本阶段结束 ' + (stage - last) + ' 环');
      });
      return;
    }
    const reading = Ledger.petScore(run);
    const { total, mean, tier, next } = Ledger.predictScore(roleLevel(run), reading);
    const source = reading?.manual ? '手动校准 · 已完成 ' + reading.done + ' 环'
      : reading ? '任务栏读取 · 第 ' + (reading.done + 1) + ' 环' : '等待读取或手动校准';
    add('当前积分', reading ? reading.points + ' 分' : '—', source,
      button('校准', () => calibrate(run), 'quiet'));
    add('预计百环积分', total == null ? '—' : total + ' 分',
      mean == null ? '等待首环完成' : '前 ' + reading.done + ' 环平均 ' + mean.toFixed(2) + ' 分');
    add('预计书铁档位', tier ? tier + ' 级' : '—',
      !tier ? '等待积分数据' : next ? '距 ' + next.grade + ' 级预计还差 ' +
        (next.required - total) + ' 分' : '预计达到最高档',
      button('查看预测 ›', () => showPrediction(run), 'quiet'));
  }

  function renderSummary(run) {
    const levelButton = $('role-level');
    levelButton.hidden = !run;
    if (run) {
      levelButton.textContent = '角色 ' + roleLevel(run) + ' 级 ▾';
      levelButton.onclick = action(() => editLevel(run));
    }
    const costs = node('div', null, 'cost-line');
    const host = $('summary');
    host.replaceChildren();
    host.hidden = !run;
    if (!run) return;
    const totals = Ledger.summarize(run);
    const entries = [
      [
        totals.previousCount ? '本轮进度' + previousLabel(totals) : '已记录',
        totals.progressCount + ' / ' + totals.maxRings + ' 环',
        pendingDrafts(run).length + ' 条待核',
      ],
      [
        '已知实付 · 两',
        amount(totals.actualCost),
        totals.actualCostUnknown
          ? totals.actualCostUnknown + ' 项实付未填'
          : totals.previousCount ? '不含补齐环' : '实付已填齐',
      ],
      [
        '参考合计 · 两',
        amount(totals.referenceCost),
        totals.referenceCostUnknown
          ? totals.referenceCostUnknown + ' 项参考未填'
          : totals.previousCount ? '不含补齐环' : '参考已填齐',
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
      const figure = node('strong');
      figure.append(value);
      metric.append(title, figure);
      if (index === 0) {
        const progress = node('progress');
        progress.max = totals.maxRings;
        progress.value = totals.progressCount;
        progress.setAttribute('aria-label', '本轮进度');
        metric.append(progress);
      }
      if (index === 1 && totals.actualCostUnknown)
        metric.append(button(secondary, () => showMissing(run), 'missing'));
      else if (index === 3)
        metric.append(button('＋ 添加结果', () => editResult(run.id), 'quiet'));
      else metric.append(node('small', secondary));
      if (index === 0) {
        host.append(metric);
        forecastMetrics(host, run);
      } else costs.append(metric);
    }
    host.append(costs);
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
  function priceColor(element, value) {
    // Totals can exceed the single-price limit. Keep all digits visible.
    element.dataset.digits =
      value == null || value === ''
        ? ''
        : String(Math.min(8, String(Number(value)).length));
  }
  function amount(value) {
    const label = node(
      'span',
      money(value),
      value == null ? 'muted num' : 'num',
    );
    priceColor(label, value);
    return label;
  }
  function itemCell(item, detail, type) {
    return Visuals.item(item, detail, type);
  }
  function empty(text) {
    const host = node('div', null, 'empty-state');
    host.append(Visuals.icon('archive'), node('span', text));
    return host;
  }

  function showMissing(run) {
    const { modal, body } = dialog('待补实付');
    const missing = Object.values(run.records).filter(
      (row) => row.actualCost == null,
    );
    body.append(
      table(
        ['环号', '物品 / 目标', '实付'],
        missing.map((row) => [
          row.n,
          row.item || typeName(run, row.typeId),
          button('补填', () => {
            closeDialog(modal);
            editRecord(run.id, row.n);
          }),
        ]),
      ),
    );
  }

  function renderRecords(run) {
    const records = Object.values(run.records).sort((a, b) => b.n - a.n);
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
                record.actualCost == null
                  ? button(
                      '待填',
                      () => editRecord(run.id, record.n),
                      'missing',
                    )
                  : amount(record.actualCost),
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
  // Programmatic fills (including OCR) do not fire input events.
  function setMoney(input, value) {
    input.value = value ?? '';
    priceColor(input, input.value);
    input.dataset.accepted = input.value;
  }
  function configureMoney(input) {
    input.type = 'text';
    input.inputMode = 'numeric';
    input.maxLength = String(Prices.MAX_PRICE).length;
    input.pattern = '[0-9]{1,8}';
    input.classList.add('money-input');
    setMoney(input, input.value);
    // Reject an oversized paste in full instead of silently saving its prefix.
    input.addEventListener('paste', (event) => {
      const pasted = event.clipboardData.getData('text');
      const size =
        input.value.length - (input.selectionEnd - input.selectionStart);
      if (!/^\d+$/.test(pasted) || size + pasted.length > input.maxLength) {
        event.preventDefault();
        toast('价格最多 8 位，只能输入数字');
      }
    });
    input.addEventListener('input', (event) => {
      if (!/^\d{0,8}$/.test(input.value)) {
        input.value = input.dataset.accepted;
        event.stopImmediatePropagation();
        return;
      }
      setMoney(input, input.value);
    });
  }
  function readMoney(input) {
    if (input.value === '') return null;
    if (!/^\d{1,8}$/.test(input.value))
      throw Error('价格最多 8 位，只能输入数字');
    return Number(input.value);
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
    );
    inputs.reference = field(
      form,
      '本条参考 · 两',
      prefix + '-reference',
      data.editReferenceCost !== undefined
        ? data.editReferenceCost
        : data.referenceCost,
    );
    configureMoney(inputs.actual);
    configureMoney(inputs.reference);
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
      node('h3', '自动预填'),
      node(
        'span',
        drafts.length ? drafts.length + ' 条待核' : '',
        'source-auto',
      ),
    );
    header.lastChild.id = 'draft-count';
    panel.append(header);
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
    const original = node('p', '', 'original');
    original.id = 'draft-original';
    body.append(picker, original);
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
          event.target === inputs.actual || event.target === inputs.reference
            ? readMoney(event.target)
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
          next.referenceCost = referenceFor(
            run,
            inputs.type.value,
            inputs.item.value,
          );
          setMoney(inputs.reference, next.referenceCost);
        }
        return Ledger.upsertDraft(current, next, Date.now());
      });
      syncDraftVisual(byId(run.id).drafts[selected.n]);
    });
    inputs.item.onchange = () => {
      if (inputs.type.value === 'food_drug') inputs.type.onchange();
    };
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
  // Highlight exact color reads only. Never replace raw text with a dictionary guess.
  function renderOriginal(source) {
    const host = $('draft-original');
    const text = source?.text || '';
    host.hidden = !text;
    host.replaceChildren();
    const ranges = [];
    for (const part of source?.colors || []) {
      if (!part.text || !['red', 'green'].includes(part.color)) continue;
      const start = text.indexOf(part.text);
      if (start < 0 || text.lastIndexOf(part.text) !== start) continue;
      ranges.push({ start, end: start + part.text.length, color: part.color });
    }
    let offset = 0;
    for (const { start, end, color } of ranges.sort(
      (a, b) => a.start - b.start,
    )) {
      if (start < offset) continue;
      host.append(
        text.slice(offset, start),
        node('strong', text.slice(start, end), 'log-' + color),
      );
      offset = end;
    }
    host.append(text.slice(offset));
  }

  function updateDraftContext(run, draft, drafts) {
    renderOriginal(draft.source);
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
      if (Object.hasOwn(draft, editKey)) continue;
      if (input.classList.contains('money-input'))
        setMoney(input, draft[baseKey]);
      else input.value = draft[baseKey] ?? '';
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

  function previousLabel(totals) {
    return totals.previousCount ? ' · 补齐 ' + totals.previousCount + ' 环' : '';
  }

  function fillPrevious(run) {
    const { modal, body } = dialog('批量补齐');
    const max = Ledger.maxRings(run.mode);
    const numbers = [...Object.keys(run.drafts), ...Object.keys(run.records)].map(Number);
    const suggested = Math.max(Ledger.petScore(run)?.done ?? 0,
      numbers.length ? Math.min(...numbers) - 1 : 0);
    const range = node('div', null, 'form-grid');
    const options = { type: 'number', min: 1, max, required: true };
    const first = field(range, '从第几环', 'fill-first', 1, options);
    const last = field(range, '补到第几环（含）', 'fill-last', suggested || '', options);
    const preview = node('p', null, 'fill-preview');
    const actions = node('div', null, 'row-actions');
    const fill = button('确认补齐', () => apply(false), 'primary');
    const clear = button('撤销范围内补齐', () => apply(true), 'quiet');
    actions.append(fill, clear);
    body.append(range, preview, actions);
    function update() {
      const current = byId(run.id);
      const a = first.valueAsNumber, b = last.valueAsNumber;
      fill.disabled = clear.disabled = true;
      if (!first.validity.valid || !last.validity.valid || a > b) {
        preview.textContent = '请选择 1–' + max + ' 环内的有效范围。';
        return;
      }
      let marked = 0, empty = 0;
      for (let n = a; n <= b; n++) {
        if (current.previousRings?.[n]) marked++;
        else if (!current.records[n] && !current.drafts[n]) empty++;
      }
      fill.disabled = !empty;
      clear.disabled = !marked;
      preview.textContent = '可补齐 ' + empty + ' 环 · 已补齐 ' + marked +
        ' 环 · 跳过记录或草稿 ' + (b - a + 1 - empty - marked) +
        ' 环。只计进度，不计成本和积分。';
    }
    function apply(remove) {
      update();
      if ((remove ? clear : fill).disabled) return;
      const a = first.valueAsNumber, b = last.valueAsNumber;
      changeRun(run.id, (latest) => Ledger.markPrevious(latest, a, b, remove));
      closeDialog(modal);
      renderRun(true);
    }
    first.oninput = last.oninput = update;
    update();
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
      node('span', '已补齐', 'key-previous'),
      node('span', '空白 · 未填写'),
      button('批量补齐', () => fillPrevious(byId(runId)), 'secondary'),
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
    const totals = Ledger.summarize(run);
    $('ring-title').textContent =
      totals.progressCount +
      '/' +
      Ledger.maxRings(run.mode) +
      ' 环' + previousLabel(totals) + ' · ' +
      pendingDrafts(run).length +
      ' 条待核';
    grid.replaceChildren();
    for (let n = segment * 100 + 1; n <= (segment + 1) * 100; n++) {
      const record = run.records[n],
        draft = run.drafts[n];
      const previous = run.previousRings?.[n];
      const name = record
        ? record.item || typeName(run, record.typeId)
        : draft
          ? (draft.editItem ?? draft.item) ||
            typeName(run, draft.editTypeId ?? draft.typeId)
          : previous ? '未录明细' : '未填写';
      const status = record
        ? record.actualCost == null
          ? '待补实付'
          : '已记录'
        : draft
          ? draft.recognition?.phase === 'locked'
            ? '已锁定'
            : draft.recognition?.phase === 'exhausted'
              ? '待核'
              : '识别中'
          : previous ? '已补齐' : '';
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
          : previous ? 'previous' : 'empty';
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

  function historyActions(run, totals) {
    const actions = node('div', null, 'row-actions');
    actions.append(
      button(
        '查看明细 ›',
        () => {
          historyId = run.id;
          renderHistory();
          window.scrollTo(0, 0);
        },
        'quiet',
      ),
      button(
        '删除',
        () => {
          const label = [
            modeName(run.mode),
            roleName(run),
            date(run.endedAt ?? run.startedAt),
          ].join(' · ');
          const message = [
            '确认删除这条历史轮次？',
            label,
            '将删除 ' +
              totals.recordCount +
              ' 条过程记录和 ' +
              totals.resultCount +
              ' 条结果物品记录，无法撤销。',
          ].join('\n');
          if (!confirm(message)) return;
          persist(Ledger.removeArchivedRun(state, run.id));
          renderHistory();
          toast('已删除历史轮次：' + label);
        },
        'quiet danger',
      ),
    );
    return actions;
  }

  function renderHistory() {
    const host = $('history-panel');
    const archived = historyId && byId(historyId);
    $('back-list').hidden = !archived;
    $('history-filters').hidden = !!archived;
    $('archive-caption').textContent = archived
      ? modeName(archived.mode) + ' · ' + date(archived.endedAt) + ' · 只读'
      : '仅已结束的轮次';
    if (archived) {
      const totals = Ledger.summarize(archived);
      const head = node('div', null, 'panel-head');
      const costs = node('span');
      costs.append(
        '已知实付 ',
        amount(totals.actualCost),
        ' 两 · 参考合计 ',
        amount(totals.referenceCost),
        ' 两',
      );
      head.append(
        node(
          'h3',
          roleName(archived) + ' · 进度 ' + totals.progressCount + ' 环' + previousLabel(totals),
        ),
        costs,
      );
      const results = archived.results.map((r) => [
        Visuals.item(r.item),
        r.details || '—',
        r.stage ? r.stage + ' 环' : '—',
        r.quantity,
      ]);
      const records = Object.values(archived.records).sort((a, b) => a.n - b.n);
      host.replaceChildren(
        head,
        results.length
          ? table(['结果物品', '规格', '阶段', '数量'], results)
          : node('p', '无结果物品', 'panel-body muted'),
        records.length
          ? table(
              ['环号', '物品 / 目标', '实付 · 两', '参考 · 两', '来源'],
              records.map((r) => [
                r.n,
                itemCell(r.item, typeName(archived, r.typeId), r.typeId),
                amount(r.actualCost),
                amount(r.referenceCost),
                r.source?.text
                  ? sourceDetails(r.source)
                  : r.source?.kind === 'manual'
                    ? '手填'
                    : '旧记录',
              ]),
            )
          : empty('没有过程记录'),
      );
      return;
    }
    const filter = $('history-mode').value;
    const rows = state.runs
      .filter((r) => r.status === 'completed' && (!filter || r.mode === filter))
      .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt))
      .map((run) => ({ run, totals: Ledger.summarize(run) }))
      .filter(
        ({ totals }) => !$('missing-only').checked || totals.actualCostUnknown,
      )
      .map(({ run, totals }) => [
        date(run.endedAt ?? run.startedAt),
        modeName(run.mode) + ' · ' + roleName(run),
        totals.progressCount + ' / ' + totals.maxRings + previousLabel(totals),
        amount(totals.actualCost),
        node(
          'span',
          totals.actualCostUnknown
            ? totals.actualCostUnknown + ' 项未填'
            : totals.previousCount ? '不含补齐环' : '已填齐',
          totals.actualCostUnknown ? 'missing' : 'source-auto',
        ),
        amount(totals.referenceCost),
        run.results.map((r) => r.item + ' × ' + r.quantity).join('、') || '—',
        historyActions(run, totals),
      ]);
    host.replaceChildren(
      rows.length
        ? table(
            [
              '结束时间 ↓',
              '玩法 / 角色',
              '已记录',
              '已知实付 · 两',
              '实付状态',
              '参考 · 两',
              '结果物品',
              '操作',
            ],
            rows,
          )
        : empty('暂无符合条件的历史轮次'),
    );
  }

  function renderRun(preserveDraft = false) {
    if (view !== 'current') return;
    const run = currentRun();
    renderSummary(run);
    $('run-panel').hidden = !run;
    $('start-empty').hidden = !!run;
    if (!run) return;
    renderRings(run);
    renderDraft(run, preserveDraft);
    renderRecords(run);
    renderResults(run);
  }

  function navigate(target) {
    if (target === 'prices' && view === target) return true;
    if (
      view === 'prices' &&
      $('prices-form').dataset.dirty &&
      !confirm('价格尚未保存，放弃修改？')
    )
      return false;
    delete $('prices-form').dataset.dirty;
    view = target;
    historyId = null;
    render();
    window.scrollTo(0, 0);
    return true;
  }
  function render() {
    for (const tab of document.querySelectorAll('[data-view]')) {
      const selected = tab.dataset.view === view;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-current', selected ? 'page' : 'false');
      $(tab.dataset.view + '-page').hidden = !selected;
    }
    if (view === 'history') return renderHistory();
    if (view === 'prices') return openPrices();
    if (view === 'dictionary') return openDictionary();
    const run = currentRun();
    $('overview-open').textContent = Ledger.maxRings(mode) + ' 环总览';
    $('overview-open').prepend(Visuals.icon('grid'));
    $('run-caption').textContent = run
      ? date(run.startedAt) + (roleName(run) ? ' · ' + roleName(run) : '')
      : '';
    for (const tab of document.querySelectorAll('[data-mode]'))
      tab.classList.toggle('active', tab.dataset.mode === mode);
    $('new-run').hidden = !!run;
    $('finish-run').hidden = !run;
    const active = state.runs.filter(
      (item) => item.mode === mode && item.status === 'active',
    );
    $('run-select').hidden = active.length < 2;
    $('run-select').replaceChildren(
      ...active.map(
        (item) =>
          new Option(date(item.startedAt) + ' · ' + roleName(item), item.id),
      ),
    );
    if (run) $('run-select').value = run.id;
    renderRun();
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
        setMoney(
          inputs.reference,
          referenceFor(run, inputs.type.value, inputs.item.value),
        );
    };
    inputs.item.onchange = () => {
      if (!old && inputs.type.value === 'food_drug') inputs.type.onchange();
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
          {
            exportedAt: new Date().toISOString(),
            state,
            oldStorage,
            ...(hostedManual ? { dictionary: Lexicon.changes() } : {}),
          },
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
    const form = $('prices-form');
    delete form.dataset.dirty;
    const inputs = new Map();
    const rows = Prices.types.map((type) => {
      const input = node('input');
      input.id = 'price-' + type.id;
      input.value = Prices.get(state, type.id) ?? '';
      configureMoney(input);
      input.placeholder = '未设置';
      input.setAttribute('aria-label', type.name + '参考价（两）');
      inputs.set(type.id, input);
      return [
        Visuals.typeLabel(type.icon, type.name),
        type.modes.map(modeName).join(' / '),
        input,
      ];
    });
    form.replaceChildren(
      table(['物品 / 任务类型', '适用玩法', '参考价 · 两'], rows),
    );
    form.oninput = () => {
      form.dataset.dirty = 'true';
    };
    form.onsubmit = action((event) => {
      event.preventDefault();
      const values = Object.fromEntries(
        [...inputs].map(([id, input]) => [id, readMoney(input)]),
      );
      persist(Prices.save(state, values));
      delete form.dataset.dirty;
      toast('全局价格已保存，已入账记录不变');
    });
  }

  function dictionaryPrice(row, isItem) {
    const type = isItem ? row.type : '寻人';
    const id =
      Quest.taskId({ ...row, type, mode: 'chain' }) ||
      Quest.taskId({ ...row, type, mode: 'pet' });
    if (!id) return '—';
    const key = Prices.key(id, row.name);
    if (!key) return '—';
    const link = button(
      '',
      () => {
        if (navigate('prices')) $('price-' + key)?.focus();
      },
      'quiet',
    );
    link.append(amount(Prices.get(state, key)));
    link.title = '调整全局类型价';
    return link;
  }

  function openDictionary() {
    const body = $('dictionary-dialog');
    body.replaceChildren();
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
        ['图示', '名称', '类型', '等级', '参考价 · 两', '操作'],
        rows
          .slice(page * 40, (page + 1) * 40)
          .map((row) => [
            Visuals.media(row.name, row.type, { entry: row }),
            node('span', row.name, 'item-name'),
            Visuals.typeLabel(row.type, row.type),
            row.level ?? '—',
            dictionaryPrice(row, isItem),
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
      home: 'book',
      'history-open': 'archive',
      share: 'screen',
      'prices-open': 'coins',
      'dictionary-open': 'book',
      'export-data': 'download',
    };
    for (const [id, symbol] of Object.entries(labels))
      $(id).prepend(Visuals.icon(symbol));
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
        state = hostedManual
          ? Ledger.emptyState()
          : Ledger.migrateLegacy(localStorage).state;
        persist(state);
      }
      const pricedState = Prices.splitDrafts(
        Prices.initialize(state),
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
      $('back-current').onclick = () => navigate('current');
      $('back-list').onclick = () => navigate('history');
      $('history-mode').onchange = renderHistory;
      $('missing-only').onchange = renderHistory;
      $('export-data').onclick = action(exportData);
      for (const tab of document.querySelectorAll('[data-mode]'))
        tab.onclick = () => {
          mode = tab.dataset.mode;
          historyId = null;
          render();
        };
      for (const tab of document.querySelectorAll('[data-view]'))
        tab.onclick = action(() => navigate(tab.dataset.view));
      $('run-select').onchange = () => {
        stopCapture();
        selectedRuns[mode] = $('run-select').value;
        selectedRoles[mode] = activeRun(mode)?.roleId;
        render();
      };
      window.addEventListener('beforeunload', (event) => {
        if (!$('prices-form').dataset.dirty) return;
        event.preventDefault();
        event.returnValue = true;
      });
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
      if (hostedManual && !navigator.locks) {
        const message = '请只用一个标签页编辑并定期导出';
        $('notice').before(node('p', message, 'notice'));
      }
      decorateChrome();
      render();
      setStatus({ state: 'idle', message: manualOnly ? '手动记账' : '未共享' });
      if (manualOnly)
        $('share').title = BROWSER_OCR
          ? '共享窗口需要 HTTPS'
          : '请打开网页版共享窗口';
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
