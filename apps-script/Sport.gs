/**
 * Sport-Modul: Trainingsplan, Protokoll, Gewichtssteigerung, Ernährung.
 *
 * Tabellen (werden beim ersten Aufruf angelegt):
 *   training_einheiten  id, name, wochentag (1=Mo … 7=So), reihenfolge
 *   training_uebungen   id, einheit_id, name, gewicht, saetze, wdh, schritt_kg, reihenfolge, aktiv
 *   training_log        id, datum, einheit_id, uebung_id, uebung, gewicht, saetze, wdh, erstellt_am
 *   training_gewichte   id, datum, uebung, gewicht_alt, gewicht_neu   (jede Gewichtsänderung)
 *   ernaehrung_log      id, datum, protein_g, kcal, label, erstellt_am
 *
 * Übungen mit gleichem Namen (z. B. Beinpresse in zwei Einheiten) teilen sich das Gewicht.
 */

var SPORT_TABELLEN = {
  training_einheiten: ['id', 'name', 'wochentag', 'reihenfolge'],
  training_uebungen: ['id', 'einheit_id', 'name', 'gewicht', 'saetze', 'wdh', 'schritt_kg', 'reihenfolge', 'aktiv'],
  training_log: ['id', 'datum', 'einheit_id', 'uebung_id', 'uebung', 'gewicht', 'saetze', 'wdh', 'erstellt_am'],
  training_gewichte: ['id', 'datum', 'uebung', 'gewicht_alt', 'gewicht_neu'],
  ernaehrung_log: ['id', 'datum', 'protein_g', 'kcal', 'label', 'erstellt_am']
};

var SPORT_START = [
  { id: 'e1', name: 'Ganzkörper', wochentag: 1, uebungen: [['Kreuzheben', ''], ['Butterfly', 8], ['Vertikale Zugbewegung Eng', ''], ['Beinpresse', 160], ['Vertikale Druckbewegung', 30], ['Bizeps Isolation', 17.5], ['Trizeps Isolation', 25]] },
  { id: 'e2', name: 'Oberkörper', wochentag: 4, uebungen: [['Horizontale Druckbewegung', 55], ['Vertikale Zugbewegung Breit', 60], ['Schulterheben', 8], ['Horizontale Zugbewegung Breit', 70], ['Bizeps Isolation', 17.5], ['Trizeps Isolation', 25]] },
  { id: 'e3', name: 'Unterkörper', wochentag: 6, uebungen: [['Beinpresse', 160], ['Beinbeuge', 40], ['Adduktoren', 65], ['Beinstrecker', 70], ['Abduktoren', 65], ['Waden', 60], ['Bauch', 35]] }
];

function ensureSport_() {
  Object.keys(SPORT_TABELLEN).forEach(function (t) { ensureSheet_(t, SPORT_TABELLEN[t]); });
  if (readTable_('training_einheiten').length) return;
  var heute = heute_(), n = 0;
  SPORT_START.forEach(function (e, i) {
    appendRow_('training_einheiten', { id: e.id, name: e.name, wochentag: e.wochentag, reihenfolge: i + 1 });
    e.uebungen.forEach(function (u, j) {
      n++;
      appendRow_('training_uebungen', { id: 'u' + n, einheit_id: e.id, name: u[0], gewicht: u[1], saetze: 3, wdh: "'8-12",
        schritt_kg: u[1] !== '' && u[1] < 20 ? 1 : 2.5, reihenfolge: j + 1, aktiv: true });
    });
  });
  // Startpunkt für das Steigerungsintervall: heute.
  var namen = {};
  SPORT_START.forEach(function (e) { e.uebungen.forEach(function (u) { if (u[1] !== '' && !namen[u[0]]) { namen[u[0]] = 1; appendRow_('training_gewichte', { id: Utilities.getUuid(), datum: heute, uebung: u[0], gewicht_alt: '', gewicht_neu: u[1] }); } }); });
}

function heute_() { return Utilities.formatDate(new Date(), CONFIG.zeitzone, 'yyyy-MM-dd'); }

function updateById_(name, id, patch) {
  var sh = db_().getSheetByName(name), data = sh.getDataRange().getValues(), header = data[0];
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id)) {
      var row = data[i].slice();
      Object.keys(patch).forEach(function (k) { var c = header.indexOf(k); if (c >= 0) row[c] = patch[k]; });
      sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
      return true;
    }
  }
  return false;
}

