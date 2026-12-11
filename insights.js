// insights.js —— 每日统计、评分、连续打卡、成就徽章、日总结、科目颜色

const SUBJECT_COLORS = {
  '数学': '#4F6EF7',
  '英语': '#22C55E',
  '政治': '#F59E0B',
  '专业课': '#7C5CFC',
  '其他': '#8A8FA3',
};
const SUBJECT_PALETTE = ['#4F6EF7', '#22C55E', '#F59E0B', '#7C5CFC', '#EF4444', '#0EA5E9', '#14B8A6', '#F97316'];

function subjectColor(subject) {
  const s = String(subject || '其他');
  if (SUBJECT_COLORS[s]) return SUBJECT_COLORS[s];
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return SUBJECT_PALETTE[h % SUBJECT_PALETTE.length];
}

function fmtMinutesInsight(m) {
  m = Math.max(0, Math.round(Number(m) || 0));
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? h + ' 小时 ' + r + ' 分钟' : h + ' 小时';
}

function todayDateStr() {
  return dateToStr(new Date());
}

function scoreGrade(score) {
  if (score === null || score === undefined) return '—';
  if (score >= 90) return 'S';
  if (score >= 75) return 'A';
  if (score >= 60) return 'B';
  return 'C';
}

function dailyFocusGoal() {
  return Math.max(1, Number(Data.getSettings().dailyFocusGoal) || 240);
}

function checkinDates() {
  return new Set(Data.getCheckins().map(k => k.date));
}

function blockMinutes(b) {
  return Math.max(0, timeToMinutes(b.end) - timeToMinutes(b.start));
}

function dayStats(dateStr) {
  const plan = Data.getPlan();
  const checkins = Data.getCheckins().filter(k => k.date === dateStr);
  const blocks = plan
    .filter(p => p.date === dateStr)
    .sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));

  const planById = {};
  for (const p of plan) planById[p.id] = p;

  const actual = checkins.reduce((s, k) => s + (Number(k.actualMinutes) || 0), 0);
  const planned = blocks.reduce((s, p) => s + blockMinutes(p), 0);
  const blocksDone = blocks.filter(p => p.done).length;
  const blocksTotal = blocks.length;

  const bySubject = {};
  for (const k of checkins) {
    const p = planById[k.planId];
    const subject = p && p.subject ? p.subject : '其他';
    bySubject[subject] = (bySubject[subject] || 0) + (Number(k.actualMinutes) || 0);
  }

  const notes = checkins
    .filter(k => k.note && String(k.note).trim())
    .map(k => {
      const p = planById[k.planId];
      return {
        note: String(k.note).trim(),
        subject: p && p.subject ? p.subject : '其他',
        time: p ? p.start : '',
      };
    })
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''));

  const timeRate = planned > 0 ? Math.min(1, actual / planned) : null;
  const blockRate = blocksTotal > 0 ? blocksDone / blocksTotal : null;

  return {
    date: dateStr,
    checkins,
    blocks,
    planById,
    actual,
    planned,
    blocksDone,
    blocksTotal,
    bySubject,
    notes,
    timeRate,
    blockRate,
    hasActivity: checkins.length > 0 || blocksTotal > 0,
  };
}

function dailyScore(dateStr) {
  const stats = dayStats(dateStr);
  const goal = dailyFocusGoal();
  if (!stats.hasActivity) return { score: null, grade: '—', stats, goal };

  let score;
  if (stats.blocksTotal > 0) {
    const planRate = stats.blocksDone / stats.blocksTotal;
    score = Math.round(
      60 * planRate +
      40 * Math.min(1, stats.actual / goal)
    );
  } else {
    score = Math.round(100 * Math.min(1, stats.actual / goal));
  }
  score = Math.max(0, Math.min(100, score));
  return { score, grade: scoreGrade(score), stats, goal };
}

function streakEnding(dateStr) {
  const dates = checkinDates();
  if (!dates.has(dateStr)) return 0;
  let count = 0;
  let d = dateStr;
  while (dates.has(d)) {
    count++;
    d = addDays(d, -1);
  }
  return count;
}

function currentStreak() {
  const today = todayDateStr();
  const dates = checkinDates();
  if (dates.has(today)) return streakEnding(today);
  const yesterday = addDays(today, -1);
  if (dates.has(yesterday)) return streakEnding(yesterday);
  return 0;
}

function maxStreak() {
  const dates = checkinDates();
  let max = 0;
  for (const d of dates) {
    // 只从一段连续日期的第一天开始数
    if (dates.has(addDays(d, -1))) continue;
    let count = 0;
    let cur = d;
    while (dates.has(cur)) {
      count++;
      cur = addDays(cur, 1);
    }
    if (count > max) max = count;
  }
  return max;
}

function totalFocusMinutes() {
  return Data.getCheckins().reduce((s, k) => s + (Number(k.actualMinutes) || 0), 0);
}

function maxDayFocusMinutes() {
  const map = {};
  for (const k of Data.getCheckins()) {
    map[k.date] = (map[k.date] || 0) + (Number(k.actualMinutes) || 0);
  }
  const values = Object.values(map);
  return values.length ? Math.max.apply(null, values) : 0;
}

function hasScoreS() {
  const dates = [...new Set(Data.getCheckins().map(k => k.date))];
  return dates.some(d => {
    const s = dailyScore(d);
    return s.score !== null && s.score >= 90;
  });
}

