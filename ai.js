// ai.js —— DeepSeek 调用 + 排程/调整/总结 prompt + JSON 解析

const DEEPSEEK_URL = 'https://api.deepseek.com/v1/chat/completions';

// 调用 DeepSeek，返回消息文本
// jsonMode 为 true 时强制返回 JSON（用于排程/调整），false 时返回普通文本（用于总结）
async function callDeepSeek(messages, jsonMode = true) {
  const settings = Data.getSettings();
  if (!settings.apiKey) throw new Error('NO_KEY');

  const body = { model: 'deepseek-chat', messages, temperature: 0.7 };
  if (jsonMode) body.response_format = { type: 'json_object' };

  const res = await fetch(DEEPSEEK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + settings.apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    let msg = 'AI 请求失败（HTTP ' + res.status + '）';
    try {
      const j = await res.json();
      if (j.error && j.error.message) msg += '：' + j.error.message;
    } catch (e) {}
    throw new Error(msg);
  }

  const data = await res.json();
  const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) throw new Error('AI 返回为空');
  return content;
}

// 生成排程的上下文文本
function buildScheduleContext(start, end) {
  const settings = Data.getSettings();
  const schedule = Data.getClassSchedule();
  const goals = Data.getGoals();
  const todos = Data.getTodos().filter(t => !t.done);
  const events = Data.getEvents().filter(e => e.date >= start && e.date <= end);

  const classTexts = schedule.map(c =>
    DAY_NAMES[c.day - 1] + '：' + c.start + '-' + c.end + ' ' + c.name + (c.location ? '（' + c.location + '）' : '')
  );

  const eventTexts = events.map(e => {
    const wd = getWeekday(strToDate(e.date));
    return '- ' + e.date + '（' + DAY_NAMES[wd - 1] + '）' + e.start + '-' + e.end + ' ' + e.name + (e.location ? '（' + e.location + '）' : '');
  });

  const goalTexts = goals.map(g => {
    const remain = Math.max(0, (g.total || 0) - (g.done || 0));
    const typeLabel = g.type === 'duration' ? '时长' : '数量';
    return '- ' + g.subject + '（' + typeLabel + '）：共 ' + g.total + ' ' + g.unit + '，剩余 ' + remain + ' ' + g.unit + '，截止 ' + g.endDate;
  });

  const todoTexts = todos.map(t => {
    let s = '- ' + t.title;
    if (t.dueDate) s += '（截止 ' + t.dueDate + '）';
    if (t.estMinutes) s += '（约 ' + t.estMinutes + ' 分钟）';
    return s;
  });

  const dates = [];
  let d = strToDate(start);
  const endD = strToDate(end);
  while (d <= endD) {
    dates.push(dateToStr(d));
    d.setDate(d.getDate() + 1);
  }

  const freeTexts = [];
  for (const dateStr of dates) {
    const slots = getFreeSlotsForDate(schedule, [], events, dateStr, settings.dayStart, settings.dayEnd);
    const slotTexts = slots.map(s => minutesToTime(s[0]) + '-' + minutesToTime(s[1]));
    const label = dateStr + '（' + DAY_NAMES[getWeekday(strToDate(dateStr)) - 1] + '）';
    freeTexts.push(label + '：' + (slotTexts.length ? slotTexts.join('、') : '无'));
  }

  return [
    '请为 ' + start + ' 到 ' + end + ' 生成一份学习计划。',
    '',
    '【课表】（这些时间不能安排学习）',
    classTexts.length ? classTexts.join('\n') : '（无）',
    '',
    '【其他临时安排】（这些时间也不能安排学习）',
    eventTexts.length ? eventTexts.join('\n') : '（无）',
    '',
    '【学习目标】',
    goalTexts.length ? goalTexts.join('\n') : '（无）',
    '',
    '【待办事项】',
    todoTexts.length ? todoTexts.join('\n') : '（无）',
    '',
    '【每日可学习时间】每天 ' + settings.dayStart + ' 到 ' + settings.dayEnd + '，单个学习块建议 ' + settings.blockMinutes + ' 分钟',
    '',
    '【每天的空闲时段】',
    freeTexts.join('\n'),
    '',
    '要求：',
    '1. 把学习目标的总量合理分配到各天空闲时段，尽量在截止日前完成；',
    '2. 不同科目交替安排，难的科目放在精力好的时段；',
    '3. 每个学习块都要落在上面给出的空闲时段内，时长通常 25-90 分钟；',
    '4. 只输出 json 格式，不要输出任何解释或多余文字，格式如下：',
    '{"blocks":[{"date":"YYYY-MM-DD","start":"HH:mm","end":"HH:mm","subject":"科目","task":"具体学习任务"}]}',
  ].join('\n');
}

