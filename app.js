// app.js —— 主逻辑：日视图、任务池、手动入槽、打卡
// 排程由用户点空闲段完成；AI 只负责拆任务

const VIEW_TITLES = {
  today: '今日',
  week: '周视图',
  goals: '目标',
  todos: '待办',
  summary: '总结',
  classes: '课表',
  settings: '设置',
};

// —— 基础工具 ——
function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtAmount(n) {
  n = Number(n) || 0;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

function fmtMin(m) {
  m = Math.max(0, Math.round(Number(m) || 0));
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? h + ' 小时 ' + r + ' 分钟' : h + ' 小时';
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function todayStr() {
  return dateToStr(new Date());
}

function fmtMonthDay(d) {
  return (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

function dayLabel(dateStr) {
  const d = strToDate(dateStr);
  const wd = getWeekday(d);
  const base = (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + DAY_NAMES[wd - 1];
  return dateStr === todayStr() ? '今天 · ' + base : base;
}

function goalDoneText(g) {
  const done = Number(g.doneMinutes) || 0;
  if (g.type === 'count') return fmtAmount(done / (Number(g.minutesPerUnit) || 60)) + ' / ' + g.total + ' ' + g.unit;
  return fmtAmount(done / unitFactor(g.unit)) + ' / ' + g.total + ' ' + g.unit;
}

function goalCoveredText(g, tasks) {
  const covered = goalCoveredMinutes(g, tasks);
  if (g.type === 'count') return fmtAmount(covered / (Number(g.minutesPerUnit) || 60)) + ' / ' + g.total + ' ' + g.unit;
  return fmtAmount(covered / unitFactor(g.unit)) + ' / ' + g.total + ' ' + g.unit;
}

function blockTitle(b, tasks) {
  if (b.taskId) {
    const t = tasks.find(x => x.id === b.taskId);
    if (t) return t.title;
  }
  return b.title || b.subject || '学习';
}

function tasksOf(parentType, parentId, tasks) {
  return tasks
    .filter(t => t.parentType === parentType && t.parentId === parentId)
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}

// —— 状态 ——
let currentDay = todayStr();
let weekMonday = getMonday(new Date());
let goalType = 'duration';
let goalPriority = 2;
let todoPriority = 2;
let editingGoalId = null;
let editingTodoId = null;
let summaryPeriod = 'day';
let summaryRefDate = new Date();
let dayMode = 'plan';
let sheetState = null;

// —— 底部弹层 ——
function openSheet(html, state) {
  sheetState = state || null;
  const sheet = document.getElementById('sheet');
  sheet.innerHTML = html;
  document.getElementById('sheet-mask').hidden = false;
  sheet.hidden = false;
}

function closeSheet() {
  const sheet = document.getElementById('sheet');
  sheet.hidden = true;
  sheet.innerHTML = '';
  document.getElementById('sheet-mask').hidden = true;
  sheetState = null;
}

// —— 视图切换 ——
function switchView(view) {
  document.querySelectorAll('.view').forEach(el => el.classList.remove('active'));
  const target = document.getElementById('view-' + view);
  if (target) target.classList.add('active');

  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.view === view);
  });

  document.getElementById('page-title').textContent = VIEW_TITLES[view] || '';

  if (view === 'today') renderToday();
  if (view === 'week') renderWeek();
  if (view === 'goals') renderGoals();
  if (view === 'todos') renderTodos();
  if (view === 'summary') renderSummary();
  if (view === 'settings') loadSettingsIntoForm();
}

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.dataset.view === 'today') currentDay = todayStr();
    switchView(btn.dataset.view);
  });
});

document.getElementById('btn-settings').addEventListener('click', () => switchView('settings'));

// —— 设置 ——
const settingsForm = document.getElementById('settings-form');
const settingsSavedTip = document.getElementById('settings-saved');

function loadSettingsIntoForm() {
  const s = Data.getSettings();
  document.getElementById('set-apiKey').value = s.apiKey || '';
  document.getElementById('set-dayStart').value = s.dayStart || '08:00';
  document.getElementById('set-dayEnd').value = s.dayEnd || '22:00';
  document.getElementById('set-blockMinutes').value = s.blockMinutes || 50;
  document.getElementById('set-dailyFocusGoal').value = s.dailyFocusGoal || 240;
}

settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const dayStart = document.getElementById('set-dayStart').value || '08:00';
  const dayEnd = document.getElementById('set-dayEnd').value || '22:00';
  const blockMinutes = Number(document.getElementById('set-blockMinutes').value) || 50;
  const dailyFocusGoal = Number(document.getElementById('set-dailyFocusGoal').value) || 240;
  if (timeToMinutes(dayEnd) <= timeToMinutes(dayStart)) {
    alert('结束时间要晚于开始时间');
    return;
  }
  if (blockMinutes < 10 || blockMinutes > 180) {
    alert('单块时长建议在 10–180 分钟之间');
    return;
  }
  if (dailyFocusGoal < 30 || dailyFocusGoal > 720) {
    alert('每日专注目标建议在 30–720 分钟之间');
    return;
  }
  Data.setSettings({
    apiKey: document.getElementById('set-apiKey').value.trim(),
    dayStart,
    dayEnd,
    blockMinutes,
    dailyFocusGoal,
  });
  settingsSavedTip.textContent = '已保存 ✓';
  setTimeout(() => { settingsSavedTip.textContent = ''; }, 1500);
  renderToday();
  renderWeek();
});

// —— 数据备份 / 导入 ——
const BACKUP_APP = 'study-plan';
const BACKUP_ARRAY_KEYS = ['classSchedule', 'events', 'goals', 'todos', 'tasks', 'plan', 'checkins', 'achievements'];

function buildBackup() {
  const data = {
    app: BACKUP_APP,
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
  };
  for (const key of BACKUP_ARRAY_KEYS) data[key] = Data.get(key);
  data.settings = Object.assign({}, Data.getSettings());
  delete data.settings.apiKey;
  return data;
}

function applyBackup(data) {
  if (!data || data.app !== BACKUP_APP) return false;
  for (const key of BACKUP_ARRAY_KEYS) {
    if (data[key] !== undefined && !Array.isArray(data[key])) return false;
  }

  const current = Data.getSettings();
  const importedSettings = Object.assign({}, current, data.settings || {});
  importedSettings.apiKey = current.apiKey || ''; // 备份不含 Key，保留本机 Key
  Data.set('settings', importedSettings);

  for (const key of BACKUP_ARRAY_KEYS) {
    Data.set(key, Array.isArray(data[key]) ? data[key] : []);
  }
  localStorage.setItem('schemaVersion', '3');
  localStorage.removeItem('summaries');
  localStorage.removeItem('dailyState');
  return true;
}

function showBackupTip(text) {
  const el = document.getElementById('backup-tip');
  if (!el) return;
  el.textContent = text;
  setTimeout(() => { el.textContent = ''; }, 3500);
}

function exportBackup() {
  const data = buildBackup();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'study-plan-backup-' + todayStr() + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showBackupTip('已导出（不含 API Key）');
}

async function importBackup(file) {
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data || data.app !== BACKUP_APP) {
      alert('这不是本应用导出的备份文件');
      return;
    }
    if (!confirm('导入会覆盖当前浏览器里的所有学习数据，继续？')) return;
    if (!applyBackup(data)) {
      alert('备份文件格式不正确');
      return;
    }
    showBackupTip('导入成功，正在刷新…');
    setTimeout(() => location.reload(), 500);
  } catch (e) {
    console.error(e);
    alert('备份文件无法读取，请确认是本应用导出的 JSON 文件');
  }
}

document.getElementById('btn-export').addEventListener('click', exportBackup);
document.getElementById('btn-import').addEventListener('click', () => {
  document.getElementById('import-file').click();
});
document.getElementById('import-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) await importBackup(file);
  e.target.value = '';
});

// —— 周视图 ——
function weekLabel() {
  const dates = getWeekDates(weekMonday);
  const fmt = d => (d.getMonth() + 1) + '月' + d.getDate() + '日';
  return fmt(dates[0]) + ' - ' + fmt(dates[6]);
}

function renderWeek() {
  const schedule = Data.getClassSchedule();
  const plan = Data.getPlan();
  const events = Data.getEvents();
  const tasks = Data.getTasks();
  const settings = Data.getSettings();
  const dates = getWeekDates(weekMonday);
  const grid = document.getElementById('week-grid');
  document.getElementById('week-label').textContent = weekLabel();

  let html = '';
  for (let i = 0; i < 7; i++) {
    const d = dates[i];
    const dateStr = dateToStr(d);
    const classes = expandClassesForDate(schedule, dateStr);
    const study = plan.filter(p => p.date === dateStr);
    const dayEvents = events.filter(e => e.date === dateStr);
    const isToday = dateStr === todayStr();

    const blocks = [];
    for (const c of classes) blocks.push({ name: c.name, start: c.start, end: c.end, kind: 'class', location: c.location });
    for (const e of dayEvents) blocks.push({ name: e.name, start: e.start, end: e.end, kind: 'event', location: e.location });
    for (const p of study) {
      blocks.push({
        name: blockTitle(p, tasks),
        start: p.start,
        end: p.end,
        kind: 'study',
        done: p.done,
      });
    }
    blocks.sort((a, b) => a.start.localeCompare(b.start));

    const free = getFreeSlotsForDate(schedule, plan, events, dateStr, settings.dayStart, settings.dayEnd);
    const freeMin = free.reduce((s, x) => s + (x[1] - x[0]), 0);

    html += '<div class="week-col' + (isToday ? ' is-today' : '') + '" data-day="' + dateStr + '">';
    html += '<div class="week-col-head"><div class="week-col-day">' + DAY_NAMES[i] + '</div><div class="week-col-date">' + d.getDate() + '</div></div>';
    if (blocks.length === 0 && freeMin === 0) {
      html += '<div class="week-col-empty">—</div>';
    } else {
      for (const b of blocks) {
        const cls = b.kind === 'class' ? 'class-block' : (b.kind === 'event' ? 'event-block' : 'study-block' + (b.done ? ' is-done' : ''));
        const timeText = b.start + '-' + b.end + (b.location ? ' · ' + escapeHtml(b.location) : '');
        html += '<div class="' + cls + '"><div class="class-name">' + escapeHtml(b.name) + '</div><div class="class-time">' + timeText + '</div></div>';
      }
      if (freeMin > 0) {
        html += '<div class="week-free">空闲 ' + fmtMin(freeMin) + '</div>';
      }
    }
    html += '</div>';
  }
  grid.innerHTML = html;
}

document.getElementById('btn-week-prev').addEventListener('click', () => {
  weekMonday.setDate(weekMonday.getDate() - 7);
  renderWeek();
});
document.getElementById('btn-week-next').addEventListener('click', () => {
  weekMonday.setDate(weekMonday.getDate() + 7);
  renderWeek();
});

function openDay(dateStr) {
  currentDay = dateStr;
  weekMonday = getMonday(strToDate(dateStr));
  switchView('today');
  window.scrollTo(0, 0);
}

