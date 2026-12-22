// 30分おきにGitHub Actionsから実行。各ユーザーの通知設定（users/{uid}.push）を見て、FCMでプッシュ通知を送る。
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!raw) { console.log('FIREBASE_SERVICE_ACCOUNT が未設定なので何もしません'); process.exit(0); }
initializeApp({ credential: cert(JSON.parse(raw)) });
const db = getFirestore();
const fcm = getMessaging();

const DL = new Set(['deadline', 'payment', 'renew', 'goodsdl']);
const CAT = { deadline: '申込締切', payment: '入金締切', renew: 'FC更新', goodsdl: 'グッズ予約締切', result: '当落発表', ticket: '公演・発券', tv: '出演・配信', magazine: '雑誌発売', goods: 'グッズ発売', release: 'CD・映像', news: 'お知らせ', other: 'その他', mine: 'わたしの予定' };
const pad = n => String(n).padStart(2, '0');
const jst = d => new Date(d.getTime() + 9 * 3600e3); // read with getUTC*
const ymd = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const now = new Date();
const J = jst(now);
const today = ymd(J);
const tomorrow = ymd(new Date(J.getTime() + 864e5));
const hour = J.getUTCHours();
const endOf = it => (it.end && it.end > it.date ? it.end : it.date);
const onDay = (it, d) => it.date <= d && d <= endOf(it);
const sortT = (a, b) => (a.time || '99').localeCompare(b.time || '99');
const deadlineAt = it => { const [y, m, d] = endOf(it).split('-').map(Number); const [h, mi] = it.time.split(':').map(Number); return new Date(Date.UTC(y, m - 1, d, h - 9, mi)); };

async function send(tokens, msg) {
  if (!tokens.length) return [];
  const res = await fcm.sendEachForMulticast({
    tokens,
    data: { title: msg.title, body: msg.body.slice(0, 900), url: './', tag: msg.tag || '' },
    webpush: { headers: { Urgency: 'high', TTL: '21600' } },
  });
  const bad = [];
  res.responses.forEach((r, i) => {
    if (!r.success) {
      const code = r.error && r.error.code;
      console.log('send error', code);
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token' || code === 'messaging/invalid-argument') bad.push(tokens[i]);
    }
  });
  return bad;
}

const users = await db.collection('users').get();
let sent = 0;
for (const u of users.docs) {
  const p = { ...(u.data().push || {}) };
  let tokens = Object.keys(p.tokens || {});
  if (!tokens.length) continue;
  const msgs = [];
  let changed = false;

  if (p.test && !(p.testSent >= p.test)) {
    msgs.push({ title: 'テスト通知', body: '嵐ハブの通知が届きました🎉', tag: 'test' });
    p.testSent = p.test; changed = true;
  }

  const wantMorning = p.hour != null && p.hour >= 0 && hour >= p.hour && hour < p.hour + 3 && p.lastMorning !== today;
  const want3h = p.h3 !== false;
  let items = null;
  if (wantMorning || want3h) items = (await db.collection(`users/${u.id}/items`).get()).docs.map(d => d.data()).filter(it => it && it.date).flatMap(it => {
    if (it.rep !== 'w') return it.done ? [] : [it];
    const out = [], st = Date.parse(it.date + 'T00:00:00Z');
    for (const d of [today, tomorrow]) {
      const diff = Math.round((Date.parse(d + 'T00:00:00Z') - st) / 864e5);
      if (diff >= 0 && diff % 7 === 0 && (!it.repEnd || d <= it.repEnd) && !(it.doneD || []).includes(d)) out.push({ ...it, id: it.id + '@' + d, date: d, end: '' });
    }
    return out;
  });

  if (wantMorning) {
    const todays = items.filter(it => onDay(it, today)).sort(sortT);
    const dlTomorrow = items.filter(it => DL.has(it.cat) && endOf(it) === tomorrow);
    const todos = (await db.collection(`users/${u.id}/todos`).get()).docs.map(d => d.data()).filter(x => x && !x.done && x.date <= today);
    const lines = [];
    for (const it of todays) lines.push(`${it.time || (it.date < today ? '開催中' : '終日')} ${it.title}`);
    for (const it of dlTomorrow) lines.push(`明日締切 ${it.title}${it.time ? ' ' + it.time : ''}`);
    if (todos.length) lines.push(`やること ${todos.length}件：${todos.slice(0, 3).map(x => x.text).join('、')}${todos.length > 3 ? ' ほか' : ''}`);
    if (lines.length) msgs.push({ title: `今日の予定（${J.getUTCMonth() + 1}/${J.getUTCDate()}）`, body: lines.join('\n'), tag: 'morning' });
    p.lastMorning = today; changed = true;
  }

  if (want3h) {
    const sent3h = { ...(p.sent3h || {}) };
    for (const it of items) {
      if (!DL.has(it.cat) || !it.time) continue;
      const at = deadlineAt(it), left = at - now;
      const key = it.id + '@' + endOf(it) + 'T' + it.time;
      if (left > 0 && left <= 3 * 3600e3 && !sent3h[key]) {
        const h = Math.floor(left / 3600e3), m = Math.floor((left % 3600e3) / 60e3);
        msgs.push({ title: `締切まで あと${h ? h + '時間' : ''}${m}分`, body: `${it.title}（${CAT[it.cat] || ''} ${it.time}まで）`, tag: 'dl-' + it.id });
        sent3h[key] = Date.now(); changed = true;
      }
    }
    for (const k of Object.keys(sent3h)) if (Date.now() - sent3h[k] > 3 * 864e5) { delete sent3h[k]; changed = true; }
    p.sent3h = sent3h;
  }

  for (const m of msgs) {
    const bad = await send(tokens, m);
    sent++;
    if (bad.length) { for (const t of bad) delete p.tokens[t]; tokens = Object.keys(p.tokens); changed = true; }
  }
  if (changed) await u.ref.update({ push: p });
}
console.log(`users=${users.size} messages=${sent}`);
