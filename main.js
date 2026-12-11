'use strict';

/*
 * 听满 N 首暂停 —— Melodia 插件（沙盒脚本）
 *
 * 播放页卡片里直接开关、调首数；设置里改计数方式。
 *   listen（默认）：一首歌播放到 80% 才计 1 首；
 *   start：每换一首新歌就计 1 首。
 * 计数达到上限后，在当前这首结束前「提前 N 秒」暂停（默认 2 秒，可在卡片上调）。
 */
(function () {
  var PAGE = 'panel';
  var DEFAULTS = { limit: 5, rule: 'listen', notify: true, enabled: true, leadSec: 2 };
  var MAX_LIMIT = 50;
  var MAX_LEAD_SEC = 20;
  var LISTEN_RATIO = 0.8;
  var LISTEN_FALLBACK_MS = 60 * 1000;

  var cfg = {
    limit: DEFAULTS.limit,
    rule: DEFAULTS.rule,
    notify: DEFAULTS.notify,
    enabled: DEFAULTS.enabled,
    leadSec: DEFAULTS.leadSec
  };

  // count：本轮已计入的歌曲数；armed：达到上限，等这首播完；
  // stopped：本轮已经暂停过；cur：当前歌曲的播放情况。
  var cycle = { count: 0, armed: false, stopped: false, lastPlayed: 0, cur: null };
  var ready = false;

  function noop() {}

  function say(text) {
    try {
      var p = melodia.ui.toast(String(text).slice(0, 118));
      if (p && p.catch) p.catch(noop);
    } catch (e) {
      // 提示失败不影响暂停逻辑
    }
  }

  function notify(text) {
    if (cfg.notify) say(text);
  }

  function store(key, value) {
    try {
      var p = melodia.storage.set(key, value);
      if (p && p.catch) p.catch(noop);
    } catch (e) {}
  }

  function clampLimit(value) {
    if (value === null || value === undefined || value === '') return DEFAULTS.limit;
    var n = Number(value);
    if (!isFinite(n)) return DEFAULTS.limit;
    n = Math.round(n);
    if (n < 1) n = 1;
    if (n > MAX_LIMIT) n = MAX_LIMIT;
    return n;
  }

  function clampLead(value) {
    if (value === null || value === undefined || value === '') return DEFAULTS.leadSec;
    var n = Number(value);
    if (!isFinite(n)) return DEFAULTS.leadSec;
    n = Math.round(n);
    if (n < 0) n = 0;
    if (n > MAX_LEAD_SEC) n = MAX_LEAD_SEC;
    return n;
  }

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function statusText() {
    if (!cfg.enabled) return '已关闭';
    if (cycle.stopped && cycle.lastPlayed > 0) {
      return '已暂停（上一轮 ' + cycle.lastPlayed + ' 首）';
    }
    var text = '本轮 ' + cycle.count + '/' + cfg.limit + ' 首';
    if (cycle.armed) text += ' · 这首播完就暂停';
    return text;
  }

  function sync() {
    try {
      var p = melodia.ui.setState(PAGE, {
        enabled: cfg.enabled,
        limit: cfg.limit,
        limitText: cfg.limit + ' 首',
        lead: cfg.leadSec,
        leadText: cfg.leadSec + ' 秒',
        count: cycle.count,
        status: statusText()
      });
      if (p && p.catch) p.catch(noop);
    } catch (e) {}
  }

  function newTrack(source) {
    var id = source && (source.id !== undefined && source.id !== null ? source.id : source.songId);
    return {
      key: id === undefined || id === null ? String((source && source.title) || '') : String(id),
      counted: false,
      dur: Number(source && source.durationMs) || 0,
      pos: 0,
      max: 0
    };
  }

  function qualifies(track) {
    if (!track) return false;
    if (cfg.rule === 'start') return true;
    if (track.dur > 0) return track.max >= track.dur * LISTEN_RATIO;
    return track.max >= LISTEN_FALLBACK_MS;
  }

  function countOne() {
    if (!cfg.enabled) return;
    var track = cycle.cur;
    if (!track || track.counted) return;
    track.counted = true;
    cycle.count += 1;
    if (!cycle.armed && cycle.count >= cfg.limit) {
      cycle.armed = true;
      notify('已听满 ' + cfg.limit + ' 首，这首播完就暂停');
    }
    sync();
  }

  function stopNow() {
    if (!cfg.enabled || cycle.stopped) return;
    cycle.stopped = true;
    var played = cycle.count > cfg.limit ? cfg.limit : cycle.count;
    cycle.armed = false;
    cycle.count = 0;
    cycle.lastPlayed = played;
    // 保留当前歌曲并标记为已计入，避免恢复播放后这首歌再被算一次
    if (cycle.cur) cycle.cur.counted = true;

    var onDone = function () {
      notify('已暂停：本轮听了 ' + played + ' 首');
      sync();
    };
    var onFail = function () {
      cycle.stopped = false;
      notify('暂停失败，请手动暂停');
      sync();
    };
    try {
      var p = melodia.player.pause();
      if (p && p.then) p.then(onDone, onFail);
      else onDone();
    } catch (e) {
      onFail();
    }
    sync();
  }

  function finalize() {
    if (!cycle.cur) return;
    if (!cycle.cur.counted && qualifies(cycle.cur)) countOne();
    cycle.cur = null;
  }

  function onSongChanged(track) {
    if (!ready || !cfg.enabled) return;
    finalize();
    if (!track) {
      // 播放完全停止：本轮结束
      cycle.cur = null;
      cycle.count = 0;
      cycle.armed = false;
      cycle.stopped = false;
      cycle.lastPlayed = 0;
      sync();
      return;
    }
    if (cycle.armed) {
      // 上一首在切歌前没来得及暂停，这里补上
      stopNow();
      return;
    }
    cycle.cur = newTrack(track);
    if (cfg.rule === 'start') countOne();
    sync();
  }

  function onProgress(p) {
    if (!ready || !cfg.enabled || cycle.stopped || !p) return;
    var track = cycle.cur;
    if (!track) track = cycle.cur = newTrack(null);

    var pos = Number(p.positionMs) || 0;
    var dur = Number(p.durationMs) || 0;
    if (dur > 0) track.dur = dur;

    // 单曲循环：进度回到开头，把刚才那一遍结算掉
    var full = track.dur > 0 ? track.dur * LISTEN_RATIO : LISTEN_FALLBACK_MS;
    if (track.max > 0 && track.max >= full && pos + 2000 < track.max) {
      if (!track.counted) countOne();
      track.counted = false;
      track.max = 0;
      if (cycle.armed) {
        stopNow();
        return;
      }
    }

    track.pos = pos;
    if (pos > track.max) track.max = pos;

    if (!track.counted && qualifies(track)) countOne();
    if (cycle.armed && track.dur > 0) {
      var stopAt = track.dur - cfg.leadSec * 1000;
      if (stopAt < 0) stopAt = 0;
      if (track.pos >= stopAt) stopNow();
    }
  }

  function onPlayState(state) {
    if (!ready || !cfg.enabled) return;
    if (state && state.playing && cycle.stopped) {
      cycle.stopped = false;
      cycle.lastPlayed = 0;
      sync();
    }
  }

  function apply(key, value) {
    if (key === 'rule') {
      cfg.rule = value === 'start' ? 'start' : 'listen';
    } else if (key === 'notify') {
      cfg.notify = value === true || value === 'true';
    }
  }

  function seedCurrent() {
    return Promise.all([melodia.player.current(), melodia.player.state()]).then(function (res) {
      if (!cfg.enabled) return;
      var track = res[0];
      var state = res[1];
      if (!track) {
        cycle.cur = null;
        return;
      }
      var cur = newTrack(track);
      if (state) {
        cur.dur = Number(state.durationMs) || 0;
        cur.pos = Number(state.positionMs) || 0;
        cur.max = cur.pos;
      }
      cycle.cur = cur;
    });
  }

  function setEnabled(value) {
    var next = value === true || value === 'true' || value === 1 || value === '1';
    if (next === cfg.enabled) {
      sync();
      return;
    }
    cfg.enabled = next;
    store('enabled', next);
    cycle.count = 0;
    cycle.armed = false;
    cycle.stopped = false;
    cycle.lastPlayed = 0;
    cycle.cur = null;
    if (next) {
      seedCurrent().then(sync, sync);
    } else {
      sync();
    }
  }

  function setLimit(value) {
    var next = clampLimit(value);
    if (next === cfg.limit) {
      sync();
      return;
    }
    cfg.limit = next;
    store('limit', next);
    if (!cycle.stopped && cycle.count >= cfg.limit) {
      cycle.armed = true;
    } else if (!cycle.stopped) {
      cycle.armed = false;
    }
    sync();
  }

  function setLead(value) {
    var next = clampLead(value);
    if (next === cfg.leadSec) {
      sync();
      return;
    }
    cfg.leadSec = next;
    store('lead', next);
    sync();
  }

  function load() {
    var pSettings = melodia.settings.all().then(null, function () { return {}; });
    var pLimit = melodia.storage.get('limit').then(null, function () { return null; });
    var pEnabled = melodia.storage.get('enabled').then(null, function () { return null; });
    var pLead = melodia.storage.get('lead').then(null, function () { return null; });

    return Promise.all([pSettings, pLimit, pEnabled, pLead]).then(function (res) {
      var all = res[0] || {};
      if (has(all, 'rule')) apply('rule', all.rule);
      if (has(all, 'notify')) apply('notify', all.notify);
      if (res[1] !== null && res[1] !== undefined) cfg.limit = clampLimit(res[1]);
      if (res[2] !== null && res[2] !== undefined) cfg.enabled = res[2] !== false;
      if (res[3] !== null && res[3] !== undefined) cfg.leadSec = clampLead(res[3]);
      ready = true;
      if (cfg.enabled) return seedCurrent();
    }).then(sync, sync);
  }

  melodia.on('songChanged', onSongChanged);
  melodia.on('playStateChanged', onPlayState);
  melodia.on('progress', onProgress);

  melodia.register.action('open:' + PAGE, function () {
    sync();
  });

  melodia.register.action('toggleEnabled', function (arg) {
    var value = arg && typeof arg === 'object' && has(arg, 'value') ? arg.value : !cfg.enabled;
    setEnabled(value);
  });

  melodia.register.action('incLimit', function () {
    setLimit(cfg.limit + 1);
  });

  melodia.register.action('decLimit', function () {
    setLimit(cfg.limit - 1);
  });

  melodia.register.action('incLead', function () {
    setLead(cfg.leadSec + 1);
  });

  melodia.register.action('decLead', function () {
    setLead(cfg.leadSec - 1);
  });

  melodia.register.action('settingsChanged', function (arg) {
    if (!arg || typeof arg.key !== 'string') return;
    apply(arg.key, arg.value);
    sync();
  });

  melodia.register.command('status', function () {
    var rule = cfg.rule === 'start' ? '切歌就算' : '听完才算';
    var text = statusText();
    if (cfg.enabled) text += '（' + rule + '）';
    say(text);
  });

  melodia.register.command('reset', function () {
    cycle.count = 0;
    cycle.armed = false;
    cycle.stopped = false;
    cycle.lastPlayed = 0;
    if (cycle.cur) cycle.cur.counted = false;
    say('已重置，本轮重新计数');
    sync();
  });

  load();
})();