// —— 课表编辑器 ——
function renderClassList() {
  const schedule = Data.getClassSchedule();
  const list = document.getElementById('class-list');
  if (schedule.length === 0) {
    list.innerHTML = '<div class="empty"><p>还没有课程，先添加一门吧</p></div>';
    return;
  }
  const groups = {};
  for (const c of schedule) { (groups[c.day] = groups[c.day] || []).push(c); }
  const sortedDays = Object.keys(groups).map(Number).sort((a, b) => a - b);

  let html = '';
  for (const day of sortedDays) {
    const arr = groups[day].slice().sort((a, b) => a.start.localeCompare(b.start));
    html += '<div class="class-group"><div class="class-group-title">' + DAY_NAMES[day - 1] + '</div>';
    for (const c of arr) {
      html += '<div class="class-row"><span class="class-row-name">' + escapeHtml(c.name) + '</span><span class="class-row-time">' + c.start + '-' + c.end + (c.location ? ' · ' + escapeHtml(c.location) : '') + '</span><button type="button" class="btn-del" data-class-del="' + c.id + '">删除</button></div>';
    }
    html += '</div>';
  }
  list.innerHTML = html;
}

const classForm = document.getElementById('class-form');
classForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const start = document.getElementById('class-start').value;
  const end = document.getElementById('class-end').value;
  const name = document.getElementById('class-name').value.trim();
  const location = document.getElementById('class-location').value.trim();
  if (!start || !end || !name) { alert('请填写完整：星期几、开始/结束时间、课程名称'); return; }
  if (timeToMinutes(end) <= timeToMinutes(start)) { alert('结束时间要晚于开始时间'); return; }
  const schedule = Data.getClassSchedule();
  schedule.push({ id: 'c' + Date.now(), day: Number(document.getElementById('class-day').value), start, end, name, location });
  Data.setClassSchedule(schedule);
  classForm.reset();
  renderClassList();
  renderWeek();
  renderToday();
});

document.getElementById('class-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-class-del]');
  if (!btn) return;
  Data.setClassSchedule(Data.getClassSchedule().filter(c => c.id !== btn.dataset.classDel));
  renderClassList();
  renderWeek();
  renderToday();
});

document.getElementById('btn-edit-schedule').addEventListener('click', () => {
  renderClassList();
  renderEventList();
  switchView('classes');
});
document.getElementById('btn-back-week').addEventListener('click', () => switchView('week'));

document.querySelectorAll('#sched-tabs .seg-btn').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('#sched-tabs .seg-btn').forEach(x => x.classList.toggle('active', x === b));
    document.getElementById('sched-classes').hidden = b.dataset.schedtab !== 'classes';
    document.getElementById('sched-events').hidden = b.dataset.schedtab !== 'events';
    if (b.dataset.schedtab === 'events') renderEventList();
  });
});

// —— 临时安排 ——
function renderEventList() {
  const events = Data.getEvents().slice().sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const list = document.getElementById('event-list');
  if (events.length === 0) {
    list.innerHTML = '<div class="empty"><p>还没有临时安排，先添加一条吧</p></div>';
    return;
  }
  let html = '';
  for (const ev of events) {
    const wd = getWeekday(strToDate(ev.date));
    let meta = ev.date + '（' + DAY_NAMES[wd - 1] + '）' + ev.start + '-' + ev.end;
    if (ev.location) meta += ' · ' + ev.location;
    html += '<div class="card event-row"><div class="event-row-main"><div class="event-name">' + escapeHtml(ev.name) + '</div><div class="event-meta">' + escapeHtml(meta) + '</div></div><button type="button" class="btn-del" data-event-del="' + ev.id + '">删除</button></div>';
  }
  list.innerHTML = html;
}

const eventForm = document.getElementById('event-form');
eventForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const date = document.getElementById('event-date').value;
  const start = document.getElementById('event-start').value;
  const end = document.getElementById('event-end').value;
  const name = document.getElementById('event-name').value.trim();
  const location = document.getElementById('event-location').value.trim();
  if (!date || !start || !end || !name) { alert('请填写完整：日期、开始/结束时间、名称'); return; }
  if (timeToMinutes(end) <= timeToMinutes(start)) { alert('结束时间要晚于开始时间'); return; }
  const events = Data.getEvents();
  events.push({ id: 'e' + Date.now(), date, start, end, name, location });
  Data.setEvents(events);
  eventForm.reset();
  renderEventList();
  renderWeek();
  renderToday();
});

document.getElementById('event-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-event-del]');
  if (!btn) return;
  Data.setEvents(Data.getEvents().filter(x => x.id !== btn.dataset.eventDel));
  renderEventList();
  renderWeek();
  renderToday();
});

// —— 今日 / 日视图 ——
function renderToday() {
  const dateStr = currentDay;
  const settings = Data.getSettings();
  const schedule = Data.getClassSchedule();
  const events = Data.getEvents();
  const plan = Data.getPlan();
  const tasks = Data.getTasks();
  const dayPlan = plan.filter(p => p.date === dateStr);
  const classes = expandClassesForDate(schedule, dateStr);
  const dayEvents = events.filter(e => e.date === dateStr);
  const free = getFreeSlotsForDate(schedule, plan, events, dateStr, settings.dayStart, settings.dayEnd);

  if (document.getElementById('view-today').classList.contains('active')) {
    document.getElementById('page-title').textContent = dateStr === todayStr() ? '今日' : fmtMonthDay(strToDate(dateStr));
  }
  document.getElementById('day-label').textContent = dayLabel(dateStr);

  const items = [];
  for (const c of classes) items.push({ kind: 'class', start: c.start, end: c.end, title: c.name + (c.location ? ' · ' + c.location : '') });
  for (const e of dayEvents) items.push({ kind: 'event', start: e.start, end: e.end, title: e.name + (e.location ? ' · ' + e.location : '') });
  for (const b of dayPlan) items.push({ kind: 'block', start: b.start, end: b.end, block: b });
  for (const [s, e] of free) {
    if (e - s < 5) continue;
    items.push({ kind: 'free', start: minutesToTime(s), startMin: s, endMin: e });
  }
  items.sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));

  const planMin = dayPlan.reduce((s, p) => s + (timeToMinutes(p.end) - timeToMinutes(p.start)), 0);
  const freeMin = free.reduce((s, x) => s + (x[1] - x[0]), 0);
  document.getElementById('today-summary').textContent = dayPlan.length
    ? '已排 ' + dayPlan.length + ' 块 · ' + fmtMin(planMin) + ' ｜ 空闲 ' + fmtMin(freeMin)
    : '还没有安排 · 空闲 ' + fmtMin(freeMin);

  const timeline = document.getElementById('today-timeline');
  if (items.length === 0) {
    timeline.innerHTML = '<div class="empty"><div class="empty-icon">📅</div><p>这天没有可学习的时间</p><p class="empty-sub">可在设置里调整每日可学习时间段</p></div>';
  } else {
    let html = '';
    for (const it of items) html += renderTodayItem(it, tasks);
    timeline.innerHTML = html;
  }

  const isResult = dayMode === 'result';
  document.getElementById('today-summary').hidden = isResult;
  timeline.hidden = isResult;
  document.querySelectorAll('#day-mode .seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.dayMode === dayMode);
  });
  const resultEl = document.getElementById('today-result');
  resultEl.hidden = !isResult;
  if (isResult) {
    resultEl.innerHTML = renderResultView(dateStr, { showBadges: true, showSummary: true });
  } else {
    resultEl.innerHTML = '';
  }
}

function renderTodayItem(it, tasks) {
  if (it.kind === 'free') {
    const isPast = currentDay === todayStr() && it.endMin <= nowInfo().minutes;
    return '<button type="button" class="free-slot' + (isPast ? ' is-past' : '') + '" data-free-date="' + currentDay + '" data-free-start="' + it.startMin + '" data-free-end="' + it.endMin + '">' +
      '<span class="free-slot-label">' + (isPast ? '已过去' : '空闲') + '</span>' +
      '<strong class="free-slot-time">' + minutesToTime(it.startMin) + '–' + minutesToTime(it.endMin) + '</strong>' +
      '<span class="free-slot-meta">' + fmtMin(it.endMin - it.startMin) + (isPast ? ' · 点击补记' : ' · 点击安排') + '</span>' +
      '</button>';
  }

  if (it.kind === 'block') {
    const b = it.block;
    const title = blockTitle(b, tasks);
    const subject = b.subject ? b.subject + ' · ' : '';
    return '<div class="timeline-item is-study' + (b.done ? ' is-done' : '') + '" data-block="' + b.id + '">' +
      '<div class="tl-time">' + it.start + '<br>' + it.end + '</div>' +
      '<div class="tl-body"><div class="tl-tag">学</div><div class="tl-title">' + escapeHtml(subject + title) + '</div></div>' +
      '<button type="button" class="checkin-btn' + (b.done ? ' is-done' : '') + '" data-checkin="' + b.id + '">' + (b.done ? '✓ 已完成' : '○ 打卡') + '</button>' +
      '</div>';
  }

  const isClass = it.kind === 'class';
  return '<div class="timeline-item ' + (isClass ? 'is-class' : 'is-event') + '">' +
    '<div class="tl-time">' + it.start + '<br>' + it.end + '</div>' +
    '<div class="tl-body"><div class="tl-tag">' + (isClass ? '课' : '事') + '</div><div class="tl-title">' + escapeHtml(it.title) + '</div></div>' +
    '</div>';
}

// —— 一日成果视图 ——
function renderResultView(dateStr, opts) {
  opts = opts || {};
  const stats = dayStats(dateStr);
  const scoreInfo = dailyScore(dateStr);
  const isToday = dateStr === todayStr();
  const streak = isToday ? currentStreak() : streakEnding(dateStr);
  const completion = stats.blocksTotal > 0
    ? '完成 ' + stats.blocksDone + '/' + stats.blocksTotal + ' 块' + (stats.blockRate !== null ? ' · 完成率 ' + Math.round(stats.blockRate * 100) + '%' : '')
    : '完成 ' + stats.checkins.length + ' 次打卡 · 目标 ' + fmtMin(scoreInfo.goal);
  const scoreText = scoreInfo.score === null ? '—' : scoreInfo.grade + ' · ' + scoreInfo.score;
  const rate = stats.blockRate !== null
    ? stats.blockRate * 100
    : (stats.actual > 0 ? Math.min(1, stats.actual / scoreInfo.goal) * 100 : 0);

  let html = '<div class="card result-head">';
  html += '<div class="result-head-top"><div><div class="result-big">' + fmtMin(stats.actual) + '</div><div class="result-label">专注时长</div></div>';
  html += '<div class="result-chips"><span class="result-chip">🔥 连续 ' + streak + ' 天</span>';
  html += '<span class="result-chip score-' + (scoreInfo.grade === '—' ? 'none' : scoreInfo.grade) + '">' + scoreText + '</span></div></div>';
  html += '<div class="result-sub">' + completion + '</div>';
  html += '<div class="progress"><div class="progress-bar" style="width:' + clamp(rate, 0, 100) + '%"></div></div>';
  html += '</div>';

  html += renderSubjectBars(stats);
  html += renderResultTimeline(dateStr, stats);

  if (opts.showSummary) {
    html += '<div class="card result-summary"><h3>' + (isToday ? '今日总结' : '当日总结') + '</h3><p>' +
      escapeHtml(buildDaySummaryText(dateStr)).replace(/\n/g, '<br>') + '</p></div>';
  }
  if (opts.showBadges) html += renderBadgeGrid();
  return html;
}

