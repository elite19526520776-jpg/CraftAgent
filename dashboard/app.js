const find = id => document.getElementById(id);
const translate = [...document.querySelectorAll('[data-en]')];
for (const node of translate) node.dataset.zh = node.textContent;
let english = !navigator.language.startsWith('zh');
let latest;
const tr = (zh, en) => english ? en : zh;
function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

let previous;
function landscape(mode) {
  if (mode === previous) return;
  previous = mode;
  const c = document.querySelector('canvas').getContext('2d');
  const dark = mode !== 'day';
  function rect(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(Math.floor(x), Math.floor(y), w, h);
  }
  const sky = c.createLinearGradient(0, 0, 0, 85);
  sky.addColorStop(0, dark ? '#213758' : '#6dbad9');
  sky.addColorStop(1, dark ? '#ac8eac' : '#ffe4ae');
  rect(0, 0, 400, 90, sky);
  if (dark) {
    for (let i = 1; i < 76; i++) rect(i * 67 % 400, i * i % 52, 1, 1, '#dee9ef');
  } else {
    for (const [x, y] of [[161, 22], [270, 13], [354, 34]]) {
      rect(x, y, 36, 3, '#fff6dd');
      rect(x + 8, y - 3, 18, 4, '#fff6dd');
      rect(x + 12, y - 5, 9, 3, '#fff6dd');
    }
  }
  rect(225, 15, 23, 23, '#fff2c72a');
  rect(229, 19, 15, 15, dark ? '#f7f4e6' : '#ffed9f');
  for (const [layer, color] of (dark ? ['#576386', '#384f6c', '#26445a'] :
    ['#80a9b4', '#558d95', '#346e71']).entries()) {
    for (let x = 0; x < 400; x += 4) {
      const h = 24 - 6 * layer + Math.abs(Math.sin(x / 29 + layer * 4)) * 19 + Math.cos(x / 6) * 3;
      rect(x, 90 - h, 4, 50, color);
    }
  }
  function pine(x, y, size, color) {
    rect(x - 1, y - size, 3, size, '#344743');
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j <= 4; j++) {
        const d = Math.floor((j + i) * size / 22);
        rect(x - d, y - size + (i * 4 + j) * size / 16, d * 2 + 1, 4, color);
      }
    }
  }
  for (let x = 110; x < 408; x += 8) pine(x, 77, 14 + x % 17, dark ? '#203a4b' : '#24595c');
  rect(0, 74, 400, 16, dark ? '#395465' : '#528575');
  rect(0, 77, 238, 13, dark ? '#466985' : '#6ca2af');
  for (let i = 1; i < 25; i++) rect(i * 13 % 226, 78 + i * 5 % 12, 8, 1, '#b0ccd383');
  pine(355, 76, 45, '#153e46');
  pine(377, 81, 36, '#102e37');
  pine(253, 75, 35, '#153d41');
  rect(275, 50, 58, 26, '#583c36');
  for (let i = 0; i < 6; i++) rect(277, 51 + i * 4, 54, 3, dark ? '#825444' : '#aa6946');
  rect(315, 31, 6, 13, '#674942');
  for (let i = 0; i < 5; i++) rect(316 + i * 2, 26 - i * 4, 4 + i, 3, '#eef0ea75');
  for (let i = 0; i < 8; i++) {
    rect(290 - i * 3, 34 + i * 3, 28 + i * 6, 3, i % 2 ? '#3b3740' : '#51414a');
    rect(290 - i * 3, 34 + i * 3, 4, 3, '#80544b');
  }
  for (const x of [281, 316]) {
    rect(x, 59, 11, 10, '#49363a');
    for (const offset of [1, 6]) rect(x + offset, 60, 4, 8, '#ffcf74');
    rect(x, 63, 11, 1, '#60403c');
  }
  rect(299, 59, 10, 17, '#49353a');
  rect(301, 61, 6, 6, '#ffb755');
  rect(296, 75, 16, 2, '#b18864');
  for (let i = 0; i < 5; i++) rect(297 - i * 3, 77 + i * 3, 14 + i, 3, '#bfa17b');
  for (const x of [196, 213, 394, 340]) pine(x, 92, 25 + x % 22, '#122f36');
}

