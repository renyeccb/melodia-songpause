'use strict';

// 离线测试：用假的 melodia 宿主跑 main.js，检查计数、暂停与播放页开关
const fs = require('fs');
const vm = require('vm');

const code = fs.readFileSync(__dirname + '/main.js', 'utf8');

function createHost(settings, stored) {
  const handlers = {};
  const commands = {};
  const actions = {};
  const toasts = [];
  const states = {};
  const store = Object.assign({}, stored || {});
  let paused = 0;
  let playing = true;

  const melodia = {
    settings: {
      all: () => Promise.resolve(Object.assign({}, settings || {})),
      get: (k) => Promise.resolve((settings || {})[k]),
    },
    storage: {
      get: (k) => Promise.resolve(Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      set: (k, v) => { store[k] = v; return Promise.resolve(); },
      remove: (k) => { delete store[k]; return Promise.resolve(); },
    },
    player: {
      current: () => Promise.resolve(host.currentTrack),
      state: () => Promise.resolve({ playing, positionMs: host.positionMs || 0, durationMs: host.durationMs || 0 }),
      pause: () => {
        paused += 1;
        playing = false;
        return Promise.resolve();
      },
      play: () => { playing = true; return Promise.resolve(); },
    },
    ui: {
      toast: (text) => { toasts.push(text); return Promise.resolve(); },
      setState: (page, patch) => { states[page] = Object.assign({}, states[page], patch); return Promise.resolve(); },
    },
    on: (event, fn) => { (handlers[event] = handlers[event] || []).push(fn); },
    register: {
      action: (name, fn) => { actions[name] = fn; },
      command: (name, fn) => { commands[name] = fn; },
    },
  };

  const host = {
    melodia,
    handlers,
    commands,
    actions,
    toasts,
    states,
    store,
    currentTrack: null,
    positionMs: 0,
    durationMs: 0,
    get paused() { return paused; },
    get playing() { return playing; },
    emit(event, data) {
      (handlers[event] || []).forEach((fn) => fn(data));
    },
    song(id, dur, title) {
      this.currentTrack = { id, songId: id, title: title || ('歌 ' + id), durationMs: dur };
      this.durationMs = dur;
      this.positionMs = 0;
      playing = true;
      this.emit('songChanged', { id, songId: id, title: title || ('歌 ' + id) });
    },
    progress(pos, dur) {
      this.positionMs = pos;
      this.durationMs = dur || this.durationMs;
      this.emit('progress', { positionMs: pos, durationMs: dur || this.durationMs });
    },
    playState(value) { playing = value; this.emit('playStateChanged', { playing: value }); },
  };

  const ctx = { melodia, console, Promise, Number, String, Object, isFinite, setTimeout };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return host;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const assert = (cond, msg) => {
  if (!cond) { console.error('FAIL: ' + msg); process.exitCode = 1; }
  else console.log('ok  ' + msg);
};
const lastToast = (host) => host.toasts[host.toasts.length - 1] || '';

async function testListen() {
  const host = createHost({}, { limit: 5, lead: 2 });
  await tick();
  assert(host.states.panel && host.states.panel.enabled === true, '默认启用');
  assert(host.states.panel && host.states.panel.limitText === '5 首', '卡片显示 5 首');
  assert(host.states.panel && host.states.panel.leadText === '2 秒', '卡片显示提前 2 秒');
  const dur = 200000;

  for (let i = 1; i <= 3; i += 1) {
    host.song(i, dur);
    for (let p = 0; p <= 10000; p += 1000) host.progress(p, dur);
    await tick();
  }
  host.commands.status();
  assert(lastToast(host).startsWith('本轮 0/5'), '跳过的不计数：' + lastToast(host));

  for (let i = 4; i <= 7; i += 1) {
    host.song(i, dur);
    for (let p = 0; p <= dur; p += 1000) host.progress(p, dur);
    await tick();
  }
  assert(host.paused === 0, '听完 4 首还不暂停');
  assert(/4\/5/.test(host.states.panel.status), '卡片状态同步 4/5：' + host.states.panel.status);

  host.song(8, dur);
  for (let p = 0; p <= dur - 3000; p += 1000) host.progress(p, dur);
  assert(host.paused === 0, '第 5 首未到提前量不暂停');
  assert(/这首播完就暂停/.test(host.states.panel.status), '卡片显示“播完就暂停”');
  host.progress(dur - 1000, dur);
  await tick();
  assert(host.paused === 1, '第 5 首播完暂停一次');
  assert(host.toasts.some((t) => t.indexOf('已听满 5 首') >= 0), '有“已听满”提示');
  assert(host.states.panel.status === '已暂停（上一轮 5 首）', '暂停后卡片显示上一轮：' + host.states.panel.status);
  host.playState(true);
  await tick();
  assert(host.states.panel.status.startsWith('本轮 0/5'), '恢复播放后卡片归零：' + host.states.panel.status);
}

async function testToggle() {
  const host = createHost({}, { limit: 2 });
  await tick();
  const dur = 100000;

  host.actions.toggleEnabled({ value: false });
  await tick();
  assert(host.states.panel.enabled === false, '开关关闭后卡片状态为关');
  assert(host.store.enabled === false, '开关状态写入插件存储');
  assert(host.states.panel.status === '已关闭', '关闭时显示“已关闭”');

  host.song(1, dur);
  for (let p = 0; p <= dur; p += 1000) host.progress(p, dur);
  await tick();
  assert(host.paused === 0, '关闭时不计数、不暂停');
  assert(/0\/2/.test(host.states.panel.status) === false, '关闭时状态不显示进度');

  host.actions.toggleEnabled({ value: true });
  await tick();
  assert(host.states.panel.enabled === true, '开关恢复');
  assert(host.store.enabled === true, '恢复状态写入存储');
  assert(host.states.panel.status.indexOf('本轮') === 0, '恢复后显示进度');
}

async function testLimitControls() {
  const host = createHost({}, { limit: 5 });
  await tick();
  host.actions.decLimit();
  assert(host.store.limit === 4, '减一首写入存储');
  assert(host.states.panel.limitText === '4 首', '卡片显示 4 首');
  host.actions.incLimit();
  host.actions.incLimit();
  assert(host.store.limit === 6, '加两首到 6');
  for (let i = 0; i < 60; i += 1) host.actions.incLimit();
  assert(host.store.limit === 50, '上限 50');
  for (let i = 0; i < 60; i += 1) host.actions.decLimit();
  assert(host.store.limit === 1, '下限 1');
}

async function testStartRule() {
  const host = createHost({ rule: 'start' }, { limit: 2 });
  await tick();
  const dur = 120000;
  host.song(1, dur);
  for (let p = 0; p <= 5000; p += 1000) host.progress(p, dur);
  host.song(2, dur);
  await tick();
  assert(host.paused === 0, '切歌就算：第 2 首开始时不立即暂停');
  for (let p = 0; p <= dur; p += 1000) host.progress(p, dur);
  await tick();
  assert(host.paused === 1, '切歌就算：第 2 首播完暂停');
}

async function testSingleLoop() {
  const host = createHost({}, { limit: 2 });
  await tick();
  const dur = 100000;
  host.song(1, dur);
  for (let p = 0; p <= dur; p += 1000) host.progress(p, dur);
  await tick();
  assert(host.paused === 0, '单曲循环第一遍不暂停');
  host.progress(0, dur);
  host.progress(1000, dur);
  await tick();
  for (let p = 2000; p <= dur; p += 1000) host.progress(p, dur);
  await tick();
  assert(host.paused === 1, '单曲循环第二遍播完暂停');
}

async function testLead() {
  const host = createHost({}, { limit: 1, lead: 5 });
  await tick();
  const dur = 100000;
  assert(host.states.panel.leadText === '5 秒', '提前量显示 5 秒');
  host.song(1, dur);
  for (let p = 0; p <= 85000; p += 1000) host.progress(p, dur);
  assert(/1\/1/.test(host.states.panel.status), '85% 计数到 1/1');
  assert(host.paused === 0, '未到 95 秒不暂停');
  for (let p = 86000; p <= 94000; p += 1000) host.progress(p, dur);
  assert(host.paused === 0, '94 秒还没停');
  host.progress(95000, dur);
  await tick();
  assert(host.paused === 1, '到 95 秒提前暂停');

  host.actions.incLead();
  assert(host.store.lead === 6, '提前量 +1 写入存储');
  for (let i = 0; i < 30; i += 1) host.actions.decLead();
  assert(host.store.lead === 0, '提前量下限 0');
  for (let i = 0; i < 30; i += 1) host.actions.incLead();
  assert(host.store.lead === 20, '提前量上限 20');
}

async function testSettingsAndReset() {
  const host = createHost({}, { limit: 3 });
  await tick();
  const dur = 100000;
  host.song(1, dur);
  for (let p = 0; p <= dur * 0.85; p += 1000) host.progress(p, dur);
  assert(/1\/3/.test(host.states.panel.status), '卡片状态 1/3');
  host.actions.decLimit();
  host.actions.decLimit();
  assert(host.store.limit === 1, '上限调到 1');
  assert(host.paused === 0, '改小上限后不立即打断，等这首结尾');
  for (let p = Math.ceil(dur * 0.85) + 1000; p <= dur; p += 1000) host.progress(p, dur);
  await tick();
  assert(host.paused === 1, '改小上限后在这首结尾暂停');
  host.commands.reset();
  assert(/已重置/.test(lastToast(host)), '重置命令有提示');
  assert(/0\/1/.test(host.states.panel.status), '重置后卡片为 0/1');
}

(async () => {
  await testListen();
  await testToggle();
  await testLimitControls();
  await testStartRule();
  await testSingleLoop();
  await testLead();
  await testSettingsAndReset();
  console.log(process.exitCode ? 'SOME TESTS FAILED' : 'ALL TESTS PASSED');
})();