// —— 成就徽章 ——
const BADGE_DEFS = [
  { id: 'first_checkin', icon: '🌱', title: '第一次打卡', desc: '完成第一次学习打卡', test: c => c.checkins.length > 0 },
  { id: 'streak_3', icon: '🔥', title: '连续 3 天', desc: '连续 3 天有打卡', test: c => c.maxStreak >= 3 },
  { id: 'streak_7', icon: '⚡', title: '连续 7 天', desc: '连续 7 天有打卡', test: c => c.maxStreak >= 7 },
  { id: 'streak_30', icon: '👑', title: '连续 30 天', desc: '连续 30 天有打卡', test: c => c.maxStreak >= 30 },
  { id: 'day_2h', icon: '⏱️', title: '单日 2 小时', desc: '单日专注满 2 小时', test: c => c.maxDayFocus >= 120 },
  { id: 'day_4h', icon: '💪', title: '单日 4 小时', desc: '单日专注满 4 小时', test: c => c.maxDayFocus >= 240 },
  { id: 'total_10h', icon: '📚', title: '累计 10 小时', desc: '累计专注满 10 小时', test: c => c.totalFocus >= 600 },
  { id: 'total_50h', icon: '📖', title: '累计 50 小时', desc: '累计专注满 50 小时', test: c => c.totalFocus >= 3000 },
  {
    id: 'goal_done',
    icon: '🎯',
    title: '目标达成',
    desc: '完成一个学习目标',
    test: c => c.goals.some(g => {
      const total = goalTotalMinutes(g);
      return total > 0 && (Number(g.doneMinutes) || 0) >= total;
    }),
  },
  { id: 'score_s', icon: '⭐', title: '满分一天', desc: '单日评分达到 S', test: c => c.hasScoreS },
];

function evaluateAchievements() {
  const achievements = Data.getAchievements();
  const unlocked = new Set(achievements.map(a => a.id));
  const ctx = {
    checkins: Data.getCheckins(),
    goals: Data.getGoals(),
    totalFocus: totalFocusMinutes(),
    maxDayFocus: maxDayFocusMinutes(),
    maxStreak: maxStreak(),
    hasScoreS: hasScoreS(),
  };

  const newly = [];
  for (const def of BADGE_DEFS) {
    if (unlocked.has(def.id)) continue;
    let passed = false;
    try { passed = !!def.test(ctx); } catch (e) { passed = false; }
    if (passed) {
      achievements.push({ id: def.id, unlockedAt: Date.now() });
      unlocked.add(def.id);
      newly.push(def);
    }
  }
  if (newly.length) Data.setAchievements(achievements);
  return newly;
}

// —— 日总结 ——
function buildDaySummaryText(dateStr) {
  const stats = dayStats(dateStr);
  const scoreInfo = dailyScore(dateStr);
  const isToday = dateStr === todayDateStr();
  const prefix = isToday ? '今天' : '这一天';
  const streak = isToday ? currentStreak() : streakEnding(dateStr);

  if (stats.checkins.length === 0 && stats.blocksTotal === 0) {
    return prefix + '还没有学习记录。先从 25 分钟开始吧。';
  }
  if (stats.checkins.length === 0) {
    return isToday
      ? '今天还没有打卡记录。计划已经排好了，完成一块就来打卡吧。'
      : '这一天没有完成打卡。';
  }

  const parts = [];

  let first = prefix + '专注 ' + fmtMinutesInsight(stats.actual);
  if (stats.blocksTotal > 0) {
    first += '，完成 ' + stats.blocksDone + '/' + stats.blocksTotal + ' 个学习块';
    if (stats.blockRate !== null) first += '，完成率 ' + Math.round(stats.blockRate * 100) + '%';
  } else {
    first += '，完成 ' + stats.checkins.length + ' 次打卡';
  }
  if (streak > 0) first += '，连续打卡 ' + streak + ' 天';
  if (scoreInfo.score !== null) first += '，评分 ' + scoreInfo.grade + '（' + scoreInfo.score + '）';
  first += '。';
  parts.push(first);

  const subjects = Object.entries(stats.bySubject).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (subjects.length) {
    parts.push('各科：' + subjects.map(([s, m]) => s + ' ' + fmtMinutesInsight(m)).join('、') + '。');
  }

  if (stats.notes.length) {
    parts.push('记录：' + stats.notes.slice(0, 3).map(n => n.note).join('；') + '。');
  }

  let encourage;
  if (!stats.blocksTotal) {
    encourage = '今天没有排计划，但专注了 ' + fmtMinutesInsight(stats.actual) + '，明天可以先点几个空档。';
  } else if (stats.blockRate >= 1) {
    encourage = (scoreInfo.grade === 'S' || scoreInfo.grade === 'A')
      ? '所有学习块都完成了，专注也达标，保持这个节奏。'
      : '所有学习块都完成了，专注时长再多一点就更好了。';
  } else if (scoreInfo.grade === 'S' || scoreInfo.grade === 'A') {
    encourage = '执行得很好，保持这个节奏。';
  } else if (scoreInfo.grade === 'B') {
    encourage = '完成了大部分，明天可以先把未完成的块补上。';
  } else {
    encourage = '今天完成度偏低，明天把任务拆小一点，先从最容易的开始。';
  }
  parts.push(encourage);

  if (isToday) {
    const pool = buildPool(Data.getGoals(), Data.getTodos(), Data.getTasks(), Data.getPlan(), nowInfo());
    const group = pool[0];
    const item = group && group.items[0];
    if (item) {
      parts.push('明天优先：' + item.title + '（剩余 ' + fmtMinutesInsight(item.remaining) + '）。');
    }
  }

  return parts.join('\n');
}
