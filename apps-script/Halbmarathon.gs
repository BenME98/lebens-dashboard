/**
 * Halbmarathon-Modul: Trainingsplan aus deinen Parametern, Tracker je Einheit.
 *
 * Tabellen (werden beim ersten Aufruf angelegt):
 *   hm_parameter  schluessel, wert   (Renndatum, Zielzeit, Niveau, Lauftage …)
 *   hm_plan       id, woche, datum, typ, titel, beschreibung, soll_km, soll_min, pace, phase,
 *                 status (offen | erledigt | ausgelassen), ist_km, ist_min, gefuehl (1–5), notiz, erledigt_am
 *
 * Der Plan-Generator (hmPlanErstellen_) ist eine reine Funktion ohne Apps-Script-Abhängigkeiten,
 * damit er sich lokal testen und später auf dem NAS unverändert weiterverwenden lässt.
 * Wird der Plan mit neuen Parametern neu erstellt, bleiben erledigte und vergangene Einheiten erhalten.
 */

var HM_TABELLEN = {
  hm_parameter: ['schluessel', 'wert'],
  hm_plan: ['id', 'woche', 'datum', 'typ', 'titel', 'beschreibung', 'soll_km', 'soll_min', 'pace', 'phase',
    'status', 'ist_km', 'ist_min', 'gefuehl', 'notiz', 'erledigt_am']
};

var HM_DISTANZ = 21.0975;

var HM_PARAMETER_DEFAULT = {
  rennname: 'Halbmarathon',
  renndatum: '',
  zielzeit: '',            // h:mm:ss
  referenz_distanz: '',    // 5 | 10 | 21.1 (letzte Wettkampf- oder Testzeit)
  referenz_zeit: '',       // h:mm:ss oder mm:ss
  wochen_km: 15,           // aktueller Wochenumfang
  laengster_lauf_km: 8,    // längster Lauf der letzten 4 Wochen
  niveau: 'fortgeschritten', // einsteiger | fortgeschritten | ambitioniert
  lauftage: '2,4,7',       // ISO-Wochentage, 1 = Montag
  langer_lauf_tag: 7,
  startdatum: ''
};

/* ---------------------------------------------------------------- */
/* Reine Hilfen (ohne Apps Script)                                   */
/* ---------------------------------------------------------------- */

function hmD_(iso) { var p = String(iso).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
function hmIso_(d) { return d.toISOString().slice(0, 10); }
function hmPlus_(iso, tage) { var d = hmD_(iso); d.setUTCDate(d.getUTCDate() + tage); return hmIso_(d); }
function hmWd_(iso) { return ((hmD_(iso).getUTCDay() + 6) % 7) + 1; }
function hmMontag_(iso) { return hmPlus_(iso, 1 - hmWd_(iso)); }
function hmTage_(a, b) { return Math.round((hmD_(b) - hmD_(a)) / 864e5); }
function hmHalb_(x) { return Math.round(x * 2) / 2; }

/** "1:55:00", "55:00", "1:55" (h:mm) → Sekunden. */
function hmSek_(txt) {
  var t = String(txt || '').trim().replace(/[^\d:]/g, '');
  if (!t) return 0;
  var p = t.split(':').map(Number);
  if (p.some(isNaN)) return 0;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] >= 3 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60; // 1:55 = 1 h 55; 25:30 = 25 min 30
  return p[0] * 60;
}

