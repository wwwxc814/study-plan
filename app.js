// app.js —— 主逻辑：视图切换 + 事件绑定 + 各视图渲染

const VIEW_TITLES = {
  today: '今日',
  week: '周视图',
  goals: '目标',
  todos: '待办',
  summary: '总结',
  classes: '课表',
  settings: '设置',
};

// HTML 转义（渲染用户输入时防注入/防破坏结构）
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
}

// 底部导航点击
document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

// 顶栏齿轮 → 设置
document.getElementById('btn-settings').addEventListener('click', () => switchView('settings'));

// —— 设置表单 ——
const settingsForm = document.getElementById('settings-form');
const settingsSavedTip = document.getElementById('settings-saved');

function loadSettingsIntoForm() {
  const s = Data.getSettings();
  document.getElementById('set-apiKey').value = s.apiKey || '';
  document.getElementById('set-dayStart').value = s.dayStart || '08:00';
  document.getElementById('set-dayEnd').value = s.dayEnd || '22:00';
  document.getElementById('set-blockMinutes').value = s.blockMinutes || 50;
}

settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  Data.setSettings({
    apiKey: document.getElementById('set-apiKey').value.trim(),
    dayStart: document.getElementById('set-dayStart').value,
    dayEnd: document.getElementById('set-dayEnd').value,
    blockMinutes: Number(document.getElementById('set-blockMinutes').value) || 50,
  });
  settingsSavedTip.textContent = '已保存 ✓';
  setTimeout(() => { settingsSavedTip.textContent = ''; }, 1500);
});

// —— 周视图 ——
let weekMonday = getMonday(new Date());

function weekLabel() {
  const dates = getWeekDates(weekMonday);
  const fmt = d => (d.getMonth() + 1) + '月' + d.getDate() + '日';
  return fmt(dates[0]) + ' - ' + fmt(dates[6]);
}

function renderWeek() {
  const schedule = Data.getClassSchedule();
  const plan = Data.getPlan();
  const events = Data.getEvents();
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
    const isToday = dateStr === dateToStr(new Date());

    const blocks = [];
    for (const c of classes) blocks.push({ name: c.name, start: c.start, end: c.end, kind: 'class', location: c.location });
    for (const e of dayEvents) blocks.push({ name: e.name, start: e.start, end: e.end, kind: 'event', location: e.location });
    for (const p of study) blocks.push({ name: p.subject, start: p.start, end: p.end, kind: 'study' });
    blocks.sort((a, b) => a.start.localeCompare(b.start));

    html += '<div class="week-col' + (isToday ? ' is-today' : '') + '">';
    html += '<div class="week-col-head"><div class="week-col-day">' + DAY_NAMES[i] + '</div><div class="week-col-date">' + d.getDate() + '</div></div>';
    if (blocks.length === 0) {
      html += '<div class="week-col-empty">—</div>';
    } else {
      for (const b of blocks) {
        const cls = b.kind === 'class' ? 'class-block' : (b.kind === 'event' ? 'event-block' : 'study-block');
        const timeText = b.start + '-' + b.end + (b.location ? ' · ' + escapeHtml(b.location) : '');
        html += '<div class="' + cls + '"><div class="class-name">' + escapeHtml(b.name) + '</div><div class="class-time">' + timeText + '</div></div>';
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
      html += '<div class="class-row"><span class="class-row-name">' + escapeHtml(c.name) + '</span><span class="class-row-time">' + c.start + '-' + c.end + (c.location ? ' · ' + escapeHtml(c.location) : '') + '</span><button class="btn-del" data-id="' + c.id + '">删除</button></div>';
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
});

document.getElementById('class-list').addEventListener('click', (e) => {
  const btn = e.target.closest('.btn-del');
  if (!btn) return;
  const id = btn.dataset.id;
  Data.setClassSchedule(Data.getClassSchedule().filter(c => c.id !== id));
  renderClassList();
  renderWeek();
});

document.getElementById('btn-edit-schedule').addEventListener('click', () => {
  renderClassList();
  renderEventList();
  switchView('classes');
});

document.getElementById('btn-back-week').addEventListener('click', () => switchView('week'));

// 课表/临时安排 标签页切换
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
  for (const e of events) {
    const wd = getWeekday(strToDate(e.date));
    let meta = e.date + '（' + DAY_NAMES[wd - 1] + '）' + e.start + '-' + e.end;
    if (e.location) meta += ' · ' + e.location;
    html += '<div class="card event-row"><div class="event-row-main"><div class="event-name">' + escapeHtml(e.name) + '</div><div class="event-meta">' + escapeHtml(meta) + '</div></div><button class="btn-del" data-id="' + e.id + '">删除</button></div>';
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
  const btn = e.target.closest('.btn-del');
  if (!btn) return;
  Data.setEvents(Data.getEvents().filter(x => x.id !== btn.dataset.id));
  renderEventList();
  renderWeek();
  renderToday();
});

