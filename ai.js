// ai.js —— DeepSeek 调用 + 任务拆分 prompt（AI 只拆任务，不参与排程）

const DEEPSEEK_URL = 'https://api.deepseek.com/v1/chat/completions';

async function callDeepSeek(messages, jsonMode = true) {
  const settings = Data.getSettings();
  if (!settings.apiKey) throw new Error('NO_KEY');

  const body = { model: 'deepseek-chat', messages, temperature: 0.5 };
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

function parseAiJson(content) {
  let obj;
  try {
    obj = JSON.parse(content);
  } catch (e) {
    const m = content.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('AI 返回无法解析');
    obj = JSON.parse(m[0]);
  }
  return obj;
}

// 拆分任务
// opts: { label, type, total, unit, minutesPerUnit, undecomp, dueDate, priority, outline, existingTitles, blockMinutes }
async function decomposeTasks(opts) {
  const typeLine = opts.type === 'count'
    ? '类型：数量，共 ' + opts.total + ' ' + (opts.unit || '个') + '，每单位约 ' + (opts.minutesPerUnit || 60) + ' 分钟'
    : '类型：时长，剩余未拆分 ' + opts.undecomp + ' 分钟';

  const prompt = [
    '你是学习任务拆解助手。把下面的学习任务拆成具体、可执行的小任务。',
    '',
    '任务：' + opts.label,
    typeLine,
    '剩余未拆分：' + opts.undecomp + ' 分钟',
    '截止日期：' + (opts.dueDate || '未设置'),
    '优先级：' + (opts.priority || 2) + ' 星',
    '建议单块时长：约 ' + (opts.blockMinutes || 50) + ' 分钟',
    opts.outline ? '学习大纲：' + opts.outline : '学习大纲：无',
    '已有任务：' + (opts.existingTitles && opts.existingTitles.length ? opts.existingTitles.join('；') : '无'),
    '',
    '要求：',
    '1. 每个任务必须是具体动作，例如「看第 3 章极限并做 10 道题」，禁止「学习数学」这种空话；',
    '2. 每个任务预计 25–90 分钟；天然更长的一步（如整套卷）可以超过 90，但要在标题里写清楚；',
    '3. 所有任务的预计时长之和约等于 ' + opts.undecomp + ' 分钟；',
    '4. 按建议执行顺序排列，先基础后练习；',
    '5. 只输出 JSON，不要解释，格式：{"tasks":[{"title":"...","minutes":50}]}',
  ].join('\n');

  const content = await callDeepSeek([
    { role: 'system', content: '你是一名认真细致的学习任务拆解助手。你只输出符合要求的 json，不输出任何解释。' },
    { role: 'user', content: prompt },
  ]);

  const obj = parseAiJson(content);
  const raw = obj.tasks !== undefined ? obj.tasks : (Array.isArray(obj) ? obj : null);
  if (!Array.isArray(raw)) throw new Error('AI 返回格式不对');

  const tasks = [];
  for (const t of raw) {
    if (!t) continue;
    const title = String(t.title || '').trim();
    const minutes = Number(t.minutes !== undefined ? t.minutes : (t.estMinutes !== undefined ? t.estMinutes : t.duration));
    if (!title || !isFinite(minutes)) continue;
    tasks.push({ title, minutes: Math.max(5, Math.min(240, Math.round(minutes))) });
    if (tasks.length >= 30) break;
  }
  if (tasks.length === 0) throw new Error('AI 没有生成有效任务');
  return tasks;
}
