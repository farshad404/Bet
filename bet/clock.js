/* ============================================================
   FOOTBALLIQ — REAL-WORLD CLOCK  (Asia/Tehran)
   ------------------------------------------------------------
   Loaded by /bet/index.html before seasons.js. Purely additive.

   • Syncs against a real-world time source (timeapi.io →
     worldtimeapi.org) once at boot and stores the offset between
     server time and the device clock.
   • Clock.now() returns the corrected epoch-ms "real now".
   • If every endpoint is unreachable, it transparently falls back
     to the device clock (offset 0) — the app keeps working offline.
   • Match kickoff comparisons use absolute epoch-ms (timezone
     agnostic); Tehran formatting is only for DISPLAY. Existing
     match.date values are left untouched (backward compatible).
   ============================================================ */
(function () {
  'use strict';

  var TZ = 'Asia/Tehran';
  var offset = 0;        // serverNow - deviceNow  (ms)
  var synced = false;
  var source = 'device';

  function now() { return Date.now() + offset; }

  function _applyServerMs(serverMs) {
    if (!isFinite(serverMs) || serverMs <= 0) return false;
    offset = serverMs - Date.now();
    synced = true;
    return true;
  }

  // Parse the two supported API shapes into epoch-ms.
  function _extractMs(json) {
    if (!json) return NaN;
    if (typeof json.unixtime === 'number') return json.unixtime * 1000;      // worldtimeapi
    if (json.utc_datetime) return Date.parse(json.utc_datetime);             // worldtimeapi
    if (json.dateTime) {                                                     // timeapi.io (local Tehran ISO, no tz)
      // timeapi.io returns local Tehran time without an offset; pair it with
      // its own offset if present, else treat the value as already-correct
      // wall time and rely on Date.parse + the displayed tz.
      var ms = Date.parse(json.dateTime + (json.dateTime.indexOf('Z') === -1 && /[+-]\d\d:?\d\d$/.test(json.dateTime) === false ? 'Z' : ''));
      return ms;
    }
    return NaN;
  }

  function _tryFetch(url) {
    return fetch(url, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { return _extractMs(j); });
  }

  function sync() {
    var endpoints = [
      { url: 'https://timeapi.io/api/Time/current/zone?timeZone=Asia/Tehran', name: 'timeapi.io' },
      { url: 'https://worldtimeapi.org/api/timezone/Asia/Tehran',             name: 'worldtimeapi' }
    ];
    function attempt(i) {
      if (i >= endpoints.length) {
        source = 'device';
        console.warn('[Clock] time APIs unavailable — falling back to device clock.');
        return Promise.resolve(false);
      }
      return _tryFetch(endpoints[i].url)
        .then(function (ms) {
          if (_applyServerMs(ms)) {
            source = endpoints[i].name;
            console.log('[Clock] synced via ' + source + ' (offset ' + offset + 'ms)');
            return true;
          }
          return attempt(i + 1);
        })
        .catch(function () { return attempt(i + 1); });
    }
    return attempt(0);
  }

  // ── Tehran-localised display helpers ─────────────────────────
  function _fmt(opts) {
    try { return new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: TZ }, opts)); }
    catch (e) { return new Intl.DateTimeFormat('en-GB', opts); }
  }
  function tehran(dateLike, opts) {
    var d = (dateLike instanceof Date) ? dateLike : new Date(dateLike);
    if (isNaN(d.getTime())) return '—';
    return _fmt(opts || { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d) + ' (Tehran)';
  }

  // Returns { phase:'pre'|'live'|'finished', ms, text } for a match.
  function matchPhase(match) {
    if (!match) return { phase: 'pre', ms: 0, text: '' };
    if (match.status === 'finished') return { phase: 'finished', ms: 0, text: 'Finished' };
    var ko = match.date ? new Date(match.date).getTime() : 0;
    if (!ko) return { phase: 'pre', ms: 0, text: '' };
    var diff = ko - now();
    if (diff <= 0) return { phase: 'live', ms: diff, text: 'LIVE' };
    return { phase: 'pre', ms: diff, text: countdownText(diff) };
  }

  function countdownText(ms) {
    if (ms <= 0) return 'Starting…';
    var s = Math.floor(ms / 1000);
    var d = Math.floor(s / 86400); s -= d * 86400;
    var h = Math.floor(s / 3600);  s -= h * 3600;
    var m = Math.floor(s / 60);    s -= m * 60;
    if (d > 0) return d + 'd ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + s + 's';
    return s + 's';
  }

  window.Clock = {
    TZ: TZ,
    now: now,
    isSynced: function () { return synced; },
    source: function () { return source; },
    sync: sync,
    tehran: tehran,
    matchPhase: matchPhase,
    countdownText: countdownText
  };

  // Kick off a sync immediately; UI keeps working while it resolves.
  try { sync(); } catch (e) { /* device-clock fallback */ }
})();
