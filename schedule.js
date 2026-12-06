// schedule.js —— 日期/时间工具 + 把每周课表展开成具体日期

const DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

// Date -> 'YYYY-MM-DD'
function dateToStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

// 'YYYY-MM-DD' -> Date（本地时区，避免 UTC 偏移）
function strToDate(s) {
  const parts = s.split('-').map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

// 某日期是周几（1=周一 ... 7=周日）
function getWeekday(d) {
  const w = d.getDay(); // 0=周日
  return w === 0 ? 7 : w;
}

// 某日期所在周的周一
function getMonday(d) {
  const monday = new Date(d);
  monday.setDate(d.getDate() - (getWeekday(d) - 1));
  return monday;
}

// 返回某个周一所在周的 7 天（周一到周日，Date 数组）
function getWeekDates(monday) {
  const arr = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    arr.push(d);
  }
  return arr;
}

// 把每周课表展开为某一天（dateStr）的课程块，按开始时间排序
// schedule 来自 Data.getClassSchedule()
function expandClassesForDate(schedule, dateStr) {
  const wd = getWeekday(strToDate(dateStr));
  return schedule
    .filter(c => c.day === wd)
    .map(c => ({ id: c.id, name: c.name, start: c.start, end: c.end, location: c.location }))
    .sort((a, b) => a.start.localeCompare(b.start));
}

// 'HH:mm' -> 分钟数（用于比较时间、计算空闲时段）
function timeToMinutes(t) {
  const p = t.split(':').map(Number);
  return p[0] * 60 + p[1];
}

// 本周日期范围（周一到周日，'YYYY-MM-DD'）
function thisWeekRange() {
  const monday = getMonday(new Date());
  const dates = getWeekDates(monday);
  return { start: dateToStr(dates[0]), end: dateToStr(dates[6]) };
}

// 本月日期范围（1 号到月底，'YYYY-MM-DD'）
function thisMonthRange() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { start: dateToStr(first), end: dateToStr(last) };
}

// 某日期所在月份的范围（'YYYY-MM-DD'）
function monthRange(refDate) {
  const first = new Date(refDate.getFullYear(), refDate.getMonth(), 1);
  const last = new Date(refDate.getFullYear(), refDate.getMonth() + 1, 0);
  return { start: dateToStr(first), end: dateToStr(last) };
}

// 日期加减 n 天（'YYYY-MM-DD' -> 'YYYY-MM-DD'）
function addDays(dateStr, n) {
  const d = strToDate(dateStr);
  d.setDate(d.getDate() + n);
  return dateToStr(d);
}

// 分钟数 -> 'HH:mm'
function minutesToTime(m) {
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

// 计算某天的空闲时段：可学习时段（dayStart~dayEnd）减去课表和已有计划
// 返回 [[startMin, endMin], ...] 的数组（分钟数表示）
function getFreeSlotsForDate(schedule, plan, events, dateStr, dayStart, dayEnd) {
  const wd = getWeekday(strToDate(dateStr));
  const busy = [];
  for (const c of schedule) if (c.day === wd) busy.push([timeToMinutes(c.start), timeToMinutes(c.end)]);
  for (const p of plan) if (p.date === dateStr) busy.push([timeToMinutes(p.start), timeToMinutes(p.end)]);
  for (const e of events) if (e.date === dateStr) busy.push([timeToMinutes(e.start), timeToMinutes(e.end)]);
  busy.sort((a, b) => a[0] - b[0]);

  // 合并重叠时段
  const merged = [];
  for (const [s, e] of busy) {
    if (merged.length && s <= merged[merged.length - 1][1]) {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
    } else {
      merged.push([s, e]);
    }
  }

  const dayStartMin = timeToMinutes(dayStart);
  const dayEndMin = timeToMinutes(dayEnd);
  const slots = [];
  let cursor = dayStartMin;
  for (const [s, e] of merged) {
    if (e <= dayStartMin) continue;
    if (s >= dayEndMin) break;
    if (s > cursor) slots.push([cursor, Math.min(s, dayEndMin)]);
    cursor = Math.max(cursor, e);
  }
  if (cursor < dayEndMin) slots.push([cursor, dayEndMin]);
  return slots;
}