function hmZeit_(sek) {
  sek = Math.round(sek);
  var h = Math.floor(sek / 3600), m = Math.floor(sek % 3600 / 60), s = sek % 60;
  return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

function hmPace_(sekProKm) { return hmZeit_(sekProKm); }

/** Riegel-Formel: Zeit über d2 aus Zeit über d1. */
function hmRiegel_(sek, d1, d2) { return sek * Math.pow(d2 / d1, 1.06); }

/** Tempobereiche in Sekunden pro Kilometer. */
function hmTempobereiche_(p) {
  var ziel = hmSek_(p.zielzeit), ref = hmSek_(p.referenz_zeit), refD = parseFloat(String(p.referenz_distanz).replace(',', '.'));
  var prognose = ref && refD ? hmRiegel_(ref, refD === 21.1 ? HM_DISTANZ : refD, HM_DISTANZ) : 0;
  // Trainingstempo kommt aus der aktuellen Form (Prognose), sonst aus der Zielzeit, sonst aus einem Richtwert je Niveau.
  var richt = { einsteiger: 2 * 3600 + 15 * 60, fortgeschritten: 3600 + 55 * 60, ambitioniert: 3600 + 35 * 60 }[p.niveau] || 7200;
  var basis = (prognose || ziel || richt) / HM_DISTANZ;
  var renn = (ziel || prognose || richt) / HM_DISTANZ;
  var r = function (a, b) { return [Math.round(basis * a), Math.round(basis * b)]; };
  return {
    basisQuelle: prognose ? 'prognose' : ziel ? 'ziel' : 'richtwert',
    zielSek: ziel, prognoseSek: Math.round(prognose),
    hm: [Math.round(renn), Math.round(renn)],
    regeneration: r(1.32, 1.42), locker: r(1.18, 1.30), lang: r(1.15, 1.25),
    schwelle: r(0.955, 0.98), intervall: r(0.89, 0.93)
  };
}

/** Verteilt die Rollen auf die Lauftage: langer Lauf, Qualität (möglichst weit auseinander), Rest locker. */
function hmTageVerteilen_(tage, langTag, qAnzahl) {
  var rollen = {}, hart = [langTag];
  rollen[langTag] = 'lang';
  var abstand = function (a, b) { var x = Math.abs(a - b); return Math.min(x, 7 - x); };
  for (var q = 0; q < qAnzahl; q++) {
    var best = null, bestWert = -1;
    tage.forEach(function (t) {
      if (rollen[t]) return;
      var min = Math.min.apply(null, hart.map(function (h) { return abstand(t, h); }));
      var vorLang = (t % 7) + 1 === langTag ? -0.5 : 0;   // Tag vor dem langen Lauf möglichst locker
      if (min + vorLang > bestWert) { bestWert = min + vorLang; best = t; }
    });
    if (best === null || bestWert < 1) break;
    rollen[best] = 'q' + (q + 1); hart.push(best);
  }
  tage.forEach(function (t) { if (!rollen[t]) rollen[t] = 'locker'; });
  return rollen;
}

/**
 * Erstellt den kompletten Plan. p = Parameter, heute = yyyy-MM-dd.
 * Rückgabe: { einheiten: [...], wochen: N, start, hinweise: [...] }
 */
function hmPlanErstellen_(p, heute) {
  var hinweise = [];
  var renn = String(p.renndatum || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(renn)) throw new Error('Renndatum fehlt.');
  if (renn <= heute) throw new Error('Das Renndatum muss in der Zukunft liegen.');
  var start = /^\d{4}-\d{2}-\d{2}$/.test(p.startdatum || '') && p.startdatum >= heute ? p.startdatum : heute;
  if (start >= renn) start = heute;

  var tage = String(p.lauftage || '').split(',').map(Number).filter(function (t) { return t >= 1 && t <= 7; });
  tage = tage.filter(function (t, i) { return tage.indexOf(t) === i; }).sort();
  if (tage.length < 3) throw new Error('Bitte mindestens 3 Lauftage wählen.');
  if (tage.length > 6) tage = tage.slice(0, 6);
  var langTag = Number(p.langer_lauf_tag) || tage[tage.length - 1];
  if (tage.indexOf(langTag) < 0) { langTag = tage[tage.length - 1]; hinweise.push('Der lange Lauf liegt auf dem letzten gewählten Lauftag.'); }

  var niveau = { einsteiger: 1, fortgeschritten: 1, ambitioniert: 1 }[p.niveau] ? p.niveau : 'fortgeschritten';
  var rennMontag = hmMontag_(renn);
  var N = hmTage_(hmMontag_(start), rennMontag) / 7 + 1;
  if (N > 20) {
    start = hmPlus_(rennMontag, -19 * 7); N = 20;
    hinweise.push('Der Plan startet 20 Wochen vor dem Rennen am ' + start.split('-').reverse().join('.') + '. Bis dahin locker 2–3 Mal pro Woche laufen.');
  }
  if (N < 6) hinweise.push('Nur ' + N + (N === 1 ? ' Woche' : ' Wochen') + ' bis zum Rennen: Der Plan ist stark verkürzt. Lauf das Rennen eher nach Gefühl als auf Zielzeit.');

  var tb = hmTempobereiche_(p);
  var mitte = function (b) { return (b[0] + b[1]) / 2; };
  var paceTxt = function (b) { return b[0] === b[1] ? hmPace_(b[0]) : hmPace_(b[0]) + '–' + hmPace_(b[1]); };

  var laeufe = tage.length;
  var qAnzahl = niveau === 'einsteiger' ? 1 : laeufe >= 5 ? 2 : laeufe === 4 && niveau === 'ambitioniert' ? 2 : 1;
  var V0 = Math.max(num0_(p.wochen_km), laeufe * 4);
  var Vp = Math.max(Math.min({ einsteiger: 35, fortgeschritten: 45, ambitioniert: 58 }[niveau], laeufe * 14), V0);
  var L0 = Math.max(num0_(p.laengster_lauf_km), 6);
  var Lp = { einsteiger: 18, fortgeschritten: 20, ambitioniert: 22 }[niveau];

  var taperWochen = N >= 10 ? 2 : N >= 4 ? 1 : 0;   // Rennwoche zählt immer als Taper
  var peak = Math.max(1, N - taperWochen);           // letzte Aufbauwoche
  var basisEnde = Math.max(1, Math.round(peak * 0.35)), aufbauEnde = Math.max(basisEnde, Math.round(peak * 0.75));
  var phaseVon = function (w) {
    if (w === N) return 'Rennwoche';
    if (w > peak) return 'Taper';
    return w <= basisEnde ? 'Basis' : w <= aufbauEnde ? 'Aufbau' : 'Spezifisch';
  };
  var phaseStart = { Basis: 1, Aufbau: basisEnde + 1, Spezifisch: aufbauEnde + 1 };

  // Umfang und langer Lauf je Woche
  var V = [], L = [], v = V0, l = L0;
  for (var w = 1; w <= N; w++) {
    var erholung = w % 4 === 0 && w < peak - 1;
    if (w <= peak) {
      if (w > 1) { v = Math.min(Vp, v * 1.07 + 1); l = Math.min(Lp, l + (l < 12 ? 1.5 : 1)); }
      V[w] = erholung ? v * 0.78 : v;
      L[w] = Math.min(erholung ? l * 0.75 : l, V[w] * 0.5);
    } else if (w < N) {
      V[w] = v * 0.72; L[w] = Math.min(Lp * 0.65, 14);
    } else {
      V[w] = v * 0.4; L[w] = 0;
    }
  }

  var einheiten = [], n = 0;
  var add = function (w, datum, typ, titel, beschreibung, km, pace) {
    if (datum < start) return;
    km = hmHalb_(km);
    n++;
    einheiten.push({ id: 'hm' + n, woche: w, datum: datum, typ: typ, titel: titel, beschreibung: beschreibung,
      soll_km: km, soll_min: Math.round(km * mitte(pace) / 60), pace: paceTxt(pace), phase: phaseVon(w) });
  };
  var EIN = 2, AUS = 2; // Ein- und Auslaufen in km

  // Qualitätseinheit je Phase und Fortschritt; liefert [typ, titel, beschreibung, km, pace]
  var qualitaet = function (w, nr) {
    var ph = phaseVon(w), k = w - phaseStart[ph];
    var pick = function (arr) { return arr[Math.max(0, Math.min(arr.length - 1, k))]; };
    if (ph === 'Basis') {
      if (nr === 1) {
        var f = pick([[6, 1], [8, 1], [6, 2], [8, 2], [5, 3]]);
        return ['fahrtspiel', 'Fahrtspiel ' + f[0] + ' × ' + f[1] + ' min', EIN + ' km einlaufen, dann ' + f[0] + ' × ' + f[1] + ' min zügig (gefühlt 10-km-Tempo) mit ' + f[1] + ' min Trabpause, ' + AUS + ' km auslaufen.',
          EIN + AUS + f[0] * f[1] * 2 * 60 / mitte(tb.locker), tb.locker];
      }
      return ['steigerungen', 'Locker + 6 Steigerungen', 'Lockerer Dauerlauf, am Ende 6 × 20 s Steigerungsläufe bis knapp unter Sprinttempo, dazwischen gehen.', 0, tb.locker];
    }
    if (ph === 'Aufbau') {
      if (nr === 1) {
        var iv = pick([[6, 400], [8, 400], [5, 800], [6, 800], [5, 1000], [4, 1200], [6, 1000]]);
        return ['intervall', 'Intervalle ' + iv[0] + ' × ' + iv[1] + ' m', EIN + ' km einlaufen, ' + iv[0] + ' × ' + iv[1] + ' m in ' + paceTxt(tb.intervall) + ' /km, Pause 2 min Traben, ' + AUS + ' km auslaufen.',
          EIN + AUS + iv[0] * iv[1] / 1000 * 1.4, tb.intervall];
      }
      var t = pick([[2, 8], [2, 10], [3, 8], [3, 10], [1, 20], [1, 25]]);
      return ['tempo', t[0] > 1 ? 'Tempo ' + t[0] + ' × ' + t[1] + ' min' : 'Tempodauerlauf ' + t[1] + ' min',
        EIN + ' km einlaufen, ' + (t[0] > 1 ? t[0] + ' × ' + t[1] + ' min an der Schwelle mit 2 min Trabpause' : t[1] + ' min durchgehend an der Schwelle') + ' (' + paceTxt(tb.schwelle) + ' /km, „angenehm hart“), ' + AUS + ' km auslaufen.',
        EIN + AUS + t[0] * t[1] * 60 / mitte(tb.schwelle) + (t[0] - 1) * 0.3, tb.schwelle];
    }
    if (ph === 'Spezifisch') {
      if (nr === 1 && qAnzahl > 1 || nr === 1 && k % 2 === 1) {
        var s = pick([[3, 2], [1, 6], [4, 2], [1, 8]]);
        return ['tempo', s[0] > 1 ? 'Schwelle ' + s[0] + ' × ' + s[1] + ' km' : 'Tempodauerlauf ' + s[1] + ' km',
          EIN + ' km einlaufen, ' + (s[0] > 1 ? s[0] + ' × ' + s[1] + ' km mit 2 min Trabpause' : s[1] + ' km durchgehend') + ' in ' + paceTxt(tb.schwelle) + ' /km, ' + AUS + ' km auslaufen.',
          EIN + AUS + s[0] * s[1] + (s[0] - 1) * 0.4, tb.schwelle];
      }
      var h = pick([[2, 3], [3, 3], [2, 5], [1, 8], [1, 10]]);
      return ['hmtempo', 'HM-Tempo ' + (h[0] > 1 ? h[0] + ' × ' + h[1] + ' km' : h[1] + ' km'),
        EIN + ' km einlaufen, ' + (h[0] > 1 ? h[0] + ' × ' + h[1] + ' km mit 3 min Trabpause' : h[1] + ' km am Stück') + ' im Renntempo ' + hmPace_(tb.hm[0]) + ' /km, ' + AUS + ' km auslaufen. Ziel: Tempo gleichmäßig halten.',
        EIN + AUS + h[0] * h[1] + (h[0] - 1) * 0.5, tb.hm];
    }
    // Taper: kurz und knackig
    return ['hmtempo', 'HM-Tempo 2 × 2 km', EIN + ' km einlaufen, 2 × 2 km im Renntempo ' + hmPace_(tb.hm[0]) + ' /km, 3 min Trabpause, ' + AUS + ' km auslaufen.', EIN + AUS + 4.5, tb.hm];
  };

  for (w = 1; w < N; w++) {
    var mo = hmPlus_(rennMontag, -(N - w) * 7);
    var ph = phaseVon(w);
    var rollen = hmTageVerteilen_(tage, langTag, ph === 'Taper' ? 1 : qAnzahl);
    var qs = {}, qKm = 0, lockerTage = [];
    tage.forEach(function (t) {
      if (rollen[t] === 'q1' || rollen[t] === 'q2') qs[t] = qualitaet(w, rollen[t] === 'q1' ? 1 : 2);
      if (qs[t] && qs[t][0] !== 'steigerungen') qKm += qs[t][3];
      else if (rollen[t] !== 'lang') lockerTage.push(t);   // Steigerungsläufe zählen als lockerer Lauf
    });
    var rest = V[w] - L[w] - qKm;
    var lockerKm = lockerTage.length ? Math.max(4, Math.min(12, rest / lockerTage.length)) : 0;
    tage.forEach(function (t) {
      var datum = hmPlus_(mo, t - 1), r = rollen[t];
      if (r === 'lang') {
        var hmEnde = ph === 'Spezifisch' && (w - phaseStart.Spezifisch) % 2 === 1 && L[w] >= 14;
        add(w, datum, 'lang', 'Langer Lauf ' + String(hmHalb_(L[w])).replace('.', ',') + ' km' + (hmEnde ? ' mit HM-Finish' : ''),
          hmEnde ? 'Ruhig in ' + paceTxt(tb.lang) + ' /km starten, die letzten 4 km im Renntempo ' + hmPace_(tb.hm[0]) + ' /km. Gel oder Getränk testen, das du im Rennen nutzen willst.'
            : 'Ruhig und gleichmäßig in ' + paceTxt(tb.lang) + ' /km. Du solltest dich dabei unterhalten können.' + (L[w] >= 15 ? ' Ab 75 min Verpflegung mitnehmen.' : ''),
          L[w], tb.lang);
      } else if (qs[t]) {
        var q = qs[t];
        add(w, datum, q[0], q[1], q[2], q[0] === 'steigerungen' ? lockerKm : q[3], q[4]);
      } else {
        add(w, datum, 'locker', 'Lockerer Dauerlauf', 'Entspannt in ' + paceTxt(tb.locker) + ' /km, Puls niedrig halten. Lieber zu langsam als zu schnell.', lockerKm, tb.locker);
      }
    });
  }

  // Rennwoche: kurze Aktivierung, dann das Rennen
  var rw = hmPlus_(rennMontag, 0), vorTag = hmPlus_(renn, -1), erster = true;
  tage.forEach(function (t) {
    var datum = hmPlus_(rw, t - 1);
    if (datum >= renn) return;
    if (datum === vorTag) add(N, datum, 'regeneration', 'Lockeres Auslaufen (optional)', '15–20 min ganz locker, 3 kurze Steigerungen. Startnummer, Schuhe und Verpflegung bereitlegen.', 3, tb.regeneration);
    else if (erster && hmTage_(datum, renn) >= 3) { erster = false; add(N, datum, 'hmtempo', 'Aktivierung 3 × 1 km HM-Tempo', EIN + ' km einlaufen, 3 × 1 km im Renntempo ' + hmPace_(tb.hm[0]) + ' /km mit 2 min Trabpause, auslaufen.', EIN + AUS + 3.4, tb.hm); }
    else add(N, datum, 'steigerungen', 'Locker + 4 Steigerungen', 'Kurz und locker, 4 × 20 s Steigerungen. Beine frisch halten.', 5, tb.locker);
  });
  var rennPace = tb.zielSek ? tb.hm : tb.prognoseSek ? [tb.prognoseSek / HM_DISTANZ, tb.prognoseSek / HM_DISTANZ] : tb.hm;
  add(N, renn, 'rennen', p.rennname || 'Halbmarathon', 'Renntag! Die ersten 3 km bewusst etwas langsamer als ' + hmPace_(rennPace[0]) + ' /km, ab km 15 zulegen, wenn es sich gut anfühlt.' + (tb.zielSek ? ' Zielzeit ' + hmZeit_(tb.zielSek) + '.' : ''), HM_DISTANZ, rennPace);

  einheiten.forEach(function (e) { if (e.typ === 'rennen') e.soll_km = 21.1; });
  return { einheiten: einheiten, wochen: N, start: start, hinweise: hinweise, tempobereiche: tb };
}

function num0_(v) { var x = parseFloat(String(v === undefined || v === null ? '' : v).replace(',', '.')); return isNaN(x) ? 0 : x; }

/* ---------------------------------------------------------------- */
/* Datenzugriff                                                      */
/* ---------------------------------------------------------------- */

function ensureHm_() {
  Object.keys(HM_TABELLEN).forEach(function (t) { ensureSheet_(t, HM_TABELLEN[t]); });
}

function hmParameter_() {
  var p = JSON.parse(JSON.stringify(HM_PARAMETER_DEFAULT)), gesetzt = false;
  if (hasTable_('hm_parameter')) readTable_('hm_parameter').forEach(function (r) { if (r.schluessel in p) { p[r.schluessel] = r.wert; gesetzt = true; } });
  p.renndatum = String(p.renndatum || ''); p.startdatum = String(p.startdatum || '');
  p.lauftage = String(p.lauftage); p.zielzeit = String(p.zielzeit || ''); p.referenz_zeit = String(p.referenz_zeit || '');
  p._gesetzt = gesetzt && !!p.renndatum;
  return p;
}

function hmPlanZeilen_() {
  return readTable_('hm_plan').map(function (r) {
    return { id: String(r.id), woche: num_(r.woche), datum: String(r.datum), typ: String(r.typ), titel: String(r.titel), beschreibung: String(r.beschreibung),
      soll_km: num_(r.soll_km), soll_min: num_(r.soll_min), pace: String(r.pace), phase: String(r.phase), status: String(r.status || 'offen'),
      ist_km: r.ist_km === '' ? null : num_(r.ist_km), ist_min: r.ist_min === '' ? null : num_(r.ist_min),
      gefuehl: r.gefuehl === '' ? null : num_(r.gefuehl), notiz: String(r.notiz || '') };
  }).sort(function (a, b) { return a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : 0; });
}

/* ---------------------------------------------------------------- */
/* Lesende API                                                       */
/* ---------------------------------------------------------------- */

function api_halbmarathon() {
  ensureHm_();
  var p = hmParameter_(), heute = heute_();
  var plan = hmPlanZeilen_();
  var tb = hmTempobereiche_(p);
  var res = { parameter: p, heute: heute, plan: plan, tempobereiche: tb, wochen: [], kennzahlen: null };
  if (!plan.length) return res;

  var proWoche = {};
  plan.forEach(function (e) {
    var w = proWoche[e.woche] = proWoche[e.woche] || { woche: e.woche, start: hmMontag_(e.datum), phase: e.phase, soll_km: 0, ist_km: 0, lang_km: 0, einheiten: 0, erledigt: 0 };
    if (e.typ !== 'extra') { w.soll_km += e.soll_km; w.einheiten++; }
    if (e.typ === 'lang') w.lang_km = e.soll_km;
    if (e.status === 'erledigt') { w.ist_km += e.ist_km === null ? e.soll_km : e.ist_km; if (e.typ !== 'extra') w.erledigt++; }
  });
  res.wochen = Object.keys(proWoche).map(function (k) { var w = proWoche[k]; w.soll_km = Math.round(w.soll_km * 10) / 10; w.ist_km = Math.round(w.ist_km * 10) / 10; return w; })
    .sort(function (a, b) { return a.woche - b.woche; });

  var vergangen = plan.filter(function (e) { return e.typ !== 'extra' && e.datum < heute; });
  var erledigt = vergangen.filter(function (e) { return e.status === 'erledigt'; }).length;
  var mo = hmMontag_(heute), aktuell = res.wochen.filter(function (w) { return w.start === mo; })[0] || null;
  var gesamtKm = plan.reduce(function (s, e) { return s + (e.status === 'erledigt' ? (e.ist_km === null ? e.soll_km : e.ist_km) : 0); }, 0);
  var naechste = plan.filter(function (e) { return e.typ !== 'extra' && e.datum >= heute && e.status === 'offen'; })[0] || null;
  res.kennzahlen = {
    tageBisRennen: p.renndatum ? hmTage_(heute, p.renndatum) : null,
    wocheAktuell: aktuell ? aktuell.woche : (heute < plan[0].datum ? 0 : res.wochen.length),
    wochenGesamt: res.wochen.length,
    phase: aktuell ? aktuell.phase : (heute < plan[0].datum ? 'Start ' + plan[0].datum.split('-').reverse().join('.') : 'Geschafft'),
    wocheSoll: aktuell ? aktuell.soll_km : 0, wocheIst: aktuell ? aktuell.ist_km : 0,
    quote: vergangen.length ? erledigt / vergangen.length : null, vergangen: vergangen.length, erledigtVergangen: erledigt,
    gesamtKm: Math.round(gesamtKm * 10) / 10,
    naechste: naechste ? naechste.id : null
  };
  return res;
}

/* ---------------------------------------------------------------- */
/* Schreibende API                                                   */
/* ---------------------------------------------------------------- */

/** Parameter speichern und Plan (neu) erstellen. Erledigte und vergangene Einheiten bleiben erhalten. */
function api_hmSaveParameter(werte) {
  ensureHm_();
  var p = hmParameter_();
  Object.keys(HM_PARAMETER_DEFAULT).forEach(function (k) { if (werte && werte[k] !== undefined) p[k] = String(werte[k]).slice(0, 100); });
  var heute = heute_();
  var neu = hmPlanErstellen_(p, heute);   // wirft bei ungültigen Parametern, bevor etwas gespeichert wird

  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    var shP = db_().getSheetByName('hm_parameter');
    shP.clearContents();
    var rows = [['schluessel', 'wert']].concat(Object.keys(HM_PARAMETER_DEFAULT).map(function (k) { return [k, "'" + p[k]]; }));
    shP.getRange(1, 1, rows.length, 2).setValues(rows);

    var alt = hmPlanZeilen_();
    var behalten = alt.filter(function (e) { return e.status !== 'offen' || e.datum < heute; });
    var belegt = {}; behalten.forEach(function (e) { if (e.typ !== 'extra') belegt[e.datum] = true; });
    var stempel = Utilities.getUuid().slice(0, 6);
    var zeilen = behalten.map(function (e) { return e; }).concat(neu.einheiten.filter(function (e) { return e.datum >= heute && !belegt[e.datum]; })
      .map(function (e) { e.id = e.id + '-' + stempel; e.status = 'offen'; return e; }));
    var header = HM_TABELLEN.hm_plan;
    var werteTab = zeilen.map(function (e) {
      return header.map(function (h) { var v = e[h]; return v === null || v === undefined ? '' : h === 'pace' ? "'" + v : v; });
    });
    writeTable_('hm_plan', header, werteTab);
  } finally { lock.releaseLock(); }
  var res = api_halbmarathon();
  res.planHinweise = neu.hinweise;
  return res;
}

