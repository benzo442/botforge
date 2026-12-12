// إدارة عمليات البوتات: تشغيل، إيقاف، إعادة تشغيل تلقائية عند الأعطال، وحفظ اللوجات.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BOTS_DIR, LIMITS } from './config.js';

const procs = new Map();   // botId -> سجل التشغيل
const buffers = new Map(); // botId -> { entries, seq, subs }
const logSize = new Map();

function buf(botId) {
  let b = buffers.get(botId);
  if (!b) {
    b = { entries: [], seq: 0, subs: new Set() };
    buffers.set(botId, b);
  }
  return b;
}

export function subscribe(botId, fn) {
  const b = buf(botId);
  b.subs.add(fn);
  return () => b.subs.delete(fn);
}

export function recent(botId) {
  return buf(botId).entries.slice();
}

export function appendLog(botId, stream, text) {
  const b = buf(botId);
  for (const line of String(text).split(/\r?\n/)) {
    if (!line) continue;
    const entry = { seq: ++b.seq, t: Date.now(), stream, line: line.slice(0, 4000) };
    b.entries.push(entry);
    if (b.entries.length > LIMITS.maxLogLines) b.entries.shift();
    for (const fn of b.subs) {
      try { fn(entry); } catch { /* المشترك اتقفل */ }
    }
    writeLogFile(botId, entry);
  }
}

function writeLogFile(botId, entry) {
  try {
    const dir = path.join(BOTS_DIR, botId);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'bot.log');
    let size = logSize.get(botId);
    if (size === undefined) {
      try { size = fs.statSync(file).size; } catch { size = 0; }
    }
    if (size > LIMITS.maxLogFileBytes) {
      try { fs.renameSync(file, file + '.1'); } catch { /* مش مشكلة */ }
      size = 0;
    }
    const tag = entry.stream === 'stderr' ? 'ERR' : entry.stream === 'stdout' ? 'OUT' : 'SYS';
    const line = `[${new Date(entry.t).toISOString()}] ${tag} ${entry.line}\n`;
    fs.appendFileSync(file, line);
    logSize.set(botId, size + Buffer.byteLength(line));
  } catch { /* اللوج على القرص مش أساسي */ }
}

export function readLogTail(botId, maxLines = 200) {
  const file = path.join(BOTS_DIR, botId, 'bot.log');
  let text = '';
  try {
    const st = fs.statSync(file);
    const start = Math.max(0, st.size - 200000);
    const len = st.size - start;
    const fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(len);
    fs.readSync(fd, b, 0, len, start);
    fs.closeSync(fd);
    text = b.toString('utf8');
  } catch { return []; }
  return text.split('\n').filter(Boolean).slice(-maxLines);
}

function commandFor(entry) {
  const ext = path.extname(String(entry)).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return { cmd: process.execPath, args: [`--max-old-space-size=${LIMITS.maxBotMemoryMb}`, entry] };
  }
  if (ext === '.py') {
    const python = process.env.PYTHON_CMD || (process.platform === 'win32' ? 'python' : 'python3');
    return { cmd: python, args: [entry] };
  }
  return null;
}

function childEnv(bot) {
  const keep = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'SYSTEMROOT',
    'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATHEXT', 'ComSpec', 'COMSPEC'];
  const base = {};
  for (const k of keep) if (process.env[k]) base[k] = process.env[k];
  return {
    ...base,
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
    NODE_ENV: 'production',
    BOT_ID: bot.id,
    BOT_NAME: bot.name,
    ...(bot.env || {}),
  };
}

