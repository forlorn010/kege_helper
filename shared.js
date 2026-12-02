/*
 * Небольшой общий модуль для content script и popup.
 *
 * Здесь намеренно нет работы с DOM и browser.* — только чистые функции
 * и единый формат данных. Благодаря этому popup и страница kompege.ru
 * одинаково понимают, что такое "решённая задача" и "пройденный вариант".
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'kegeTracker.v1';
  const SCHEMA_VERSION = 1;
  const MAIN_NUMBERS = Array.from({ length: 27 }, (_, index) => index + 1);

  function emptyStore() {
    return {
      schemaVersion: SCHEMA_VERSION,
      tasks: {},
      variants: {}
    };
  }

  /*
   * Ключ задачи — это НЕ просто taskId.
   *
   * На КЕГЭ задания 19, 20 и 21 могут ссылаться на один и тот же taskId
   * (это одна большая задача с тремя пунктами). Поэтому номер задания
   * входит в ключ: "31157:19" и "31157:20" — разные записи.
   */
  function taskKey(taskId, number) {
    return String(taskId) + ':' + String(number);
  }

  function isSafeId(value) {
    return Number.isSafeInteger(value) && value > 0;
  }

  /*
   * Приводим любые данные из storage (в том числе старые или импортированные)
   * к одному строгому виду. Всё, что не похоже на нашу запись, отбрасываем.
   */
  function normalize(raw) {
    const out = emptyStore();
    if (!raw || typeof raw !== 'object') return out;

    if (raw.tasks && typeof raw.tasks === 'object') {
      for (const value of Object.values(raw.tasks)) {
        if (!value || typeof value !== 'object') continue;
        const taskId = Number(value.taskId);
        const number = Number(value.number);
        if (!isSafeId(taskId) || !isSafeId(number)) continue;

        const solvedAt = Number(value.solvedAt);
        out.tasks[taskKey(taskId, number)] = {
          taskId,
          number,
          solvedAt: Number.isFinite(solvedAt) && solvedAt > 0 ? solvedAt : Date.now()
        };
      }
    }

    if (raw.variants && typeof raw.variants === 'object') {
      for (const value of Object.values(raw.variants)) {
        if (!value || typeof value !== 'object') continue;
        const kim = Number(value.kim);
        if (!isSafeId(kim)) continue;

        const doneAt = Number(value.doneAt);
        const total = Number(value.total);
        const title = typeof value.title === 'string' ? value.title.trim().slice(0, 200) : '';

        out.variants[String(kim)] = {
          kim,
          doneAt: Number.isFinite(doneAt) && doneAt > 0 ? doneAt : Date.now(),
          title,
          total: Number.isSafeInteger(total) && total > 0 && total < 1000 ? total : 27
        };
      }
    }

    return out;
  }

  function isTaskSolved(store, taskId, number) {
    return Boolean(store.tasks[taskKey(taskId, number)]);
  }

  function getCountsByNumber(store) {
    const counts = new Map();
    for (const task of Object.values(store.tasks)) {
      counts.set(task.number, (counts.get(task.number) || 0) + 1);
    }
    return counts;
  }

  function sortedTasks(store) {
    return Object.values(store.tasks).sort((a, b) => b.solvedAt - a.solvedAt);
  }

  function sortedVariants(store) {
    return Object.values(store.variants).sort((a, b) => b.doneAt - a.doneAt);
  }

  function plural(count, one, few, many) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function formatDate(timestamp) {
    try {
      return new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'short'
      }).format(new Date(timestamp));
    } catch (error) {
      return '';
    }
  }

  function formatDateTime(timestamp) {
    try {
      return new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(timestamp));
    } catch (error) {
      return '';
    }
  }

  root.KegeTracker = {
    STORAGE_KEY,
    SCHEMA_VERSION,
    MAIN_NUMBERS,
    emptyStore,
    normalize,
    taskKey,
    isTaskSolved,
    getCountsByNumber,
    sortedTasks,
    sortedVariants,
    plural,
    formatDate,
    formatDateTime
  };
})(globalThis);
