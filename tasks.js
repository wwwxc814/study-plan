// tasks.js —— 任务池计算：剩余量、已排分钟、排序、覆盖率

const PRIORITY_WEIGHTS = { 1: 0.8, 2: 1.0, 3: 1.3 };

function priorityWeight(p) {
  return PRIORITY_WEIGHTS[Number(p)] || 1;
}

function starText(p) {
  p = Number(p) || 2;
  p = Math.max(1, Math.min(3, p));
  return '★'.repeat(p) + '☆'.repeat(3 - p);
}

function unitFactor(unit) {
  return unit === '分钟' ? 1 : 60;
}

function goalTotalMinutes(g) {
  const total = Number(g.total) || 0;
  if (g.type === 'count') return total * (Number(g.minutesPerUnit) || 60);
  return total * unitFactor(g.unit);
}

function goalCoveredMinutes(g, tasks) {
  return tasks
    .filter(t => t.parentType === 'goal' && t.parentId === g.id)
    .reduce((s, t) => s + (Number(t.estMinutes) || 0), 0);
}

function goalUndecomposedMinutes(g, tasks) {
  return Math.max(0, goalTotalMinutes(g) - goalCoveredMinutes(g, tasks));
}

function todoTotalMinutes(td) {
  return Math.max(1, Number(td.estMinutes) || 30);
}

function todoCoveredMinutes(td, tasks) {
  return tasks
    .filter(t => t.parentType === 'todo' && t.parentId === td.id)
    .reduce((s, t) => s + (Number(t.estMinutes) || 0), 0);
}

function todoUndecomposedMinutes(td, tasks) {
  return Math.max(0, todoTotalMinutes(td) - todoCoveredMinutes(td, tasks));
}

function taskDone(t) {
  return (Number(t.doneMinutes) || 0) >= (Number(t.estMinutes) || 0);
}

function blockLength(b) {
  return Math.max(0, timeToMinutes(b.end) - timeToMinutes(b.start));
}

function nowInfo() {
  const d = new Date();
  return { date: dateToStr(d), minutes: d.getHours() * 60 + d.getMinutes() };
}

// 未来未完成块才算「已排」
function isFutureBlock(b, now) {
  if (!b || b.done) return false;
  if (b.date > now.date) return true;
  if (b.date < now.date) return false;
  return timeToMinutes(b.end) > now.minutes;
}

function plannedMinutes(taskId, plan, now) {
  return plan
    .filter(p => p && p.taskId === taskId && isFutureBlock(p, now))
    .reduce((s, p) => s + blockLength(p), 0);
}

function taskRemaining(t, plan, now) {
  const est = Number(t.estMinutes) || 0;
  const done = Number(t.doneMinutes) || 0;
  return Math.max(0, est - done - plannedMinutes(t.id, plan, now));
}

function daysLeft(dateStr, todayStr) {
  if (!dateStr) return 14;
  const diff = Math.round((strToDate(dateStr) - strToDate(todayStr)) / 86400000);
  return Math.max(1, diff + 1);
}

// 任务池：按父级分数分组，组内按建议顺序
// 返回 [{ key, parentType, parentId, label, dueDate, priority, remaining, daysLeft, score, items }]
function buildPool(goals, todos, tasks, plan, now) {
  const today = now.date;
  const groups = [];

  function addGroup(parentType, parentId, label, dueDate, priority, items) {
    const remaining = items.reduce((s, it) => s + it.remaining, 0);
    if (remaining <= 0) return;
    const dl = daysLeft(dueDate, today);
    groups.push({
      key: parentType + ':' + parentId,
      parentType,
      parentId,
      label,
      dueDate: dueDate || '',
      priority: Number(priority) || 2,
      remaining,
      daysLeft: dl,
      score: (remaining / dl) * priorityWeight(priority),
      items: items.sort((a, b) => (a.order || 0) - (b.order || 0)),
    });
  }

  for (const g of goals) {
    const total = goalTotalMinutes(g);
    if (total <= 0) continue;
    if ((Number(g.doneMinutes) || 0) >= total) continue;

    const gTasks = tasks.filter(t => t.parentType === 'goal' && t.parentId === g.id);
    const items = [];
    for (const t of gTasks) {
      const rem = taskRemaining(t, plan, now);
      if (rem > 0) {
        items.push({
          kind: 'task',
          id: t.id,
          parentType: 'goal',
          parentId: g.id,
          title: t.title,
          estMinutes: t.estMinutes,
          doneMinutes: t.doneMinutes,
          remaining: rem,
          order: Number(t.order) || 0,
          priority: g.priority,
          dueDate: g.endDate,
        });
      }
    }
    const undecomp = goalUndecomposedMinutes(g, tasks);
    if (undecomp > 0) {
      items.push({
        kind: 'virtual',
        id: 'vg:' + g.id,
        parentType: 'goal',
        parentId: g.id,
        title: g.subject + ' · 未拆分部分',
        estMinutes: undecomp,
        doneMinutes: 0,
        remaining: undecomp,
        order: 1e9,
        priority: g.priority,
        dueDate: g.endDate,
        virtual: true,
      });
    }
    addGroup('goal', g.id, g.subject, g.endDate, g.priority, items);
  }

  for (const td of todos) {
    if (td.done) continue;
    const tdTasks = tasks.filter(t => t.parentType === 'todo' && t.parentId === td.id);
    const items = [];
    for (const t of tdTasks) {
      const rem = taskRemaining(t, plan, now);
      if (rem > 0) {
        items.push({
          kind: 'task',
          id: t.id,
          parentType: 'todo',
          parentId: td.id,
          title: t.title,
          estMinutes: t.estMinutes,
          doneMinutes: t.doneMinutes,
          remaining: rem,
          order: Number(t.order) || 0,
          priority: td.priority,
          dueDate: td.dueDate,
        });
      }
    }
    const undecomp = todoUndecomposedMinutes(td, tasks);
    if (undecomp > 0) {
      items.push({
        kind: 'virtual',
        id: 'vt:' + td.id,
        parentType: 'todo',
        parentId: td.id,
        title: tdTasks.length ? td.title + ' · 未拆分部分' : td.title,
        estMinutes: undecomp,
        doneMinutes: 0,
        remaining: undecomp,
        order: 1e9,
        priority: td.priority,
        dueDate: td.dueDate,
        virtual: true,
      });
    }
    addGroup('todo', td.id, '待办：' + td.title, td.dueDate, td.priority, items);
  }

  groups.sort((a, b) => b.score - a.score);
  return groups;
}
