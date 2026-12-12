// بوت تجريبي بسيط: بيطبع رسالة كل 10 ثواني، وبيقرأ التوكن من متغيرات البيئة.
// استخدمه عشان تتأكد إن التشغيل واللوجات شغالين قبل ما تحط بوت حقيقي.
const token = process.env.BOT_TOKEN || '(مفيش BOT_TOKEN في المتغيرات)';

console.log('البوت التجريبي بدأ. BOT_TOKEN:', token.slice(0, 6) + '...');
console.log('PID:', process.pid);

let count = 0;
const timer = setInterval(() => {
  count += 1;
  console.log(`نبضة رقم ${count} - كل حاجة تمام`);
}, 10000);

process.on('SIGTERM', () => {
  console.log('وصلت إشارة إيقاف، بخرج بأمان.');
  clearInterval(timer);
  process.exit(0);
});
