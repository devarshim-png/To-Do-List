// Backend data layer. The pages and the JSON API both call these functions.
// Tasks are saved in data/tasks.json. Nothing is held in memory between requests.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const PRIORITIES = ['low', 'medium', 'high'];

// Empty form state for GET /add. A failed POST re-renders the typed values instead.
const blank = {
  title: '',
  description: '',
  priority: 'medium',
  dueDate: '',
  status: 'open',
};

// Due dates are calendar dates (YYYY-MM-DD), built from local date parts.
// toISOString() is not used here: it is UTC and can shift the day.
function isoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function todayISO() {
  return isoDate(new Date());
}

function addDays(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDate(date);
}

export function formatToday() {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

// Rejects values that only look like a date. new Date(2026, 1, 31) rolls
// forward to March, so the constructed date must match the parts we parsed.
function isRealDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function formatDue(dueDate, overdue, today) {
  if (!isRealDate(dueDate)) return 'No due date';
  const [year, month, day] = dueDate.split('-').map(Number);
  const options = { day: 'numeric', month: 'short' };
  if (year !== new Date().getFullYear()) options.year = 'numeric';
  const formatted = new Intl.DateTimeFormat('en-IN', options).format(new Date(year, month - 1, day));
  if (overdue) return `Overdue · ${formatted}`;
  if (dueDate === today) return `Due today · ${formatted}`;
  return `Due ${formatted}`;
}

// Opens the JSON file and returns the functions that read and write it.
export function openStore(dataFile) {
  // Written once, only when the store file does not exist yet.
  function seedTasks() {
    const now = new Date().toISOString();
    const task = (fields) => ({
      id: randomUUID(),
      description: '',
      dueDate: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });

    return [
      task({
        title: 'Walk through this Node.js POC',
        description: 'Show the board, add a task, then open the JSON API.',
        priority: 'high',
        dueDate: todayISO(),
        status: 'open',
      }),
      task({
        title: 'Write down questions from the review',
        description: 'Capture follow-ups while they are still fresh.',
        priority: 'medium',
        dueDate: addDays(2),
        status: 'open',
      }),
      task({
        title: 'Share the repo link',
        description: 'Send the GitHub link after the walkthrough.',
        priority: 'low',
        dueDate: addDays(-1),
        status: 'open',
      }),
      task({
        title: 'Install Express and EJS',
        description: 'The first version had list, add, and update pages.',
        priority: 'low',
        dueDate: addDays(-4),
        status: 'done',
      }),
    ];
  }

  // Write a sibling temp file, then rename it over the store. On one filesystem
  // rename replaces the destination in one step, so a crash cannot leave truncated JSON.
  function writeTasks(tasks) {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    const tempFile = `${dataFile}.${process.pid}.tmp`;
    fs.writeFileSync(tempFile, `${JSON.stringify(tasks, null, 2)}\n`);
    fs.renameSync(tempFile, dataFile);
  }

  function readTasks() {
    if (!fs.existsSync(dataFile)) writeTasks(seedTasks());
    const tasks = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (!Array.isArray(tasks)) throw new Error('Task store must be a JSON list.');
    return tasks;
  }

  // Stored record -> view model. Fills labels, clamps bad priority/status,
  // and marks a task overdue only when it is still open and the due date is before today.
  function presentTask(task, today) {
    const priority = PRIORITIES.includes(task.priority) ? task.priority : 'medium';
    const status = task.status === 'done' ? 'done' : 'open';
    const dueDate = isRealDate(task.dueDate) ? task.dueDate : null;
    const overdue = status !== 'done' && Boolean(dueDate) && dueDate < today;
    return {
      id: task.id,
      title: task.title || 'Untitled',
      description: task.description || '',
      priority,
      priorityLabel: priority.charAt(0).toUpperCase() + priority.slice(1),
      dueDate,
      dueLabel: formatDue(dueDate, overdue, today),
      status,
      overdue,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    };
  }

  function summarize(tasks) {
    const open = tasks.filter((task) => task.status !== 'done');
    return {
      total: tasks.length,
      open: open.length,
      done: tasks.length - open.length,
      overdue: tasks.filter((task) => task.overdue).length,
    };
  }

  // Board order: open before done, overdue first, then high/medium/low,
  // then earliest due date, then oldest createdAt. Sort a copy so the file order stays put.
  function sortTasks(tasks) {
    const rank = { high: 0, medium: 1, low: 2 };
    return [...tasks].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'done' ? 1 : -1;
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (rank[a.priority] !== rank[b.priority]) return rank[a.priority] - rank[b.priority];
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      return String(a.createdAt).localeCompare(String(b.createdAt));
    });
  }

  // Shared by the board page and GET /api/tasks.
  // stats always describe the full board; tasks is the filtered, sorted slice.
  function listTasks(query = {}) {
    const allowed = new Set(['all', 'open', 'done', 'overdue']);
    const status = allowed.has(query.status) ? query.status : 'all';
    const q = String(query.q ?? '').trim().slice(0, 80);
    const today = todayISO();
    const all = readTasks().map((task) => presentTask(task, today));
    const needle = q.toLowerCase();
    const tasks = sortTasks(all.filter((task) => {
      if (status === 'open' && task.status === 'done') return false;
      if (status === 'done' && task.status !== 'done') return false;
      if (status === 'overdue' && !task.overdue) return false;
      if (!needle) return true;
      return `${task.title} ${task.description}`.toLowerCase().includes(needle);
    }));
    return { tasks, stats: summarize(all), status, q };
  }

  function getTask(id) {
    const task = readTasks().find((item) => item.id === id);
    return task ? presentTask(task, todayISO()) : null;
  }

  // Each write reads the file, changes one task, and writes the whole list back.
  function createTask(value) {
    if (!value?.title) throw new Error('A task needs a title.');
    const now = new Date().toISOString();
    const task = {
      id: randomUUID(),
      title: value.title,
      description: value.description || '',
      priority: value.priority || 'medium',
      dueDate: value.dueDate || null,
      status: 'open',
      createdAt: now,
      updatedAt: now,
    };
    const tasks = readTasks();
    tasks.push(task);
    writeTasks(tasks);
    return presentTask(task, todayISO());
  }

  function updateTask(id, value) {
    const tasks = readTasks();
    const index = tasks.findIndex((task) => task.id === id);
    if (index === -1) return null;
    tasks[index] = {
      ...tasks[index],
      title: value.title,
      description: value.description || '',
      priority: value.priority,
      dueDate: value.dueDate || null,
      status: value.status === 'done' ? 'done' : 'open',
      updatedAt: new Date().toISOString(),
    };
    writeTasks(tasks);
    return presentTask(tasks[index], todayISO());
  }

  function toggleTask(id) {
    const tasks = readTasks();
    const task = tasks.find((item) => item.id === id);
    if (!task) return null;
    task.status = task.status === 'done' ? 'open' : 'done';
    task.updatedAt = new Date().toISOString();
    writeTasks(tasks);
    return presentTask(task, todayISO());
  }

  function deleteTask(id) {
    const tasks = readTasks();
    const index = tasks.findIndex((task) => task.id === id);
    if (index === -1) return null;
    const [removed] = tasks.splice(index, 1);
    writeTasks(tasks);
    return presentTask(removed, todayISO());
  }

  // One validator for the HTML forms and the JSON API.
  // value is what we persist. values is what we put back in the form,
  // including an invalid date string so the user can correct it.
  // Status is accepted only on edit (allowStatus). New tasks are always open.
  function validateTask(input, { allowStatus = false } = {}) {
    const body = input && typeof input === 'object' ? input : {};
    const errors = {};
    const title = String(body.title ?? '').trim();
    const description = String(body.description ?? '').trim();
    const priority = String(body.priority ?? 'medium').trim().toLowerCase();
    const dueRaw = String(body.dueDate ?? '').trim();

    if (!title) errors.title = 'Add a title.';
    else if (title.length > 120) errors.title = 'Keep the title under 120 characters.';

    if (description.length > 1000) errors.description = 'Keep the description under 1,000 characters.';
    if (!PRIORITIES.includes(priority)) errors.priority = 'Choose low, medium, or high.';

    let dueDate = null;
    if (dueRaw) {
      if (!isRealDate(dueRaw)) errors.dueDate = 'Use a real date.';
      else dueDate = dueRaw;
    }

    let status = 'open';
    if (allowStatus) {
      const rawStatus = String(body.status ?? 'open').trim().toLowerCase();
      if (rawStatus !== 'open' && rawStatus !== 'done') errors.status = 'Choose open or done.';
      else status = rawStatus;
    }

    return {
      ok: Object.keys(errors).length === 0,
      errors,
      value: {
        title,
        description,
        priority: PRIORITIES.includes(priority) ? priority : 'medium',
        dueDate,
        status,
      },
      values: { title, description, priority, dueDate: dueRaw, status },
    };
  }

  return {
    blank,
    readTasks,
    listTasks,
    getTask,
    createTask,
    updateTask,
    toggleTask,
    deleteTask,
    validateTask,
  };
}