function renderSubjectBars(stats) {
  const entries = Object.entries(stats.bySubject).sort((a, b) => b[1] - a[1]);
  let html = '<div class="card subject-bars"><h3>各科专注</h3>';
  if (!entries.length) return html + '<div class="muted">还没有专注记录</div></div>';
  const max = Math.max.apply(null, entries.map(e => e[1])) || 1;
  for (const [s, min] of entries) {
    html += '<div class="subject-bar-row"><span class="subject-bar-name">' + escapeHtml(s) + '</span>';
    html += '<div class="subject-bar-track"><div class="subject-bar-fill" style="width:' + Math.max(2, Math.round(min / max * 100)) + '%;background:' + subjectColor(s) + '"></div></div>';
    html += '<span class="subject-bar-min">' + fmtMin(min) + '</span></div>';
  }
  return html + '</div>';
}

function renderResultTimeline(dateStr, stats) {
  const tasks = Data.getTasks();
  const checkinByPlan = {};
  for (const k of stats.checkins) checkinByPlan[k.planId] = k;

  let html = '<div class="card result-timeline-wrap"><h3>学习成果</h3>';
  if (!stats.blocks.length && !stats.checkins.length) {
    return html + '<div class="empty"><div class="empty-icon">🌱</div><p>这一天还没有学习记录</p></div></div>';
  }

  html += '<div class="result-timeline">';
  for (const b of stats.blocks) {
    const done = !!b.done;
    const rec = checkinByPlan[b.id];
    const actual = done ? (Number(b.actualMinutes) || (rec ? Number(rec.actualMinutes) : 0) || 0) : 0;
    const planned = Math.max(0, timeToMinutes(b.end) - timeToMinutes(b.start));
    const note = rec && rec.note ? rec.note : '';
    const color = subjectColor(b.subject);
    const title = blockTitle(b, tasks);
    html += '<div class="result-item ' + (done ? 'is-done' : 'is-missed') + '" data-block="' + b.id + '" style="--subject-color:' + color + '">';
    html += '<div class="result-dot"></div>';
    html += '<div class="result-item-body">';
    html += '<div class="result-item-top"><span class="result-time">' + b.start + '–' + b.end + '</span>';
    html += '<span class="result-subject" style="color:' + color + '">' + escapeHtml(b.subject || '学习') + '</span>';
    html += '<span class="result-min">' + (done ? '实际 ' + fmtMin(actual) + ' / 计划 ' + fmtMin(planned) : '计划 ' + fmtMin(planned) + ' · 未完成') + '</span></div>';
    html += '<div class="result-item-title">' + escapeHtml(title) + '</div>';
    if (note) html += '<div class="result-note">「' + escapeHtml(note) + '」</div>';
    html += '</div></div>';
  }

  const blockIds = new Set(stats.blocks.map(b => b.id));
  for (const k of stats.checkins) {
    if (blockIds.has(k.planId)) continue;
    html += '<div class="result-item is-done" style="--subject-color:' + subjectColor('其他') + '">';
    html += '<div class="result-dot"></div><div class="result-item-body"><div class="result-item-top">';
    html += '<span class="result-time">—</span><span class="result-subject">其他</span><span class="result-min">实际 ' + fmtMin(k.actualMinutes || 0) + '</span></div>';
    html += '<div class="result-item-title">学习打卡</div>';
    if (k.note) html += '<div class="result-note">「' + escapeHtml(k.note) + '」</div>';
    html += '</div></div>';
  }
  html += '</div></div>';
  return html;
}

function renderBadgeGrid() {
  const unlocked = new Set(Data.getAchievements().map(a => a.id));
  let html = '<div class="card badge-card"><div class="card-head"><h3>成就</h3><span class="muted">' + unlocked.size + ' / ' + BADGE_DEFS.length + '</span></div><div class="badge-grid">';
  for (const def of BADGE_DEFS) {
    const on = unlocked.has(def.id);
    html += '<div class="badge' + (on ? ' is-unlocked' : '') + '" title="' + escapeHtml(def.desc) + '">';
    html += '<div class="badge-icon">' + def.icon + '</div>';
    html += '<div class="badge-title">' + escapeHtml(def.title) + '</div>';
    html += '<div class="badge-desc">' + escapeHtml(def.desc) + '</div>';
    html += '</div>';
  }
  return html + '</div></div>';
}

function showToast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
  }, 3200);
}

function notifyAchievements(newly) {
  if (!newly || !newly.length) return;
  if (newly.length === 1) showToast('🏆 解锁成就：' + newly[0].title);
  else showToast('🏆 解锁 ' + newly.length + ' 个成就：' + newly.slice(0, 2).map(b => b.title).join('、') + (newly.length > 2 ? '…' : ''));
}

document.getElementById('btn-day-prev').addEventListener('click', () => {
  currentDay = addDays(currentDay, -1);
  weekMonday = getMonday(strToDate(currentDay));
  renderToday();
});
document.getElementById('btn-day-next').addEventListener('click', () => {
  currentDay = addDays(currentDay, 1);
  weekMonday = getMonday(strToDate(currentDay));
  renderToday();
});

document.querySelectorAll('#day-mode .seg-btn').forEach(b => {
  b.addEventListener('click', () => {
    dayMode = b.dataset.dayMode;
    renderToday();
  });
});

// —— 优先级星级 ——
function updateStarPicker(id, value) {
  document.querySelectorAll('#' + id + ' [data-priority]').forEach(b => {
    b.classList.toggle('active', Number(b.dataset.priority) <= value);
  });
}

document.getElementById('goal-priority').addEventListener('click', (e) => {
  const b = e.target.closest('[data-priority]');
  if (!b) return;
  goalPriority = Number(b.dataset.priority);
  updateStarPicker('goal-priority', goalPriority);
});
document.getElementById('todo-priority').addEventListener('click', (e) => {
  const b = e.target.closest('[data-priority]');
  if (!b) return;
  todoPriority = Number(b.dataset.priority);
  updateStarPicker('todo-priority', todoPriority);
});

// —— 目标 ——
const goalForm = document.getElementById('goal-form');
const goalFormTitle = document.getElementById('goal-form-title');

function setGoalType(type) {
  goalType = type;
  document.querySelectorAll('#goal-form .seg-btn[data-type]').forEach(b => {
    b.classList.toggle('active', b.dataset.type === type);
  });
  document.getElementById('goal-unit-field').hidden = type !== 'duration';
  document.getElementById('goal-unit-count-field').hidden = type !== 'count';
  document.getElementById('goal-mpu-field').hidden = type !== 'count';
  const totalEl = document.getElementById('goal-total');
  totalEl.step = type === 'count' ? '1' : '0.5';
  if (type === 'count') {
    document.getElementById('goal-unit-count').placeholder = '如：套 / 道 / 个';
  }
}

document.querySelectorAll('#goal-form .seg-btn[data-type]').forEach(b => {
  b.addEventListener('click', () => setGoalType(b.dataset.type));
});

document.getElementById('goal-week').addEventListener('click', () => {
  const r = thisWeekRange();
  document.getElementById('goal-start').value = r.start;
  document.getElementById('goal-end').value = r.end;
});
document.getElementById('goal-month').addEventListener('click', () => {
  const r = thisMonthRange();
  document.getElementById('goal-start').value = r.start;
  document.getElementById('goal-end').value = r.end;
});

function openGoalForm(goal) {
  editingGoalId = goal ? goal.id : null;
  goalFormTitle.textContent = goal ? '编辑目标' : '新建目标';
  document.getElementById('goal-subject').value = goal ? goal.subject : '';
  setGoalType(goal ? goal.type : 'duration');
  document.getElementById('goal-total').value = goal ? goal.total : '';
  goalPriority = goal ? (Number(goal.priority) || 2) : 2;
  updateStarPicker('goal-priority', goalPriority);
  if (goal && goal.type === 'count') {
    document.getElementById('goal-unit-count').value = goal.unit || '';
  } else {
    document.getElementById('goal-unit-count').value = '';
  }
  document.getElementById('goal-unit').value = goal && goal.unit === '分钟' ? '分钟' : '小时';
  document.getElementById('goal-minutes-per-unit').value = goal && goal.minutesPerUnit ? goal.minutesPerUnit : '';
  const r = thisWeekRange();
  document.getElementById('goal-start').value = goal ? goal.startDate : r.start;
  document.getElementById('goal-end').value = goal ? goal.endDate : r.end;
  document.getElementById('goal-outline').value = goal ? (goal.outline || '') : '';
  document.getElementById('btn-cancel-goal').hidden = false;
  goalForm.hidden = false;
}

function resetGoalForm() {
  editingGoalId = null;
  goalForm.hidden = true;
  goalForm.reset();
  document.getElementById('btn-cancel-goal').hidden = true;
  goalPriority = 2;
  updateStarPicker('goal-priority', 2);
  setGoalType('duration');
}

document.getElementById('btn-new-goal').addEventListener('click', () => openGoalForm(null));
document.getElementById('btn-cancel-goal').addEventListener('click', resetGoalForm);

goalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const subject = document.getElementById('goal-subject').value.trim();
  const total = Number(document.getElementById('goal-total').value);
  const startDate = document.getElementById('goal-start').value;
  const endDate = document.getElementById('goal-end').value;
  const outline = document.getElementById('goal-outline').value.trim();
  const type = goalType;

  let unit;
  let minutesPerUnit = null;
  if (type === 'count') {
    unit = document.getElementById('goal-unit-count').value.trim() || '个';
    minutesPerUnit = Number(document.getElementById('goal-minutes-per-unit').value);
  } else {
    unit = document.getElementById('goal-unit').value || '小时';
  }

  if (!subject) { alert('请填写科目'); return; }
  if (!total || total <= 0) { alert('请填写大于 0 的总量'); return; }
  if (type === 'count' && (!minutesPerUnit || minutesPerUnit <= 0)) { alert('数量类目标请填写每单位预计分钟'); return; }
  if (!startDate || !endDate) { alert('请填写时间段'); return; }
  if (endDate < startDate) { alert('结束日期不能早于开始日期'); return; }

  const goals = Data.getGoals();
  if (editingGoalId) {
    const g = goals.find(x => x.id === editingGoalId);
    if (g) Object.assign(g, { subject, type, total, unit, startDate, endDate, priority: goalPriority, minutesPerUnit, outline });
  } else {
    goals.push({
      id: 'g' + Date.now(),
      subject, type, total, unit, startDate, endDate,
      priority: goalPriority,
      minutesPerUnit,
      doneMinutes: 0,
      outline,
    });
  }
  Data.setGoals(goals);
  resetGoalForm();
  renderGoals();
});

function deleteGoal(goalId) {
  const g = Data.getGoals().find(x => x.id === goalId);
  if (!g) return;
  if (!confirm('删除目标「' + g.subject + '」？其子任务和未完成的学习块会一起移除，已完成记录保留。')) return;
  const tasks = Data.getTasks();
  const goalTaskIds = tasks.filter(t => t.parentType === 'goal' && t.parentId === goalId).map(t => t.id);
  const plan = Data.getPlan().filter(p => {
    if (p.done) return true;
    if (p.goalId === goalId) return false;
    if (p.taskId && goalTaskIds.includes(p.taskId)) return false;
    return true;
  });
  Data.setPlan(plan);
  Data.setTasks(tasks.filter(t => !(t.parentType === 'goal' && t.parentId === goalId)));
  Data.setGoals(Data.getGoals().filter(x => x.id !== goalId));
  renderAfterChange();
}