// —— 目标 ——
let goalType = 'duration'; // 'duration' 时长 | 'count' 数量
let editingGoalId = null;

const goalForm = document.getElementById('goal-form');
const goalFormTitle = document.getElementById('goal-form-title');
const goalUnitInput = document.getElementById('goal-unit');
const goalSegBtns = document.querySelectorAll('.seg-btn');

function setGoalType(type) {
  goalType = type;
  goalSegBtns.forEach(b => b.classList.toggle('active', b.dataset.type === type));
  if (type === 'count' && (goalUnitInput.value === '小时' || goalUnitInput.value === '分钟')) {
    goalUnitInput.value = '';
  }
  goalUnitInput.placeholder = (type === 'duration') ? '小时 / 分钟' : '如：套 / 道 / 个';
}

goalSegBtns.forEach(b => b.addEventListener('click', () => setGoalType(b.dataset.type)));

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
  document.getElementById('goal-unit').value = goal ? goal.unit : '小时';
  const r = thisWeekRange();
  document.getElementById('goal-start').value = goal ? goal.startDate : r.start;
  document.getElementById('goal-end').value = goal ? goal.endDate : r.end;
  document.getElementById('btn-cancel-goal').hidden = false;
  goalForm.hidden = false;
}

function resetGoalForm() {
  editingGoalId = null;
  goalForm.hidden = true;
  goalForm.reset();
  document.getElementById('btn-cancel-goal').hidden = true;
}

document.getElementById('btn-new-goal').addEventListener('click', () => openGoalForm(null));
document.getElementById('btn-cancel-goal').addEventListener('click', resetGoalForm);

function renderGoals() {
  const goals = Data.getGoals();
  const list = document.getElementById('goal-list');
  if (goals.length === 0) {
    list.innerHTML = '<div class="empty"><div class="empty-icon">🎯</div><p>还没有目标，点上方「新建目标」添加</p></div>';
    return;
  }
  let html = '';
  for (const g of goals) {
    const pct = g.total > 0 ? Math.min(100, Math.round((g.done || 0) / g.total * 100)) : 0;
    html += '<div class="card goal-item">';
    html += '<div class="goal-item-top"><span class="goal-subject">' + escapeHtml(g.subject) + '</span><span class="goal-badge">' + (g.type === 'duration' ? '时长' : '数量') + '</span></div>';
    html += '<div class="goal-desc">' + g.total + ' ' + escapeHtml(g.unit) + '</div>';
    html += '<div class="goal-period">' + g.startDate + ' 至 ' + g.endDate + '</div>';
    html += '<div class="progress"><div class="progress-bar" style="width:' + pct + '%"></div></div>';
    html += '<div class="goal-item-bottom"><span class="goal-meta">已完成 ' + fmtAmount(g.done) + ' / ' + g.total + '</span><span><button class="btn-edit" data-edit="' + g.id + '">编辑</button><button class="btn-del" data-del="' + g.id + '">删除</button></span></div>';
    html += '</div>';
  }
  list.innerHTML = html;
}

goalForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const subject = document.getElementById('goal-subject').value.trim();
  const total = Number(document.getElementById('goal-total').value);
  const unit = document.getElementById('goal-unit').value.trim() || '小时';
  const startDate = document.getElementById('goal-start').value;
  const endDate = document.getElementById('goal-end').value;
  if (!subject) { alert('请填写科目'); return; }
  if (!total || total <= 0) { alert('请填写大于 0 的总量'); return; }
  if (!startDate || !endDate) { alert('请填写时间段'); return; }
  if (endDate < startDate) { alert('结束日期不能早于开始日期'); return; }

  const goals = Data.getGoals();
  if (editingGoalId) {
    const g = goals.find(x => x.id === editingGoalId);
    if (g) Object.assign(g, { subject, type: goalType, total, unit, startDate, endDate });
  } else {
    goals.push({ id: 'g' + Date.now(), subject, type: goalType, total, unit, startDate, endDate, done: 0 });
  }
  Data.setGoals(goals);
  resetGoalForm();
  renderGoals();
});

document.getElementById('goal-list').addEventListener('click', (e) => {
  const del = e.target.closest('.btn-del');
  const edit = e.target.closest('.btn-edit');
  if (del) {
    Data.setGoals(Data.getGoals().filter(g => g.id !== del.dataset.del));
    renderGoals();
  } else if (edit) {
    const g = Data.getGoals().find(x => x.id === edit.dataset.edit);
    if (g) { openGoalForm(g); window.scrollTo(0, 0); }
  }
});

// —— 待办 ——
let editingTodoId = null;
const todoForm = document.getElementById('todo-form');
const todoSubmitBtn = document.getElementById('todo-submit-btn');

function renderTodos() {
  const todos = Data.getTodos();
  const list = document.getElementById('todo-list');
  if (todos.length === 0) {
    list.innerHTML = '<div class="empty"><div class="empty-icon">✅</div><p>还没有待办</p></div>';
    return;
  }
  let html = '';
  for (const t of todos) {
    const meta = [];
    if (t.subject) meta.push(escapeHtml(t.subject));
    if (t.dueDate) meta.push('截止 ' + t.dueDate);
    if (t.estMinutes) meta.push('约 ' + t.estMinutes + ' 分钟');
    html += '<div class="card todo-item' + (t.done ? ' is-done' : '') + '">';
    html += '<div class="todo-item-top"><label class="todo-check"><input type="checkbox" data-check="' + t.id + '"' + (t.done ? ' checked' : '') + '> <span class="todo-title">' + escapeHtml(t.title) + '</span></label></div>';
    if (meta.length) html += '<div class="todo-meta">' + meta.join(' · ') + '</div>';
    html += '<div class="todo-actions"><button class="btn-edit" data-edit="' + t.id + '">编辑</button><button class="btn-del" data-del="' + t.id + '">删除</button></div>';
    html += '</div>';
  }
  list.innerHTML = html;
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
    const t = todos.find(x => x.id === editingTodoId);
    if (t) Object.assign(t, { title, subject, dueDate, estMinutes });
    editingTodoId = null;
    todoSubmitBtn.textContent = '添加待办';
  } else {
    todos.push({ id: 't' + Date.now(), title, subject, dueDate, estMinutes, done: false });
  }
  Data.setTodos(todos);
  todoForm.reset();
  renderTodos();
});

// 待办勾选完成（change 事件，兼容点击文字）
document.getElementById('todo-list').addEventListener('change', (e) => {
  if (!e.target.matches('input[data-check]')) return;
  const id = e.target.dataset.check;
  const todos = Data.getTodos();
  const t = todos.find(x => x.id === id);
  if (t) { t.done = e.target.checked; Data.setTodos(todos); renderTodos(); }
});

