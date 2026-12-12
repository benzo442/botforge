// اختبار سريع شامل: بيشغّل السيرفر على بورت مؤقت، وبيجرب التسجيل وإضافة بوت وتشغيله وقراءة اللوجات وإيقافه.
// التشغيل: npm run smoke
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3987;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'botforge-smoke-'));
let cookie = '';
let passed = 0;
let failed = 0;

function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name} ${detail}`); }
}

function multipart(fields, files = []) {
  const boundary = '----smoke' + Date.now();
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  for (const f of files) {
    parts.push(Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.filename}"\r\nContent-Type: ${f.type || 'application/octet-stream'}\r\n\r\n`),
      f.data,
      Buffer.from('\r\n'),
    ]));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function req(pathname, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  if (opts.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    opts.body = new URLSearchParams(opts.form).toString();
  }
  if (opts.mp) {
    headers['content-type'] = opts.mp.contentType;
    opts.body = opts.mp.body;
  }
  const res = await fetch(BASE + pathname, { method: opts.method || 'GET', headers, body: opts.body, redirect: 'manual' });
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of setCookie) {
    if (c.startsWith('sid=') && !c.startsWith('sid=;')) cookie = c.split(';')[0];
  }
  const text = await res.text();
  return { status: res.status, location: res.headers.get('location'), text };
}

async function waitFor(fn, timeoutMs = 8000, step = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, step));
  }
  return false;
}

const server = spawn(process.execPath, ['server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(PORT), DATA_DIR, HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => process.stdout.write('  [server] ' + d.toString()));
server.stderr.on('data', (d) => process.stdout.write('  [server:err] ' + d.toString()));

let botId = null;
try {
  const up = await waitFor(async () => {
    try { const r = await fetch(BASE + '/healthz'); return r.ok; } catch { return false; }
  }, 10000);
  check('السيرفر اشتغل ورد على /healthz', up);
  if (!up) throw new Error('السيرفر مش شغال');

  let r = await req('/');
  check('الصفحة الرئيسية بترجع 200', r.status === 200 && r.text.includes('BotForge'));

  r = await req('/dashboard');
  check('لوحة التحكم بتحول لتسجيل الدخول لو مش داخل', r.status === 303 && r.location === '/login');

  r = await req('/signup', { method: 'POST', form: { email: 'smoke@test.local', password: 'hunter2hunter2', password2: 'hunter2hunter2' } });
  check('التسجيل بيعمل حساب ويدخل', r.status === 303 && r.location === '/dashboard' && cookie.startsWith('sid='));

  r = await req('/signup', { method: 'POST', form: { email: 'smoke@test.local', password: 'hunter2hunter2', password2: 'hunter2hunter2' } });
  check('نفس الإيميل مايتسجلش تاني', r.status === 400);

  r = await req('/login', { method: 'POST', form: { email: 'smoke@test.local', password: 'wrongpass' } });
  check('باسورد غلط بيترفض', r.status === 401);

  r = await req('/dashboard');
  check('لوحة التحكم بتفتح بعد الدخول', r.status === 200 && r.text.includes('بوت جديد'));

  r = await req('/bots', { method: 'POST', mp: multipart({ name: 'بوت الاختبار', demo: '1', env: 'BOT_TOKEN=123:ABC\nMODE=test' }) });
  check('إضافة بوت تجريبي بترجع صفحة البوت', r.status === 303 && /^\/bots\/[a-f0-9]{16}$/.test(r.location || ''), String(r.status) + ' ' + r.location);
  botId = (r.location || '').split('/')[2];

  r = await req(`/bots/${botId}`);
  check('صفحة البوت فيها اللوجات وزرار التشغيل', r.status === 200 && r.text.includes('اللوجات') && r.text.includes('تشغيل'));

  r = await req(`/bots/${botId}/start`, { method: 'POST' });
  check('تشغيل البوت بيرجع 303', r.status === 303);

  const started = await waitFor(async () => {
    const s = JSON.parse((await req(`/api/bots/${botId}/state`)).text);
    return s.status === 'running' && s.pid;
  }, 8000);
  check('حالة البوت بقت شغّال وليه PID', started);

  const gotLogs = await waitFor(async () => {
    const d = JSON.parse((await req(`/api/bots/${botId}/logs`)).text);
    return d.lines.some((l) => l.line.includes('البوت التجريبي بدأ'));
  }, 8000);
  check('لوجات البوت وصلت من العملية نفسها', gotLogs);

  const envOk = await waitFor(async () => {
    const d = JSON.parse((await req(`/api/bots/${botId}/logs`)).text);
    return d.lines.some((l) => l.line.includes('BOT_TOKEN: 123:AB'));
  }, 4000);
  check('متغيرات البيئة وصلت للبوت', envOk);

  r = await req(`/bots/${botId}/stop`, { method: 'POST' });
  const stopped = await waitFor(async () => {
    const s = JSON.parse((await req(`/api/bots/${botId}/state`)).text);
    return s.status === 'stopped';
  }, 10000);
  check('إيقاف البوت بينجح', r.status === 303 && stopped);

  // بوت بيرمي خطأ فورا: لازم يعيد المحاولة تلقائيا
  r = await req('/bots', { method: 'POST', mp: multipart({ name: 'بوت بيفشل', entry: 'crash.js' }, [
    { field: 'zip', filename: 'crash.zip', type: 'application/zip', data: buildZip('crash.js', 'console.log("هقفل حالا"); process.exit(1);') },
  ]) });
  check('رفع ZIP بيشتغل', r.status === 303, String(r.status));
  const crashId = (r.location || '').split('/')[2];
  await req(`/bots/${crashId}/start`, { method: 'POST' });
  const retried = await waitFor(async () => {
    const d = JSON.parse((await req(`/api/bots/${crashId}/logs`)).text);
    return d.lines.filter((l) => l.line.includes('إعادة تشغيل تلقائية')).length >= 1;
  }, 12000);
  check('إعادة التشغيل التلقائية بعد العطل شغالة', retried);
  await req(`/bots/${crashId}/stop`, { method: 'POST' });

  r = await req('/bots', { method: 'POST', mp: multipart({ name: 'ملف مش زيp' }, [
    { field: 'zip', filename: 'bad.zip', type: 'application/zip', data: Buffer.from('not a zip at all') },
  ]) });
  check('ملف مش ZIP بيترفض برسالة واضحة', r.status === 400 && r.text.includes('مش ZIP'));

  r = await req(`/bots/${botId}/delete`, { method: 'POST' });
  check('حذف البوت بيرجع للوحة التحكم', r.status === 303 && r.location.startsWith('/dashboard'));
  r = await req(`/bots/${botId}`);
  check('البوت المحذوف مايفتحش', r.status === 404);

  r = await req('/logout', { method: 'POST' });
  check('الخروج شغال', r.status === 303);
} catch (err) {
  failed++;
  console.log('  FAIL  الاختبار اتوقف: ' + err.message);
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 600));
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  console.log(`\nالنتيجة: ${passed} نجح، ${failed} فشل`);
  process.exit(failed ? 1 : 0);
}

// بناء ZIP بسيط (stored، من غير ضغط) عشان الاختبار ما يعتمدش على أدوات خارجية
function buildZip(name, content) {
  const data = Buffer.from(content, 'utf8');
  const crc = crc32(data);
  const nameBuf = Buffer.from(name, 'utf8');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameBuf.length + data.length;
  const cdSize = central.length + nameBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, nameBuf, data, central, nameBuf, eocd]);
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return ~c >>> 0;
}