function renderGoals() {
  const goals = Data.getGoals();
  const tasks = Data.getTasks();
  const plan = Data.getPlan();
  const now = nowInfo();
  const list = document.getElementById('goal-list');

  if (goals.length === 0) {
    list.innerHTML = '<div class="empty"><div class="empty-icon">🎯</div><p>还没有目标，点上方「新建目标」添加</p></div>';
    return;
  }

  let html = '';
  for (const g of goals) {
    const total = goalTotalMinutes(g);
    const done = Number(g.doneMinutes) || 0;
    const pct = total > 0 ? clamp(done / total * 100, 0, 100) : 0;
    const covered = goalCoveredMinutes(g, tasks);
    const undecomp = goalUndecomposedMinutes(g, tasks);
    const covPct = total > 0 ? clamp(covered / total * 100, 0, 100) : 0;
    const rows = taskRowsHtml('goal', g.id, tasks, plan, now);
    const splitDisabled = undecomp <= 0;
    let covText;
    let covClass;
    if (undecomp > 0) {
      covText = '还有 ' + fmtMin(undecomp) + ' 未拆分';
      covClass = 'warn';
    } else if (covered > total + 1) {
      covText = '已超出 ' + fmtMin(covered - total);
      covClass = 'warn';
    } else {
      covText = '已拆完';
      covClass = 'muted';
    }

    html += '<div class="card goal-item">';
    html += '<div class="goal-item-top"><span class="goal-subject">' + escapeHtml(g.subject) + '</span>';
    html += '<span class="goal-top-right"><span class="goal-stars">' + starText(g.priority) + '</span><span class="goal-badge">' + (g.type === 'duration' ? '时长' : '数量') + '</span></span></div>';
    html += '<div class="goal-desc">' + g.total + ' ' + escapeHtml(g.unit) + '</div>';
    html += '<div class="goal-period">' + g.startDate + ' 至 ' + g.endDate + '</div>';
    html += '<div class="progress"><div class="progress-bar" style="width:' + pct + '%"></div></div>';
    html += '<div class="goal-item-bottom"><span class="goal-meta">已完成 ' + escapeHtml(goalDoneText(g)) + '</span>';
    html += '<span><button type="button" class="btn-edit" data-action="goal-edit" data-goal="' + g.id + '">编辑</button><button type="button" class="btn-del" data-action="goal-delete" data-goal="' + g.id + '">删除</button></span></div>';
    html += '<div class="coverage"><div class="coverage-line"><span>已拆分 ' + escapeHtml(goalCoveredText(g, tasks)) + '</span>';
    html += '<span class="' + covClass + '">' + covText + '</span></div>';
    html += '<div class="progress progress-sm"><div class="progress-bar" style="width:' + covPct + '%"></div></div></div>';
    html += '<div class="task-list">' + rows + '</div>';
    html += '<div class="goal-actions">';
    html += '<button type="button" class="btn-mini btn-accent" data-action="goal-split" data-goal="' + g.id + '"' + (splitDisabled ? ' disabled' : '') + '>' + (splitDisabled ? '已拆完' : '🤖 AI 拆分') + '</button>';
    html += '<button type="button" class="btn-mini" data-action="goal-add-task" data-goal="' + g.id + '">＋ 手动添加</button>';
    html += '</div></div>';
  }
  list.innerHTML = html;
}

function taskRowsHtml(parentType, parentId, tasks, plan, now) {
  const list = tasksOf(parentType, parentId, tasks);
  if (list.length === 0) return '<div class="task-empty">还没有子任务</div>';
  let html = '';
  list.forEach((t, i) => {
    const est = Number(t.estMinutes) || 0;
    const done = Number(t.doneMinutes) || 0;
    const rem = taskRemaining(t, plan, now);
    const planned = Math.max(0, est - done - rem);
    const finished = est > 0 && done >= est;
    html += '<div class="task-row">';
    html += '<div class="task-main"><div class="task-title' + (finished ? ' is-done' : '') + '">' + escapeHtml(t.title) + '</div>';
    html += '<div class="task-meta">预计 ' + fmtMin(est) + ' · ' + (done > 0 ? '已专注 ' + fmtMin(done) : '未开始') + (planned > 0 ? ' · 已排 ' + fmtMin(planned) : '') + '</div></div>';
    html += '<div class="task-actions">';
    html += '<button type="button" class="btn-icon" data-action="task-up" data-parent-type="' + parentType + '" data-parent-id="' + parentId + '" data-task="' + t.id + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>';
    html += '<button type="button" class="btn-icon" data-action="task-down" data-parent-type="' + parentType + '" data-parent-id="' + parentId + '" data-task="' + t.id + '"' + (i === list.length - 1 ? ' disabled' : '') + '>↓</button>';
    html += '<button type="button" class="btn-edit" data-action="task-edit" data-parent-type="' + parentType + '" data-parent-id="' + parentId + '" data-task="' + t.id + '">编辑</button>';
    html += '<button type="button" class="btn-del" data-action="task-delete" data-parent-type="' + parentType + '" data-parent-id="' + parentId + '" data-task="' + t.id + '"' + (done > 0 ? ' disabled title="已开始的任务不能删除"' : '') + '>删除</button>';
    html += '</div></div>';
  });
  return html;
}

// —— 待办 ——
const todoForm = document.getElementById('todo-form');
const todoSubmitBtn = document.getElementById('todo-submit-btn');

function resetTodoForm() {
  editingTodoId = null;
  todoForm.reset();
  todoSubmitBtn.textContent = '添加待办';
  todoPriority = 2;
  updateStarPicker('todo-priority', 2);
}

function fillTodoForm(td) {
  editingTodoId = td.id;
  document.getElementById('todo-title').value = td.title;
  document.getElementById('todo-subject').value = td.subject || '';
  document.getElementById('todo-due').value = td.dueDate || '';
  document.getElementById('todo-est').value = td.estMinutes || '';
  todoPriority = Number(td.priority) || 2;
  updateStarPicker('todo-priority', todoPriority);
  todoSubmitBtn.textContent = '保存修改';
  window.scrollTo(0, 0);
}

todoForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const title = document.getElementById('todo-title').value.trim();
  if (!title) { alert('请填写待办内容'); return; }
  const subject = document.getElementById('todo-subject').value.trim();
  const dueDate = document.getElementById('todo-due').value;
  const estMinutes = Number(document.getElementById('todo-est').value) || null;

  const todos = Data.getTodos();
  if (editingTodoId) {
    const td = todos.find(x => x.id === editingTodoId);
    if (td) Object.assign(td, { title, subject, dueDate, estMinutes, priority: todoPriority });
    const tasks = Data.getTasks();
    const auto = findReplaceableAutoTask(editingTodoId, tasks);
    if (auto) {
      auto.title = title;
      auto.estMinutes = estMinutes || 30;
      Data.setTasks(tasks);
    }
    Data.setTodos(todos);
    resetTodoForm();
  } else {
    const td = { id: 't' + Date.now(), title, subject, dueDate, estMinutes, priority: todoPriority, done: false };
    todos.push(td);
    Data.setTodos(todos);
    const tasks = Data.getTasks();
    tasks.push({
      id: 'k' + Date.now(),
      parentType: 'todo',
      parentId: td.id,
      title,
      estMinutes: estMinutes || 30,
      doneMinutes: 0,
      order: 1,
      source: 'auto',
      createdAt: Date.now(),
    });
    Data.setTasks(tasks);
    resetTodoForm();
  }
  renderTodos();
});

document.getElementById('todo-list').addEventListener('change', (e) => {
  if (!e.target.matches('input[data-todo-check]')) return;
  const todoId = e.target.dataset.todoCheck;
  const todos = Data.getTodos();
  const td = todos.find(x => x.id === todoId);
  if (!td) return;
  const ts = Data.getTasks().filter(t => t.parentType === 'todo' && t.parentId === todoId);
  if (ts.length) {
    e.target.checked = !e.target.checked;
    return;
  }
  td.done = e.target.checked;
  Data.setTodos(todos);
  renderTodos();
});

function deleteTodo(todoId) {
  const td = Data.getTodos().find(x => x.id === todoId);
  if (!td) return;
  if (!confirm('删除待办「' + td.title + '」？其子任务和未完成的学习块会一起移除，已完成记录保留。')) return;
  const tasks = Data.getTasks();
  const taskIds = tasks.filter(t => t.parentType === 'todo' && t.parentId === todoId).map(t => t.id);
  const plan = Data.getPlan().filter(p => {
    if (p.done) return true;
    if (p.todoId === todoId) return false;
    if (p.taskId && taskIds.includes(p.taskId)) return false;
    return true;
  });
  Data.setPlan(plan);
  Data.setTasks(tasks.filter(t => !(t.parentType === 'todo' && t.parentId === todoId)));
  Data.setTodos(Data.getTodos().filter(x => x.id !== todoId));
  renderAfterChange();
}

function renderTodos() {
  const todos = Data.getTodos();
  const tasks = Data.getTasks();
  const plan = Data.getPlan();
  const now = nowInfo();
  const list = document.getElementById('todo-list');

  if (todos.length === 0) {
    list.innerHTML = '<div class="empty"><div class="empty-icon">✅</div><p>还没有待办</p></div>';
    return;
  }

  let html = '';
  for (const td of todos) {
    const tdTasks = tasksOf('todo', td.id, tasks);
    const hasTasks = tdTasks.length > 0;
    const allDone = hasTasks && tdTasks.every(taskDone);
    const isDone = hasTasks ? allDone : !!td.done;
    const doneCount = tdTasks.filter(taskDone).length;
    const replaceable = hasTasks ? findReplaceableAutoTask(td.id, tasks) : null;
    const undecomp = todoUndecomposedMinutes(td, tasks);
    const canSplit = !!replaceable || undecomp > 0;
    const covered = todoCoveredMinutes(td, tasks);
    const tdTotal = todoTotalMinutes(td);

    const meta = [];
    if (td.subject) meta.push(escapeHtml(td.subject));
    if (td.dueDate) meta.push('截止 ' + td.dueDate);
    if (td.estMinutes) meta.push('约 ' + td.estMinutes + ' 分钟');
    if (hasTasks) {
      meta.push(doneCount + '/' + tdTasks.length + ' 子任务完成');
      meta.push('已拆分 ' + fmtMin(covered) + ' / ' + fmtMin(tdTotal));
      if (covered < tdTotal) meta.push('还差 ' + fmtMin(tdTotal - covered));
      else if (covered > tdTotal) meta.push('超出 ' + fmtMin(covered - tdTotal));
    }

    html += '<div class="card todo-item' + (isDone ? ' is-done' : '') + '">';
    html += '<div class="todo-item-top"><label class="todo-check">';
    if (hasTasks) {
      html += '<input type="checkbox"' + (allDone ? ' checked' : '') + ' disabled title="完成状态由子任务决定">';
    } else {
      html += '<input type="checkbox" data-todo-check="' + td.id + '"' + (td.done ? ' checked' : '') + '>';
    }
    html += '<span class="todo-title">' + escapeHtml(td.title) + '</span></label>';
    html += '<span class="goal-stars">' + starText(td.priority) + '</span></div>';
    if (meta.length) html += '<div class="todo-meta">' + meta.join(' · ') + '</div>';
    if (hasTasks) html += '<div class="task-list todo-task-list">' + taskRowsHtml('todo', td.id, tasks, plan, now) + '</div>';
    html += '<div class="todo-actions">';
    html += '<button type="button" class="btn-edit" data-action="todo-split" data-todo="' + td.id + '"' + (canSplit ? '' : ' disabled') + '>AI 拆分</button>';
    html += '<button type="button" class="btn-edit" data-action="todo-add-task" data-todo="' + td.id + '">＋ 任务</button>';
    html += '<button type="button" class="btn-edit" data-action="todo-edit" data-todo="' + td.id + '">编辑</button>';
    html += '<button type="button" class="btn-del" data-action="todo-delete" data-todo="' + td.id + '">删除</button>';
    html += '</div></div>';
  }
  list.innerHTML = html;
}