// 待办删除 / 编辑
document.getElementById('todo-list').addEventListener('click', (e) => {
  const del = e.target.closest('.btn-del');
  const edit = e.target.closest('.btn-edit');
  if (del) {
    Data.setTodos(Data.getTodos().filter(t => t.id !== del.dataset.del));
    renderTodos();
  } else if (edit) {
    const t = Data.getTodos().find(x => x.id === edit.dataset.edit);
    if (t) {
      editingTodoId = t.id;
      document.getElementById('todo-title').value = t.title;
      document.getElementById('todo-subject').value = t.subject || '';
      document.getElementById('todo-due').value = t.dueDate || '';
      document.getElementById('todo-est').value = t.estMinutes || '';
      todoSubmitBtn.textContent = '保存修改';
      window.scrollTo(0, 0);
    }
  }
});

// —— 今日视图 ——
function renderToday() {
  const today = dateToStr(new Date());
  const classes = expandClassesForDate(Data.getClassSchedule(), today);
  const plan = Data.getPlan().filter(p => p.date === today);
  const events = Data.getEvents().filter(e => e.date === today);
  const timelineEl = document.getElementById('today-timeline');
  const summaryEl = document.getElementById('today-summary');

  const items = [];
  for (const c of classes) items.push({ type: 'class', start: c.start, end: c.end, title: c.name + (c.location ? ' · ' + c.location : '') });
  for (const e of events) items.push({ type: 'event', start: e.start, end: e.end, title: e.name + (e.location ? ' · ' + e.location : '') });
  for (const p of plan) items.push({ type: 'study', start: p.start, end: p.end, title: p.subject + (p.task ? ' · ' + p.task : ''), id: p.id, done: p.done });
  items.sort((a, b) => a.start.localeCompare(b.start));

  if (items.length === 0) {
    summaryEl.innerHTML = '';
    timelineEl.innerHTML = '<div class="empty"><div class="empty-icon">📅</div><p>今天还没有安排</p><p class="empty-sub">点上方「AI 排程」生成计划</p></div>';
  } else {
    const totalMin = plan.reduce((s, p) => s + (timeToMinutes(p.end) - timeToMinutes(p.start)), 0);
    const hours = Math.round(totalMin / 6) / 10; // 保留一位小数
    summaryEl.innerHTML = plan.length ? ('今天共 ' + plan.length + ' 个学习块，约 ' + hours + ' 小时') : '';

    let html = '';
    for (const it of items) {
      const isClass = it.type === 'class';
      const isEvent = it.type === 'event';
      const isStudy = it.type === 'study';
      const tag = isClass ? '课' : (isEvent ? '事' : '学');
      const cls = isClass ? 'is-class' : (isEvent ? 'is-event' : 'is-study');
      html += '<div class="timeline-item ' + cls + '">';
      html += '<div class="tl-time">' + it.start + '<br>' + it.end + '</div>';
      html += '<div class="tl-body"><div class="tl-tag">' + tag + '</div><div class="tl-title">' + escapeHtml(it.title) + '</div></div>';
      if (isStudy) {
        html += '<button class="checkin-btn' + (it.done ? ' is-done' : '') + '" data-id="' + it.id + '">' + (it.done ? '✓ 已完成' : '○ 打卡') + '</button>';
      }
      html += '</div>';
    }
    timelineEl.innerHTML = html;
  }
  renderDailyState();
}

// —— AI 排程 / 调整 ——
function computeScheduleRange() {
  const today = dateToStr(new Date());
  let end = null;
  for (const g of Data.getGoals()) if (!end || g.endDate > end) end = g.endDate;
  if (!end || end < today) end = addDays(today, 6);
  const cap = addDays(today, 13);
  if (end > cap) end = cap;
  return { start: today, end };
}

function requireKey() {
  if (!Data.getSettings().apiKey) {
    alert('请先在「设置」里填入 DeepSeek API Key');
    switchView('settings');
    return false;
  }
  return true;
}

