// محلل multipart/form-data بسيط بدون مكتبات خارجية.
// بيشتغل على البيانات كاملة في الذاكرة، وبيحدد الحجم من السيرفر قبل ما يوصل هنا.

export function parseMultipart(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(String(contentType || ''));
  if (!m) throw new Error('صيغة الرفع غير مدعومة');
  const boundary = Buffer.from('--' + (m[1] || m[2]).trim());
  const fields = {};
  const files = [];

  let idx = body.indexOf(boundary);
  if (idx === -1) throw new Error('الطلب لا يحتوي على حدود الملف');

  while (true) {
    idx += boundary.length;
    const dash = body.slice(idx, idx + 2).toString('latin1');
    if (dash === '--') break;
    if (dash === '\r\n') idx += 2;
    const next = body.indexOf(boundary, idx);
    if (next === -1) break;
    let part = body.slice(idx, next);
    if (part.slice(-2).toString('latin1') === '\r\n') part = part.slice(0, -2);
    const sep = part.indexOf('\r\n\r\n');
    if (sep === -1) { idx = next; continue; }
    const head = part.slice(0, sep).toString('utf8');
    const data = part.slice(sep + 4);
    const nameM = /name="([^"]*)"/i.exec(head);
    const fileM = /filename="([^"]*)"/i.exec(head);
    const typeM = /Content-Type:\s*([^\r\n]+)/i.exec(head);
    if (nameM) {
      if (fileM && fileM[1]) {
        if (data.length) {
          files.push({
            field: nameM[1],
            filename: fileM[1],
            contentType: typeM ? typeM[1].trim() : 'application/octet-stream',
            data,
          });
        }
      } else {
        fields[nameM[1]] = data.toString('utf8');
      }
    }
    idx = next;
  }
  return { fields, files };
}
