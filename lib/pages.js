// صفحات HTML بسيطة، من غير أي مكتبات. الاتجاه من اليمين لليسار لأن الواجهة عربية.

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}


// سطر اللوج على القرص شكله: [ISO] OUT نص
export function parseStoredLogLine(raw) {
  const m = /^\[([^\]]+)\] (OUT|ERR|SYS) ([\s\S]*)$/.exec(raw);
  if (!m) return { t: null, stream: 'stdout', line: raw };
  const stream = m[2] === 'ERR' ? 'stderr' : m[2] === 'SYS' ? 'system' : 'stdout';
  const t = Date.parse(m[1]);
  return { t: Number.isNaN(t) ? null : t, stream, line: m[3] };
}

function clockOf(t) {
  if (!t) return '';
  const d = new Date(t);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function logLinesHtml(entries) {
  if (!entries.length) return '<div class="empty">لسه مفيش لوجات. دوس تشغيل وهتلاقي الكلام هنا.</div>';
  return entries.map((e) => `<div class="line ${e.stream === 'stderr' ? 'err' : e.stream === 'system' ? 'sys' : ''}"><span class="ts" dir="ltr">${clockOf(e.t)}</span><span class="msg" dir="auto">${esc(e.line)}</span></div>`).join('');
}

export const STATUS_LABEL = {
  running: 'شغّال',
  starting: 'بيبدأ',
  restarting: 'بيعيد المحاولة',
  stopped: 'واقف',
  crashed: 'قفل بعد أعطال',
};

export function statusPill(status) {
  const label = STATUS_LABEL[status] || status;
  return `<span class="pill s-${esc(status)}">${esc(label)}</span>`;
}

function layout(title, body, user, extraHead = '') {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · BotForge</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230b0f14'/%3E%3Cpath d='M16 6l9 10-9 10-9-10z' fill='%2322d3a6'/%3E%3C/svg%3E">
<link rel="stylesheet" href="/public/style.css">
${extraHead}
</head>
<body>
<header class="top">
  <a class="brand" href="/"><span class="logo">◆</span> BotForge <small>استضافة بوتات</small></a>
  <nav>
    ${user ? `<a href="/dashboard">بوتاتي</a>
    <form method="post" action="/logout" class="inline"><button class="link" type="submit">خروج</button></form>
    <span class="who">${esc(user.email)}</span>` : `<a href="/login">دخول</a><a class="btn small" href="/signup">حساب جديد</a>`}
  </nav>
</header>
<main>
${body}
</main>
<footer>نسخة أولى للتجربة · شغّال محليا على جهازك</footer>
</body>
</html>`;
}

export function landing(user) {
  return layout('الرئيسية', `
  <section class="hero">
    <h1>شغّل بوتك في دقيقة</h1>
    <p class="lead">ارفع ملفات البوت، دوس تشغيل، وشوف اللوجات لحظة بلحظة. كل بوت في مجلد لوحده، ولو قفل بيرجع لوحده.</p>
    <div class="row">
      ${user
        ? `<a class="btn" href="/dashboard">افتح لوحتي</a>`
        : `<a class="btn" href="/signup">اعمل حساب</a><a class="btn ghost" href="/login">عندي حساب</a>`}
    </div>
  </section>
  <section class="cards">
    <div class="card"><h3>تشغيل وإيقاف</h3><p>زرار واحد يشغّل البوت، وزرار يوقفه. لو البوت وقع، بيرجع لوحده بتأخير متزايد.</p></div>
    <div class="card"><h3>لوجات مباشرة</h3><p>أي حاجة البوت بيطبعها بتوصلك في نفس اللحظة، من غير ما تعمل تحديث للصفحة.</p></div>
    <div class="card"><h3>مجلد لكل بوت</h3><p>كل بوت عنده مجلد وملفات ومتغيرات بيئة خاصة بيه، عشان مايتلخبطوش مع بعض.</p></div>
  </section>
  <section class="notice">
    <strong>قبل ما تستخدمها:</strong> دي نسخة أولى للتجربة على جهازك. ما فيهاش عزل بين المستخدمين، فشغّل عليها بوتاتك إنت بس، ومتحطهاش على النت للناس قبل ما ياخد وقته في العزل والحدود والدفع.
  </section>`, user);
}

export function signupPage(error = '') {
  return layout('حساب جديد', `
  <section class="auth">
    <h1>اعمل حساب</h1>
    <p class="muted">بس إيميل وباسورد، ومفيش تفعيل بإيميل في النسخة دي.</p>
    ${error ? `<div class="error">${esc(error)}</div>` : ''}
    <form method="post" action="/signup" class="stack">
      <label>الإيميل<input type="email" name="email" required autocomplete="email" placeholder="you@example.com"></label>
      <label>الباسورد<input type="password" name="password" required minlength="8" autocomplete="new-password" placeholder="8 حروف على الأقل"></label>
      <label>الباسورد تاني<input type="password" name="password2" required minlength="8" autocomplete="new-password"></label>
      <button class="btn" type="submit">اعمل الحساب</button>
    </form>
    <p class="muted">عندك حساب؟ <a href="/login">ادخل من هنا</a></p>
  </section>`);
}

export function loginPage(error = '') {
  return layout('دخول', `
  <section class="auth">
    <h1>دخول</h1>
    ${error ? `<div class="error">${esc(error)}</div>` : ''}
    <form method="post" action="/login" class="stack">
      <label>الإيميل<input type="email" name="email" required autocomplete="email"></label>
      <label>الباسورد<input type="password" name="password" required autocomplete="current-password"></label>
      <button class="btn" type="submit">ادخل</button>
    </form>
    <p class="muted">مالكش حساب؟ <a href="/signup">اعمل واحد</a></p>
  </section>`);
}

export function dashboard(user, bots, states, limits, error = '', message = '') {
  const rows = bots.map((bot) => {
    const st = states[bot.id] || { status: 'stopped' };
    return `<div class="bot-row">
      <div class="bot-main">
        <a class="bot-name" href="/bots/${esc(bot.id)}">${esc(bot.name)}</a>
        <div class="muted small">ملف التشغيل: <code>${esc(bot.entry)}</code></div>
      </div>
      <div class="bot-side">
        ${statusPill(st.status)}
        <a class="btn small ghost" href="/bots/${esc(bot.id)}">فتح</a>
      </div>
    </div>`;
  }).join('');

  return layout('بوتاتي', `
  <section class="head">
    <h1>بوتاتي</h1>
    <p class="muted">${bots.length} من ${limits.maxBotsPerUser} بوت مستخدم</p>
  </section>
  ${error ? `<div class="error">${esc(error)}</div>` : ''}
  ${message ? `<div class="ok">${esc(message)}</div>` : ''}

  <section class="panel">
    <h2>بوت جديد</h2>
    <form method="post" action="/bots" enctype="multipart/form-data" class="stack">
      <label>اسم البوت<input name="name" required maxlength="40" placeholder="بوت التيليجرام بتاعي"></label>
      <label>ملف ZIP فيه ملفات البوت (اختياري لو هتستخدم البوت التجريبي)
        <input type="file" name="zip" accept=".zip,application/zip">
      </label>
      <label>ملف التشغيل (اختياري، بيتعرف لوحده)
        <input name="entry" maxlength="120" placeholder="index.js أو main.py">
      </label>
      <label>متغيرات البيئة، كل واحد في سطر (اختياري)
        <textarea name="env" rows="3" placeholder="BOT_TOKEN=123456:ABC"></textarea>
      </label>
      <label class="check"><input type="checkbox" name="demo" value="1"> ابدأ ببوت تجريبي جاهز (بيطبع رسالة كل 10 ثواني)</label>
      <button class="btn" type="submit">أضف البوت</button>
    </form>
  </section>

  <section class="panel">
    <h2>قائمة البوتات</h2>
    ${rows || '<p class="muted">لسه مفيش بوتات. ضيف أول واحد من الفورم اللي فوق.</p>'}
  </section>`, user);
}

export function botPage(user, bot, state, tail, limits, error = '', message = '') {
  const envText = Object.entries(bot.env || {}).map(([k, v]) => `${k}=${v}`).join('\n');
  const tailEntries = tail.map(parseStoredLogLine);
  const initialJson = JSON.stringify(tailEntries).replace(/</g, '\\u003c');
  return layout(bot.name, `
  <section class="head bot-head">
    <div>
      <a class="back" href="/dashboard">→ كل البوتات</a>
      <h1>${esc(bot.name)}</h1>
      <div class="muted small">مجلد البوت: <code>data/bots/${esc(bot.id)}</code> · ملف التشغيل: <code>${esc(bot.entry)}</code></div>
    </div>
    <div class="bot-side">
      ${statusPill(state.status)}
      <span class="muted small" id="pid">${state.pid ? 'PID ' + esc(state.pid) : ''}</span>
    </div>
  </section>
  ${error ? `<div class="error">${esc(error)}</div>` : ''}
  ${message ? `<div class="ok">${esc(message)}</div>` : ''}

  <section class="controls">
    <form method="post" action="/bots/${esc(bot.id)}/start" class="inline"><button class="btn" type="submit">تشغيل</button></form>
    <form method="post" action="/bots/${esc(bot.id)}/stop" class="inline"><button class="btn ghost" type="submit">إيقاف</button></form>
    <form method="post" action="/bots/${esc(bot.id)}/restart" class="inline"><button class="btn ghost" type="submit">إعادة تشغيل</button></form>
    <span class="spacer"></span>
    <form method="post" action="/bots/${esc(bot.id)}/delete" class="inline" onsubmit="return confirm('هتحذف البوت وكل ملفاته. متأكد؟')">
      <button class="btn danger" type="submit">حذف البوت</button>
    </form>
  </section>

  <section class="panel">
    <div class="log-head">
      <h2>اللوجات</h2>
      <div class="log-tools">
        <label class="check small"><input type="checkbox" id="autoscroll" checked> تابع آخر سطر</label>
        <button class="btn small ghost" id="clear-log" type="button">تفريغ الشاشة</button>
      </div>
    </div>
    <div class="log" id="log" data-bot="${esc(bot.id)}">${logLinesHtml(tailEntries)}</div>
    <script type="application/json" id="initial-log">${initialJson}</script>
    <p class="muted small">ده آخر اللوجات. اللي جاي بيوصل لوحده. اللوج الكامل محفوظ في <code>data/bots/${esc(bot.id)}/bot.log</code>.</p>
  </section>

  <section class="panel">
    <h2>الإعدادات</h2>
    <form method="post" action="/bots/${esc(bot.id)}/settings" class="stack">
      <label>اسم البوت<input name="name" value="${esc(bot.name)}" required maxlength="40"></label>
      <label>ملف التشغيل<input name="entry" value="${esc(bot.entry)}" required maxlength="120"></label>
      <label>متغيرات البيئة، كل واحد في سطر<textarea name="env" rows="4" placeholder="BOT_TOKEN=123456:ABC">${esc(envText)}</textarea></label>
      <button class="btn" type="submit">احفظ</button>
    </form>
    <p class="muted small">التغييرات بتتطبق بعد إعادة التشغيل.</p>
  </section>

  <section class="panel">
    <h2>استبدال الملفات</h2>
    <form method="post" action="/bots/${esc(bot.id)}/files" enctype="multipart/form-data" class="stack">
      <label>ملف ZIP جديد<input type="file" name="zip" accept=".zip,application/zip" required></label>
      <button class="btn" type="submit">ارفع واستبدل</button>
    </form>
    <p class="muted small">الرفع بيمسح ملفات البوت القديمة (ما عدا اللوج) وبيحط الجديدة. أوقف البوت الأول.</p>
  </section>`, user, `<script src="/public/bot.js" defer></script>`);
}

export function errorPage(status, message, user) {
  return layout('خطأ', `
  <section class="auth">
    <h1>${esc(status)}</h1>
    <p class="muted">${esc(message)}</p>
    <a class="btn" href="/">رجوع للرئيسية</a>
  </section>`, user);
}