function addTage_(datum, tage) {
  var d = new Date(datum + 'T12:00:00'); d.setDate(d.getDate() + tage);
  return Utilities.formatDate(d, CONFIG.zeitzone, 'yyyy-MM-dd');
}

function tageBis_(datum) {
  return Math.round((new Date(datum + 'T12:00:00') - new Date(heute_() + 'T12:00:00')) / 864e5);
}

/* ---------------------------------------------------------------- */
/* Auswertung                                                        */
/* ---------------------------------------------------------------- */

function sportSteigerungen_(uebungen, e) {
  var intervall = Math.max(1, num_(e.steigerung_intervall_wochen)) * 7;
  var letzte = {};
  readTable_('training_gewichte').forEach(function (g) {
    if (!letzte[g.uebung] || String(g.datum) > letzte[g.uebung]) letzte[g.uebung] = String(g.datum);
  });
  var log = readTable_('training_log'), seen = {}, out = [];
  uebungen.forEach(function (u) {
    if (seen[u.name] || u.gewicht === '' || !(u.aktiv === true || u.aktiv === 'TRUE')) return;
    seen[u.name] = true;
    var seit = letzte[u.name] || heute_();
    var faellig = addTage_(seit, intervall);
    var einheiten = log.filter(function (l) { return l.uebung === u.name && String(l.datum) >= seit; }).length;
    out.push({ uebung: u.name, gewicht: num_(u.gewicht), naechstes: num_(u.gewicht) + num_(u.schritt_kg || 2.5),
      seit: seit, faellig: faellig, tage: tageBis_(faellig), einheitenSeither: einheiten });
  });
  return out.sort(function (a, b) { return a.tage - b.tage; });
}

function ernaehrung_(e) {
  var kg = num_(e.koerpergewicht_kg), cm = num_(e.groesse_cm) || 200, alter = num_(e.alter) || 28;
  var heute = heute_(), eintraege = readTable_('ernaehrung_log').filter(function (r) { return String(r.datum) === heute; });
  var res = { profil: { kg: kg || null, cm: cm, alter: alter, ernaehrung: e.ernaehrung || 'vegan' }, heute: {
    protein: eintraege.reduce(function (s, r) { return s + num_(r.protein_g); }, 0),
    kcal: eintraege.reduce(function (s, r) { return s + num_(r.kcal); }, 0),
    eintraege: eintraege.map(function (r) { return { id: r.id, label: r.label, protein: num_(r.protein_g), kcal: num_(r.kcal) }; }) } };
  if (kg) {
    // Mifflin-St-Jeor (Mann), Aktivitätsfaktor 1,55 (3x Kraft + Volleyball), +10 % Überschuss für Muskelaufbau.
    var grund = 10 * kg + 6.25 * cm - 5 * alter + 5;
    var bedarf = grund * 1.55;
    res.ziele = { grundumsatz: Math.round(grund), erhalt: Math.round(bedarf), kcal: Math.round(bedarf * 1.1 / 10) * 10,
      protein: Math.round(kg * 1.8), proteinMin: Math.round(kg * 1.6), proteinMax: Math.round(kg * 2.2),
      proMahlzeit: Math.round(kg * 1.8 / 4) };
  }
  return res;
}

