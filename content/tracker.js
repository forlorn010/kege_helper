(() => {
  'use strict';

  /*
   * Content script живёт на страницах kompege.ru.
   *
   * Его задачи:
   *   1. На страницах списка заданий добавить галочки к каждому заданию.
   *   2. На странице варианта показать прогресс и панель с номерами заданий.
   *   3. На странице архива отметить варианты, которые уже пройдены.
   *
   * Сайт — Vue SPA: переходы между страницами происходят без перезагрузки,
   * а DOM перерисовывается. Поэтому мы не «вешаемся» на один момент загрузки,
   * а периодически проверяем страницу и наблюдаем за изменениями DOM.
   */

  const api = globalThis.browser || globalThis.chrome;
  const KT = globalThis.KegeTracker;

  if (!api || !api.storage || !KT) {
    console.warn('[КЕГЭ трекер] не удалось запуститься: нет browser.storage или shared.js');
    return;
  }

  const { STORAGE_KEY } = KT;
  const PAGE_STYLE_ID = 'kege-tracker-page-style';
  const HOST_ID = 'kege-tracker-host';
  const POLL_INTERVAL = 500;

  let store = KT.emptyStore();
  let mode = 'none';
  let kim = null;
  let variantData = null;
  let variantLoading = false;
  let variantError = '';
  let variantRequest = 0;
  let currentTaskNumber = null;
  let panelOpen = false;
  let host = null;
  let shadow = null;
  let els = null;
  let enhanceTimer = 0;
  let writeChain = Promise.resolve();
  const variantCache = new Map();

  const PAGE_CSS = `
    #navTasks .block.kt-solved {
      box-shadow: inset 0 0 0 2px #22c55e !important;
    }
    #navTasks .block.kt-solved p {
      color: #15803d !important;
    }
    #navTasks .block.task-current.kt-solved p {
      color: #4ade80 !important;
    }

    .kt-solved-line {
      display: block;
      width: calc(100% - 8px);
      margin: 4px auto 0;
      padding: 2px 4px;
      border: 0;
      border-radius: 4px;
      background: transparent;
      color: #15803d;
      font: 600 11px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
      text-align: center;
      cursor: pointer;
    }
    .kt-solved-line:hover {
      background: rgba(34, 197, 94, .13);
    }
    .kt-solved-line:focus-visible {
      outline: 2px solid #22c55e;
      outline-offset: 1px;
    }
    .kt-solved-line-disabled {
      color: #94a3b8;
      cursor: help;
    }
    .kt-solved-line-disabled:hover {
      background: transparent;
    }
    html.dark-theme .kt-solved-line {
      color: #4ade80;
    }
    html.dark-theme .kt-solved-line-disabled {
      color: #64748b;
    }

    .taskList tr.kt-solved > td {
      background: rgba(34, 197, 94, .075) !important;
    }
    html.dark-theme .taskList tr.kt-solved > td {
      background: rgba(34, 197, 94, .12) !important;
    }
    .taskList tr.kt-solved .number {
      border-color: #16a34a !important;
      color: #15803d !important;
    }
    html.dark-theme .taskList tr.kt-solved .number {
      border-color: #22c55e !important;
      color: #4ade80 !important;
    }

    .kt-row-check {
      appearance: none;
      -webkit-appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      width: 21px;
      height: 21px;
      min-width: 21px;
      margin: 0 6px 0 0;
      padding: 0;
      border: 1.5px solid #94a3b8;
      border-radius: 50%;
      background: transparent;
      color: transparent;
      font: 700 13px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
      vertical-align: middle;
      cursor: pointer;
      transition: background .15s ease, border-color .15s ease, color .15s ease;
    }
    .kt-row-check::before {
      content: "✓";
    }
    .kt-row-check:hover {
      border-color: #16a34a;
      color: #16a34a;
    }
    .kt-row-check.kt-on {
      border-color: #16a34a;
      background: #16a34a;
      color: #fff;
    }
    .kt-row-check:focus-visible {
      outline: 2px solid #22c55e;
      outline-offset: 2px;
    }
    html.dark-theme .kt-row-check {
      border-color: #64748b;
    }
    html.dark-theme .kt-row-check.kt-on {
      border-color: #22c55e;
      background: #22c55e;
      color: #0f172a;
    }

    .variant.kt-variant-done > a[href*="/variant?kim="]::after {
      content: " ✓";
      color: #15803d;
      font-weight: 800;
    }
    html.dark-theme .variant.kt-variant-done > a[href*="/variant?kim="]::after {
      color: #4ade80;
    }
  `;

  const PANEL_CSS = `
    :host {
      --kt-bg: #ffffff;
      --kt-surface: #f8fafc;
      --kt-text: #172033;
      --kt-muted: #667085;
      --kt-border: #e2e8f0;
      --kt-border-strong: #94a3b8;
      --kt-track: #e8edf5;
      --kt-chip: #f8fafc;
      --kt-green: #16a34a;
      --kt-green-strong: #15803d;
      --kt-green-soft: #f0fdf4;
      --kt-green-border: #bbf7d0;
      --kt-navy: #1e325a;
      --kt-danger: #b91c1c;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.45;
      color: var(--kt-text);
    }
    :host([data-theme="dark"]) {
      --kt-bg: #141b2b;
      --kt-surface: #1b2437;
      --kt-text: #e7edf7;
      --kt-muted: #9aa8bf;
      --kt-border: #2a3852;
      --kt-border-strong: #475569;
      --kt-track: #26324a;
      --kt-chip: #1b2437;
      --kt-green: #22c55e;
      --kt-green-strong: #4ade80;
      --kt-green-soft: #10251b;
      --kt-green-border: #1e4d33;
      --kt-navy: #93c5fd;
      --kt-danger: #f87171;
    }
    * {
      box-sizing: border-box;
    }
    [hidden] {
      display: none !important;
    }
    .kt-panel {
      width: 324px;
      max-height: calc(100vh - 96px);
      overflow-y: auto;
      background: var(--kt-bg);
      border: 1px solid var(--kt-border);
      border-radius: 14px;
      box-shadow: 0 18px 50px rgba(15, 23, 42, .28);
      scrollbar-width: thin;
      scrollbar-color: var(--kt-border-strong) transparent;
    }
    .kt-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 11px 13px;
      background: linear-gradient(135deg, #1e325a, #274678);
      color: #fff;
      border-radius: 14px 14px 0 0;
    }
    .kt-brand {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }
    .kt-mark {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 29px;
      height: 29px;
      border-radius: 9px;
      background: #22c55e;
      color: #fff;
      font: 800 17px/1 system-ui, sans-serif;
      flex: 0 0 auto;
    }
    .kt-brand-text {
      min-width: 0;
    }
    .kt-name {
      font: 700 14px/1.2 system-ui, sans-serif;
      letter-spacing: .1px;
    }
    .kt-kim {
      margin-top: 2px;
      overflow: hidden;
      color: #c7d2e5;
      font: 500 11px/1.3 system-ui, sans-serif;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .kt-close {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      padding: 0;
      border: 0;
      border-radius: 8px;
      background: rgba(255, 255, 255, .12);
      color: #fff;
      font: 400 20px/1 system-ui, sans-serif;
      cursor: pointer;
      flex: 0 0 auto;
    }
    .kt-close:hover {
      background: rgba(255, 255, 255, .22);
    }
    .kt-close:focus-visible {
      outline: 2px solid #86efac;
      outline-offset: 1px;
    }
    .kt-body {
      padding: 13px 14px 15px;
    }
    .kt-variant-title {
      margin: 0 0 2px;
      font: 700 15px/1.3 system-ui, sans-serif;
    }
    .kt-desc {
      display: -webkit-box;
      overflow: hidden;
      margin: 0 0 10px;
      color: var(--kt-muted);
      font: 400 11.5px/1.35 system-ui, sans-serif;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
    .kt-progress {
      height: 7px;
      margin-top: 10px;
      overflow: hidden;
      border-radius: 999px;
      background: var(--kt-track);
    }
    .kt-progress-fill {
      width: 0;
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #16a34a, #4ade80);
      transition: width .25s ease;
    }
    .kt-progress-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-top: 5px;
      color: var(--kt-muted);
      font: 500 11px/1.4 system-ui, sans-serif;
    }
    .kt-loading {
      padding: 14px 2px;
      color: var(--kt-muted);
      font: 500 12px/1.4 system-ui, sans-serif;
    }
    .kt-error {
      padding: 10px 0 2px;
      color: var(--kt-danger);
      font: 500 12px/1.45 system-ui, sans-serif;
    }
    .kt-retry {
      margin-top: 8px;
      padding: 5px 10px;
      border: 1px solid var(--kt-border);
      border-radius: 7px;
      background: var(--kt-surface);
      color: var(--kt-text);
      font: 600 11.5px/1.3 system-ui, sans-serif;
      cursor: pointer;
    }
    .kt-retry:hover {
      border-color: var(--kt-green);
    }
    .kt-current {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 12px;
      padding: 8px 9px;
      border: 1px solid var(--kt-green-border);
      border-radius: 10px;
      background: var(--kt-green-soft);
    }
    .kt-current-label {
      display: block;
      color: var(--kt-muted);
      font: 500 10px/1.2 system-ui, sans-serif;
      letter-spacing: .4px;
      text-transform: uppercase;
    }
    .kt-current-num {
      display: block;
      color: var(--kt-green-strong);
      font: 700 15px/1.25 system-ui, sans-serif;
    }
    .kt-current-toggle {
      padding: 6px 9px;
      border: 1px solid var(--kt-green);
      border-radius: 7px;
      background: var(--kt-green);
      color: #fff;
      font: 600 11.5px/1.2 system-ui, sans-serif;
      white-space: nowrap;
      cursor: pointer;
    }
    .kt-current-toggle:hover {
      filter: brightness(1.05);
    }
    .kt-current-toggle:disabled {
      border-color: var(--kt-border);
      background: var(--kt-surface);
      color: var(--kt-muted);
      cursor: default;
      filter: none;
    }
    .kt-current-toggle.is-on {
      border-color: var(--kt-green-border);
      background: transparent;
      color: var(--kt-green-strong);
    }
    .kt-grid-title {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin: 13px 0 6px;
      color: var(--kt-muted);
      font: 600 11px/1.3 system-ui, sans-serif;
    }
    .kt-grid {
      display: grid;
      grid-template-columns: repeat(9, minmax(0, 1fr));
      gap: 4px;
    }
    .kt-chip {
      height: 28px;
      padding: 0;
      border: 1px solid var(--kt-border);
      border-radius: 6px;
      background: var(--kt-chip);
      color: var(--kt-text);
      font: 600 11px/1 system-ui, sans-serif;
      cursor: pointer;
      transition: background .15s ease, border-color .15s ease, color .15s ease;
    }
    .kt-chip:hover {
      border-color: var(--kt-green);
      color: var(--kt-green-strong);
    }
    .kt-chip.is-solved {
      border-color: var(--kt-green);
      background: var(--kt-green);
      color: #fff;
    }
    .kt-chip.is-current {
      outline: 2px solid var(--kt-navy);
      outline-offset: 1px;
    }
    .kt-chip.is-current.is-solved {
      outline-color: var(--kt-green);
    }
    .kt-chip:focus-visible {
      outline: 2px solid var(--kt-navy);
      outline-offset: 1px;
    }
    .kt-done {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 14px;
      color: var(--kt-text);
      font: 600 12px/1.3 system-ui, sans-serif;
      cursor: pointer;
      user-select: none;
    }
    .kt-done-input {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
      pointer-events: none;
    }
    .kt-done-box {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      border: 1.5px solid var(--kt-border-strong);
      border-radius: 5px;
      background: transparent;
      flex: 0 0 auto;
      transition: background .15s ease, border-color .15s ease;
    }
    .kt-done-box::after {
      content: "✓";
      color: #fff;
      font: 700 12px/1 system-ui, sans-serif;
      opacity: 0;
    }
    .kt-done-input:checked + .kt-done-box {
      border-color: var(--kt-green);
      background: var(--kt-green);
    }
    .kt-done-input:checked + .kt-done-box::after {
      opacity: 1;
    }
    .kt-done-input:focus-visible + .kt-done-box {
      outline: 2px solid var(--kt-green);
      outline-offset: 2px;
    }
    .kt-done.is-on .kt-done-text {
      color: var(--kt-green-strong);
    }
    .kt-footnote {
      margin-top: 10px;
      color: var(--kt-muted);
      font: 400 10.5px/1.35 system-ui, sans-serif;
    }
  `;

  const PANEL_HTML = `
    <div class="kt-panel" role="dialog" aria-label="КЕГЭ Трекер">
      <div class="kt-head">
        <div class="kt-brand">
          <span class="kt-mark" aria-hidden="true">✓</span>
          <div class="kt-brand-text">
            <div class="kt-name">КЕГЭ Трекер</div>
            <div class="kt-kim">КИМ</div>
          </div>
        </div>
        <button type="button" class="kt-close" aria-label="Закрыть" title="Закрыть">×</button>
      </div>
      <div class="kt-body">
        <div class="kt-variant-title">Вариант</div>
        <div class="kt-desc" hidden></div>
        <div class="kt-progress"><div class="kt-progress-fill"></div></div>
        <div class="kt-progress-row">
          <span class="kt-progress-text"></span>
          <span class="kt-percent"></span>
        </div>
        <div class="kt-loading">Загрузка данных варианта…</div>
        <div class="kt-error" hidden>
          <div class="kt-error-text"></div>
          <button type="button" class="kt-retry">Повторить</button>
        </div>
        <div class="kt-content" hidden>
          <div class="kt-current">
            <div class="kt-current-info">
              <span class="kt-current-label">Сейчас</span>
              <span class="kt-current-num">—</span>
            </div>
            <button type="button" class="kt-current-toggle" disabled>Отметить</button>
          </div>
          <div class="kt-grid-title">
            <span>Все задания</span>
            <span>клик — отметить</span>
          </div>
          <div class="kt-grid"></div>
          <label class="kt-done">
            <input type="checkbox" class="kt-done-input">
            <span class="kt-done-box" aria-hidden="true"></span>
            <span class="kt-done-text">Отметить вариант пройденным</span>
          </label>
          <div class="kt-footnote">Отметки хранятся только в этом браузере.</div>
        </div>
      </div>
    </div>
  `;

  init();

  async function init() {
    await refreshStore();
    ensurePageStyle();
    bindStorage();
    bindTheme();
    observePage();
    document.addEventListener('keydown', onGlobalKeyDown, true);
    setInterval(tick, POLL_INTERVAL);
    tick();
  }

  async function refreshStore() {
    try {
      const data = await api.storage.local.get(STORAGE_KEY);
      store = KT.normalize(data && data[STORAGE_KEY]);
    } catch (error) {
      console.warn('[КЕГЭ трекер] не удалось прочитать storage', error);
      store = KT.emptyStore();
    }
  }

  function bindStorage() {
    if (!api.storage.onChanged) return;
    api.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
      store = KT.normalize(changes[STORAGE_KEY].newValue);
      renderAll();
    });
  }

  function bindTheme() {
    updateHostTheme();
    const themeObserver = new MutationObserver(updateHostTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class']
    });
  }

  function observePage() {
    const target = document.body || document.documentElement;
    const observer = new MutationObserver(() => {
      clearTimeout(enhanceTimer);
      enhanceTimer = setTimeout(enhanceCurrentPage, 250);
    });
    observer.observe(target, { childList: true, subtree: true });
  }

  function enhanceCurrentPage() {
    if (mode === 'task') {
      enhanceTaskRows();
    } else if (mode === 'archive') {
      enhanceArchive();
    } else if (mode === 'variant') {
      ensureVariantLine();
      updateVariantUI();
      updateCurrentTaskNumber();
    }
  }

  function tick() {
    const next = detectPage();
    if (next.mode !== mode || next.kim !== kim) {
      applyPage(next.mode, next.kim);
    }
    if (mode === 'variant') {
      ensureVariantLine();
      updateCurrentTaskNumber();
    } else if (mode === 'variant-random') {
      ensureRandomVariantNote();
    }
  }

  function detectPage() {
    const navTasks = document.getElementById('navTasks');
    const exam = document.querySelector('.exam');
    if (navTasks && exam) {
      const header = document.querySelector('.time-wrap .number');
      const text = header ? header.textContent : '';
      const search = new URLSearchParams(location.search);
      const urlKim = search.get('kim');
      const match = text.match(/КИМ\s*№\s*(\d+)/i);
      if (match) {
        return { mode: 'variant', kim: Number(match[1]) };
      }
      if (urlKim && /^\d+$/.test(urlKim)) {
        return { mode: 'variant', kim: Number(urlKim) };
      }
      if (search.has('difficult') || /КИМ\s*№\s*-/.test(text)) {
        return { mode: 'variant-random', kim: null };
      }
      return { mode: 'none', kim: null };
    }
    if (document.querySelector('.taskList table')) {
      return { mode: 'task', kim: null };
    }
    if (document.querySelector('.start-wrap .variant')) {
      return { mode: 'archive', kim: null };
    }
    return { mode: 'none', kim: null };
  }

  function applyPage(nextMode, nextKim) {
    mode = nextMode;
    kim = nextKim;
    variantRequest++;
    variantData = null;
    variantLoading = false;
    variantError = '';
    currentTaskNumber = null;
    cleanupVariantUI();
    closePanel();

    if (mode === 'variant' && kim) {
      ensureHost();
      ensureVariantLine();
      const cacheKey = String(kim);
      if (variantCache.has(cacheKey)) {
        variantData = variantCache.get(cacheKey);
        renderAll();
      } else {
        loadVariant(kim);
      }
    } else if (mode === 'variant-random') {
      ensureRandomVariantNote();
    } else if (mode === 'task') {
      enhanceTaskRows();
    } else if (mode === 'archive') {
      enhanceArchive();
    }

    renderAll();
  }

  function cleanupVariantUI() {
    const line = document.querySelector('.kt-solved-line');
    if (line) line.remove();
    for (const block of document.querySelectorAll('#navTasks .block.kt-solved')) {
      block.classList.remove('kt-solved');
    }
  }

  function ensureRandomVariantNote() {
    const nav = document.querySelector('.nav');
    const first = nav ? nav.firstElementChild : null;
    if (!first) return;
    if (first.querySelector('.kt-solved-line')) return;

    const note = document.createElement('span');
    note.className = 'kt-solved-line kt-solved-line-disabled';
    note.textContent = 'Случайный вариант';
    note.title = 'У случайного варианта нет постоянного КИМ, поэтому прогресс нельзя сохранить';
    first.appendChild(note);
  }

  function ensurePageStyle() {
    if (document.getElementById(PAGE_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = PAGE_STYLE_ID;
    style.textContent = PAGE_CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function updateStore(mutator) {
    writeChain = writeChain
      .then(async () => {
        const data = await api.storage.local.get(STORAGE_KEY);
        const next = KT.normalize(data && data[STORAGE_KEY]);
        mutator(next);
        await api.storage.local.set({ [STORAGE_KEY]: next });
        store = next;
        renderAll();
      })
      .catch((error) => {
        console.warn('[КЕГЭ трекер] не удалось сохранить данные', error);
      });
    return writeChain;
  }

  function toggleTask(taskId, number) {
    if (!Number.isSafeInteger(taskId) || !Number.isSafeInteger(number)) return;
    updateStore((next) => {
      const key = KT.taskKey(taskId, number);
      if (next.tasks[key]) {
        delete next.tasks[key];
      } else {
        next.tasks[key] = { taskId, number, solvedAt: Date.now() };
      }
    });
  }

  function toggleVariantDone() {
    if (!kim) return;
    const tasks = getVariantTasks();
    const title = (variantData && typeof variantData.description === 'string')
      ? variantData.description.trim().slice(0, 200)
      : '';
    updateStore((next) => {
      const key = String(kim);
      if (next.variants[key]) {
        delete next.variants[key];
      } else {
        next.variants[key] = {
          kim,
          doneAt: Date.now(),
          title,
          total: tasks.length || 27
        };
      }
    });
  }

  /* ---------- страницы со списком заданий ---------- */

  function enhanceTaskRows() {
    if (mode !== 'task') return;
    const rows = document.querySelectorAll('.taskList table tr');

    for (const row of rows) {
      const numberEl = row.querySelector('td.center .number');
      const details = row.querySelector('span.details');

      if (!numberEl || !details) {
        if (row.dataset.ktTaskId) syncTaskRow(row);
        continue;
      }

      const idMatch = details.textContent.match(/№\s*(\d+)/);
      const numberMatch = numberEl.textContent.match(/(\d+)/);
      if (!idMatch || !numberMatch) {
        if (row.dataset.ktTaskId) syncTaskRow(row);
        continue;
      }

      const taskId = Number(idMatch[1]);
      const number = Number(numberMatch[1]);
      if (!Number.isSafeInteger(taskId) || !Number.isSafeInteger(number)) continue;

      row.dataset.ktTaskId = String(taskId);
      row.dataset.ktNumber = String(number);
      row.dataset.ktTaskKey = KT.taskKey(taskId, number);

      let button = row.querySelector('.kt-row-check');
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'kt-row-check';
        button.setAttribute('aria-label', 'Отметить задание решённым');
        button.addEventListener('click', onTaskButtonClick);
      }
      if (details.previousElementSibling !== button) {
        details.parentNode.insertBefore(button, details);
      }
      syncTaskRow(row);
    }
  }

  function onTaskButtonClick(event) {
    event.preventDefault();
    event.stopPropagation();
    const row = event.currentTarget.closest('tr');
    if (!row || !row.dataset.ktTaskId) return;
    toggleTask(Number(row.dataset.ktTaskId), Number(row.dataset.ktNumber));
  }

  function syncTaskRow(row) {
    const taskId = Number(row.dataset.ktTaskId);
    const number = Number(row.dataset.ktNumber);
    if (!Number.isSafeInteger(taskId) || !Number.isSafeInteger(number)) return;

    const solved = KT.isTaskSolved(store, taskId, number);
    row.classList.toggle('kt-solved', solved);

    const button = row.querySelector('.kt-row-check');
    if (!button) return;
    button.classList.toggle('kt-on', solved);
    button.setAttribute('aria-pressed', solved ? 'true' : 'false');
    button.title = solved ? 'Снять отметку' : 'Отметить решённым';
  }

  /* ---------- страница варианта ---------- */

  function getVariantTasks() {
    return getTasksFrom(variantData);
  }

  /*
   * Полный ответ API содержит тексты заданий и base64-картинки. Для трекера
   * нужны только номера и taskId, поэтому в памяти держим «облегчённую» копию.
   */
  function slimVariant(data) {
    return {
      description: typeof data.description === 'string' ? data.description : '',
      tasks: getTasksFrom(data)
    };
  }

  function getTasksFrom(data) {
    if (!data || !Array.isArray(data.tasks)) return [];
    return data.tasks
      .map((task) => ({
        taskId: Number(task.taskId),
        number: Number(task.number)
      }))
      .filter((task) => Number.isSafeInteger(task.taskId) && Number.isSafeInteger(task.number));
  }

  function getVariantTaskMap() {
    return new Map(getVariantTasks().map((task) => [task.number, task]));
  }

  function readNavNumber(block) {
    const paragraph = block.querySelector('p');
    const text = paragraph ? paragraph.textContent.trim() : '';
    if (!/^\d+$/.test(text)) return null;
    const number = Number(text);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  }

  function updateVariantUI() {
    if (mode !== 'variant') return;
    const map = getVariantTaskMap();
    const blocks = document.querySelectorAll('#navTasks .block');

    for (const block of blocks) {
      const number = readNavNumber(block);
      const task = number === null ? null : map.get(number);
      const solved = Boolean(task && KT.isTaskSolved(store, task.taskId, task.number));
      block.classList.toggle('kt-solved', solved);
    }
  }

  function ensureVariantLine() {
    if (mode !== 'variant') return;
    const nav = document.querySelector('.nav');
    const first = nav ? nav.firstElementChild : null;
    if (!first) return;

    let button = first.querySelector('.kt-solved-line');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'kt-solved-line';
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        setPanelOpen(!panelOpen);
      });
      first.appendChild(button);
    }
    updateLineButton();
  }

  function updateLineButton() {
    const button = document.querySelector('.kt-solved-line');
    if (!button) return;

    let text = 'Трекер';
    if (variantData) {
      const tasks = getVariantTasks();
      const solved = tasks.filter((task) => KT.isTaskSolved(store, task.taskId, task.number)).length;
      text = 'Решено ' + solved + '/' + tasks.length;
    } else if (variantLoading) {
      text = 'Загрузка…';
    } else if (variantError) {
      text = 'Ошибка';
    }

    const nextText = (panelOpen ? '▾ ' : '▸ ') + text;
    if (button.textContent !== nextText) button.textContent = nextText;
    const nextTitle = 'Открыть трекер заданий';
    if (button.title !== nextTitle) button.title = nextTitle;
    const nextExpanded = panelOpen ? 'true' : 'false';
    if (button.getAttribute('aria-expanded') !== nextExpanded) {
      button.setAttribute('aria-expanded', nextExpanded);
    }
  }

  function updateCurrentTaskNumber() {
    if (mode !== 'variant') {
      currentTaskNumber = null;
      return;
    }
    const current = document.querySelector('#navTasks .task-current');
    const number = current ? readNavNumber(current) : null;
    if (number !== currentTaskNumber) {
      currentTaskNumber = number;
      if (panelOpen) renderPanel();
    }
  }

  async function loadVariant(kimToLoad, force) {
    const key = String(kimToLoad);
    if (!force && variantCache.has(key)) {
      variantData = variantCache.get(key);
      variantError = '';
      variantLoading = false;
      renderAll();
      return;
    }

    const requestId = ++variantRequest;
    variantLoading = true;
    variantError = '';
    variantData = null;
    renderAll();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
      const headers = { Accept: 'application/json' };
      let token = null;
      try {
        token = localStorage.getItem('token');
      } catch (error) {
        token = null;
      }
      if (token) headers.Authorization = 'Bearer ' + token;

      const response = await fetch('/api/v1/variant/kim/' + encodeURIComponent(key), {
        headers,
        credentials: 'same-origin',
        signal: controller.signal
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);

      const data = await response.json();
      if (requestId !== variantRequest) return;
      if (!data || !Array.isArray(data.tasks) || data.tasks.length === 0) {
        throw new Error(data && data.authRequired ? 'auth' : 'empty');
      }

      const slim = slimVariant(data);
      if (!slim.tasks.length) throw new Error('empty');

      variantCache.set(key, slim);
      variantData = slim;
      variantError = '';
    } catch (error) {
      if (requestId !== variantRequest) return;
      variantData = null;
      variantError = error && error.message === 'auth'
        ? 'Войдите на сайт, чтобы трекер видел задания этого варианта.'
        : 'Не удалось загрузить задания варианта. Проверьте соединение и попробуйте ещё раз.';
      console.warn('[КЕГЭ трекер] не удалось загрузить вариант', error);
    } finally {
      clearTimeout(timeout);
      if (requestId === variantRequest) {
        variantLoading = false;
        renderAll();
      }
    }
  }

  /* ---------- архив вариантов ---------- */

  function enhanceArchive() {
    if (mode !== 'archive') return;
    const links = document.querySelectorAll('.variant a[href*="/variant?kim="]');

    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const match = href.match(/[?&]kim=(\d+)/);
      if (!match) continue;
      const container = link.closest('.variant');
      if (!container) continue;
      container.classList.toggle('kt-variant-done', Boolean(store.variants[match[1]]));
    }
  }

  /* ---------- панель ---------- */

  function ensureHost() {
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.style.cssText = 'all: initial; position: fixed; left: 156px; top: 64px; z-index: 2147483647; display: none;';
      document.documentElement.appendChild(host);
      shadow = host.attachShadow({ mode: 'open' });
      buildPanel();
      updateHostTheme();
      return;
    }
    if (!host.isConnected) {
      document.documentElement.appendChild(host);
    }
    updateHostTheme();
  }

  function buildPanel() {
    const style = document.createElement('style');
    style.textContent = PANEL_CSS;
    shadow.appendChild(style);

    const parsed = new DOMParser().parseFromString(PANEL_HTML, 'text/html');
    shadow.appendChild(document.importNode(parsed.body.firstElementChild, true));

    els = {
      close: shadow.querySelector('.kt-close'),
      kim: shadow.querySelector('.kt-kim'),
      title: shadow.querySelector('.kt-variant-title'),
      desc: shadow.querySelector('.kt-desc'),
      progressFill: shadow.querySelector('.kt-progress-fill'),
      progressText: shadow.querySelector('.kt-progress-text'),
      percent: shadow.querySelector('.kt-percent'),
      loading: shadow.querySelector('.kt-loading'),
      error: shadow.querySelector('.kt-error'),
      errorText: shadow.querySelector('.kt-error-text'),
      retry: shadow.querySelector('.kt-retry'),
      content: shadow.querySelector('.kt-content'),
      currentNum: shadow.querySelector('.kt-current-num'),
      currentToggle: shadow.querySelector('.kt-current-toggle'),
      grid: shadow.querySelector('.kt-grid'),
      done: shadow.querySelector('.kt-done'),
      doneInput: shadow.querySelector('.kt-done-input'),
      doneText: shadow.querySelector('.kt-done-text')
    };

    els.close.addEventListener('click', () => setPanelOpen(false));
    els.retry.addEventListener('click', () => {
      if (kim) loadVariant(kim, true);
    });
    els.currentToggle.addEventListener('click', toggleCurrentTask);
    els.grid.addEventListener('click', onGridClick);
    els.doneInput.addEventListener('change', toggleVariantDone);
  }

  function updateHostTheme() {
    if (!host) return;
    host.dataset.theme = document.documentElement.classList.contains('dark-theme') ? 'dark' : 'light';
  }

  function setPanelOpen(open) {
    if (mode !== 'variant' || !kim) {
      closePanel();
      return;
    }
    panelOpen = Boolean(open);
    ensureHost();
    host.style.display = panelOpen ? 'block' : 'none';
    updateCurrentTaskNumber();
    if (panelOpen) {
      renderPanel();
      if (els && els.close) {
        try {
          els.close.focus({ preventScroll: true });
        } catch (error) {
          els.close.focus();
        }
      }
    }
    updateLineButton();
  }

  function closePanel() {
    panelOpen = false;
    if (host) host.style.display = 'none';
  }

  function toggleCurrentTask() {
    if (!variantData || currentTaskNumber === null) return;
    const task = getVariantTaskMap().get(currentTaskNumber);
    if (!task) return;
    toggleTask(task.taskId, task.number);
  }

  function onGridClick(event) {
    const chip = event.target.closest('button[data-number]');
    if (!chip) return;
    const number = Number(chip.dataset.number);
    const task = getVariantTaskMap().get(number);
    if (!task) return;
    toggleTask(task.taskId, task.number);
  }

  function renderPanel() {
    if (!els) return;

    els.kim.textContent = kim ? 'КИМ № ' + kim : 'КИМ';
    els.title.textContent = kim ? 'Вариант ' + kim : 'Вариант';

    const description = variantData && typeof variantData.description === 'string'
      ? variantData.description.trim()
      : '';
    els.desc.textContent = description;
    els.desc.hidden = !description;

    els.loading.hidden = !variantLoading;
    els.error.hidden = !variantError;
    els.errorText.textContent = variantError;
    els.content.hidden = Boolean(variantLoading || variantError || !variantData);

    const tasks = getVariantTasks();
    const solved = tasks.filter((task) => KT.isTaskSolved(store, task.taskId, task.number)).length;
    const total = tasks.length;
    const percent = total ? Math.round((solved / total) * 100) : 0;

    els.progressFill.style.width = percent + '%';
    els.progressText.textContent = total ? 'Решено ' + solved + ' из ' + total : 'Нет данных о заданиях';
    els.percent.textContent = total ? percent + '%' : '';

    if (!variantData) {
      els.currentNum.textContent = '—';
      els.currentToggle.disabled = true;
      els.currentToggle.textContent = 'Отметить';
      els.currentToggle.classList.remove('is-on');
      els.doneInput.checked = false;
      els.doneInput.disabled = true;
      els.done.classList.remove('is-on');
      els.doneText.textContent = 'Отметить вариант пройденным';
      return;
    }

    const map = getVariantTaskMap();
    const current = currentTaskNumber === null ? null : map.get(currentTaskNumber);

    if (!current) {
      els.currentNum.textContent = currentTaskNumber === null ? 'Инструкция' : '№ ' + currentTaskNumber;
      els.currentToggle.disabled = true;
      els.currentToggle.textContent = 'Нет задания';
      els.currentToggle.classList.remove('is-on');
      els.currentToggle.removeAttribute('title');
    } else {
      const isSolved = KT.isTaskSolved(store, current.taskId, current.number);
      els.currentNum.textContent = '№ ' + current.number;
      els.currentToggle.disabled = false;
      els.currentToggle.textContent = isSolved ? '✓ Решено' : 'Отметить';
      els.currentToggle.classList.toggle('is-on', isSolved);
      els.currentToggle.title = isSolved ? 'Снять отметку' : 'Отметить задание решённым';
    }

    els.grid.textContent = '';
    const fragment = document.createDocumentFragment();
    for (const task of tasks) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'kt-chip';
      chip.dataset.number = String(task.number);
      chip.textContent = String(task.number);

      const isSolved = KT.isTaskSolved(store, task.taskId, task.number);
      if (isSolved) chip.classList.add('is-solved');
      if (task.number === currentTaskNumber) chip.classList.add('is-current');
      chip.setAttribute('aria-pressed', isSolved ? 'true' : 'false');
      chip.title = isSolved
        ? 'Задание ' + task.number + ': решено. Нажмите, чтобы снять отметку'
        : 'Задание ' + task.number + ': отметить решённым';
      fragment.appendChild(chip);
    }
    els.grid.appendChild(fragment);

    const done = Boolean(store.variants[String(kim)]);
    els.doneInput.checked = done;
    els.doneInput.disabled = false;
    els.done.classList.toggle('is-on', done);
    els.doneText.textContent = done ? 'Вариант пройден' : 'Отметить вариант пройденным';
  }

  function renderAll() {
    if (mode === 'task') {
      for (const row of document.querySelectorAll('.taskList tr[data-kt-task-id]')) {
        syncTaskRow(row);
      }
    } else if (mode === 'archive') {
      enhanceArchive();
    } else if (mode === 'variant') {
      updateVariantUI();
      updateLineButton();
      if (panelOpen) renderPanel();
    }
  }

  function onGlobalKeyDown(event) {
    if (event.key === 'Escape' && panelOpen) {
      event.preventDefault();
      event.stopPropagation();
      setPanelOpen(false);
      return;
    }
    if (event.altKey && event.shiftKey && event.code === 'KeyK' && mode === 'variant') {
      event.preventDefault();
      setPanelOpen(!panelOpen);
    }
  }
})();