// —— 任务 ——
function findReplaceableAutoTask(todoId, tasks) {
  tasks = tasks || Data.getTasks();
  const siblings = tasks.filter(t => t.parentType === 'todo' && t.parentId === todoId);
  if (siblings.length !== 1) return null;
  const t = siblings[0];
  if (t.source !== 'auto') return null;
  if ((Number(t.doneMinutes) || 0) > 0) return null;
  if (plannedMinutes(t.id, Data.getPlan(), nowInfo()) > 0) return null;
  return t;
}

function openTaskForm(parentType, parentId, taskId) {
  const task = taskId ? Data.getTasks().find(t => t.id === taskId) : null;
  const parent = parentType === 'goal'
    ? Data.getGoals().find(g => g.id === parentId)
    : Data.getTodos().find(t => t.id === parentId);
  const parentLabel = parentType === 'goal' ? (parent ? parent.subject : '目标') : (parent ? parent.title : '待办');
  const est = task ? task.estMinutes : (Data.getSettings().blockMinutes || 50);

  openSheet(
    '<form id="task-form" class="form sheet-form">' +
      '<div class="sheet-head"><div class="sheet-title">' + (task ? '编辑任务' : '新建任务') + '</div><button type="button" class="sheet-close" data-action="close">×</button></div>' +
      '<div class="sheet-sub">' + escapeHtml(parentLabel) + '</div>' +
      '<label class="field"><span>任务内容</span><input id="task-title-input" type="text" value="' + escapeHtml(task ? task.title : '') + '" placeholder="如：第 3 章极限 · 做 10 道题" /></label>' +
      '<label class="field"><span>预计分钟</span><input id="task-minutes-input" type="number" min="5" max="600" step="1" value="' + est + '" /></label>' +
      '<button type="submit" class="btn-primary">保存</button>' +
    '</form>',
    { type: 'task-form', parentType, parentId, taskId: task ? task.id : null }
  );
}

function saveTaskForm() {
  const s = sheetState;
  if (!s || s.type !== 'task-form') return;
  const title = document.getElementById('task-title-input').value.trim();
  const estMinutes = Number(document.getElementById('task-minutes-input').value);
  if (!title) { alert('请填写任务内容'); return; }
  if (!estMinutes || estMinutes < 5 || estMinutes > 600) { alert('预计分钟请在 5–600 之间'); return; }

  let tasks = Data.getTasks();
  if (s.taskId) {
    const t = tasks.find(x => x.id === s.taskId);
    if (t) {
      const planned = plannedMinutes(t.id, Data.getPlan(), nowInfo());
      const done = Number(t.doneMinutes) || 0;
      if (estMinutes < done + planned) {
        alert('预计分钟不能小于已做 + 已排（' + fmtMin(done + planned) + '）');
        return;
      }
      t.title = title;
      t.estMinutes = estMinutes;
      if (t.source === 'auto') t.source = 'manual';
    }
  } else {
    // 给待办手动加任务时，若只有一个未开始的自动任务，先替换掉，避免重复覆盖
    if (s.parentType === 'todo') {
      const rep = findReplaceableAutoTask(s.parentId, tasks);
      if (rep) tasks = tasks.filter(x => x.id !== rep.id);
    }
    const siblings = tasks.filter(t => t.parentType === s.parentType && t.parentId === s.parentId);
    const maxOrder = siblings.reduce((m, t) => Math.max(m, Number(t.order) || 0), 0);
    tasks.push({
      id: 'k' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      parentType: s.parentType,
      parentId: s.parentId,
      title,
      estMinutes,
      doneMinutes: 0,
      order: maxOrder + 1,
      source: 'manual',
      createdAt: Date.now(),
    });
  }
  Data.setTasks(tasks);
  closeSheet();
  renderGoals();
  renderTodos();
}

function deleteTask(taskId) {
  const task = Data.getTasks().find(t => t.id === taskId);
  if (!task) return;
  if ((Number(task.doneMinutes) || 0) > 0) { alert('已开始的任务不能删除'); return; }
  const related = Data.getPlan().filter(p => p.taskId === taskId && !p.done);
  if (related.length && !confirm('该任务已安排 ' + related.length + ' 个学习块，删除会一并移除，继续？')) return;
  Data.setPlan(Data.getPlan().filter(p => !(p.taskId === taskId && !p.done)));
  Data.setTasks(Data.getTasks().filter(t => t.id !== taskId));
  if (task.parentType === 'todo') syncTodoDone(task.parentId);
  renderAfterChange();
}

function moveTask(taskId, dir) {
  const tasks = Data.getTasks();
  const task = tasks.find(t => t.id === taskId);
  if (!task) return;
  const siblings = tasks
    .filter(t => t.parentType === task.parentType && t.parentId === task.parentId)
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const i = siblings.findIndex(t => t.id === taskId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= siblings.length) return;
  const tmp = siblings[i].order;
  siblings[i].order = siblings[j].order;
  siblings[j].order = tmp;
  siblings.forEach((t, idx) => { t.order = idx + 1; });
  Data.setTasks(tasks);
  renderGoals();
  renderTodos();
}

// —— AI 拆分 ——
function openSplitSheet(parentType, parentId) {
  const tasks = Data.getTasks();
  const parent = parentType === 'goal'
    ? Data.getGoals().find(g => g.id === parentId)
    : Data.getTodos().find(t => t.id === parentId);
  if (!parent) return;

  const replaceable = parentType === 'todo' ? findReplaceableAutoTask(parentId, tasks) : null;
  let undecomp = parentType === 'goal'
    ? goalUndecomposedMinutes(parent, tasks)
    : todoUndecomposedMinutes(parent, tasks);
  if (replaceable) undecomp = todoTotalMinutes(parent);

  if (undecomp <= 0 && !replaceable) {
    alert('已经拆完了，若想重新拆分，请先删除未开始的任务');
    return;
  }

  const hasKey = !!Data.getSettings().apiKey;
  const label = parentType === 'goal' ? parent.subject : parent.title;
  const state = { type: 'split', parentType, parentId, undecomp, replaceableId: replaceable ? replaceable.id : null };

  let html = '<div class="sheet-head"><div class="sheet-title">拆分任务</div><button type="button" class="sheet-close" data-action="close">×</button></div>';
  html += '<div class="sheet-sub">' + escapeHtml(label) + ' · 剩余未拆分 ' + fmtMin(undecomp) + '</div>';
  if (replaceable) html += '<div class="sheet-note">AI 拆分将替换当前未开始的自动任务</div>';
  if (hasKey) {
    html += '<button type="button" class="btn-ai" data-action="split-ai">🤖 AI 拆分</button>';
  } else {
    html += '<div class="sheet-note">未填写 API Key，可手动添加任务，或先去设置里填写。</div>';
    html += '<button type="button" class="btn-secondary" data-action="go-settings">去设置 API Key</button>';
  }
  html += '<div id="split-status" class="sheet-note"></div>';
  html += '<div id="split-preview"></div>';
  html += '<button type="button" class="btn-secondary" data-action="split-manual">＋ 手动添加任务</button>';

  openSheet(html, state);
}

async function runSplitAi() {
  const s = sheetState;
  if (!s || s.type !== 'split') return;
  const btn = document.querySelector('[data-action="split-ai"]');
  const status = document.getElementById('split-status');
  if (btn) { btn.disabled = true; btn.textContent = '🤖 拆分中…'; }
  if (status) { status.textContent = 'AI 拆分中，请稍候…'; status.classList.remove('warn'); }

  try {
    const tasks = Data.getTasks();
    const parent = s.parentType === 'goal'
      ? Data.getGoals().find(g => g.id === s.parentId)
      : Data.getTodos().find(t => t.id === s.parentId);
    if (!parent) throw new Error('找不到任务来源');

    const existing = tasks
      .filter(t => t.parentType === s.parentType && t.parentId === s.parentId && t.id !== s.replaceableId)
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
      .map(t => t.title);

    const opts = s.parentType === 'goal'
      ? {
          label: parent.subject,
          type: parent.type,
          total: parent.total,
          unit: parent.unit,
          minutesPerUnit: parent.minutesPerUnit,
          undecomp: s.undecomp,
          dueDate: parent.endDate,
          priority: parent.priority,
          outline: parent.outline || '',
          existingTitles: existing,
          blockMinutes: Data.getSettings().blockMinutes || 50,
        }
      : {
          label: parent.title,
          type: 'duration',
          total: todoTotalMinutes(parent),
          unit: '分钟',
          minutesPerUnit: null,
          undecomp: s.undecomp,
          dueDate: parent.dueDate || '',
          priority: parent.priority,
          outline: '',
          existingTitles: existing,
          blockMinutes: Data.getSettings().blockMinutes || 50,
        };

    const aiTasks = await decomposeTasks(opts);
    s.aiTasks = aiTasks;
    if (status) status.textContent = '';
    renderSplitPreview(aiTasks);
    if (btn) { btn.disabled = false; btn.textContent = '🤖 重新拆分'; }
  } catch (err) {
    console.error(err);
    if (status) {
      status.textContent = err && err.message === 'NO_KEY' ? '请先在设置里填写 API Key' : (err && err.message ? err.message : 'AI 拆分失败');
      status.classList.add('warn');
    }
    if (btn) { btn.disabled = false; btn.textContent = '🤖 AI 拆分'; }
  }
}

function renderSplitPreview(aiTasks) {
  const s = sheetState;
  if (!s || s.type !== 'split') return;
  const box = document.getElementById('split-preview');
  if (!box) return;
  if (!aiTasks.length) {
    box.innerHTML = '<div class="sheet-note warn">没有生成有效任务</div>';
    return;
  }
  let html = '<div class="preview-head"><span>拆分结果（可修改）</span><span id="split-total"></span></div>';
  aiTasks.forEach((t, i) => {
    html += '<div class="preview-row">' +
      '<input class="preview-title" type="text" value="' + escapeHtml(t.title) + '" />' +
      '<input class="preview-min" type="number" min="5" max="600" step="1" value="' + t.minutes + '" />' +
      '<button type="button" class="btn-del" data-action="split-remove">删</button>' +
      '</div>';
  });
  html += '<div id="split-delta" class="sheet-note"></div>';
  html += '<button type="button" class="btn-primary" data-action="split-confirm">确认添加</button>';
  box.innerHTML = html;
  updatePreviewTotal();
}

