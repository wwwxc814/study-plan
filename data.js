// data.js —— 数据读写（localStorage）+ 默认数据 + v3 迁移
// 所有数据都存浏览器 localStorage，结构见 docs/02-技术方案.md

const SCHEMA_VERSION = 3;

const DB_KEYS = {
  settings: 'settings',
  classSchedule: 'classSchedule',
  events: 'events',
  goals: 'goals',
  todos: 'todos',
  tasks: 'tasks',
  plan: 'plan',
  checkins: 'checkins',
  achievements: 'achievements',
};

const DEFAULTS = {
  settings: { apiKey: '', dayStart: '08:00', dayEnd: '22:00', blockMinutes: 50, dailyFocusGoal: 240 },
  classSchedule: [],
  events: [],
  goals: [],
  todos: [],
  tasks: [],
  plan: [],
  checkins: [],
  achievements: [],
};

// 本地日期 'YYYY-MM-DD'
function todayStrLocal() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + m + '-' + day;
}

// 目标总分钟（迁移用，避免依赖 tasks.js）
function goalTotalMinutesLocal(g) {
  const total = Number(g.total) || 0;
  if (g.type === 'count') return total * (Number(g.minutesPerUnit) || 60);
  return total * (g.unit === '分钟' ? 1 : 60);
}

const Data = {
  // 读取某个键；不存在或解析失败时返回默认值的深拷贝
  get(key) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return this.clone(DEFAULTS[key]);
      const parsed = JSON.parse(raw);
      if (parsed === null || parsed === undefined) return this.clone(DEFAULTS[key]);
      return parsed;
    } catch (e) {
      return this.clone(DEFAULTS[key]);
    }
  },

  set(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  },

  clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  },

  getSettings() {
    const s = this.get('settings');
    return Object.assign(this.clone(DEFAULTS.settings), s || {});
  },
  setSettings(s) { this.set('settings', s); },

  getClassSchedule() { return this.get('classSchedule'); },
  setClassSchedule(list) { this.set('classSchedule', list); },

  getEvents() { return this.get('events'); },
  setEvents(list) { this.set('events', list); },

  getGoals() { return this.get('goals'); },
  setGoals(list) { this.set('goals', list); },

  getTodos() { return this.get('todos'); },
  setTodos(list) { this.set('todos', list); },

  getTasks() { return this.get('tasks'); },
  setTasks(list) { this.set('tasks', list); },

  getPlan() { return this.get('plan'); },
  setPlan(list) { this.set('plan', list); },

  getCheckins() { return this.get('checkins'); },
  setCheckins(list) { this.set('checkins', list); },

  getAchievements() { return this.get('achievements'); },
  setAchievements(list) { this.set('achievements', list); },

  // 迁移到 v3：旧自动排程版 → 拆分任务 + 手动入槽版
  migrate() {
    const current = Number(localStorage.getItem('schemaVersion') || 1);
    if (current >= SCHEMA_VERSION) return;

    // 设置：只保留新版本字段
    const s = this.getSettings();
    this.setSettings({
      apiKey: s.apiKey || '',
      dayStart: s.dayStart || '08:00',
      dayEnd: s.dayEnd || '22:00',
      blockMinutes: Number(s.blockMinutes) || 50,
      dailyFocusGoal: Number(s.dailyFocusGoal) || 240,
    });

    // 目标：补星级 / 单位分钟 / doneMinutes / 大纲
    const goals = this.getGoals().map(g => {
      const type = g.type === 'count' ? 'count' : 'duration';
      const minutesPerUnit = type === 'count'
        ? (Number(g.minutesPerUnit) || 60)
        : null;
      let doneMinutes = Number(g.doneMinutes);
      if (!isFinite(doneMinutes)) {
        const done = Number(g.done) || 0;
        doneMinutes = type === 'count'
          ? done * minutesPerUnit
          : done * (g.unit === '分钟' ? 1 : 60);
      }
      return {
        id: g.id,
        subject: g.subject || '学习',
        type,
        total: Number(g.total) || 0,
        unit: g.unit || (type === 'count' ? '个' : '小时'),
        startDate: g.startDate || todayStrLocal(),
        endDate: g.endDate || todayStrLocal(),
        priority: Number(g.priority) >= 1 && Number(g.priority) <= 3 ? Number(g.priority) : 2,
        minutesPerUnit,
        doneMinutes: Math.max(0, Math.round(doneMinutes * 100) / 100),
        outline: g.outline || '',
      };
    });
    this.setGoals(goals);

    // 待办：补星级
    const todos = this.getTodos().map(t => ({
      ...t,
      priority: Number(t.priority) >= 1 && Number(t.priority) <= 3 ? Number(t.priority) : 2,
    }));
    this.setTodos(todos);

    // 任务：保留已有；为已完成的旧目标补历史任务；为未完成待办补自动任务
    const tasks = this.getTasks();
    const hasGoalTasks = new Set(tasks.filter(t => t.parentType === 'goal').map(t => t.parentId));
    for (const g of goals) {
      if ((g.doneMinutes || 0) > 0 && !hasGoalTasks.has(g.id)) {
        const est = Math.min(goalTotalMinutesLocal(g), g.doneMinutes);
        if (est > 0) {
          tasks.push({
            id: 't' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            parentType: 'goal',
            parentId: g.id,
            title: '已完成（历史）',
            estMinutes: Math.round(est),
            doneMinutes: Math.round(est),
            order: 0,
            source: 'history',
            createdAt: Date.now(),
          });
        }
      }
    }
    const hasTodoTasks = new Set(tasks.filter(t => t.parentType === 'todo').map(t => t.parentId));
    for (const td of todos) {
      if (!td.done && !hasTodoTasks.has(td.id)) {
        tasks.push({
          id: 't' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          parentType: 'todo',
          parentId: td.id,
          title: td.title,
          estMinutes: Number(td.estMinutes) || 30,
          doneMinutes: 0,
          order: 1,
          source: 'auto',
          createdAt: Date.now(),
        });
      }
    }
    this.setTasks(tasks);

    // 计划：只保留已完成和过去的块；未来未完成块是旧自动排程结果，清掉
    const today = todayStrLocal();
    const plan = this.getPlan()
      .filter(p => p && (p.done || p.date < today))
      .map(p => ({
        ...p,
        taskId: p.taskId || null,
        title: p.title || p.task || p.subject || '学习',
        subject: p.subject || '',
        goalId: p.goalId || null,
        todoId: p.todoId || null,
        locked: true,
      }));
    this.setPlan(plan);

    // 打卡：补 taskId
    const checkins = this.getCheckins().map(k => ({ ...k, taskId: k.taskId || null }));
    this.setCheckins(checkins);

    // 旧版键清理
    localStorage.removeItem('summaries');
    localStorage.removeItem('dailyState');
    localStorage.setItem('schemaVersion', String(SCHEMA_VERSION));
  },
};

try {
  Data.migrate();
} catch (e) {
  // 迁移失败不阻塞使用，下次打开会重试
  console.error('数据迁移失败：', e);
}