// 解析 AI 返回的 JSON，得到 blocks 数组
function parseBlocks(content) {
  let obj;
  try {
    obj = JSON.parse(content);
  } catch (e) {
    const m = content.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('AI 返回无法解析');
    obj = JSON.parse(m[0]);
  }
  const blocks = obj.blocks !== undefined ? obj.blocks : (Array.isArray(obj) ? obj : null);
  if (!Array.isArray(blocks)) throw new Error('AI 返回格式不对');
  return blocks;
}

// 规范化并保存排程结果，返回保存的 blocks
function normalizeAndSaveBlocks(rawBlocks, start, end) {
  const goals = Data.getGoals();
  const blocks = [];
  for (const b of rawBlocks) {
    if (!b || !b.date || !b.start || !b.end) continue;
    if (b.date < start || b.date > end) continue;
    if (b.end <= b.start) continue;
    const subject = (b.subject || '学习').toString().trim();
    // 按科目匹配目标（优先时长类），用于后续打卡时累计进度
    const goal = goals.find(g => g.subject.trim() === subject && g.type === 'duration')
      || goals.find(g => g.subject.trim() === subject);
    blocks.push({
      id: 'p' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      date: b.date,
      start: b.start,
      end: b.end,
      subject,
      task: (b.task || '').toString().trim(),
      goalId: goal ? goal.id : null,
      todoId: null,
      done: false,
      actualMinutes: null,
    });
  }
  blocks.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));

  // 保留范围外的旧计划（尤其是过去的已完成记录）
  const existing = Data.getPlan();
  const kept = existing.filter(p => p.date < start || p.date > end);
  Data.setPlan(kept.concat(blocks));
  return blocks;
}

// 完整排程流程
async function generateSchedule(start, end) {
  const prompt = buildScheduleContext(start, end);
  const content = await callDeepSeek([
    { role: 'system', content: '你是一名认真细致的学习规划助手，帮助用户把学习任务安排进空闲时间。你只输出符合要求的 json 格式结果，不输出任何解释或多余文字。' },
    { role: 'user', content: prompt },
  ]);
  const rawBlocks = parseBlocks(content);
  return normalizeAndSaveBlocks(rawBlocks, start, end);
}

