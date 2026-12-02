(() => {
  'use strict';

  const api = globalThis.browser || globalThis.chrome;
  const KT = globalThis.KegeTracker;

  if (!api || !api.storage || !KT) {
    return;
  }

  const { STORAGE_KEY } = KT;
  let store = KT.emptyStore();
  let resetArmed = false;
  let resetTimer = 0;
  let toastTimer = 0;

  const els = {
    tasksTotal: document.getElementById('tasksTotal'),
    variantsTotal: document.getElementById('variantsTotal'),
    numberGrid: document.getElementById('numberGrid'),
    recentTasks: document.getElementById('recentTasks'),
    recentVariants: document.getElementById('recentVariants'),
    exportBtn: document.getElementById('exportBtn'),
    importBtn: document.getElementById('importBtn'),
    resetBtn: document.getElementById('resetBtn'),
    importFile: document.getElementById('importFile'),
    toast: document.getElementById('toast')
  };

  init();

  async function init() {
    await refreshStore();
    bind();
    render();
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

  function bind() {
    els.exportBtn.addEventListener('click', exportData);
    els.importBtn.addEventListener('click', () => els.importFile.click());
    els.importFile.addEventListener('change', onImportFile);
    els.resetBtn.addEventListener('click', onResetClick);

    if (api.storage.onChanged) {
      api.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
        store = KT.normalize(changes[STORAGE_KEY].newValue);
        render();
      });
    }
  }

  function render() {
    const tasks = KT.sortedTasks(store);
    const variants = KT.sortedVariants(store);

    els.tasksTotal.textContent = String(tasks.length);
    els.variantsTotal.textContent = String(variants.length);

    renderNumberGrid();
    renderRecentTasks(tasks.slice(0, 6));
    renderRecentVariants(variants.slice(0, 5));
  }

  function renderNumberGrid() {
    const counts = KT.getCountsByNumber(store);
    const numbers = KT.MAIN_NUMBERS.slice();
    for (const number of counts.keys()) {
      if (!numbers.includes(number)) numbers.push(number);
    }
    numbers.sort((a, b) => a - b);

    els.numberGrid.textContent = '';
    const fragment = document.createDocumentFragment();

    for (const number of numbers) {
      const count = counts.get(number) || 0;
      const level = Math.min(count, 4);
      const cell = document.createElement('div');
      cell.className = 'num-cell level-' + level;
      cell.title = 'Задание ' + number + ': ' + count + ' ' +
        KT.plural(count, 'решённая задача', 'решённые задачи', 'решённых задач');

      const numberEl = document.createElement('span');
      numberEl.className = 'num';
      numberEl.textContent = String(number);

      const countEl = document.createElement('span');
      countEl.className = 'cnt';
      countEl.textContent = String(count);

      cell.append(numberEl, countEl);
      fragment.appendChild(cell);
    }

    els.numberGrid.appendChild(fragment);
  }

  function renderRecentTasks(tasks) {
    els.recentTasks.textContent = '';
    if (!tasks.length) {
      els.recentTasks.appendChild(emptyState(
        'Пока нет отмеченных задач. Поставьте галочку рядом с заданием на kompege.ru.'
      ));
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const task of tasks) {
      const link = document.createElement('a');
      link.className = 'item';
      link.href = 'https://kompege.ru/task?id=' + encodeURIComponent(task.taskId);
      link.target = '_blank';
      link.rel = 'noreferrer';

      const icon = document.createElement('span');
      icon.className = 'item-icon';
      icon.textContent = '✓';
      icon.setAttribute('aria-hidden', 'true');

      const main = document.createElement('span');
      main.className = 'item-main';

      const title = document.createElement('span');
      title.className = 'item-title';
      title.textContent = 'Задание № ' + task.number;

      const sub = document.createElement('span');
      sub.className = 'item-sub';
      sub.textContent = 'Задача ' + task.taskId;

      main.append(title, sub);

      const date = document.createElement('span');
      date.className = 'item-date';
      date.textContent = KT.formatDate(task.solvedAt);
      date.title = KT.formatDateTime(task.solvedAt);

      link.append(icon, main, date);
      fragment.appendChild(link);
    }
    els.recentTasks.appendChild(fragment);
  }

  function renderRecentVariants(variants) {
    els.recentVariants.textContent = '';
    if (!variants.length) {
      els.recentVariants.appendChild(emptyState(
        'Пройденные варианты появятся здесь. Отметьте вариант на странице решения.'
      ));
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const variant of variants) {
      const link = document.createElement('a');
      link.className = 'item';
      link.href = 'https://kompege.ru/variant?kim=' + encodeURIComponent(variant.kim);
      link.target = '_blank';
      link.rel = 'noreferrer';

      const icon = document.createElement('span');
      icon.className = 'item-icon';
      icon.textContent = '✓';
      icon.setAttribute('aria-hidden', 'true');

      const main = document.createElement('span');
      main.className = 'item-main';

      const title = document.createElement('span');
      title.className = 'item-title';
      title.textContent = 'Вариант ' + variant.kim;

      const sub = document.createElement('span');
      sub.className = 'item-sub';
      sub.textContent = variant.title || ('КИМ № ' + variant.kim);

      main.append(title, sub);

      const date = document.createElement('span');
      date.className = 'item-date';
      date.textContent = KT.formatDate(variant.doneAt);
      date.title = KT.formatDateTime(variant.doneAt);

      link.append(icon, main, date);
      fragment.appendChild(link);
    }
    els.recentVariants.appendChild(fragment);
  }

  function emptyState(text) {
    const element = document.createElement('div');
    element.className = 'empty';
    element.textContent = text;
    return element;
  }

  async function exportData() {
    try {
      const text = JSON.stringify(store, null, 2);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const date = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = 'kege-tracker-' + date + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      showToast('Файл с данными сохранён');
    } catch (error) {
      console.warn('[КЕГЭ трекер] не удалось экспортировать данные', error);
      showToast('Не удалось сохранить файл', true);
    }
  }

  async function onImportFile(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || (!parsed.tasks && !parsed.variants)) {
        throw new Error('bad format');
      }

      const incoming = KT.normalize(parsed);
      const data = await api.storage.local.get(STORAGE_KEY);
      const current = KT.normalize(data && data[STORAGE_KEY]);

      let addedTasks = 0;
      let addedVariants = 0;

      for (const [key, task] of Object.entries(incoming.tasks)) {
        if (!current.tasks[key]) {
          current.tasks[key] = task;
          addedTasks++;
        } else if (task.solvedAt < current.tasks[key].solvedAt) {
          current.tasks[key] = task;
        }
      }

      for (const [key, variant] of Object.entries(incoming.variants)) {
        if (!current.variants[key]) {
          current.variants[key] = variant;
          addedVariants++;
        } else if (variant.doneAt < current.variants[key].doneAt) {
          current.variants[key] = variant;
        }
      }

      await api.storage.local.set({ [STORAGE_KEY]: current });
      store = current;
      render();
      showToast(
        'Импорт: +' + addedTasks + ' ' + KT.plural(addedTasks, 'задача', 'задачи', 'задач') +
        ', +' + addedVariants + ' ' + KT.plural(addedVariants, 'вариант', 'варианта', 'вариантов')
      );
    } catch (error) {
      console.warn('[КЕГЭ трекер] не удалось импортировать данные', error);
      showToast('Не удалось прочитать JSON-файл', true);
    }
  }

  async function onResetClick() {
    if (!resetArmed) {
      resetArmed = true;
      els.resetBtn.textContent = 'Точно сбросить?';
      els.resetBtn.classList.add('armed');
      clearTimeout(resetTimer);
      resetTimer = setTimeout(disarmReset, 3000);
      return;
    }

    disarmReset();
    try {
      await api.storage.local.set({ [STORAGE_KEY]: KT.emptyStore() });
      store = KT.emptyStore();
      render();
      showToast('Все данные удалены');
    } catch (error) {
      console.warn('[КЕГЭ трекер] не удалось очистить данные', error);
      showToast('Не удалось очистить данные', true);
    }
  }

  function disarmReset() {
    resetArmed = false;
    clearTimeout(resetTimer);
    els.resetBtn.textContent = 'Сброс';
    els.resetBtn.classList.remove('armed');
  }

  function showToast(text, isError) {
    els.toast.textContent = text;
    els.toast.classList.toggle('error', Boolean(isError));
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('show');
    }, 2600);
  }
})();