function api_sport() {
  ensureSport_();
  var e = einstellungen_();
  var einheiten = readTable_('training_einheiten').sort(function (a, b) { return a.reihenfolge - b.reihenfolge; });
  var uebungen = readTable_('training_uebungen').sort(function (a, b) { return a.reihenfolge - b.reihenfolge; });
  var log = readTable_('training_log');

  var verlauf = {};
  log.forEach(function (l) {
    if (l.gewicht === '' || l.gewicht === null) return;
    (verlauf[l.uebung] = verlauf[l.uebung] || {})[String(l.datum)] = num_(l.gewicht);
  });
  Object.keys(verlauf).forEach(function (k) {
    verlauf[k] = Object.keys(verlauf[k]).sort().map(function (d) { return { datum: d, gewicht: verlauf[k][d] }; });
  });

  var sessions = {};
  log.forEach(function (l) { sessions[l.datum + '|' + l.einheit_id] = { datum: String(l.datum), einheit_id: l.einheit_id }; });
  var sessionList = Object.keys(sessions).map(function (k) { return sessions[k]; }).sort(function (a, b) { return a.datum < b.datum ? 1 : -1; });

  // Bewegtes Gewicht der laufenden Woche (Mo–So): Gewicht × Sätze × mittlere Wiederholungen
  var mo = wochenStart_(heute_()), volumen = 0;
  log.forEach(function (l) {
    if (String(l.datum) < mo) return;
    var w = String(l.wdh).split('-').map(Number), wdh = w.length > 1 ? (w[0] + w[1]) / 2 : (w[0] || 10);
    volumen += num_(l.gewicht) * (num_(l.saetze) || 3) * wdh;
  });

  return {
    einheiten: einheiten.map(function (x) {
      var letzte = sessionList.filter(function (s) { return s.einheit_id === x.id; })[0];
      return { id: x.id, name: x.name, wochentag: num_(x.wochentag), zuletzt: letzte ? letzte.datum : null,
        uebungen: uebungen.filter(function (u) { return u.einheit_id === x.id && (u.aktiv === true || u.aktiv === 'TRUE'); })
          .map(function (u) { return { id: u.id, name: u.name, gewicht: u.gewicht === '' ? null : num_(u.gewicht), saetze: num_(u.saetze) || 3, wdh: String(u.wdh || '8-12'), schritt: num_(u.schritt_kg) || 2.5 }; }) };
    }),
    sessions: sessionList.slice(0, 60),
    verlauf: verlauf,
    woche: { start: mo, absolviert: sessionList.filter(function (s) { return s.datum >= mo; }).length, ziel: einheiten.length, volumen: Math.round(volumen) },
    serie: serie_(sessionList, einheiten.length),
    steigerungen: sportSteigerungen_(uebungen, e),
    einstellungen: { intervallWochen: num_(e.steigerung_intervall_wochen), vorlaufTage: num_(e.steigerung_vorlauf_tage) },
    ernaehrung: ernaehrung_(e),
    heute: heute_()
  };
}

function wochenStart_(datum) {
  var d = new Date(datum + 'T12:00:00'), wd = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - wd);
  return Utilities.formatDate(d, CONFIG.zeitzone, 'yyyy-MM-dd');
}

/** Wochen in Folge (vor der aktuellen), in denen das Wochenziel erreicht wurde. */
function serie_(sessions, ziel) {
  var proWoche = {};
  sessions.forEach(function (s) { var w = wochenStart_(s.datum); proWoche[w] = (proWoche[w] || 0) + 1; });
  var n = 0, w = addTage_(wochenStart_(heute_()), -7);
  while (proWoche[w] >= ziel) { n++; w = addTage_(w, -7); }
  if ((proWoche[wochenStart_(heute_())] || 0) >= ziel) n++;
  return n;
}

/* ---------------------------------------------------------------- */
/* Schreibende API                                                   */
/* ---------------------------------------------------------------- */

/** Übung anlegen oder ändern: {id?, einheit_id, name, gewicht, saetze, wdh, schritt} */
function api_sportSaveUebung(u) {
  ensureSport_();
  var name = String(u.name || '').trim().slice(0, 60);
  if (!name) throw new Error('Name fehlt.');
  var gewicht = u.gewicht === '' || u.gewicht === null || u.gewicht === undefined ? '' : num_(u.gewicht);
  var alle = readTable_('training_uebungen');
  var alt = u.id ? alle.filter(function (x) { return x.id === u.id; })[0] : null;
  var patch = { einheit_id: u.einheit_id, name: name, gewicht: gewicht, saetze: num_(u.saetze) || 3, wdh: "'" + String(u.wdh || '8-12').slice(0, 10), schritt_kg: num_(u.schritt) || 2.5 };
  if (alt) updateById_('training_uebungen', u.id, patch);
  else {
    patch.id = 'u' + Utilities.getUuid().slice(0, 8);
    patch.reihenfolge = alle.filter(function (x) { return x.einheit_id === u.einheit_id; }).length + 1;
    patch.aktiv = true;
    appendRow_('training_uebungen', patch);
  }
  // Gleichnamige Übungen bekommen dasselbe Gewicht; jede Änderung wird protokolliert.
  var altGewicht = alt ? alt.gewicht : (alle.filter(function (x) { return x.name === name; })[0] || {}).gewicht;
  if (gewicht !== '' && String(altGewicht) !== String(gewicht)) {
    alle.filter(function (x) { return x.name === name && x.id !== u.id; }).forEach(function (x) { updateById_('training_uebungen', x.id, { gewicht: gewicht }); });
    appendRow_('training_gewichte', { id: Utilities.getUuid(), datum: heute_(), uebung: name, gewicht_alt: altGewicht === undefined ? '' : altGewicht, gewicht_neu: gewicht });
  }
  return api_sport();
}