// 数字显示（整数直接显示，小数保留一位）
function fmtNum(n) {
  n = n || 0;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

// 生成「根据前一天状态调整」的上下文文本
function buildAdjustContext(start, end) {
  const settings = Data.getSettings();
  const schedule = Data.getClassSchedule();
  const goals = Data.getGoals();
  const todos = Data.getTodos().filter(t => !t.done);
  const events = Data.getEvents().filter(e => e.date >= start && e.date <= end);

  const yesterday = addDays(start, -1);

  const yState = Data.getDailyState().find(s => s.date === yesterday);
  const yRatio = yState ? Math.round((yState.completedRatio || 0) * 100) : null;
  const yNote = yState && yState.note ? yState.note : '（无）';

  const yUnfinished = Data.getPlan().filter(p => p.date === yesterday && !p.done);
  const yUnfinishedTexts = yUnfinished.map(p => {
    const mins = timeToMinutes(p.end) - timeToMinutes(p.start);
    return '- ' + p.subject + (p.task ? ' · ' + p.task : '') + '（约 ' + mins + ' 分钟）';
  });

  const eventTexts = events.map(e => {
    const wd = getWeekday(strToDate(e.date));
    return '- ' + e.date + '（' + DAY_NAMES[wd - 1] + '）' + e.start + '-' + e.end + ' ' + e.name + (e.location ? '（' + e.location + '）' : '');
  });

  const goalTexts = goals.map(g => {
    const remain = Math.max(0, (g.total || 0) - (g.done || 0));
    const typeLabel = g.type === 'duration' ? '时长' : '数量';
    return '- ' + g.subject + '（' + typeLabel + '）：共 ' + g.total + ' ' + g.unit + '，剩余 ' + fmtNum(remain) + ' ' + g.unit + '，截止 ' + g.endDate;
  });

  const todoTexts = todos.map(t => {
    let s = '- ' + t.title;
    if (t.dueDate) s += '（截止 ' + t.dueDate + '）';
    if (t.estMinutes) s += '（约 ' + t.estMinutes + ' 分钟）';
    return s;
  });

  const dates = [];
  let d = strToDate(start);
  const endD = strToDate(end);
  while (d <= endD) {
    dates.push(dateToStr(d));
    d.setDate(d.getDate() + 1);
  }

  const freeTexts = [];
  for (const dateStr of dates) {
    const slots = getFreeSlotsForDate(schedule, [], events, dateStr, settings.dayStart, settings.dayEnd);
    const slotTexts = slots.map(s => minutesToTime(s[0]) + '-' + minutesToTime(s[1]));
    const label = dateStr + '（' + DAY_NAMES[getWeekday(strToDate(dateStr)) - 1] + '）';
    freeTexts.push(label + '：' + (slotTexts.length ? slotTexts.join('、') : '无'));
  }

  return [
    '请根据昨天的学习情况，调整并重新生成 ' + start + ' 到 ' + end + ' 的学习计划。',
    '',
    '【昨日学习情况】',
    '日期：' + yesterday,
    '完成率：' + (yRatio === null ? '（无记录）' : yRatio + '%'),
    '备注：' + yNote,
    '昨日未完成的学习任务：',
    yUnfinishedTexts.length ? yUnfinishedTexts.join('\n') : '（全部完成）',
    '',
    '【其他临时安排】（这些时间也不能安排学习）',
    eventTexts.length ? eventTexts.join('\n') : '（无）',
    '',
    '【当前剩余学习目标】',
    goalTexts.length ? goalTexts.join('\n') : '（无）',
    '',
    '【待办事项】',
    todoTexts.length ? todoTexts.join('\n') : '（无）',
    '',
    '【每日可学习时间】每天 ' + settings.dayStart + ' 到 ' + settings.dayEnd + '，单个学习块建议 ' + settings.blockMinutes + ' 分钟',
    '',
    '【每天的空闲时段】',
    freeTexts.join('\n'),
    '',
    '要求：',
    '1. 优先把昨日未完成的任务安排到今天或最近几天的空闲时段；',
    '2. 结合昨日完成率和备注调整节奏：完成率偏低就适当减轻每日学习量，偏高可保持或适当增加；',
    '3. 不同科目交替，每个学习块落在空闲时段内，时长通常 25-90 分钟；',
    '4. 只输出 json 格式，不要输出任何解释，格式如下：',
    '{"blocks":[{"date":"YYYY-MM-DD","start":"HH:mm","end":"HH:mm","subject":"科目","task":"具体学习任务"}]}',
  ].join('\n');
}

// 完整调整流程
async function adjustSchedule(start, end) {
  const prompt = buildAdjustContext(start, end);
  const content = await callDeepSeek([
    { role: 'system', content: '你是一名认真细致的学习规划助手，帮助用户根据前一天的学习情况调整后续计划。你只输出符合要求的 json 格式结果，不输出任何解释或多余文字。' },
    { role: 'user', content: prompt },
  ]);
  const rawBlocks = parseBlocks(content);
  return normalizeAndSaveBlocks(rawBlocks, start, end);
}

// 生成某时段的学习总结（普通文本）
async function generateSummary(label, start, end, stats) {
  const checkins = Data.getCheckins().filter(k => k.date >= start && k.date <= end);
  const plan = Data.getPlan();
  const planById = {};
  for (const p of plan) planById[p.id] = p;

  const detailLines = checkins.map(k => {
    const p = planById[k.planId];
    const title = p ? (p.subject + (p.task ? ' · ' + p.task : '')) : '学习';
    return '- ' + k.date + '：' + title + '（' + k.actualMinutes + ' 分钟）';
  });

  const subjectLines = Object.entries(stats.bySubject).map(([s, min]) => s + ' ' + (Math.round(min / 6) / 10) + ' 小时');

  const prompt = [
    '请为「' + label + '」的学习情况写一份总结。',
    '',
    '【数据】',
    '学习总时长：' + (Math.round(stats.totalMinutes / 6) / 10) + ' 小时',
    '打卡次数：' + stats.count + ' 次',
    '完成率：' + (stats.ratio === null ? '无记录' : stats.ratio + '%'),
    '各科目时长：' + (subjectLines.length ? subjectLines.join('、') : '无'),
    '',
    '【打卡明细】',
    detailLines.length ? detailLines.join('\n') : '（无打卡记录）',
    '',
    '要求：用鼓励、具体、温和的语气写 3-5 句话，肯定做得好的地方，指出可改进之处，并给一句下一步建议。直接输出总结文字，不要标题、不要列表符号、不要 markdown。',
  ].join('\n');

  const content = await callDeepSeek([
    { role: 'system', content: '你是一名温和而专业的学习教练，善于总结和鼓励学习者。' },
    { role: 'user', content: prompt },
  ], false);
  return content.trim();
}
