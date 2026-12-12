// اللوجات المباشرة: بنرسم السطور اللي جاية من السيرفر، وبنفتح اتصال SSE لكل سطر جديد.
(function () {
  var logEl = document.getElementById('log');
  if (!logEl) return;
  var botId = logEl.dataset.bot;
  var autoscroll = document.getElementById('autoscroll');
  var clearBtn = document.getElementById('clear-log');
  var pidEl = document.getElementById('pid');
  var pillEl = document.querySelector('.bot-head .pill');
  var labels = { running: 'شغّال', starting: 'بيبدأ', restarting: 'بيعيد المحاولة', stopped: 'واقف', crashed: 'قفل بعد أعطال' };

  function clock(t) {
    if (!t) return '';
    var d = new Date(t);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function lineEl(entry) {
    var row = document.createElement('div');
    row.className = 'line' + (entry.stream === 'stderr' ? ' err' : entry.stream === 'system' ? ' sys' : '');
    var ts = document.createElement('span');
    ts.className = 'ts';
    ts.setAttribute('dir', 'ltr');
    ts.textContent = clock(entry.t);
    var msg = document.createElement('span');
    msg.className = 'msg';
    msg.setAttribute('dir', 'auto');
    msg.textContent = entry.line;
    row.appendChild(ts);
    row.appendChild(msg);
    return row;
  }

  function atBottom() {
    return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 60;
  }

  function addLine(entry) {
    var empty = logEl.querySelector('.empty');
    if (empty) empty.remove();
    var stick = !autoscroll || autoscroll.checked ? atBottom() || true : false;
    logEl.appendChild(lineEl(entry));
    while (logEl.childElementCount > 800) logEl.removeChild(logEl.firstElementChild);
    if (stick && (!autoscroll || autoscroll.checked)) logEl.scrollTop = logEl.scrollHeight;
  }

  // اللوجات القديمة بتيجي جوه الصفحة كـ JSON عشان نرسمها بنفس الشكل
  var seed = document.getElementById('initial-log');
  if (seed) {
    try {
      var entries = JSON.parse(seed.textContent || '[]');
      if (entries.length) {
        logEl.textContent = '';
        for (var i = 0; i < entries.length; i++) logEl.appendChild(lineEl(entries[i]));
      }
    } catch (e) { /* لو حصلت مشكلة، نكمل بالسطور اللي موجودة */ }
  }
  logEl.scrollTop = logEl.scrollHeight;

  var source = new EventSource('/api/bots/' + botId + '/logs/stream');
  source.onmessage = function (event) {
    try { addLine(JSON.parse(event.data)); } catch (e) { /* سطر مش مفهوم */ }
  };

  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      logEl.textContent = '';
    });
  }

  function refreshState() {
    fetch('/api/bots/' + botId + '/state', { headers: { accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (state) {
        if (!state) return;
        if (pillEl) {
          pillEl.textContent = labels[state.status] || state.status;
          pillEl.className = 'pill s-' + state.status;
        }
        if (pidEl) pidEl.textContent = state.pid ? 'PID ' + state.pid : '';
      })
      .catch(function () { /* الشبكة قطعت، هنحاول تاني */ });
  }
  setInterval(refreshState, 3000);
})();