/** Einheit eintragen: {id, status: erledigt|ausgelassen, ist_km, ist_min, gefuehl, notiz} */
function api_hmLog(x) {
  ensureHm_();
  var status = x.status === 'ausgelassen' ? 'ausgelassen' : 'erledigt';
  var patch = { status: status, erledigt_am: new Date().toISOString(),
    ist_km: status === 'erledigt' && x.ist_km !== '' && x.ist_km !== null && x.ist_km !== undefined ? Math.max(0, num_(x.ist_km)) : '',
    ist_min: status === 'erledigt' && x.ist_min ? Math.max(0, num_(x.ist_min)) : '',
    gefuehl: x.gefuehl ? Math.max(1, Math.min(5, Math.round(num_(x.gefuehl)))) : '',
    notiz: String(x.notiz || '').slice(0, 200) };
  if (!updateById_('hm_plan', x.id, patch)) throw new Error('Einheit nicht gefunden.');
  return api_halbmarathon();
}

function api_hmReset(id) {
  updateById_('hm_plan', id, { status: 'offen', ist_km: '', ist_min: '', gefuehl: '', notiz: '', erledigt_am: '' });
  return api_halbmarathon();
}

/** Zusätzlicher Lauf außerhalb des Plans: {datum, km, min, notiz} */
function api_hmExtra(x) {
  ensureHm_();
  var datum = /^\d{4}-\d{2}-\d{2}$/.test(x.datum || '') ? x.datum : heute_();
  var km = Math.max(0, num_(x.km));
  if (!km) throw new Error('Kilometer fehlen.');
  var plan = hmPlanZeilen_(), w = 0;
  plan.forEach(function (e) { if (hmMontag_(e.datum) === hmMontag_(datum)) w = e.woche; });
  appendRow_('hm_plan', { id: 'x' + Utilities.getUuid().slice(0, 8), woche: w, datum: datum, typ: 'extra', titel: 'Zusätzlicher Lauf', beschreibung: '',
    soll_km: 0, soll_min: 0, pace: '', phase: '', status: 'erledigt', ist_km: km, ist_min: num_(x.min) || '', gefuehl: '', notiz: String(x.notiz || '').slice(0, 200), erledigt_am: new Date().toISOString() });
  return api_halbmarathon();
}

