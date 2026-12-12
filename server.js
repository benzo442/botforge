import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { PORT, HOST, PUBLIC_DIR, BOTS_DIR, EXAMPLES_DIR, LIMITS, COOKIE_SECURE, SESSION_DAYS } from './lib/config.js';
import * as db from './lib/db.js';
import { hashPassword, verifyPassword, tooManyAttempts, noteFailedAttempt, clearAttempts } from './lib/auth.js';
import { parseMultipart } from './lib/multipart.js';
import { extractZip } from './lib/unzip.js';
import * as sup from './lib/supervisor.js';
import * as pages from './lib/pages.js';

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const ENTRY_CANDIDATES = [
  'index.js', 'main.js', 'bot.js', 'app.js', 'server.js',
  'index.mjs', 'main.mjs', 'index.cjs',
  'main.py', 'bot.py', 'index.py', 'app.py',
];

db.init();

// ---------- أدوات مساعدة ----------

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(buf);
}

function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}

function redirect(res, location) {
  res.writeHead(303, { Location: location, 'Content-Length': 0 });
  res.end();
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionToken(req) {
  return parseCookies(req).sid || '';
}

function setSessionCookie(res, token) {
  const attrs = [`sid=${token}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${SESSION_DAYS * 86400}`];
  if (COOKIE_SECURE) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('حجم البيانات أكبر من المسموح'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function originOk(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function flash(url, kind, message) {
  const u = new URL(url, 'http://x');
  u.searchParams.set(kind === 'ok' ? 'm' : 'e', message);
  return u.pathname + '?' + u.searchParams.toString();
}

function parseEnv(text) {
  const env = {};
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) throw new Error(`سطر غير صالح في المتغيرات: "${line}". الشكل لازم يكون KEY=VALUE`);
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`اسم متغير غير صالح: "${key}"`);
    env[key] = value;
  }
  return env;
}

function findEntry(dir, requested) {
  if (requested && requested.trim()) {
    const rel = String(requested).trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (rel.includes('..')) throw new Error('مسار ملف التشغيل غير صالح');
    const full = path.join(dir, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error(`ملف التشغيل مش موجود: ${rel}`);
    return rel;
  }
  for (const name of ENTRY_CANDIDATES) {
    if (fs.existsSync(path.join(dir, name))) return name;
  }
  let subdirs = [];
  try {
    subdirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch { /* ignore */ }
  for (const sub of subdirs) {
    for (const name of ENTRY_CANDIDATES) {
      const rel = `${sub}/${name}`;
      if (fs.existsSync(path.join(dir, rel))) return rel;
    }
  }
  throw new Error('مش لاقي ملف تشغيل تلقائيا. اكتب اسم الملف بنفسك، زي index.js أو main.py');
}

function clearBotFiles(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (name === 'bot.log' || name === 'bot.log.1') continue;
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

function ownBot(user, id) {
  const bot = db.findBot(id);
  if (!bot || !user || bot.userId !== user.id) return null;
  return bot;
}

// ---------- المعالجات ----------

async function handleSignup(req, res) {
  const body = await readBody(req, 20000);
  const form = new URLSearchParams(body.toString('utf8'));
  const email = String(form.get('email') || '').trim().toLowerCase();
  const password = String(form.get('password') || '');
  const password2 = String(form.get('password2') || '');

  const fail = (msg) => send(res, 400, pages.signupPage(msg));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('الإيميل مش صحيح');
  if (password.length < 8) return fail('الباسورد لازم يكون 8 حروف على الأقل');
  if (password !== password2) return fail('الباسوردين مش زي بعض');
  if (db.findUserByEmail(email)) return fail('الإيميل ده مسجل بالفعل. جرب تدخل.');

  const user = db.createUser({ email, passwordHash: hashPassword(password) });
  setSessionCookie(res, db.createSession(user.id));
  return redirect(res, '/dashboard');
}

async function handleLogin(req, res) {
  const ip = req.socket.remoteAddress || 'unknown';
  if (tooManyAttempts(ip)) return send(res, 429, pages.loginPage('محاولات كتير. استنى 10 دقايق وجرب تاني.'));
  const body = await readBody(req, 20000);
  const form = new URLSearchParams(body.toString('utf8'));
  const email = String(form.get('email') || '').trim().toLowerCase();
  const password = String(form.get('password') || '');
  const user = db.findUserByEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    noteFailedAttempt(ip);
    return send(res, 401, pages.loginPage('الإيميل أو الباسورد غلط'));
  }
  clearAttempts(ip);
  setSessionCookie(res, db.createSession(user.id));
  return redirect(res, '/dashboard');
}

async function handleCreateBot(req, res, user) {
  if (db.countBots(user.id) >= LIMITS.maxBotsPerUser) {
    return send(res, 400, pages.dashboard(user, db.listBotsByUser(user.id), {}, LIMITS, `وصلت للحد: ${LIMITS.maxBotsPerUser} بوتات. امسح بوت قديم الأول.`));
  }
  const body = await readBody(req, LIMITS.maxUploadBytes + 2 * 1024 * 1024);
  const { fields, files } = parseMultipart(body, req.headers['content-type']);
  const name = String(fields.name || '').trim().slice(0, 40);
  if (!name) return send(res, 400, pages.dashboard(user, db.listBotsByUser(user.id), {}, LIMITS, 'اكتب اسم للبوت'));
  const zip = files.find((f) => f.field === 'zip');
  const demo = fields.demo === '1';

  if (!zip && !demo) {
    return send(res, 400, pages.dashboard(user, db.listBotsByUser(user.id), {}, LIMITS, 'ارفع ملف ZIP فيه البوت، أو علّم على البوت التجريبي'));
  }

  const id = db.newId();
  const dir = path.join(BOTS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });

  try {
    if (zip) {
      if (zip.data.length > LIMITS.maxUploadBytes) throw new Error('الملف أكبر من المسموح');
      if (zip.data.slice(0, 2).toString('latin1') !== 'PK') throw new Error('الملف مش ZIP. اضغط ملفات البوت في ملف zip وارفعها.');
      const result = extractZip(zip.data, dir, { maxBytes: LIMITS.maxExtractBytes, maxFiles: LIMITS.maxFilesInZip });
      if (!result.files) throw new Error('الأرشيف فاضي');
    } else {
      fs.cpSync(path.join(EXAMPLES_DIR, 'ping-bot'), dir, { recursive: true });
    }

    const entry = findEntry(dir, fields.entry);
    const env = parseEnv(fields.env);
    const bot = db.createBot({ userId: user.id, name, entry, env });
    // نقل المجلد لاسم البوت الحقيقي
    fs.renameSync(dir, path.join(BOTS_DIR, bot.id));
    return redirect(res, `/bots/${bot.id}`);
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    return send(res, 400, pages.dashboard(user, db.listBotsByUser(user.id), {}, LIMITS, err.message));
  }
}

async function handleReplaceFiles(req, res, user, bot) {
  const body = await readBody(req, LIMITS.maxUploadBytes + 2 * 1024 * 1024);
  const { files } = parseMultipart(body, req.headers['content-type']);
  const zip = files.find((f) => f.field === 'zip');
  const dir = path.join(BOTS_DIR, bot.id);
  if (!zip) return redirect(res, flash(`/bots/${bot.id}`, 'err', 'اختار ملف ZIP الأول'));
  try {
    if (zip.data.length > LIMITS.maxUploadBytes) throw new Error('الملف أكبر من المسموح');
    if (zip.data.slice(0, 2).toString('latin1') !== 'PK') throw new Error('الملف مش ZIP');
    sup.stop(bot.id);
    clearBotFiles(dir);
    const result = extractZip(zip.data, dir, { maxBytes: LIMITS.maxExtractBytes, maxFiles: LIMITS.maxFilesInZip });
    const entry = findEntry(dir, bot.entry);
    db.updateBot(bot.id, { entry });
    sup.appendLog(bot.id, 'system', `تم استبدال الملفات (${result.files} ملف)`);
    return redirect(res, flash(`/bots/${bot.id}`, 'ok', `تم رفع ${result.files} ملف. شغّل البوت من جديد.`));
  } catch (err) {
    return redirect(res, flash(`/bots/${bot.id}`, 'err', err.message));
  }
}

async function handleSettings(req, res, user, bot) {
  const body = await readBody(req, 20000);
  const form = new URLSearchParams(body.toString('utf8'));
  const name = String(form.get('name') || '').trim().slice(0, 40);
  const entry = String(form.get('entry') || '').trim();
  if (!name) return redirect(res, flash(`/bots/${bot.id}`, 'err', 'اسم البوت مطلوب'));
  const dir = path.join(BOTS_DIR, bot.id);
  let resolved;
  try {
    resolved = findEntry(dir, entry);
  } catch (err) {
    return redirect(res, flash(`/bots/${bot.id}`, 'err', err.message));
  }
  try {
    const env = parseEnv(form.get('env'));
    db.updateBot(bot.id, { name, entry: resolved, env });
    return redirect(res, flash(`/bots/${bot.id}`, 'ok', 'اتحفظ. اعمل إعادة تشغيل عشان التغييرات تشتغل.'));
  } catch (err) {
    return redirect(res, flash(`/bots/${bot.id}`, 'err', err.message));
  }
}

function serveStatic(req, res, pathname) {
  const rel = pathname.replace(/^\/public\//, '');
  const full = path.join(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'not found');
  fs.readFile(full, (err, data) => {
    if (err) return send(res, 404, 'not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

function streamLogs(req, res, user, bot) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': متصل\n\n');
  const unsubscribe = sup.subscribe(bot.id, (entry) => {
    res.write(`data: ${JSON.stringify(entry)}\n\n`);
  });
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}

// ---------- التوجيه ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);
  const method = req.method || 'GET';
  const user = db.getSessionUser(sessionToken(req));

  try {
    if (pathname.startsWith('/public/')) return serveStatic(req, res, pathname);
    if (pathname === '/healthz') return sendJson(res, 200, { ok: true, uptime: process.uptime() });

    if (method === 'POST' && !originOk(req)) {
      return send(res, 403, pages.errorPage(403, 'الطلب مرفوض: المصدر مش مطابق.', user));
    }

    if (pathname === '/' && method === 'GET') {
      return send(res, 200, pages.landing(user));
    }

    if (pathname === '/signup') {
      if (method === 'GET') return send(res, 200, user ? pages.landing(user) : pages.signupPage());
      return await handleSignup(req, res);
    }

    if (pathname === '/login') {
      if (method === 'GET') return send(res, 200, pages.loginPage());
      return await handleLogin(req, res);
    }

    if (pathname === '/logout' && method === 'POST') {
      db.deleteSession(sessionToken(req));
      clearSessionCookie(res);
      return redirect(res, '/');
    }

    if (pathname === '/dashboard') {
      if (!user) return redirect(res, '/login');
      const bots = db.listBotsByUser(user.id);
      const states = {};
      for (const bot of bots) states[bot.id] = sup.getState(bot.id);
      return send(res, 200, pages.dashboard(user, bots, states, LIMITS, url.searchParams.get('e') || '', url.searchParams.get('m') || ''));
    }

    if (pathname === '/bots' && method === 'POST') {
      if (!user) return redirect(res, '/login');
      return await handleCreateBot(req, res, user);
    }

    const apiMatch = /^\/api\/bots\/([^/]+)\/(state|logs|logs\/stream)$/.exec(pathname);
    if (apiMatch) {
      if (!user) return sendJson(res, 401, { error: 'unauthorized' });
      const bot = ownBot(user, apiMatch[1]);
      if (!bot) return sendJson(res, 404, { error: 'not found' });
      const action = apiMatch[2];
      if (action === 'state') return sendJson(res, 200, sup.getState(bot.id));
      if (action === 'logs') return sendJson(res, 200, { lines: sup.recent(bot.id) });
      return streamLogs(req, res, user, bot);
    }

    const botMatch = /^\/bots\/([^/]+)(?:\/(start|stop|restart|delete|settings|files))?$/.exec(pathname);
    if (botMatch) {
      if (!user) return redirect(res, '/login');
      const bot = ownBot(user, botMatch[1]);
      if (!bot) return send(res, 404, pages.errorPage(404, 'البوت مش موجود أو مش بتاعك.', user));
      const action = botMatch[2];

      if (!action && method === 'GET') {
        const state = sup.getState(bot.id);
        const tail = sup.readLogTail(bot.id, 200);
        return send(res, 200, pages.botPage(user, bot, state, tail, LIMITS, url.searchParams.get('e') || '', url.searchParams.get('m') || ''));
      }

      if (method === 'POST') {
        if (action === 'start') {
          const r = sup.start(bot);
          if (r.ok) db.updateBot(bot.id, { lastStartedAt: Date.now() });
          return redirect(res, r.ok ? `/bots/${bot.id}` : flash(`/bots/${bot.id}`, 'err', r.error));
        }
        if (action === 'stop') {
          sup.stop(bot.id);
          return redirect(res, `/bots/${bot.id}`);
        }
        if (action === 'restart') {
          sup.restart(bot);
          return redirect(res, `/bots/${bot.id}`);
        }
        if (action === 'delete') {
          sup.stop(bot.id);
          sup.forget(bot.id);
          fs.rmSync(path.join(BOTS_DIR, bot.id), { recursive: true, force: true });
          db.deleteBot(bot.id);
          return redirect(res, flash('/dashboard', 'ok', `تم حذف "${bot.name}"`));
        }
        if (action === 'settings') return await handleSettings(req, res, user, bot);
        if (action === 'files') return await handleReplaceFiles(req, res, user, bot);
      }
      return send(res, 405, pages.errorPage(405, 'الطلب ده مش مدعوم.', user));
    }

    return send(res, 404, pages.errorPage(404, 'الصفحة مش موجودة.', user));
  } catch (err) {
    console.error('خطأ في الطلب:', err);
    if (!res.headersSent) {
      send(res, 500, pages.errorPage(500, err.message || 'خطأ غير متوقع', user));
    } else {
      try { res.end(); } catch { /* ignore */ }
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`BotForge شغّال على http://localhost:${PORT}`);
  console.log(`البيانات محفوظة في: ${path.dirname(BOTS_DIR)}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nاستلمت ${signal}، بوقف كل البوتات...`);
  sup.stopAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 4000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
