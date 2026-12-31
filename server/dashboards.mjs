import { isWord } from './lang.mjs';
import { rows, metricsFor, today, getSettings } from './db.mjs';

const dayStr = (d) => d.toISOString().slice(0, 10);
const shift = (date, days) => { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return dayStr(d); };

// Sum of "last known value" across entities for each day in the range
function timeline(ids, key, days) {
  const end = today();
  const start = shift(end, -days + 1);
  const points = metricsFor(ids, key);
  const byEntity = new Map();
  for (const p of points) {
    if (!byEntity.has(p.entity_id)) byEntity.set(p.entity_id, []);
    byEntity.get(p.entity_id).push(p);
  }
  const series = [];
  for (let d = start; d <= end; d = shift(d, 1)) {
    let sum = 0, any = false;
    for (const list of byEntity.values()) {
      let v = null;
      for (const p of list) { if (p.date <= d) v = p.value; else break; }
      if (v != null) { sum += v; any = true; }
    }
    series.push({ date: d, value: any ? sum : null });
  }
  return series;
}

function valueAt(list, date) {
  let v = null;
  for (const p of list) { if (p.date <= date) v = p.value; else break; }
  return v ?? list[0]?.value ?? null;
}

export function studio(days = 90) {
  const channels = rows('channels');
  const content = rows('content');
  const ids = channels.map((c) => c.id);
  const t = today();

  const hist = metricsFor(ids, 'followers');
  const per = channels.map((c) => {
    const list = hist.filter((h) => h.entity_id === c.id);
    const cur = Number(c.props.followers) || 0;
    const w = valueAt(list, shift(t, -7));
    const m = valueAt(list, shift(t, -30));
    return {
      id: c.id, title: c.title, icon: c.icon, platform: c.props.platform, brand: c.props.brand, status: c.props.status, url: c.props.url,
      followers: c.props.followers ?? null, views: c.props.views ?? null, posts: c.props.posts ?? null, synced: c.props.synced || null,
      d7: w == null ? null : cur - w, d30: m == null ? null : cur - m,
      spark: list.slice(-30).map((p) => p.value),
    };
  });

  const byPlatform = {};
  const byBrand = {};
  for (const c of per) {
    if (c.followers == null) continue;
    byPlatform[c.platform || '—'] = (byPlatform[c.platform || '—'] || 0) + Number(c.followers);
    byBrand[c.brand || '—'] = (byBrand[c.brand || '—'] || 0) + Number(c.followers);
  }

  const followersSeries = timeline(ids, 'followers', days);
  const channelViewsSeries = timeline(ids, 'views', days);
  const contentViewsSeries = timeline(content.map((c) => c.id), 'views', days);

  const stages = {};
  for (const c of content) stages[c.props.stage || 'Без стадии'] = (stages[c.props.stage || 'Без стадии'] || 0) + 1;

  const published = content.filter((c) => isWord('Опубликовано', c.props.stage));
  const weeks = [];
  for (let i = 11; i >= 0; i--) {
    const from = shift(t, -7 * i - 6), to = shift(t, -7 * i);
    weeks.push({ from, to, count: published.filter((c) => c.props.date && c.props.date.slice(0, 10) >= from && c.props.date.slice(0, 10) <= to).length });
  }

  const top = [...content].filter((c) => Number(c.props.views) > 0)
    .sort((a, b) => Number(b.props.views) - Number(a.props.views)).slice(0, 8)
    .map((c) => {
      const v = Number(c.props.views) || 0;
      const eng = (Number(c.props.likes) || 0) + (Number(c.props.comments) || 0) + (Number(c.props.shares) || 0);
      return { id: c.id, title: c.title, icon: c.icon, cover: c.cover, platform: c.props.platform, format: c.props.format, date: c.props.date, url: c.props.url,
        views: v, likes: c.props.likes ?? null, comments: c.props.comments ?? null, shares: c.props.shares ?? null, er: v ? eng / v : null };
    });

  const upcoming = content.filter((c) => c.props.date && c.props.date.slice(0, 10) >= t && !isWord('Опубликовано', c.props.stage) && !isWord('Архив', c.props.stage))
    .sort((a, b) => a.props.date.localeCompare(b.props.date)).slice(0, 6)
    .map((c) => ({ id: c.id, title: c.title, icon: c.icon, date: c.props.date, stage: c.props.stage, platform: c.props.platform }));

  const s = getSettings();
  return {
    totals: {
      followers: per.reduce((a, c) => a + (Number(c.followers) || 0), 0),
      followersD7: per.reduce((a, c) => a + (c.d7 || 0), 0),
      followersD30: per.reduce((a, c) => a + (c.d30 || 0), 0),
      channelViews: per.reduce((a, c) => a + (Number(c.views) || 0), 0),
      contentViews: content.reduce((a, c) => a + (Number(c.props.views) || 0), 0),
      published: published.length,
      publishedThisWeek: weeks[weeks.length - 1].count,
      inProgress: content.filter((c) => !['Опубликовано', 'Архив', 'Идея'].some((w) => isWord(w, c.props.stage))).length,
      ideas: content.filter((c) => isWord('Идея', c.props.stage)).length,
    },
    channels: per, byPlatform, byBrand, followersSeries, channelViewsSeries, contentViewsSeries, stages, weeks, top, upcoming,
    lastSync: s.lastSync || null, lastSyncLog: s.lastSyncLog || [], hasYoutubeKey: !!s.youtubeApiKey,
  };
}

export function money(month) {
  const t = today();
  month = month || t.slice(0, 7);
  const list = rows('finance').map((r) => ({
    id: r.id, title: r.title, icon: r.icon, type: r.props.type, amount: Number(r.props.amount) || 0,
    date: (r.props.date || r.created_at).slice(0, 10), category: r.props.category || 'Прочее', brand: r.props.brand || '—', recurring: !!r.props.recurring,
  }));
  const sign = (r) => (isWord('Расход', r.type) ? -1 : 1);
  const inMonth = (r, m) => r.date.slice(0, 7) === m;
  const prevMonth = (() => { const [y, m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return d.toISOString().slice(0, 7); })();

  const sumOf = (m, type) => list.filter((r) => inMonth(r, m) && isWord(type, r.type)).reduce((a, r) => a + r.amount, 0);
  const income = sumOf(month, 'Доход'), expense = sumOf(month, 'Расход');
  const pIncome = sumOf(prevMonth, 'Доход'), pExpense = sumOf(prevMonth, 'Расход');

  const group = (type, field) => {
    const g = {};
    for (const r of list) if (inMonth(r, month) && isWord(type, r.type)) g[r[field]] = (g[r[field]] || 0) + r.amount;
    return Object.entries(g).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  };

  const months = [];
  const [y, m] = month.split('-').map(Number);
  for (let i = 11; i >= 0; i--) {
    const key = new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7);
    months.push({ month: key, income: sumOf(key, 'Доход'), expense: sumOf(key, 'Расход') });
  }

  return {
    month, prevMonth, currency: getSettings().currency || '₽',
    income, expense, net: income - expense, pIncome, pExpense, pNet: pIncome - pExpense,
    balance: list.reduce((a, r) => a + sign(r) * r.amount, 0),
    incomeByCategory: group('Доход', 'category'), expenseByCategory: group('Расход', 'category'),
    incomeByBrand: group('Доход', 'brand'),
    months,
    recurring: list.filter((r) => r.recurring),
    recent: list.filter((r) => inMonth(r, month)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12),
    upcoming: list.filter((r) => r.date > t).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6),
  };
}
