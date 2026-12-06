// data.js —— 数据读写（localStorage）+ 默认数据
// 所有数据都存浏览器 localStorage，键名见 DB_KEYS，结构见 docs/02-技术方案.md

const DB_KEYS = {
  settings: 'settings',
  classSchedule: 'classSchedule',
  events: 'events',
  goals: 'goals',
  todos: 'todos',
  plan: 'plan',
  checkins: 'checkins',
  dailyState: 'dailyState',
  summaries: 'summaries',
};

const DEFAULTS = {
  settings: { apiKey: '', dayStart: '08:00', dayEnd: '22:00', blockMinutes: 50 },
  classSchedule: [],
  events: [],
  goals: [],
  todos: [],
  plan: [],
  checkins: [],
  dailyState: [],
  summaries: {},
};

const Data = {
  // 读取某个键；不存在或解析失败时返回默认值的深拷贝
  get(key) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return this.clone(DEFAULTS[key]);
      return JSON.parse(raw);
    } catch (e) {
      return this.clone(DEFAULTS[key]);
    }
  },

  // 写入某个键
  set(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  },

  // 深拷贝（默认值是对象/数组，避免外部修改污染默认值）
  clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  },

  // 便捷方法
  getSettings() { return this.get('settings'); },
  setSettings(s) { this.set('settings', s); },

  getClassSchedule() { return this.get('classSchedule'); },
  setClassSchedule(list) { this.set('classSchedule', list); },

  getEvents() { return this.get('events'); },
  setEvents(list) { this.set('events', list); },

  getGoals() { return this.get('goals'); },
  setGoals(list) { this.set('goals', list); },

  getTodos() { return this.get('todos'); },
  setTodos(list) { this.set('todos', list); },

  getPlan() { return this.get('plan'); },
  setPlan(list) { this.set('plan', list); },

  getCheckins() { return this.get('checkins'); },
  setCheckins(list) { this.set('checkins', list); },

  getDailyState() { return this.get('dailyState'); },
  setDailyState(list) { this.set('dailyState', list); },

  getSummaries() { return this.get('summaries'); },
  setSummaries(obj) { this.set('summaries', obj); },
};
