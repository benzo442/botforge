import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT, 'data');
export const BOTS_DIR = path.join(DATA_DIR, 'bots');
export const DB_FILE = path.join(DATA_DIR, 'db.json');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const EXAMPLES_DIR = path.join(ROOT, 'examples');

export const PORT = Number(process.env.PORT || 3000);
export const HOST = process.env.HOST || '0.0.0.0';
export const SESSION_DAYS = Number(process.env.SESSION_DAYS || 30);
export const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';

export const LIMITS = {
  maxBotsPerUser: Number(process.env.MAX_BOTS_PER_USER || 3),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 20 * 1024 * 1024),
  maxExtractBytes: Number(process.env.MAX_EXTRACT_BYTES || 120 * 1024 * 1024),
  maxFilesInZip: 2000,
  maxLogLines: 400,
  maxLogFileBytes: 5 * 1024 * 1024,
  maxRestarts: Number(process.env.MAX_RESTARTS || 8),
  maxBotMemoryMb: Number(process.env.MAX_BOT_MEMORY_MB || 256),
};