function api_sportDeleteUebung(id) {
  updateById_('training_uebungen', id, { aktiv: false });
  return api_sport();
}

/** Training absolviert: protokolliert alle Übungen der Einheit mit den aktuellen Gewichten. */
function api_sportAbsolviert(einheitId, datum) {
  ensureSport_();
  datum = /^\d{4}-\d{2}-\d{2}$/.test(datum || '') ? datum : heute_();
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    // Doppelte Bestätigung am selben Tag ersetzt den alten Eintrag.
    var sh = db_().getSheetByName('training_log'), data = sh.getDataRange().getValues();
    for (var i = data.length - 1; i >= 1; i--) {
      var d = data[i][1] instanceof Date ? fmtDate_(data[i][1]) : String(data[i][1]);
      if (d === datum && data[i][2] === einheitId) sh.deleteRow(i + 1);
    }
    var now = new Date().toISOString();
    readTable_('training_uebungen').filter(function (u) { return u.einheit_id === einheitId && (u.aktiv === true || u.aktiv === 'TRUE'); })
      .forEach(function (u) {
        appendRow_('training_log', { id: Utilities.getUuid(), datum: datum, einheit_id: einheitId, uebung_id: u.id, uebung: u.name, gewicht: u.gewicht, saetze: u.saetze, wdh: "'" + u.wdh, erstellt_am: now });
      });
  } finally { lock.releaseLock(); }
  return api_sport();
}

function api_sportUndo(einheitId, datum) {
  var sh = db_().getSheetByName('training_log'), data = sh.getDataRange().getValues();
  for (var i = data.length - 1; i >= 1; i--) {
    var d = data[i][1] instanceof Date ? fmtDate_(data[i][1]) : String(data[i][1]);
    if (d === datum && data[i][2] === einheitId) sh.deleteRow(i + 1);
  }
  return api_sport();
}

function api_proteinAdd(p) {
  ensureSport_();
  appendRow_('ernaehrung_log', { id: Utilities.getUuid(), datum: heute_(), protein_g: num_(p.protein), kcal: num_(p.kcal), label: String(p.label || '').slice(0, 60), erstellt_am: new Date().toISOString() });
  return api_sport();
}

function api_proteinDelete(id) {
  deleteById_('ernaehrung_log', id);
  return api_sport();
}

/* ---------------------------------------------------------------- */
/* Hinweis-Regel                                                     */
/* ---------------------------------------------------------------- */

function sportHinweise_(e) {
  if (!hasTable_('training_uebungen')) return [];
  var vorlauf = num_(e.steigerung_vorlauf_tage);
  return sportSteigerungen_(readTable_('training_uebungen'), e)
    .filter(function (s) { return s.tage <= vorlauf; })
    .map(function (s) {
      return { id: 'steigern-' + s.uebung, bereich: 'Sport & Gym', stufe: s.tage <= 0 ? 'warnung' : 'info',
        titel: (s.tage <= 0 ? 'Jetzt steigern: ' : 'Bald steigern: ') + s.uebung,
        text: s.gewicht + ' kg → ' + s.naechstes + ' kg' + (s.tage > 0 ? ', in ' + s.tage + (s.tage === 1 ? ' Tag' : ' Tagen') : s.tage < 0 ? ', seit ' + (-s.tage) + ' Tagen fällig' : ', heute fällig') + '. ' + s.einheitenSeither + ' Einheiten seit der letzten Steigerung.',
        faellig: s.faellig, link: '#sport' };
    });
}