function updatePreviewTotal() {
  const s = sheetState;
  if (!s || s.type !== 'split') return;
  const mins = Array.from(document.querySelectorAll('#split-preview .preview-min'))
    .reduce((sum, el) => sum + (Number(el.value) || 0), 0);
  const totalEl = document.getElementById('split-total');
  if (totalEl) totalEl.textContent = '共 ' + fmtMin(mins);
  const deltaEl = document.getElementById('split-delta');
  if (deltaEl) {
    const diff = mins - s.undecomp;
    if (Math.abs(diff) > Math.max(30, s.undecomp * 0.2)) {
      deltaEl.textContent = '注意：总时长与剩余量差 ' + fmtMin(Math.abs(diff)) + '，请检查';
      deltaEl.classList.add('warn');
    } else {
      deltaEl.textContent = '';
      deltaEl.classList.remove('warn');
    }
  }
}

function confirmSplit() {
  const s = sheetState;
  if (!s || s.type !== 'split') return;
  const rows = Array.from(document.querySelectorAll('#split-preview .preview-row'));
  const items = [];
  for (const row of rows) {
    const title = row.querySelector('.preview-title').value.trim();
    const minutes = Number(row.querySelector('.preview-min').value);
    if (!title || !minutes || minutes < 5) { alert('请检查每个任务的标题和分钟数'); return; }
    items.push({ title, minutes });
  }
  if (!items.length) { alert('至少保留一条任务'); return; }

  let tasks = Data.getTasks();
  if (s.replaceableId) tasks = tasks.filter(t => t.id !== s.replaceableId);
  const siblings = tasks.filter(t => t.parentType === s.parentType && t.parentId === s.parentId);
  const maxOrder = siblings.reduce((m, t) => Math.max(m, Number(t.order) || 0), 0);
  items.forEach((it, i) => {
    tasks.push({
      id: 'k' + Date.now() + '-' + i + '-' + Math.random().toString(36).slice(2, 5),
      parentType: s.parentType,
      parentId: s.parentId,
      title: it.title,
      estMinutes: it.minutes,
      doneMinutes: 0,
      order: maxOrder + i + 1,
      source: 'ai',
      createdAt: Date.now(),
    });
  });
  Data.setTasks(tasks);
  closeSheet();
  renderGoals();
  renderTodos();
}

// —— 任务选择 / 入槽 ——
function openTaskPicker(dateStr, startMin, endMin, replaceBlockId) {
  const now = nowInfo();
  const groups = buildPool(Data.getGoals(), Data.getTodos(), Data.getTasks(), Data.getPlan(), now);
  const state = { type: 'picker', dateStr, startMin, endMin, replaceBlockId: replaceBlockId || null, groups, selected: null };
  if (groups.length === 0) {
    openSheet(
      '<div class="sheet-head"><div class="sheet-title">安排学习</div><button type="button" class="sheet-close" data-action="close">×</button></div>' +
      '<div class="sheet-sub">' + minutesToTime(startMin) + '–' + minutesToTime(endMin) + ' · 可用 ' + fmtMin(endMin - startMin) + '</div>' +
      '<div class="empty"><div class="empty-icon">📚</div><p>没有可安排的任务</p><p class="empty-sub">先去「目标 / 待办」添加或拆分任务</p></div>',
      state
    );
    return;
  }
  openSheet('', state);
  renderPickerList();
}

function renderPickerList() {
  const s = sheetState;
  if (!s || s.type !== 'picker') return;
  const title = s.replaceBlockId ? '更换任务' : '安排学习';
  let html = '<div class="sheet-head"><div class="sheet-title">' + title + '</div><button type="button" class="sheet-close" data-action="close">×</button></div>';
  html += '<div class="sheet-sub">' + minutesToTime(s.startMin) + '–' + minutesToTime(s.endMin) + ' · 可用 ' + fmtMin(s.endMin - s.startMin) + '</div>';

  for (const g of s.groups) {
    const overdue = g.dueDate && g.dueDate < nowInfo().date;
    html += '<div class="pool-group">';
    html += '<div class="pool-head"><span class="pool-stars">' + starText(g.priority) + '</span><span class="pool-label">' + escapeHtml(g.label) + '</span>';
    html += '<span class="pool-meta">剩余 ' + fmtMin(g.remaining) + ' · ' + (g.dueDate ? (overdue ? '<span class="warn">已过期 ' + g.dueDate + '</span>' : '截止 ' + g.dueDate) : '未设截止') + '</span></div>';
    for (const it of g.items) {
      html += '<button type="button" class="pool-item" data-action="pick-item" data-item="' + it.id + '">' +
        '<span class="pool-title">' + escapeHtml(it.title) + '</span>' +
        '<span class="pool-item-meta">剩余 ' + fmtMin(it.remaining) + '</span>' +
        '</button>';
    }
    html += '</div>';
  }
  document.getElementById('sheet').innerHTML = html;
}

function renderPickerConfig(item) {
  const s = sheetState;
  if (!s || s.type !== 'picker') return;
  s.selected = item;
  const settings = Data.getSettings();
  const maxDur = Math.min(item.remaining, s.endMin - s.startMin);
  const defDur = Math.max(1, Math.min(item.remaining, settings.blockMinutes || 50, s.endMin - s.startMin));

  let html = '<div class="sheet-head"><div class="sheet-title">安排「' + escapeHtml(item.title) + '」</div><button type="button" class="sheet-close" data-action="close">×</button></div>';
  html += '<div class="sheet-sub">任务剩余 ' + fmtMin(item.remaining) + ' · 空档 ' + fmtMin(s.endMin - s.startMin) + '</div>';
  html += '<label class="field"><span>本次时长（分钟）</span><input id="pick-minutes" type="number" min="1" max="' + maxDur + '" step="1" value="' + defDur + '" /></label>';
  html += '<div class="quick-row">';
  html += '<button type="button" class="quick-btn" data-action="pick-quick" data-min="25">25</button>';
  html += '<button type="button" class="quick-btn" data-action="pick-quick" data-min="50">50</button>';
  html += '<button type="button" class="quick-btn" data-action="pick-quick" data-min="90">90</button>';
  html += '<button type="button" class="quick-btn" data-action="pick-quick" data-min="all">全部剩余</button>';
  html += '<button type="button" class="quick-btn" data-action="pick-quick" data-min="fill">填满空档</button>';
  html += '</div>';
  html += '<label class="field"><span>开始时间</span><input id="pick-start" type="time" value="' + minutesToTime(s.startMin) + '" /></label>';
  html += '<div id="pick-preview" class="pick-preview"></div>';
  html += '<button type="button" id="pick-confirm" class="btn-primary" data-action="pick-confirm">放入时间表</button>';
  html += '<button type="button" class="btn-secondary" data-action="pick-back">← 返回任务列表</button>';
  document.getElementById('sheet').innerHTML = html;
  updatePickPreview();
}

function updatePickPreview() {
  const s = sheetState;
  if (!s || s.type !== 'picker' || !s.selected) return;
  const minEl = document.getElementById('pick-minutes');
  const startEl = document.getElementById('pick-start');
  const preview = document.getElementById('pick-preview');
  const confirmBtn = document.getElementById('pick-confirm');
  if (!minEl || !startEl || !preview) return;

  const mins = parseInt(minEl.value, 10);
  const start = startEl.value;
  let error = '';
  if (!start) error = '请选择开始时间';
  else if (!mins || mins < 1) error = '请输入有效时长';
  else if (mins > s.selected.remaining) error = '超过任务剩余分钟';
  else {
    const startMin = timeToMinutes(start);
    const endMin = startMin + mins;
    if (startMin < s.startMin) error = '开始时间早于空档';
    else if (endMin > s.endMin) error = '超出所选空档';
    else {
      const conflict = hasConflict(s.dateStr, startMin, endMin, s.replaceBlockId);
      if (conflict) error = conflict;
      else preview.textContent = '预计 ' + minutesToTime(startMin) + '–' + minutesToTime(endMin);
    }
  }
  if (error) preview.textContent = error;
  preview.classList.toggle('warn', !!error);
  if (confirmBtn) confirmBtn.disabled = !!error;
}

function confirmPlacement() {
  const s = sheetState;
  if (!s || s.type !== 'picker' || !s.selected) return;
  const mins = parseInt(document.getElementById('pick-minutes').value, 10);
  const start = document.getElementById('pick-start').value;
  if (!start || !mins || mins < 1) { alert('请输入有效时长'); return; }
  if (mins > s.selected.remaining) { alert('超过任务剩余分钟'); return; }
  const startMin = timeToMinutes(start);
  const endMin = startMin + mins;
  if (startMin < s.startMin || endMin > s.endMin) { alert('时间应在所选空档内'); return; }
  const conflict = hasConflict(s.dateStr, startMin, endMin, s.replaceBlockId);
  if (conflict) { alert(conflict); return; }

  placeBlock(s.dateStr, startMin, endMin, s.selected, s.replaceBlockId);
  closeSheet();
  renderAfterChange();
}

function hasConflict(dateStr, startMin, endMin, ignoreBlockId) {
  if (endMin <= startMin) return '结束时间要晚于开始时间';
  const settings = Data.getSettings();
  const dayStart = timeToMinutes(settings.dayStart);
  const dayEnd = timeToMinutes(settings.dayEnd);
  if (startMin < dayStart || endMin > dayEnd) return '超出每日可学习时间';

  const busy = [];
  const schedule = Data.getClassSchedule();
  const wd = getWeekday(strToDate(dateStr));
  for (const c of schedule) {
    if (c.day === wd) busy.push([timeToMinutes(c.start), timeToMinutes(c.end), '课程']);
  }
  for (const e of Data.getEvents()) {
    if (e.date === dateStr) busy.push([timeToMinutes(e.start), timeToMinutes(e.end), '临时安排']);
  }
  for (const b of Data.getPlan()) {
    if (b.date === dateStr && b.id !== ignoreBlockId) {
      busy.push([timeToMinutes(b.start), timeToMinutes(b.end), '学习块']);
    }
  }
  for (const [s, e, label] of busy) {
    if (startMin < e && endMin > s) return '与已有' + label + '时间重叠';
  }
  return '';
}

function ensureTaskForItem(item) {
  if (item.kind === 'task') {
    const t = Data.getTasks().find(x => x.id === item.id);
    return t || null;
  }
  const tasks = Data.getTasks();
  const siblings = tasks.filter(t => t.parentType === item.parentType && t.parentId === item.parentId);
  const maxOrder = siblings.reduce((m, t) => Math.max(m, Number(t.order) || 0), 0);
  const task = {
    id: 'k' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
    parentType: item.parentType,
    parentId: item.parentId,
    title: item.title,
    estMinutes: item.remaining,
    doneMinutes: 0,
    order: maxOrder + 1,
    source: 'virtual',
    createdAt: Date.now(),
  };
  tasks.push(task);
  Data.setTasks(tasks);
  return task;
}

