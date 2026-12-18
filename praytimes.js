/* حساب مواقيت الصلاة وفق منهج التقويم العماني (وزارة الأوقاف والشؤون الدينية)
   يُستخدم احتياطاً حين لا يتوفر جدول التقويم الرسمي لليوم أو للموقع.
   موقع الشمس بخوارزمية NOAA/Meeus، ثم تضاف دقائق الاحتياط وتقرَّب الأوقات إلى أقرب دقيقة. */
(function (g) {
  'use strict';

  // معاملات المنهج، مطابقة لجداول التقويم العماني
  var METHOD = {
    fajrAngle: 18,      // انخفاض الشمس للفجر
    ishaAngle: 18,      // انخفاض الشمس للعشاء
    asrFactor: 1,       // العصر: ظل الشيء مثله
    horizon: 0.833,     // الشروق والغروب
    offsets: { fajr: 0, sunrise: 0, dhuhr: 5, asr: 5, maghrib: 5, isha: 0 } // دقائق الاحتياط
  };

  var R = Math.PI / 180;
  function julian(y, m, d) {
    if (m <= 2) { y -= 1; m += 12; }
    var A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
  }
  function sun(J) {
    var T = (J - 2451545) / 36525;
    var L0 = ((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360 + 360) % 360;
    var M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    var e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    var C = Math.sin(M * R) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * R) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * R) * 0.000289;
    var om = 125.04 - 1934.136 * T, lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * R);
    var eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * R);
    var y = Math.pow(Math.tan(eps * R / 2), 2);
    return {
      decl: Math.asin(Math.sin(eps * R) * Math.sin(lam * R)) / R,
      eot: 4 / R * (y * Math.sin(2 * L0 * R) - 2 * e * Math.sin(M * R) + 4 * e * y * Math.sin(M * R) * Math.cos(2 * L0 * R) - 0.5 * y * y * Math.sin(4 * L0 * R) - 1.25 * e * e * Math.sin(2 * M * R))
    };
  }

  // الأوقات بالدقائق العشرية من منتصف الليل حسب التوقيت المحلي tz (عُمان = 4)
  function raw(y, m, d, lat, lng, tz) {
    var J0 = julian(y, m, d) - tz / 24;
    function at(min) { return sun(J0 + min / 1440); }
    function noonAt(s) { return 720 - 4 * lng - s.eot + tz * 60; }
    function hour(alt, s) {
      var c = (Math.sin(alt * R) - Math.sin(lat * R) * Math.sin(s.decl * R)) / (Math.cos(lat * R) * Math.cos(s.decl * R));
      return 4 * Math.acos(Math.max(-1, Math.min(1, c))) / R;
    }
    var noon = 720;
    for (var i = 0; i < 3; i++) noon = noonAt(at(noon));
    function event(alt, sign) {
      var t = noon + sign * 360;
      for (var j = 0; j < 3; j++) { var s = at(t); t = noonAt(s) + sign * hour(alt, s); }
      return t;
    }
    var asr = noon + 200;
    for (var k = 0; k < 3; k++) {
      var s = at(asr);
      var alt = Math.atan(1 / (METHOD.asrFactor + Math.tan(Math.abs(lat - s.decl) * R))) / R;
      asr = noonAt(s) + hour(alt, s);
    }
    return {
      fajr: event(-METHOD.fajrAngle, -1), sunrise: event(-METHOD.horizon, -1), dhuhr: noon,
      asr: asr, maghrib: event(-METHOD.horizon, 1), isha: event(-METHOD.ishaAngle, 1)
    };
  }

  // الأوقات بالدقائق الصحيحة من منتصف الليل بعد الاحتياط والتقريب إلى أقرب دقيقة
  function compute(y, m, d, lat, lng, tz) {
    var r = raw(y, m, d, lat, lng, tz), out = {};
    for (var k in r) out[k] = Math.round(r[k] + (METHOD.offsets[k] || 0));
    return out;
  }

  var api = { compute: compute, raw: raw, METHOD: METHOD };
  g.OmanPrayer = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
