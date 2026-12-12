// فك ZIP بصيغة JS خالصة (zlib الموجود في Node).
// السبب: المنصة لازم تشتغل على ويندوز ولينكس من غير أدوات زيادة.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

function safeRelative(name) {
  const clean = String(name).replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = [];
  for (const part of clean.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') throw new Error('مسار غير آمن داخل الأرشيف');
    parts.push(part);
  }
  if (!parts.length) return null;
  return parts.join('/');
}

export function extractZip(buffer, destDir, opts = {}) {
  const maxBytes = opts.maxBytes ?? 120 * 1024 * 1024;
  const maxFiles = opts.maxFiles ?? 2000;

  let eocd = -1;
  const stop = Math.max(0, buffer.length - 66000);
  for (let i = buffer.length - 22; i >= stop; i--) {
    if (buffer.readUInt32LE(i) === EOCD) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('الملف ليس ZIP صالح');

  const count = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('ملفات ZIP64 غير مدعومة في هذه النسخة');
  if (cdOffset + cdSize > buffer.length) throw new Error('ملف ZIP تالف');

  const entries = [];
  let p = cdOffset;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== CEN) throw new Error('ملف ZIP تالف (دليل مركزي)');
    const flags = buffer.readUInt16LE(p + 8);
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const uncompSize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const localOff = buffer.readUInt32LE(p + 42);
    const rawName = buffer.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (rawName.endsWith('/')) continue;
    if (flags & 0x1) throw new Error('الأرشيف مشفر بكلمة سر، وده غير مدعوم');
    if (compSize === 0xffffffff || uncompSize === 0xffffffff) throw new Error('ملفات ZIP64 غير مدعومة في هذه النسخة');
    const rel = safeRelative(rawName);
    if (!rel) continue;
    total += uncompSize;
    if (total > maxBytes) throw new Error('حجم الملفات بعد فك الضغط أكبر من المسموح');
    if (entries.length >= maxFiles) throw new Error('عدد الملفات داخل الأرشيف كبير جدا');
    entries.push({ rel, method, compSize, localOff });
  }

  const written = [];
  const root = path.resolve(destDir);
  for (const e of entries) {
    if (e.localOff + 30 > buffer.length || buffer.readUInt32LE(e.localOff) !== LOC) throw new Error('ملف ZIP تالف (رأس محلي)');
    const nLen = buffer.readUInt16LE(e.localOff + 26);
    const eLen = buffer.readUInt16LE(e.localOff + 28);
    const start = e.localOff + 30 + nLen + eLen;
    const comp = buffer.slice(start, start + e.compSize);
    let data;
    if (e.method === 0) data = comp;
    else if (e.method === 8) data = zlib.inflateRawSync(comp);
    else throw new Error(`طريقة ضغط غير مدعومة (${e.method})`);
    const target = path.join(root, e.rel);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('مسار غير آمن داخل الأرشيف');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    written.push(e.rel);
  }

  return { files: written.length, bytes: total, paths: stripSingleTopFolder(root, written) };
}

// لو كل الملفات جوه فولدر واحد (زي ما بيحصل لما تضغط فولدر من ويندوز)، نطلعهم لفوق.
function stripSingleTopFolder(root, written) {
  if (!written.length) return written;
  const tops = new Set(written.map((f) => f.split('/')[0]));
  if (tops.size !== 1) return written;
  const top = [...tops][0];
  if (written.includes(top)) return written;
  const topDir = path.join(root, top);
  let entries;
  try { entries = fs.readdirSync(topDir); } catch { return written; }
  for (const name of entries) {
    fs.renameSync(path.join(topDir, name), path.join(root, name));
  }
  try { fs.rmdirSync(topDir); } catch { /* مش مشكلة */ }
  return written.map((f) => f.slice(top.length + 1));
}
