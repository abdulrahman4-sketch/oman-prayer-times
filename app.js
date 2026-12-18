{
  'use strict';
  const $ = id => document.getElementById(id);
  let framed = false; try { framed = window.self !== window.top; } catch (e) { framed = true; }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const PR = [
    { k: 'fajr', n: 'الفجر', iq: true },
    { k: 'sunrise', n: 'الشروق', iq: false },
    { k: 'dhuhr', n: 'الظهر', iq: true },
    { k: 'asr', n: 'العصر', iq: true },
    { k: 'maghrib', n: 'المغرب', iq: true },
    { k: 'isha', n: 'العشاء', iq: true }
  ];
  const IQ_KEYS = PR.filter(p => p.iq);

  // ---------- الإعدادات المحفوظة ----------
  const KEY = 'omani-prayer.v1';
  const DEF = {
    iq: {
      fajr: { m: 'after', v: 25, t: '05:45' },
      dhuhr: { m: 'after', v: 20, t: '12:30' },
      asr: { m: 'after', v: 20, t: '15:30' },
      maghrib: { m: 'after', v: 10, t: '17:40' },
      isha: { m: 'after', v: 20, t: '19:15' }
    },
    fmt: '12', hadj: -1, auto: true, manual: 'muscat', last: null, instHide: false
  };
  function load() {
    const d = JSON.parse(JSON.stringify(DEF));
    try {
      const o = JSON.parse(localStorage.getItem(KEY) || '{}');
      for (const k in o) if (k !== 'iq') d[k] = o[k];
      if (o.iq) for (const k in d.iq) if (o.iq[k]) Object.assign(d.iq[k], o.iq[k]);
    } catch (e) { /* التخزين غير متاح */ }
    return d;
  }
  const S = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* تجاهل */ } }

  // ---------- أدوات ----------
  const pad = n => String(n).padStart(2, '0');
  function fmtT(min) {
    const h = Math.floor(min / 60) % 24, m = min % 60;
    if (S.fmt === '24') return '<span class="num">' + pad(h) + ':' + pad(m) + '</span>';
    return '<span class="num">' + ((h % 12) || 12) + ':' + pad(m) + '</span> ' + (h < 12 ? 'ص' : 'م');
  }
  function fmtCd(ms) {
    let s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    return pad(h) + ':' + pad(m) + ':' + pad(s);
  }
  function hm(str) {
    const m = /^(\d{1,2}):(\d{2})/.exec(str || '');
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  const minToHm = min => pad(Math.floor(min / 60) % 24) + ':' + pad(min % 60);
  const norm = s => s.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
  function km(a, b, c, d) {
    const r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2);
    return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y));
  }
  let toastT;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3800);
  }

  // ---------- جداول التقويم العماني الرسمية ----------
  // كل ملف: {start:[y,m,d], n: عدد الأيام, p: {رقم الموقع: [[6 أوقات اليوم الأول], 6 سلاسل فروق يومية]}}
  const TABLES = [];
  const placeById = id => PLACES.find(p => p.id === id);
  function addTable(f) {
    const t = { start: Date.UTC(f.start[0], f.start[1] - 1, f.start[2]), n: f.n, p: {} };
    for (const id in f.p) {
      const [base, ...ds] = f.p[id];
      t.p[id] = ds.map((s, k) => {
        const a = new Int16Array(s.length); let v = base[k];
        for (let i = 0; i < s.length; i++) { v += s.charCodeAt(i) - 77; a[i] = v; }
        return a;
      });
    }
    TABLES.push(t);
  }
  function official(pid, y, m, d) {
    const day = Date.UTC(y, m - 1, d);
    for (const t of TABLES) {
      const i = Math.round((day - t.start) / 864e5), s = t.p[pid];
      if (s && i >= 0 && i < t.n) return { fajr: s[0][i], sunrise: s[1][i], dhuhr: s[2][i], asr: s[3][i], maghrib: s[4][i], isha: s[5][i] };
    }
    return null;
  }
  async function loadTables() {
    for (const f of DATA_FILES) {
      try {
        const r = await fetch(f, { cache: 'no-cache' });
        if (r.ok) addTable(await r.json());
      } catch (e) { /* غير متاح: يُستخدم الحساب */ }
    }
    sched = null; rowsKey = ''; tick();
  }

  // ---------- الموقع والولاية ----------
  let loc = null, geo = 'idle', watchId = null;
  function nearestOf(list, lat, lng) {
    let best = null, bd = Infinity;
    for (const w of list) { const d = km(lat, lng, w.lat, w.lng); if (d < bd) { bd = d; best = w; } }
    return [best, bd];
  }
  // الولاية للاسم، وموقع التقويم الرسمي للأوقات
  function makeLoc(w, place, key) {
    const via = place && w && place.name !== w.name ? ' · توقيت ' + place.name : '';
    return {
      key, w, pid: place.id, tz: 4, lat: place.lat, lng: place.lng,
      name: w ? 'ولاية ' + w.name : place.name, sub: (w ? w.gov : place.gov) + via
    };
  }
  function fromWilayah(w) { return makeLoc(w, placeById(w.pid), w.id); }
  function fromPlace(p) { return makeLoc(null, p, 'p' + p.id); }
  function fromCoords(lat, lng) {
    const [w, dw] = nearestOf(WILAYAT, lat, lng), [p, dp] = nearestOf(PLACES, lat, lng);
    // موقع تقويم قريب جداً (مثل سناو أو رأس الحد) وإلا فموقع الولاية في التقويم
    const place = dp <= 15 ? p : placeById(w.pid);
    if (Math.min(dw, dp) <= 100) return makeLoc(w, place, w.id + '|' + place.id);
    const tz = -new Date().getTimezoneOffset() / 60;
    return { key: 'here:' + lat.toFixed(2) + ',' + lng.toFixed(2), name: 'موقعك الحالي', sub: 'خارج السلطنة · حسب إحداثياتك', pid: null, lat, lng, tz, w: null };
  }
  function setLoc(l, announce) {
    const changed = !loc || loc.key !== l.key;
    loc = l;
    if (changed) {
      sched = null; rowsKey = '';
      if (announce && l.w) toast('أنت الآن في ' + l.name + ' — تم تحديث المواقيت');
    }
    drawLoc(); tick();
  }
  function drawLoc() {
    if (!loc) return;
    $('locName').textContent = loc.name;
    let mode = S.auto ? 'تلقائي' : 'يدوي';
    if (S.auto && geo === 'pending' && !S.last) mode = 'جارٍ تحديد الموقع…';
    if (S.auto && (geo === 'denied' || geo === 'error' || geo === 'unsupported')) mode = 'تعذّر تحديد الموقع';
    $('locSub').textContent = loc.sub + ' · ' + mode;
  }
  function geoText() {
    if (framed && (geo === 'denied' || geo === 'error' || geo === 'unsupported')) return 'تحديد الموقع لا يعمل داخل معاينة Claude، فاختر ولايتك من القائمة. يعمل التحديد التلقائي في نسخة التطبيق المثبّتة على الشاشة الرئيسية.';
    if (geo === 'denied') return 'لم يُسمح بالوصول إلى الموقع. فعّل خدمات الموقع لمتصفح Safari من إعدادات الآيفون (الخصوصية والأمن ← خدمات الموقع)، أو اختر ولايتك من القائمة.';
    if (geo === 'error') return 'تعذّر تحديد موقعك الآن. سيُعاد المحاولة تلقائياً، ويمكنك اختيار ولايتك من القائمة.';
    if (geo === 'unsupported') return 'هذا المتصفح لا يدعم تحديد الموقع. اختر ولايتك من القائمة.';
    if (geo === 'pending') return 'جارٍ تحديد موقعك…';
    if (S.auto && geo === 'ok') return 'التحديد التلقائي مفعّل: تتغير الولاية مع تنقّلك.';
    return '';
  }
  function onPos(p) {
    const lat = p.coords.latitude, lng = p.coords.longitude;
    S.last = { lat: +lat.toFixed(4), lng: +lng.toFixed(4), ts: Date.now() }; save();
    const first = geo !== 'ok';
    geo = 'ok';
    const prev = loc && loc.key;
    const l = fromCoords(lat, lng);
    setLoc(l, !first || (prev && prev !== l.key));
    $('geoMsg').textContent = geoText();
  }
  function onErr(e) {
    geo = e && e.code === 1 ? 'denied' : 'error';
    if (!loc) setLoc(manualLoc(S.manual));
    drawLoc(); $('geoMsg').textContent = geoText();
  }
  function startGeo() {
    stopGeo();
    if (!('geolocation' in navigator)) { geo = 'unsupported'; drawLoc(); $('geoMsg').textContent = geoText(); return; }
    geo = 'pending'; drawLoc();
    try {
      watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: false, maximumAge: 120000, timeout: 30000 });
    } catch (e) { onErr(e); }
  }
  function stopGeo() {
    if (watchId != null) { try { navigator.geolocation.clearWatch(watchId); } catch (e) { /* تجاهل */ } }
    watchId = null;
  }
  const byId = id => WILAYAT.find(w => w.id === id) || WILAYAT[0];

  // ---------- جدول المواقيت ----------
  let sched = null;
  function ymdAt(ts, tz) { const d = new Date(ts + tz * 3600e3); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]; }
  function dayOf(y, m, d) {
    const off = loc.pid != null ? official(loc.pid, y, m, d) : null;
    const t = off || OmanPrayer.compute(y, m, d, loc.lat, loc.lng, loc.tz);
    if (y === sNow[0] && m === sNow[1] && d === sNow[2]) src = off ? 'official' : 'calc';
    const base = Date.UTC(y, m - 1, d) - loc.tz * 3600e3;
    const fri = new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 5;
    return PR.map(p => {
      const min = t[p.k];
      const o = { k: p.k, n: p.k === 'dhuhr' && fri ? 'الجمعة' : p.n, min, ts: base + min * 6e4, iq: null };
      if (p.iq) {
        const s = S.iq[p.k];
        let im = s.m === 'fixed' ? hm(s.t) : min + Math.max(0, Math.min(240, Math.round(+s.v || 0)));
        if (im == null || isNaN(im)) im = min;
        if (im < min) im = min; // لا تسبق الإقامةُ الأذانَ
        o.iq = { min: im, ts: base + im * 6e4, fixed: s.m === 'fixed', after: im - min };
      }
      return o;
    });
  }
  let sNow = [0, 0, 0], src = '';
  function build(now) {
    const [y, m, d] = ymdAt(now, loc.tz);
    const key = loc.key + '|' + y + '-' + m + '-' + d + '|' + JSON.stringify(S.iq) + '|' + TABLES.length;
    if (sched && sched.key === key) return sched;
    sNow = [y, m, d];
    const yd = dayOf(y, m, d - 1), td = dayOf(y, m, d), tm = dayOf(y, m, d + 1);
    sched = { key, y, m, d, today: td, prevIsha: yd[5], tomorrow: tm };
    drawDates();
    $('note').textContent = src === 'official'
      ? 'المصدر: التقويم العماني — وزارة الأوقاف والشؤون الدينية. يعمل دون اتصال بالإنترنت.'
      : 'محسوبة بمنهج التقويم العماني لعدم توفر جدوله لهذا اليوم أو الموقع؛ قد تختلف دقيقة واحدة.';
    return sched;
  }
  function drawDates() {
    const s = sched; if (!s) return;
    const g = new Date(Date.UTC(s.y, s.m - 1, s.d, 12));
    try {
      $('greg').textContent = new Intl.DateTimeFormat('ar-OM-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(g);
    } catch (e) { $('greg').textContent = g.toDateString(); }
    try {
      const h = new Date(Date.UTC(s.y, s.m - 1, s.d + (+S.hadj || 0), 12));
      $('hij').textContent = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(h);
    } catch (e) { $('hij').textContent = ''; }
  }

  // ---------- العرض كل ثانية ----------
  const C = 2 * Math.PI * 90;
  $('arc').style.strokeDasharray = C.toFixed(2);
  let rowsKey = '';
  function tick() {
    if (!loc) return;
    const now = Date.now(), s = build(now);
    const ev = s.today.concat([s.tomorrow[0]]);
    let ni = ev.findIndex(e => e.ts > now);
    if (ni < 0) ni = ev.length - 1;
    const nx = ev[ni], pv = ni > 0 ? ev[ni - 1] : s.prevIsha;
    const iqPhase = !!(pv.iq && now < pv.iq.ts);
    const start = pv.ts, target = iqPhase ? pv.iq.ts : nx.ts;
    const p = Math.min(1, Math.max(0, (now - start) / Math.max(1, target - start)));
    $('arc').style.strokeDashoffset = (C * (1 - p)).toFixed(2);
    $('dial').classList.toggle('iq', iqPhase);
    $('cd').textContent = fmtCd(target - now);

    if (iqPhase) {
      $('lbl').textContent = 'المتبقي لإقامة صلاة ' + pv.n;
      $('sub').innerHTML = 'الإقامة ' + fmtT(pv.iq.min);
      setIqLine('<span class="pill">أُذِّن ' + fmtT(pv.min) + '</span><span class="pill">التالية: ' + esc(nx.n) + ' ' + fmtT(nx.min) + '</span>');
    } else {
      $('lbl').textContent = nx.k === 'sunrise' ? 'المتبقي على الشروق' : 'المتبقي على أذان ' + nx.n;
      $('sub').innerHTML = (nx.k === 'sunrise' ? 'الشروق ' : 'الأذان ') + fmtT(nx.min) + (ni === ev.length - 1 ? ' · غداً' : '');
      setIqLine(nx.iq ? '<span class="pill">الإقامة ' + fmtT(nx.iq.min) + '</span><span class="pill">المتبقي للإقامة <b class="num">' + fmtCd(nx.iq.ts - now) + '</b></span>' : '');
    }

    // قائمة الصلوات: بعد العشاء تُعرض مواقيت الغد
    const showTm = ni === ev.length - 1 && !iqPhase;
    const rows = showTm ? s.tomorrow : s.today;
    const nextIdx = showTm ? 0 : ni;
    const k2 = s.key + '|' + S.fmt + '|' + showTm + '|' + nextIdx + '|' + iqPhase + '|' + rows.map(r => r.ts <= now ? 1 : 0).join('');
    if (k2 !== rowsKey) {
      rowsKey = k2;
      $('list').setAttribute('aria-label', showTm ? 'مواقيت الغد' : 'مواقيت اليوم');
      $('list').innerHTML = (showTm ? '<li class="cap"><span class="q">مواقيت الغد</span><span></span></li>' : '') + rows.map((r, i) => {
        const cls = [i === nextIdx && !iqPhase ? 'next' : '', !showTm && r.ts <= now && !(iqPhase && r === pv) ? 'past' : '', r.k === 'sunrise' ? 'sr' : '', iqPhase && r === pv ? 'next' : ''].filter(Boolean).join(' ');
        const q = r.iq ? 'الإقامة ' + fmtT(r.iq.min) + (r.iq.fixed ? ' · ثابتة' : ' · بعد ' + r.iq.after + ' د') : (r.k === 'sunrise' ? 'نهاية وقت الفجر' : '');
        return '<li class="' + cls + '"><span class="n">' + esc(r.n) + '</span><span class="t">' + fmtT(r.min) + '</span><span class="q">' + q + '</span><span class="r" id="r-' + r.k + '"></span></li>';
      }).join('');
    }
    for (const r of rows) {
      const el = $('r-' + r.k); if (!el) continue;
      let txt = '';
      if (iqPhase && r === pv) txt = 'الإقامة بعد ' + fmtCd(r.iq.ts - now);
      else if (!iqPhase && rows.indexOf(r) === nextIdx) txt = 'بعد ' + fmtCd(r.ts - now);
      if (el.textContent !== txt) el.textContent = txt;
    }
  }
  function setIqLine(html) { const el = $('iqLine'); if (el.innerHTML !== html) el.innerHTML = html; }
  function loop() { tick(); setTimeout(loop, 1000 - (Date.now() % 1000) + 15); }

  // ---------- نافذة الولايات ----------
  function drawWl() {
    const q = norm($('q').value || '');
    const hit = (n, g) => !q || norm(n).includes(q) || norm(g).includes(q);
    const groups = {}, extra = {};
    for (const w of WILAYAT) if (hit(w.name, w.gov)) (groups[w.gov] = groups[w.gov] || []).push(w);
    for (const p of PLACES) if (p.extra && hit(p.name, p.gov)) (extra[p.gov] = extra[p.gov] || []).push(p);
    const cur = loc ? (loc.w && !S.auto ? loc.w.id : loc.key) : '';
    const btn = (id, n) => '<button type="button" data-w="' + esc(id) + '" aria-current="' + (id === cur || (loc && loc.w && loc.w.id === id)) + '">' + esc(n) + '</button>';
    let html = Object.keys(groups).map(g => '<div class="gv">' + esc(g) + '</div><div class="wl">' + groups[g].map(w => btn(w.id, w.name)).join('') + '</div>').join('');
    const ex = Object.keys(extra);
    if (ex.length) html += '<div class="sec">مواقع أخرى في التقويم العماني</div>' + ex.map(g => '<div class="gv">' + esc(g) + '</div><div class="wl">' + extra[g].map(p => btn('p' + p.id, p.name)).join('') + '</div>').join('');
    $('wlist').innerHTML = html || '<p class="about">لا يوجد موقع بهذا الاسم.</p>';
  }
  function manualLoc(id) {
    if (/^p\d+$/.test(id)) { const p = placeById(+id.slice(1)); if (p) return fromPlace(p); }
    return fromWilayah(byId(id));
  }
  $('wlist').addEventListener('click', e => {
    const b = e.target.closest('button[data-w]'); if (!b) return;
    S.auto = false; S.manual = b.dataset.w; save(); stopGeo(); geo = 'idle';
    setLoc(manualLoc(S.manual));
    $('locDlg').close();
  });
  $('q').addEventListener('input', drawWl);
  $('autoBtn').addEventListener('click', () => {
    S.auto = true; save(); startGeo();
    $('geoMsg').textContent = geoText();
  });
  $('locBtn').addEventListener('click', () => {
    $('q').value = ''; drawWl(); $('geoMsg').textContent = geoText(); openDlg($('locDlg'));
  });

  // ---------- نافذة الإعدادات ----------
  function drawSet() {
    $('iqSet').innerHTML = IQ_KEYS.map(p => {
      const s = S.iq[p.k], fixed = s.m === 'fixed';
      return '<div class="iqr"><span class="n">' + p.n + '</span>' +
        '<div class="seg" role="group" aria-label="نوع إقامة ' + p.n + '">' +
        '<button type="button" data-k="' + p.k + '" data-m="after" aria-pressed="' + !fixed + '">بعد الأذان</button>' +
        '<button type="button" data-k="' + p.k + '" data-m="fixed" aria-pressed="' + fixed + '">وقت ثابت</button></div>' +
        '<div class="fld"' + (fixed ? ' hidden' : '') + '><input id="iqv-' + p.k + '" type="number" inputmode="numeric" min="0" max="240" step="1" value="' + esc(s.v) + '" aria-label="دقائق إقامة ' + p.n + ' بعد الأذان"><span>دقيقة</span></div>' +
        '<div class="fld"' + (fixed ? '' : ' hidden') + '><input id="iqt-' + p.k + '" type="time" value="' + esc(s.t) + '" aria-label="وقت إقامة ' + p.n + ' الثابت"></div>' +
        '</div>';
    }).join('');
    $('fmt').value = S.fmt; $('hadj').value = String(S.hadj || 0);
    const M = OmanPrayer.METHOD, o = M.offsets;
    $('about').textContent = 'المواقيت منقولة من جداول التقويم العماني (وزارة الأوقاف والشؤون الدينية) لـ ' + PLACES.length + ' موقعاً في السلطنة، ويُستخدم موقع التقويم الأقرب إليك. خارج فترة الجداول المحفوظة أو خارج السلطنة تُحسب بمنهج التقويم نفسه: الفجر والعشاء عند انخفاض الشمس ' + M.fajrAngle + '°، والعصر عند مصير ظل الشيء مثله، مع احتياط ' + o.dhuhr + ' دقائق للظهر والعصر والمغرب.';
  }
  $('iqSet').addEventListener('click', e => {
    const b = e.target.closest('button[data-m]'); if (!b) return;
    const s = S.iq[b.dataset.k];
    if (b.dataset.m === 'fixed' && s.m !== 'fixed' && sched) {
      // اقتراح وقت ثابت قريب من الإقامة الحالية، مقرّباً إلى 5 دقائق
      const r = sched.today.find(x => x.k === b.dataset.k);
      if (r && r.iq) s.t = minToHm(Math.ceil(r.iq.min / 5) * 5);
    }
    s.m = b.dataset.m; save(); drawSet(); tick();
  });
  $('iqSet').addEventListener('change', e => {
    const id = e.target.id || '', k = id.slice(4);
    if (!S.iq[k]) return;
    if (id.startsWith('iqv-')) { const v = Math.max(0, Math.min(240, Math.round(+e.target.value || 0))); S.iq[k].v = v; e.target.value = v; }
    if (id.startsWith('iqt-') && hm(e.target.value) != null) S.iq[k].t = e.target.value;
    save(); tick();
  });
  $('fmt').addEventListener('change', e => { S.fmt = e.target.value; save(); rowsKey = ''; tick(); });
  $('hadj').addEventListener('change', e => { S.hadj = +e.target.value; save(); drawDates(); });
  $('setBtn').addEventListener('click', () => { drawSet(); openDlg($('setDlg')); });

  function openDlg(d) {
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
  }
  for (const d of document.querySelectorAll('dialog')) {
    if (typeof d.close !== 'function') d.close = () => d.removeAttribute('open');
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  }

  // ---------- التثبيت ----------
  const standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  if (!standalone && !framed && !S.instHide) $('install').style.display = 'block';
  $('instX').addEventListener('click', () => { S.instHide = true; save(); $('install').style.display = 'none'; });
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !framed) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // ---------- البدء ----------
  if (S.auto && S.last) setLoc(fromCoords(S.last.lat, S.last.lng));
  else setLoc(manualLoc(S.manual));
  if (S.auto) startGeo();
  loadTables();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    sched = null; tick();
    if (S.auto) startGeo();
  });
  loop();
}
