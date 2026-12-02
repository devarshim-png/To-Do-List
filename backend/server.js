// Wires the frontend files to the task store and starts Express.
// frontend/views  -> HTML pages
// frontend/public -> CSS and the favicon
// data/tasks.json -> saved tasks

import express from 'express';
import path from 'node:path';
import { openStore } from './tasks.js';
import { noticeMiddleware, registerPages, textPage } from './pages.js';
import { registerApi } from './api.js';

export function startServer({ rootDir, port }) {
  const dataFile = process.env.TASKS_FILE || path.join(rootDir, 'data', 'tasks.json');
  const store = openStore(dataFile);

  // Fail at startup if the store cannot be read, instead of on the first request.
  try {
    store.readTasks();
  } catch (error) {
    console.error('Could not open the task store.');
    console.error(error);
    process.exit(1);
  }

  const app = express();
  const frontendDir = path.join(rootDir, 'frontend');

  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(frontendDir, 'views'));
  app.set('json spaces', 2);

  app.use(express.static(path.join(frontendDir, 'public')));
  // HTML forms post application/x-www-form-urlencoded. The API posts JSON, capped at 100kb.
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json({ limit: '100kb' }));

  app.use((req, res, next) => {
    res.on('finish', () => {
      console.log(`${req.method} ${req.originalUrl} → ${res.statusCode}`);
    });
    next();
  });

  app.use(noticeMiddleware);
  registerPages(app, store);
  registerApi(app, store);

  // Unmatched routes. API clients get JSON; browsers get the HTML error page.
  app.use((req, res) => {
    if (req.originalUrl.startsWith('/api')) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    textPage(res, 404, 'Not on the board', 'That page or task does not exist.');
  });

  // Four arguments mark this as Express's error handler. entity.parse.failed
  // is the error express.json throws on a body that is not valid JSON.
  app.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    console.error(error);
    if (req.originalUrl.startsWith('/api') && error.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Send valid JSON.' });
      return;
    }
    if (req.originalUrl.startsWith('/api')) {
      res.status(500).json({ error: 'Something went wrong.' });
      return;
    }
    textPage(res, 500, 'Something went wrong', 'The terminal where Node is running has the details.');
  });

  const server = app.listen(port, () => {
    console.log(`Taskboard running at http://localhost:${port}`);
    console.log(`JSON API at http://localhost:${port}/api/tasks`);
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Stop the other process or set PORT.`);
      process.exit(1);
    }
    throw error;
  });

  return server;
}
