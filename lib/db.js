import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, BOTS_DIR, DB_FILE, SESSION_DAYS } from './config.js';

let state = null;

function blank() {
  return { users: [], sessions: {}, bots: [] };
}

export function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BOTS_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try {
      state = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    } catch (err) {
      const backup = DB_FILE + '.broken-' + Date.now();
      fs.copyFileSync(DB_FILE, backup);
      console.error(`قاعدة البيانات تالفة، اتنقلت إلى ${backup}`);
      state = blank();
    }
  } else {
    state = blank();
  }
  for (const key of Object.keys(blank())) if (!state[key]) state[key] = blank()[key];
  pruneSessions();
  return state;
}

export function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function pruneSessions() {
  const cutoff = Date.now() - SESSION_DAYS * 86400000;
  let changed = false;
  for (const [token, s] of Object.entries(state.sessions)) {
    if (!s || s.createdAt < cutoff) { delete state.sessions[token]; changed = true; }
  }
  if (changed) save();
}

export function newId() {
  return crypto.randomBytes(8).toString('hex');
}

export function createUser({ email, passwordHash }) {
  const user = {
    id: newId(),
    email: email.toLowerCase(),
    passwordHash,
    createdAt: Date.now(),
  };
  state.users.push(user);
  save();
  return user;
}

export function findUserByEmail(email) {
  const e = String(email || '').toLowerCase();
  return state.users.find((u) => u.email === e) || null;
}

export function findUserById(id) {
  return state.users.find((u) => u.id === id) || null;
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const key = crypto.createHash('sha256').update(token).digest('hex');
  state.sessions[key] = { userId, createdAt: Date.now() };
  save();
  return token;
}

export function getSessionUser(token) {
  if (!token) return null;
  const key = crypto.createHash('sha256').update(token).digest('hex');
  const s = state.sessions[key];
  if (!s) return null;
  return findUserById(s.userId);
}

export function deleteSession(token) {
  if (!token) return;
  const key = crypto.createHash('sha256').update(token).digest('hex');
  if (state.sessions[key]) { delete state.sessions[key]; save(); }
}

export function createBot({ userId, name, entry, env }) {
  const bot = {
    id: newId(),
    userId,
    name,
    entry,
    env: env || {},
    createdAt: Date.now(),
    lastStartedAt: null,
  };
  state.bots.push(bot);
  save();
  return bot;
}

export function findBot(id) {
  return state.bots.find((b) => b.id === id) || null;
}

export function listBotsByUser(userId) {
  return state.bots.filter((b) => b.userId === userId).sort((a, b) => b.createdAt - a.createdAt);
}

export function updateBot(id, patch) {
  const bot = findBot(id);
  if (!bot) return null;
  Object.assign(bot, patch);
  save();
  return bot;
}

export function deleteBot(id) {
  const i = state.bots.findIndex((b) => b.id === id);
  if (i === -1) return false;
  state.bots.splice(i, 1);
  save();
  return true;
}

export function countBots(userId) {
  return state.bots.filter((b) => b.userId === userId).length;
}