function placeBlock(dateStr, startMin, endMin, item, replaceBlockId) {
  const task = ensureTaskForItem(item);
  if (!task) return;
  let subject = '';
  let goalId = null;
  let todoId = null;
  if (task.parentType === 'goal') {
    const g = Data.getGoals().find(x => x.id === task.parentId);
    subject = g ? g.subject : '';
    goalId = task.parentId;
  } else {
    const td = Data.getTodos().find(x => x.id === task.parentId);
    subject = td ? (td.subject || '待办') : '待办';
    todoId = task.parentId;
  }

  const plan = Data.getPlan();
  const start = minutesToTime(startMin);
  const end = minutesToTime(endMin);
  if (replaceBlockId) {
    const b = plan.find(x => x.id === replaceBlockId);
    if (b && !b.done) {
      b.start = start;
      b.end = end;
      b.taskId = task.id;
      b.title = task.title;
      b.subject = subject;
      b.goalId = goalId;
      b.todoId = todoId;
    }
  } else {
    plan.push({
      id: 'p' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
      date: dateStr,
      start,
      end,
      taskId: task.id,
      title: task.title,
      subject,
      goalId,
      todoId,
      done: false,
      actualMinutes: null,
      locked: true,
    });
  }
  Data.setPlan(plan);
}

// —— 已排块操作 ——
function openBlockSheet(blockId) {
  const b = Data.getPlan().find(x => x.id === blockId);
  if (!b) return;
  const tasks = Data.getTasks();
  const title = blockTitle(b, tasks);
  const state = { type: 'block', blockId };
  let html = '<div class="sheet-head"><div class="sheet-title">' + escapeHtml(title) + '</div><button type="button" class="sheet-close" data-action="close">×</button></div>';
  html += '<div class="sheet-sub">' + b.date + ' · ' + b.start + '–' + b.end + (b.subject ? ' · ' + escapeHtml(b.subject) : '') + '</div>';
  if (b.done) {
    const rec = Data.getCheckins().find(k => k.planId === b.id);
    html += '<div class="sheet-note">已打卡 · 实际学习 ' + fmtMin(b.actualMinutes || 0) + '</div>';
    if (rec && rec.note) html += '<div class="block-note">「' + escapeHtml(rec.note) + '」</div>';
    html += '<button type="button" class="btn-secondary" data-action="block-checkin-edit">编辑打卡 / 备注</button>';
    html += '<button type="button" class="btn-secondary" data-action="block-uncheck">取消打卡</button>';
  } else {
    html += '<button type="button" class="btn-secondary" data-action="block-time">修改时间</button>';
    html += '<button type="button" class="btn-secondary" data-action="block-change">更换任务</button>';
    html += '<button type="button" class="btn-secondary danger" data-action="block-delete">删除这个学习块</button>';
  }
  openSheet(html, state);
}

function renderBlockTimeForm() {
  const s = sheetState;
  if (!s || s.type !== 'block') return;
  const b = Data.getPlan().find(x => x.id === s.blockId);
  if (!b) return;
  openSheet(
    '<form id="block-time-form" class="form sheet-form">' +
      '<div class="sheet-head"><div class="sheet-title">修改时间</div><button type="button" class="sheet-close" data-action="close">×</button></div>' +
      '<div class="sheet-sub">' + escapeHtml(blockTitle(b, Data.getTasks())) + '</div>' +
      '<label class="field"><span>开始时间</span><input id="block-start-input" type="time" value="' + b.start + '" /></label>' +
      '<label class="field"><span>结束时间</span><input id="block-end-input" type="time" value="' + b.end + '" /></label>' +
      '<button type="submit" class="btn-primary">保存</button>' +
    '</form>',
    { type: 'block', blockId: s.blockId }
  );
}

function saveBlockTime() {
  const s = sheetState;
  if (!s || s.type !== 'block') return;
  const start = document.getElementById('block-start-input').value;
  const end = document.getElementById('block-end-input').value;
  if (!start || !end) { alert('请填写开始和结束时间'); return; }
  const startMin = timeToMinutes(start);
  const endMin = timeToMinutes(end);
  const b = Data.getPlan().find(x => x.id === s.blockId);
  if (!b) return;
  const conflict = hasConflict(b.date, startMin, endMin, b.id);
  if (conflict) { alert(conflict); return; }
  b.start = start;
  b.end = end;
  Data.setPlan(Data.getPlan());
  closeSheet();
  renderAfterChange();
}

function deleteBlock(blockId) {
  const b = Data.getPlan().find(x => x.id === blockId);
  if (!b) return;
  if (b.done) { alert('已完成的块请先取消打卡'); return; }
  if (!confirm('删除这个学习块？任务会回到任务池，可重新安排。')) return;
  Data.setPlan(Data.getPlan().filter(x => x.id !== blockId));
  closeSheet();
  renderAfterChange();
}

// —— 打卡 ——
function toggleCheckin(blockId) {
  const b = Data.getPlan().find(x => x.id === blockId);
  if (!b) return;
  if (b.done) openBlockSheet(blockId);
  else openCheckinSheet(blockId, false);
}

function openCheckinSheet(blockId, editing) {
  const block = Data.getPlan().find(p => p.id === blockId);
  if (!block) return;
  const title = blockTitle(block, Data.getTasks());
  const rec = Data.getCheckins().find(k => k.planId === blockId);
  const minutes = editing
    ? (Number(rec ? rec.actualMinutes : block.actualMinutes) || 0)
    : Math.max(1, timeToMinutes(block.end) - timeToMinutes(block.start));
  const note = editing && rec ? (rec.note || '') : '';
  const quick = [25, 30, 45, 50, 60, 90].map(n =>
    '<button type="button" class="quick-btn" data-action="checkin-quick" data-min="' + n + '">' + n + '</button>'
  ).join('');

  openSheet(
    '<form id="checkin-form" class="form sheet-form">' +
      '<div class="sheet-head"><div class="sheet-title">' + (editing ? '编辑打卡' : '打卡') + '</div><button type="button" class="sheet-close" data-action="close">×</button></div>' +
      '<div class="sheet-sub">' + escapeHtml(title) + '<br>' + block.date + ' · ' + block.start + '–' + block.end + (block.subject ? ' · ' + escapeHtml(block.subject) : '') + '</div>' +
      '<label class="field"><span>实际学习分钟</span><input id="checkin-minutes" type="number" min="1" max="1440" step="1" value="' + minutes + '" /></label>' +
      '<div class="quick-row">' + quick + '</div>' +
      '<label class="field"><span>备注（可选）</span><textarea id="checkin-note" rows="2" placeholder="今天状态怎么样？有什么想记的？">' + escapeHtml(note) + '</textarea></label>' +
      '<button type="submit" class="btn-primary">' + (editing ? '保存修改' : '完成打卡') + '</button>' +
    '</form>',
    { type: 'checkin', blockId, editing: !!editing }
  );
}

function saveCheckinForm() {
  const s = sheetState;
  if (!s || s.type !== 'checkin') return;
  const minutesEl = document.getElementById('checkin-minutes');
  const noteEl = document.getElementById('checkin-note');
  let minutes = parseInt(minutesEl.value, 10);
  if (isNaN(minutes) || minutes < 1) { alert('实际分钟至少填 1 分钟'); return; }
  if (minutes > 1440) minutes = 1440;
  const note = noteEl.value.trim();

  const plan = Data.getPlan();
  const block = plan.find(p => p.id === s.blockId);
  if (!block) return;
  if (!s.editing && block.done) {
    closeSheet();
    openBlockSheet(block.id);
    return;
  }

  const tasks = Data.getTasks();
  const task = block.taskId ? tasks.find(t => t.id === block.taskId) : null;
  const checkins = Data.getCheckins();
  let delta = minutes;

  if (s.editing) {
    const rec = checkins.find(k => k.planId === block.id);
    const old = Number(rec ? rec.actualMinutes : block.actualMinutes) || 0;
    delta = minutes - old;
    if (rec) {
      rec.actualMinutes = minutes;
      rec.note = note;
    } else {
      checkins.push({
        id: 'k' + Date.now(),
        date: block.date,
        planId: block.id,
        taskId: block.taskId || null,
        done: true,
        actualMinutes: minutes,
        note,
      });
    }
    block.done = true;
  } else {
    block.done = true;
    checkins.push({
      id: 'k' + Date.now(),
      date: block.date,
      planId: block.id,
      taskId: block.taskId || null,
      done: true,
      actualMinutes: minutes,
      note,
    });
  }

  block.actualMinutes = minutes;
  Data.setPlan(plan);
  Data.setCheckins(checkins);

  if (task) {
    task.doneMinutes = Math.max(0, Math.round(((Number(task.doneMinutes) || 0) + delta) * 100) / 100);
    Data.setTasks(tasks);
    if (task.parentType === 'goal') updateGoalDone(task.parentId, delta);
    else syncTodoDone(task.parentId);
  } else {
    if (block.goalId) updateGoalDone(block.goalId, delta);
    if (block.todoId) syncTodoDone(block.todoId);
  }

  closeSheet();
  notifyAchievements(evaluateAchievements());
  renderAfterChange();
}

function uncheckBlock(blockId) {
  const plan = Data.getPlan();
  const b = plan.find(x => x.id === blockId);
  if (!b || !b.done) return;
  const actual = Number(b.actualMinutes) || 0;

  b.done = false;
  b.actualMinutes = null;
  Data.setPlan(plan);

  const tasks = Data.getTasks();
  const task = b.taskId ? tasks.find(x => x.id === b.taskId) : null;
  if (task) {
    task.doneMinutes = Math.max(0, Math.round(((Number(task.doneMinutes) || 0) - actual) * 100) / 100);
    Data.setTasks(tasks);
    if (task.parentType === 'goal') updateGoalDone(task.parentId, -actual);
    else syncTodoDone(task.parentId);
  } else {
    if (b.goalId) updateGoalDone(b.goalId, -actual);
    if (b.todoId) syncTodoDone(b.todoId);
  }

  Data.setCheckins(Data.getCheckins().filter(k => k.planId !== blockId));
  renderAfterChange();
}

function updateGoalDone(goalId, delta) {
  const goals = Data.getGoals();
  const g = goals.find(x => x.id === goalId);
  if (!g) return;
  g.doneMinutes = Math.max(0, Math.round(((Number(g.doneMinutes) || 0) + delta) * 100) / 100);
  Data.setGoals(goals);
}

function syncTodoDone(todoId) {
  const todos = Data.getTodos();
  const td = todos.find(x => x.id === todoId);
  if (!td) return;
  const ts = Data.getTasks().filter(t => t.parentType === 'todo' && t.parentId === todoId);
  if (ts.length) {
    td.done = ts.every(t => (Number(t.doneMinutes) || 0) >= (Number(t.estMinutes) || 0));
  }
  Data.setTodos(todos);
}

function renderAfterChange() {
  renderToday();
  renderWeek();
  renderGoals();
  renderTodos();
  if (document.getElementById('view-summary').classList.contains('active')) renderSummary();
}

