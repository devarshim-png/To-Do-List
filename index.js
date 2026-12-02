// Starts the website. The pages live in frontend/. The server lives in backend/.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './backend/server.js';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 3200;

startServer({ rootDir, port });