function launch(bot, rec) {
  const cmd = commandFor(bot.entry);
  if (!cmd) {
    appendLog(bot.id, 'system', `صيغة غير مدعومة: ${bot.entry}`);
    rec.status = 'crashed';
    rec.desired = 'stopped';
    return;
  }
  const dir = path.join(BOTS_DIR, bot.id);
  rec.status = 'running';
  rec.startedAt = Date.now();
  rec.exitCode = null;
  rec.pendingRestart = false;
  appendLog(bot.id, 'system', `تشغيل: ${cmd.cmd} ${cmd.args.join(' ')}`);

  let child;
  try {
    child = spawn(cmd.cmd, cmd.args, {
      cwd: dir,
      env: childEnv(bot),
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (err) {
    appendLog(bot.id, 'system', `فشل التشغيل: ${err.message}`);
    rec.status = 'crashed';
    rec.desired = 'stopped';
    return;
  }

  rec.child = child;
  rec.pid = child.pid || null;
  child.stdout.on('data', (d) => appendLog(bot.id, 'stdout', d.toString()));
  child.stderr.on('data', (d) => appendLog(bot.id, 'stderr', d.toString()));
  child.on('error', (err) => appendLog(bot.id, 'system', `خطأ في العملية: ${err.message}`));
  child.on('exit', (code, signal) => onExit(bot, rec, code, signal));
}

function onExit(bot, rec, code, signal) {
  if (rec.killTimer) { clearTimeout(rec.killTimer); rec.killTimer = null; }
  rec.child = null;
  rec.pid = null;
  rec.exitCode = code;
  const ranFor = rec.startedAt ? Date.now() - rec.startedAt : 0;
  appendLog(bot.id, 'system', `العملية قفلت (كود ${code ?? 'لا يوجد'}${signal ? '، إشارة ' + signal : ''})`);

  if (rec.pendingRestart) {
    rec.pendingRestart = false;
    rec.restarts = 0;
    appendLog(bot.id, 'system', 'إعادة تشغيل يدوية');
    launch(bot, rec);
    return;
  }

  if (rec.desired !== 'running') {
    rec.status = 'stopped';
    return;
  }

  // لو البوت اشتغل فترة كويسة، نبدأ عدّاد المحاولات من الأول
  if (ranFor > 60000) rec.restarts = 0;
  rec.restarts = (rec.restarts || 0) + 1;

  if (rec.restarts > LIMITS.maxRestarts) {
    rec.status = 'crashed';
    rec.desired = 'stopped';
    appendLog(bot.id, 'system', `البوت قفل ${rec.restarts - 1} مرات ورا بعض، وقفت المحاولات. صلّح الملفات وبعدين شغّله تاني.`);
    return;
  }

  const delay = Math.min(30000, 1000 * 2 ** (rec.restarts - 1));
  rec.status = 'restarting';
  appendLog(bot.id, 'system', `إعادة تشغيل تلقائية بعد ${Math.round(delay / 1000)} ثانية (محاولة ${rec.restarts} من ${LIMITS.maxRestarts})`);
  rec.timer = setTimeout(() => {
    rec.timer = null;
    if (rec.desired === 'running') launch(bot, rec);
  }, delay);
}

export function start(bot) {
  const existing = procs.get(bot.id);
  if (existing && existing.child) return { ok: false, error: 'البوت شغّال بالفعل' };
  const entryPath = path.join(BOTS_DIR, bot.id, bot.entry);
  if (!fs.existsSync(entryPath)) return { ok: false, error: `ملف التشغيل غير موجود: ${bot.entry}` };
  if (!commandFor(bot.entry)) return { ok: false, error: 'صيغة ملف التشغيل غير مدعومة. المسموح: .js أو .mjs أو .cjs أو .py' };

  const rec = existing || { restarts: 0 };
  rec.desired = 'running';
  rec.status = 'starting';
  procs.set(bot.id, rec);
  launch(bot, rec);
  return { ok: true };
}

export function stop(botId, { desired = 'stopped' } = {}) {
  const rec = procs.get(botId);
  if (!rec) return { ok: true };
  rec.desired = desired;
  if (rec.timer) { clearTimeout(rec.timer); rec.timer = null; }
  const child = rec.child;
  if (!child) { rec.status = 'stopped'; return { ok: true }; }
  appendLog(botId, 'system', 'جاري الإيقاف...');
  kill(child, 'SIGTERM');
  rec.killTimer = setTimeout(() => {
    appendLog(botId, 'system', 'البوت ما استجابش، إيقاف قسري');
    kill(child, 'SIGKILL');
  }, 6000);
  return { ok: true };
}

function kill(child, signal) {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch {
    try { child.kill(signal); } catch { /* قفل خلاص */ }
  }
}

export function restart(bot) {
  const rec = procs.get(bot.id);
  if (!rec || !rec.child) return start(bot);
  rec.pendingRestart = true;
  return stop(bot.id, { desired: 'running' });
}

export function stopAll() {
  for (const [botId, rec] of procs) {
    rec.desired = 'stopped';
    if (rec.timer) clearTimeout(rec.timer);
    if (rec.child) kill(rec.child, 'SIGKILL');
    rec.child = null;
    rec.status = 'stopped';
  }
}

export function getState(botId) {
  const rec = procs.get(botId);
  if (!rec) return { status: 'stopped', pid: null, restarts: 0, startedAt: null, exitCode: null };
  return {
    status: rec.status || 'stopped',
    pid: rec.pid || null,
    restarts: rec.restarts || 0,
    startedAt: rec.startedAt || null,
    exitCode: rec.exitCode ?? null,
  };
}

export function forget(botId) {
  const rec = procs.get(botId);
  if (rec && rec.child) kill(rec.child, 'SIGKILL');
  if (rec && rec.timer) clearTimeout(rec.timer);
  procs.delete(botId);
  buffers.delete(botId);
  logSize.delete(botId);
}
