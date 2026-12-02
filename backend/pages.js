// Frontend routes. These URLs return HTML pages built from frontend/views.
// A successful form answers 303 so a refresh does not submit it again.

import { formatToday } from './tasks.js';

// Query key (?notice=created) to the sentence shown once after a redirect.
const NOTICES = {
  created: 'Task added.',
  updated: 'Changes saved.',
  deleted: 'Task removed.',
  done: 'Marked done.',
  reopened: 'Task reopened.',
};

// returnTo is a path the browser sent. Accept only a same-site path.
// "//host" and "\\host" would otherwise be treated as an off-site redirect.
// The dummy origin is never sent to the client; we return pathname + query only.
function safeReturn(value) {
  if (typeof value !== 'string' || value.length > 200) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  const url = new URL(value, 'http://taskboard.local');
  url.searchParams.delete('notice');
  return `${url.pathname}${url.search}`;
}

function withNotice(target, notice) {
  const url = new URL(safeReturn(target), 'http://taskboard.local');
  url.searchParams.set('notice', notice);
  return `${url.pathname}${url.search}`;
}

function filterHref(status, q) {
  const params = new URLSearchParams();
  if (status !== 'all') params.set('status', status);
  if (q) params.set('q', q);
  const search = params.toString();
  return search ? `/?${search}` : '/';
}

export function textPage(res, status, heading, message) {
  res.status(status).type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${heading} · Taskboard</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <main class="wrap">
    <h1>${heading}</h1>
    <p class="lead">${message}</p>
    <p><a class="btn" href="/">Back to tasks</a></p>
  </main>
</body>
</html>`);
}

// Turns ?notice=created into res.locals.notice for every EJS page.
// An unknown key becomes null, so the banner is not rendered.
export function noticeMiddleware(req, res, next) {
  const key = Array.isArray(req.query.notice) ? req.query.notice.at(-1) : req.query.notice;
  res.locals.notice = NOTICES[key] || null;
  res.locals.page = '';
  next();
}

export function registerPages(app, store) {
  const {
    blank,
    listTasks,
    getTask,
    createTask,
    updateTask,
    toggleTask,
    deleteTask,
    validateTask,
  } = store;

  app.get('/', (req, res) => {
    const { tasks, stats, status, q } = listTasks(req.query);
    const open = tasks.filter((task) => task.status !== 'done');
    const done = tasks.filter((task) => task.status === 'done');
    const groups = [];
    if (open.length) groups.push({ label: 'Open', tasks: open });
    if (done.length) groups.push({ label: 'Done', tasks: done });

    res.render('list', {
      title: 'Tasks',
      page: 'list',
      groups,
      stats,
      q,
      status,
      visibleCount: tasks.length,
      todayLabel: formatToday(),
      returnTo: safeReturn(req.originalUrl),
      clearHref: q ? filterHref(status, '') : '',
      filters: [
        ['all', 'All'],
        ['open', 'Open'],
        ['done', 'Done'],
        ['overdue', 'Overdue'],
      ].map(([key, label]) => ({
        key,
        label,
        href: filterHref(key, q),
        active: key === status,
      })),
    });
  });

  app.get('/add', (req, res) => {
    res.render('add', {
      title: 'New task',
      page: 'add',
      errors: {},
      values: blank,
      returnTo: safeReturn(req.query.returnTo),
    });
  });

  app.post('/add', (req, res) => {
    const result = validateTask(req.body);
    const returnTo = safeReturn(req.body.returnTo);
    if (!result.ok) {
      res.status(400).render('add', {
        title: 'New task',
        page: 'add',
        errors: result.errors,
        values: result.values,
        returnTo,
      });
      return;
    }
    createTask(result.value);
    res.redirect(303, withNotice(returnTo, 'created'));
  });

  // Old entry point. Editing now lives at /tasks/:id/edit.
  app.get('/update', (req, res) => {
    res.redirect('/');
  });

  app.get('/tasks/:id/edit', (req, res) => {
    const task = getTask(req.params.id);
    if (!task) {
      textPage(res, 404, 'Not on the board', 'That page or task does not exist.');
      return;
    }
    res.render('update', {
      title: 'Edit task',
      page: 'edit',
      task,
      errors: {},
      values: {
        title: task.title,
        description: task.description,
        priority: task.priority,
        dueDate: task.dueDate || '',
        status: task.status,
      },
      returnTo: safeReturn(req.query.returnTo),
    });
  });

  app.post('/tasks/:id/edit', (req, res) => {
    const existing = getTask(req.params.id);
    if (!existing) {
      textPage(res, 404, 'Not on the board', 'That page or task does not exist.');
      return;
    }
    const result = validateTask(req.body, { allowStatus: true });
    const returnTo = safeReturn(req.body.returnTo);
    if (!result.ok) {
      res.status(400).render('update', {
        title: 'Edit task',
        page: 'edit',
        task: existing,
        errors: result.errors,
        values: result.values,
        returnTo,
      });
      return;
    }
    updateTask(req.params.id, result.value);
    res.redirect(303, withNotice(returnTo, 'updated'));
  });

  app.post('/tasks/:id/toggle', (req, res) => {
    const task = toggleTask(req.params.id);
    if (!task) {
      textPage(res, 404, 'Not on the board', 'That page or task does not exist.');
      return;
    }
    const notice = task.status === 'done' ? 'done' : 'reopened';
    res.redirect(303, withNotice(req.body.returnTo, notice));
  });

  app.post('/tasks/:id/delete', (req, res) => {
    const task = deleteTask(req.params.id);
    if (!task) {
      textPage(res, 404, 'Not on the board', 'That page or task does not exist.');
      return;
    }
    res.redirect(303, withNotice(req.body.returnTo, 'deleted'));
  });

  app.get('/tasks/:id', (req, res) => {
    res.redirect(`/tasks/${encodeURIComponent(req.params.id)}/edit`);
  });
}