async function runAiAction(btn, loadingText, fn, successText) {
  if (!requireKey()) return;
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = loadingText;
  try {
    const blocks = await fn();
    renderToday();
    renderWeek();
    alert(successText + blocks.length + ' 个学习块。');
  } catch (err) {
    console.error(err);
    alert(err && err.message ? err.message : '未知错误');
    if (err && err.message === 'NO_KEY') switchView('settings');
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

document.getElementById('btn-ai-schedule').addEventListener('click', () => {
  const { start, end } = computeScheduleRange();
  runAiAction(
    document.getElementById('btn-ai-schedule'),
    '🤖 AI 排程中…',
    () => generateSchedule(start, end),
    '排程完成！共生成 '
  );
});

document.getElementById('btn-ai-adjust').addEventListener('click', () => {
  const { start, end } = computeScheduleRange();
  runAiAction(
    document.getElementById('btn-ai-adjust'),
    '🔧 AI 调整中…',
    () => adjustSchedule(start, end),
    '调整完成！共重新生成 '
  );
});

// —— 打卡 ——
function fmtAmount(n) {
  n = n || 0;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

function updateDailyState(dateStr) {
  const plan = Data.getPlan().filter(p => p.date === dateStr);
  const planned = plan.reduce((s, p) => s + (timeToMinutes(p.end) - timeToMinutes(p.start)), 0);
  const doneMin = plan.filter(p => p.done).reduce((s, p) => s + (p.actualMinutes || 0), 0);
  const ratio = planned > 0 ? Math.min(1, doneMin / planned) : 0;
  const states = Data.getDailyState();
  let state = states.find(s => s.date === dateStr);
  if (state) {
    state.completedRatio = Math.round(ratio * 100) / 100;
  } else {
    states.push({ date: dateStr, completedRatio: Math.round(ratio * 100) / 100, note: '' });
  }
  Data.setDailyState(states);
}

function checkinBlock(id) {
  const plan = Data.getPlan();
  const p = plan.find(x => x.id === id);
  if (!p || p.done) return;
  const scheduled = timeToMinutes(p.end) - timeToMinutes(p.start);
  const input = prompt('实际学习了多少分钟？', scheduled);
  if (input === null) return;
  let actual = parseInt(input, 10);
  if (isNaN(actual) || actual < 0) actual = scheduled;

  p.done = true;
  p.actualMinutes = actual;
  Data.setPlan(plan);

  // 累计目标进度
  if (p.goalId) {
    const goals = Data.getGoals();
    const g = goals.find(x => x.id === p.goalId);
    if (g) {
      if (g.type === 'duration') {
        const delta = (g.unit === '分钟') ? actual : actual / 60;
        g.done = Math.round(((g.done || 0) + delta) * 100) / 100;
      } else {
        g.done = (g.done || 0) + 1;
      }
      Data.setGoals(goals);
    }
  }

  // 打卡记录
  const checkins = Data.getCheckins();
  checkins.push({ id: 'k' + Date.now(), date: p.date, planId: p.id, done: true, actualMinutes: actual, note: '' });
  Data.setCheckins(checkins);

  updateDailyState(p.date);
  renderToday();
  renderGoals();
  renderWeek();
}

function uncheckBlock(id) {
  const plan = Data.getPlan();
  const p = plan.find(x => x.id === id);
  if (!p || !p.done) return;
  const actual = p.actualMinutes || 0;

  if (p.goalId) {
    const goals = Data.getGoals();
    const g = goals.find(x => x.id === p.goalId);
    if (g) {
      if (g.type === 'duration') {
        const delta = (g.unit === '分钟') ? actual : actual / 60;
        g.done = Math.max(0, Math.round(((g.done || 0) - delta) * 100) / 100);
      } else {
        g.done = Math.max(0, (g.done || 0) - 1);
      }
      Data.setGoals(goals);
    }
  }

  p.done = false;
  p.actualMinutes = null;
  Data.setPlan(plan);
  Data.setCheckins(Data.getCheckins().filter(k => k.planId !== id));

  updateDailyState(p.date);
  renderToday();
  renderGoals();
  renderWeek();
}

document.getElementById('today-timeline').addEventListener('click', (e) => {
  const btn = e.target.closest('.checkin-btn');
  if (!btn) return;
  const p = Data.getPlan().find(x => x.id === btn.dataset.id);
  if (!p) return;
  if (p.done) uncheckBlock(btn.dataset.id); else checkinBlock(btn.dataset.id);
});

// —— 每日状态 ——
function renderDailyState() {
  const today = dateToStr(new Date());
  const state = Data.getDailyState().find(s => s.date === today);
  const ratio = state ? Math.round((state.completedRatio || 0) * 100) : 0;
  document.getElementById('daily-ratio').textContent = '今日完成率：' + ratio + '%';
  document.getElementById('daily-note').value = state ? (state.note || '') : '';
}

document.getElementById('btn-save-state').addEventListener('click', () => {
  const today = dateToStr(new Date());
  const note = document.getElementById('daily-note').value.trim();
  const states = Data.getDailyState();
  let state = states.find(s => s.date === today);
  if (!state) { state = { date: today, completedRatio: 0, note: '' }; states.push(state); }
  state.note = note;
  Data.setDailyState(states);
  alert('今日状态已保存');
});

// —— 总结 ——
let summaryPeriod = 'day'; // 'day' | 'week' | 'month'
let summaryRefDate = new Date();

function fmtMonthDay(d) { return (d.getMonth() + 1) + '月' + d.getDate() + '日'; }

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

  const totalMinutes = checkins.reduce((s, k) => s + (k.actualMinutes || 0), 0);
  const count = checkins.length;

  const bySubject = {};
  for (const k of checkins) {
    const p = planById[k.planId];
    const subject = p ? p.subject : '其他';
    bySubject[subject] = (bySubject[subject] || 0) + (k.actualMinutes || 0);
  }

  const periodPlan = plan.filter(p => p.date >= start && p.date <= end);
  const plannedMin = periodPlan.reduce((s, p) => s + (timeToMinutes(p.end) - timeToMinutes(p.start)), 0);
  const doneMin = periodPlan.filter(p => p.done).reduce((s, p) => s + (p.actualMinutes || 0), 0);
  const ratio = plannedMin > 0 ? Math.round(doneMin / plannedMin * 100) : null;

  return { totalMinutes, count, bySubject, ratio };
}

function renderSummaryStats(stats) {
  const el = document.getElementById('summary-stats');
  const hours = Math.round(stats.totalMinutes / 6) / 10;
  let html = '<div class="stat-grid">';
  html += '<div class="stat-card"><div class="stat-value">' + hours + ' 小时</div><div class="stat-label">学习总时长</div></div>';
  html += '<div class="stat-card"><div class="stat-value">' + stats.count + ' 次</div><div class="stat-label">打卡次数</div></div>';
  html += '<div class="stat-card"><div class="stat-value">' + (stats.ratio === null ? '—' : stats.ratio + '%') + '</div><div class="stat-label">完成率</div></div>';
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
  renderSummaryStats(getPeriodStats(start, end));
  const cached = Data.getSummaries()[start + '~' + end];
  const textEl = document.getElementById('summary-text');
  if (cached) {
    textEl.innerHTML = '<p>' + escapeHtml(cached) + '</p>';
  } else {
    textEl.innerHTML = '<div class="empty"><p>还没有总结，点上方「生成总结」</p></div>';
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

document.getElementById('btn-gen-summary').addEventListener('click', async () => {
  if (!requireKey()) return;
  const { start, end, label } = summaryRange();
  const stats = getPeriodStats(start, end);
  const btn = document.getElementById('btn-gen-summary');
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = '🤖 生成中…';
  try {
    const text = await generateSummary(label, start, end, stats);
    const summaries = Data.getSummaries();
    summaries[start + '~' + end] = text;
    Data.setSummaries(summaries);
    renderSummary();
  } catch (err) {
    console.error(err);
    alert(err && err.message ? err.message : '未知错误');
    if (err && err.message === 'NO_KEY') switchView('settings');
  } finally {
    btn.disabled = false;
    btn.textContent = original;
  }
});

// —— 初始化 ——
loadSettingsIntoForm();
switchView('today');