function render(data) {
  const game = data?.game;
  document.documentElement.lang = tr('zh-CN', 'en');
  for (const node of translate) node.textContent = node.dataset[tr('zh', 'en')];
  find('lang').textContent = tr('EN', '中文');
  landscape(game ? game.time.isDay ? 'day' : 'night' : 'offline');
  find('live').className = 'right ' + (data?.halted || !data ? 'alert' : game ? 'online' : '');
  find('live').textContent = !data ? tr('服务离线', 'Offline') : data.halted ? tr('已急停', 'Stopped') :
    game ? tr('已连接', 'Connected') : data.connection === 'connecting' ? tr('连接中', 'Connecting') : tr('未连接', 'Disconnected');
  find('version').textContent = data ? 'Minecraft Java ' + data.version : 'CraftAgent';
  const worlds = { overworld: '主世界', the_nether: '下界', the_end: '末地' };
  find('dimension').textContent = game ? tr(worlds[game.location.dimension], '') || game.location.dimension.replaceAll('_', ' ') :
    data ? tr('等待进入世界', 'Waiting for spawn') : tr('监控连接中断', 'Monitor offline');
  find('clock').textContent = game ? tr('第 ' + game.time.day + ' 天', 'Day ' + game.time.day) + ' · ' +
    [Math.floor(game.time.timeOfDay / 1000 + 6) % 24, Math.floor(game.time.timeOfDay % 1000 * .06)]
      .map(n => String(n).padStart(2, '0')).join(':') : '';
  find('position').replaceChildren();
  if (game) {
    for (const key of ['x', 'y', 'z']) {
      const value = element('span', ' ' + game.location[key].toFixed(1));
      value.prepend(element('b', key.toUpperCase()));
      find('position').append(value);
    }
  } else find('position').textContent = data ? tr('通过 MCP 连接游戏', 'Connect through MCP') : tr('正在重试…', 'Retrying…');
  find('meters').replaceChildren();
  for (const [key, label] of [['health', tr('生命值', 'Health')], ['food', tr('饱食度', 'Hunger')], ['oxygen', tr('氧气', 'Oxygen')]]) {
    const value = game?.health[key];
    const row = element('div', '', 'meter ' + key);
    const bar = document.createElement('progress');
    bar.setAttribute('aria-label', label);
    bar.max = 20;
    bar.value = value ?? 0;
    row.append(element('span', label), bar, element('output', Number.isFinite(value) ? +value.toFixed(1) + ' / 20' : '—'));
    find('meters').append(row);
  }
  const reasons = data?.danger.reasons ?? [];
  find('danger').className = reasons.length ? 'warning' : '';
  find('danger').textContent = !game ? tr('暂无环境数据', 'No world data') :
    reasons.length ? tr('危险 · ', 'Danger · ') + reasons.join(', ') : tr('未检测到附近危险', 'No nearby threats detected');
  find('armor').replaceChildren();
  for (const [slot, label] of Object.entries({ head: '头部', torso: '胸部', legs: '腿部', feet: '脚部' })) {
    const piece = element('div', game?.armor[slot]?.replaceAll('_', ' ') ?? '—');
    piece.prepend(element('small', tr(label, slot)));
    find('armor').append(piece);
  }
  find('items').replaceChildren();
  for (const item of game?.items ?? []) {
    const row = element('div', item.item.replaceAll('_', ' '), 'row');
    row.append(element('b', '×' + item.count));
    find('items').append(row);
  }
  find('total').textContent = game ? game.items.length + tr(' 种物品', ' types') : '—';
  if (!game?.items.length) find('items').append(element('div', game ? tr('背包为空', 'Empty inventory') : '—', 'muted'));
  find('pending').textContent = data ? data.pending + tr(' 项排队中', ' queued') : '—';
  const states = { running: '执行中', queued: '排队中', succeeded: '已完成', timed_out: '超时', cancelled: '已取消', failed: '失败' };
  find('tasks').replaceChildren();
  for (const task of data?.tasks ?? []) {
    const line = element('div', '', 'task ' + task.state);
    const row = element('div', task.action, 'row');
    row.append(element('span', tr(states[task.state], task.state), 'state'));
    const progress = task.collected ?? task.placed;
    const limit = task.requested ?? task.needed;
    const info = [new Date(task.updatedAt).toLocaleTimeString(), task.step, task.error,
      limit ? progress + ' / ' + limit : null].filter(Boolean);
    line.append(row, element('div', info.join(' · '), 'muted'));
    find('tasks').append(line);
  }
  if (!data?.tasks.length) find('tasks').append(element('div', tr('暂无任务记录', 'No recent tasks'), 'muted'));
  find('updated').textContent = data ? tr('更新于 ', 'Updated ') + new Date().toLocaleTimeString() : '';
}
find('lang').onclick = () => { english = !english; render(latest); };
async function refresh() {
  try {
    const response = await fetch('/state', { signal: AbortSignal.timeout(3000) });
    latest = response.ok ? await response.json() : null;
  } catch {
    latest = null;
  }
  render(latest);
  setTimeout(refresh, 1000);
}
void refresh();