// —— 总结 ——
function summaryRange() {
  if (summaryPeriod === 'day') {
    const s = dateToStr(summaryRefDate);
    return { start: s, end: s, label: fmtMonthDay(summaryRefDate) };
  } else if (summaryPeriod === 'week') {
    const dates = getWeekDates(getMonday(summaryRefDate));
    return { start: dateToStr(dates[0]), end: dateToStr(dates[6]), label: fmtMonthDay(dates[0]) + ' - ' + fmtMonthDay(dates[6]) };
  } else {
    const r = monthRange(summaryRefDate);
    return { start: r.start, end: r.end, label: summaryRefDate.getFullYear() + '年' + (summaryRefDate.getMonth() + 1) + '月' };
  }
}

function getPeriodStats(start, end) {
  const checkins = Data.getCheckins().filter(k => k.date >= start && k.date <= end);
  const plan = Data.getPlan();
  const planById = {};
  for (const p of plan) planById[p.id] = p;

  const totalMinutes = checkins.reduce((s, k) => s + (Number(k.actualMinutes) || 0), 0);
  const count = checkins.length;

  const bySubject = {};
  for (const k of checkins) {
    const p = planById[k.planId];
    const subject = p && p.subject ? p.subject : '其他';
    bySubject[subject] = (bySubject[subject] || 0) + (Number(k.actualMinutes) || 0);
  }

  const periodPlan = plan.filter(p => p.date >= start && p.date <= end);
  const plannedMin = periodPlan.reduce((s, p) => s + (timeToMinutes(p.end) - timeToMinutes(p.start)), 0);
  const doneMin = periodPlan.filter(p => p.done).reduce((s, p) => s + (Number(p.actualMinutes) || 0), 0);
  const ratio = plannedMin > 0 ? Math.round(doneMin / plannedMin * 100) : null;

  return { totalMinutes, count, bySubject, ratio };
}

function buildSummaryText(stats, label) {
  if (!stats.count) return '这个周期还没有打卡记录。';
  const hours = Math.round(stats.totalMinutes / 6) / 10;
  let text = label + '共学习 ' + hours + ' 小时，打卡 ' + stats.count + ' 次';
  if (stats.ratio !== null) text += '，时长完成率 ' + stats.ratio + '%';
  text += '。';
  const entries = Object.entries(stats.bySubject).sort((a, b) => b[1] - a[1]);
  if (entries.length) {
    const top = entries[0];
    text += '投入最多的是' + top[0] + '（' + (Math.round(top[1] / 6) / 10) + ' 小时）。';
  }
  return text;
}

function renderSummaryStats(stats) {
  const el = document.getElementById('summary-stats');
  const hours = Math.round(stats.totalMinutes / 6) / 10;
  let html = '<div class="stat-grid">';
  html += '<div class="stat-card"><div class="stat-value">' + hours + ' 小时</div><div class="stat-label">学习总时长</div></div>';
  html += '<div class="stat-card"><div class="stat-value">' + stats.count + ' 次</div><div class="stat-label">打卡次数</div></div>';
  html += '<div class="stat-card"><div class="stat-value">' + (stats.ratio === null ? '—' : stats.ratio + '%') + '</div><div class="stat-label">时长完成率</div></div>';
  html += '</div>';
  const subjects = Object.entries(stats.bySubject);
  if (subjects.length) {
    html += '<div class="subject-chips">';
    for (const [s, min] of subjects) html += '<span class="subject-chip">' + escapeHtml(s) + ' ' + (Math.round(min / 6) / 10) + 'h</span>';
    html += '</div>';
  }
  el.innerHTML = html;
}

function renderSummary() {
  const { start, end, label } = summaryRange();
  document.getElementById('summary-label').textContent = label;
  document.querySelectorAll('#view-summary .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.period === summaryPeriod));
  const stats = getPeriodStats(start, end);
  const resultEl = document.getElementById('summary-result');
  const statsEl = document.getElementById('summary-stats');
  const textEl = document.getElementById('summary-text');

  if (summaryPeriod === 'day') {
    resultEl.innerHTML = renderResultView(start, { showBadges: false, showSummary: false });
    resultEl.hidden = false;
    statsEl.hidden = true;
    textEl.innerHTML = '<p>' + escapeHtml(buildDaySummaryText(start)).replace(/\n/g, '<br>') + '</p>';
  } else {
    resultEl.innerHTML = '';
    resultEl.hidden = true;
    statsEl.hidden = false;
    renderSummaryStats(stats);
    textEl.innerHTML = '<p>' + escapeHtml(buildSummaryText(stats, label)) + '</p>';
  }
}

document.querySelectorAll('#view-summary .seg-btn').forEach(b => {
  b.addEventListener('click', () => { summaryPeriod = b.dataset.period; renderSummary(); });
});

document.getElementById('btn-summary-prev').addEventListener('click', () => {
  if (summaryPeriod === 'day') summaryRefDate.setDate(summaryRefDate.getDate() - 1);
  else if (summaryPeriod === 'week') summaryRefDate.setDate(summaryRefDate.getDate() - 7);
  else summaryRefDate.setMonth(summaryRefDate.getMonth() - 1);
  renderSummary();
});
document.getElementById('btn-summary-next').addEventListener('click', () => {
  if (summaryPeriod === 'day') summaryRefDate.setDate(summaryRefDate.getDate() + 1);
  else if (summaryPeriod === 'week') summaryRefDate.setDate(summaryRefDate.getDate() + 7);
  else summaryRefDate.setMonth(summaryRefDate.getMonth() + 1);
  renderSummary();
});

// —— 全局点击分发 ——
document.addEventListener('click', (e) => {
  const free = e.target.closest('[data-free-date]');
  if (free) {
    openTaskPicker(free.dataset.freeDate, Number(free.dataset.freeStart), Number(free.dataset.freeEnd));
    return;
  }
  const day = e.target.closest('[data-day]');
  if (day) {
    openDay(day.dataset.day);
    return;
  }
  const checkin = e.target.closest('[data-checkin]');
  if (checkin) {
    toggleCheckin(checkin.dataset.checkin);
    return;
  }
  const block = e.target.closest('[data-block]');
  if (block && !e.target.closest('button')) {
    openBlockSheet(block.dataset.block);
    return;
  }
  const act = e.target.closest('[data-action]');
  if (act) handleAction(act);
});

function handleAction(el) {
  const action = el.dataset.action;
  switch (action) {
    case 'close':
      closeSheet();
      break;
    case 'goal-edit': {
      const g = Data.getGoals().find(x => x.id === el.dataset.goal);
      if (g) { switchView('goals'); openGoalForm(g); window.scrollTo(0, 0); }
      break;
    }
    case 'goal-delete':
      deleteGoal(el.dataset.goal);
      break;
    case 'goal-split':
      openSplitSheet('goal', el.dataset.goal);
      break;
    case 'goal-add-task':
      openTaskForm('goal', el.dataset.goal);
      break;
    case 'todo-edit': {
      const td = Data.getTodos().find(x => x.id === el.dataset.todo);
      if (td) { switchView('todos'); fillTodoForm(td); }
      break;
    }
    case 'todo-delete':
      deleteTodo(el.dataset.todo);
      break;
    case 'todo-split':
      openSplitSheet('todo', el.dataset.todo);
      break;
    case 'todo-add-task':
      openTaskForm('todo', el.dataset.todo);
      break;
    case 'task-up':
      moveTask(el.dataset.task, -1);
      break;
    case 'task-down':
      moveTask(el.dataset.task, 1);
      break;
    case 'task-edit':
      openTaskForm(el.dataset.parentType, el.dataset.parentId, el.dataset.task);
      break;
    case 'task-delete':
      deleteTask(el.dataset.task);
      break;
    case 'pick-item': {
      if (!sheetState || !sheetState.groups) break;
      let found = null;
      for (const g of sheetState.groups) {
        const it = g.items.find(x => x.id === el.dataset.item);
        if (it) { found = it; break; }
      }
      if (found) renderPickerConfig(found);
      break;
    }
    case 'pick-back':
      renderPickerList();
      break;
    case 'pick-quick': {
      if (!sheetState || !sheetState.selected) break;
      const input = document.getElementById('pick-minutes');
      const startEl = document.getElementById('pick-start');
      if (!input) break;
      let val;
      if (el.dataset.min === 'all') val = Math.max(1, Math.floor(sheetState.selected.remaining));
      else if (el.dataset.min === 'fill') {
        const startMin = timeToMinutes(startEl.value);
        val = Math.max(1, Math.min(sheetState.selected.remaining, sheetState.endMin - startMin));
      } else val = Number(el.dataset.min);
      input.value = val;
      updatePickPreview();
      break;
    }
    case 'pick-confirm':
      confirmPlacement();
      break;
    case 'block-time':
      renderBlockTimeForm();
      break;
    case 'block-change': {
      if (!sheetState || sheetState.type !== 'block') break;
      const b = Data.getPlan().find(x => x.id === sheetState.blockId);
      if (!b) break;
      openTaskPicker(b.date, timeToMinutes(b.start), timeToMinutes(b.end), b.id);
      break;
    }
    case 'block-delete':
      if (sheetState && sheetState.blockId) deleteBlock(sheetState.blockId);
      break;
    case 'block-uncheck':
      if (sheetState && sheetState.blockId) {
        if (!confirm('取消打卡会删除这次的备注，继续？')) break;
        const id = sheetState.blockId;
        closeSheet();
        uncheckBlock(id);
        notifyAchievements(evaluateAchievements());
      }
      break;
    case 'block-checkin-edit':
      if (sheetState && sheetState.blockId) openCheckinSheet(sheetState.blockId, true);
      break;
    case 'checkin-quick': {
      const input = document.getElementById('checkin-minutes');
      if (input) input.value = el.dataset.min;
      break;
    }
    case 'split-ai':
      runSplitAi();
      break;
    case 'split-confirm':
      confirmSplit();
      break;
    case 'split-remove': {
      const row = el.closest('.preview-row');
      if (row) row.remove();
      updatePreviewTotal();
      break;
    }
    case 'split-manual': {
      const s = sheetState;
      if (!s || s.type !== 'split') break;
      const pt = s.parentType, pid = s.parentId;
      closeSheet();
      openTaskForm(pt, pid);
      break;
    }
    case 'go-settings':
      closeSheet();
      switchView('settings');
      break;
    default:
      break;
  }
}

// —— 弹层表单提交 / 输入 ——
const sheetEl = document.getElementById('sheet');
sheetEl.addEventListener('submit', (e) => {
  if (e.target.id === 'task-form') {
    e.preventDefault();
    saveTaskForm();
  } else if (e.target.id === 'block-time-form') {
    e.preventDefault();
    saveBlockTime();
  } else if (e.target.id === 'checkin-form') {
    e.preventDefault();
    saveCheckinForm();
  }
});
sheetEl.addEventListener('input', (e) => {
  if (e.target.id === 'pick-minutes' || e.target.id === 'pick-start') updatePickPreview();
  if (e.target.classList.contains('preview-min')) updatePreviewTotal();
});
document.getElementById('sheet-mask').addEventListener('click', closeSheet);

// —— 初始化 ——
loadSettingsIntoForm();
updateStarPicker('goal-priority', goalPriority);
updateStarPicker('todo-priority', todoPriority);
notifyAchievements(evaluateAchievements());
switchView('today');