function api_hmDeleteExtra(id) {
  var e = hmPlanZeilen_().filter(function (r) { return r.id === id; })[0];
  if (e && e.typ === 'extra') deleteById_('hm_plan', id);
  return api_halbmarathon();
}

/* ---------------------------------------------------------------- */
/* Hinweis-Regel                                                     */
/* ---------------------------------------------------------------- */

function hmHinweise_(e) {
  if (!hasTable_('hm_plan')) return [];
  var heute = heute_(), gestern = hmPlus_(heute, -1), out = [];
  var plan = hmPlanZeilen_().filter(function (x) { return x.typ !== 'extra'; });
  plan.forEach(function (x) {
    if (x.status !== 'offen') return;
    if (x.datum === heute) out.push({ id: 'hm-heute-' + x.id, bereich: 'Halbmarathon', stufe: 'info', titel: (x.typ === 'rennen' ? 'Renntag: ' : 'Heute laufen: ') + x.titel,
      text: String(x.soll_km).replace('.', ',') + ' km, ca. ' + x.soll_min + ' min' + (x.pace ? ' · ' + x.pace + ' /km' : '') + '.', faellig: heute, link: '#halbmarathon' });
    if (x.datum === gestern) out.push({ id: 'hm-gestern-' + x.id, bereich: 'Halbmarathon', stufe: 'info', titel: 'Gestern geplant: ' + x.titel,
      text: 'Trag ein, ob du gelaufen bist, damit der Tracker stimmt.', faellig: gestern, link: '#halbmarathon' });
  });
  var rennen = plan.filter(function (x) { return x.typ === 'rennen'; })[0];
  if (rennen) {
    var t = hmTage_(heute, rennen.datum);
    if (t > 0 && t <= 7) out.push({ id: 'hm-rennen', bereich: 'Halbmarathon', stufe: 'warnung', titel: 'Noch ' + t + (t === 1 ? ' Tag' : ' Tage') + ' bis ' + rennen.titel,
      text: 'Viel schlafen, normal essen, keine neuen Schuhe. Startunterlagen und Anreise checken.', faellig: rennen.datum, link: '#halbmarathon' });
  }
  return out;
}
