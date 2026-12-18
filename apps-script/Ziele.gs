/**
 * Ziele-Modul: Jahresziele mit Fortschritt, für jedes Jahr bearbeitbar.
 *
 * Tabelle (wird beim ersten Aufruf angelegt):
 *   ziele  id, jahr, titel, bereich, art, quelle, start, ziel, stand, einheit, erledigt, notiz, reihenfolge, erstellt_am, geaendert_am
 *
 * art:    'zahl'     = messbar (Start → Ziel, aktueller Stand)
 *         'erledigt' = Ja/Nein-Ziel (z. B. „Halbmarathon laufen“)
 * quelle: ''         = Stand trägst du selbst ein
 *         sonst wird der Stand automatisch aus den Daten des Dashboards berechnet (siehe ZIEL_QUELLEN).
 */

var ZIELE_SPALTEN = ['id', 'jahr', 'titel', 'bereich', 'art', 'quelle', 'start', 'ziel', 'stand', 'einheit', 'erledigt', 'notiz', 'reihenfolge', 'erstellt_am', 'geaendert_am'];

var ZIEL_QUELLEN = {
  vermoegen: { name: 'Vermögen (letzter Snapshot im Jahr)', einheit: '€' },
  training: { name: 'Gym-Einheiten im Jahr', einheit: 'Einheiten' },
  dividenden: { name: 'Dividenden netto im Jahr', einheit: '€' }
};

function ensureZiele_() { ensureSheet_('ziele', ZIELE_SPALTEN); }

/** Automatischer Stand je Quelle und Jahr. Wird pro Aufruf nur einmal gerechnet. */
function zielQuellenWerte_(jahre) {
  var out = {};
  jahre.forEach(function (j) { out[j] = {}; });
  try {
    var reihe = vermoegen_().reihe;
    jahre.forEach(function (j) {
      var imJahr = reihe.filter(function (r) { return r.monat.slice(0, 4) === String(j); });
      var vorher = reihe.filter(function (r) { return r.monat.slice(0, 4) < String(j); });
      out[j].vermoegen = imJahr.length ? imJahr[imJahr.length - 1].gesamt : null;
      out[j].vermoegen_start = vorher.length ? vorher[vorher.length - 1].gesamt : null;
    });
  } catch (e) { console.warn('Ziele/Vermögen: ' + e); }
  try {
    var div = {};
    dividenden_().forEach(function (d) { div[d.jahr] = d.betrag; });
    jahre.forEach(function (j) { out[j].dividenden = div[String(j)] || 0; });
  } catch (e) { console.warn('Ziele/Dividenden: ' + e); }
  try {
    if (hasTable_('training_log')) {
      var sessions = {};
      readTable_('training_log').forEach(function (l) { sessions[String(l.datum) + '|' + l.einheit_id] = String(l.datum).slice(0, 4); });
      var proJahr = {};
      Object.keys(sessions).forEach(function (k) { proJahr[sessions[k]] = (proJahr[sessions[k]] || 0) + 1; });
      jahre.forEach(function (j) { out[j].training = proJahr[String(j)] || 0; });
    } else jahre.forEach(function (j) { out[j].training = 0; });
  } catch (e) { console.warn('Ziele/Training: ' + e); }
  return out;
}

function istWahr_(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1; }
function leer_(v) { return v === '' || v === null || v === undefined; }

/** Alles für die Ziele-Seite und das Dashboard. */
function api_ziele() {
  ensureZiele_();
  var heute = heute_(), jahr = +heute.slice(0, 4);
  var rows = readTable_('ziele');
  var jahre = {};
  jahre[jahr] = 1; jahre[jahr + 1] = 1;
  rows.forEach(function (r) { if (num_(r.jahr)) jahre[num_(r.jahr)] = 1; });
  var jahrListe = Object.keys(jahre).map(Number).sort();
  var qw = zielQuellenWerte_(jahrListe);

  // Anteil des Jahres, der schon vergangen ist (für die Soll-Markierung)
  var d = new Date(heute + 'T12:00:00'), jan1 = new Date(jahr, 0, 1, 12), dez31 = new Date(jahr, 11, 31, 12);
  var anteilJahr = (d - jan1) / (dez31 - jan1);

  var ziele = rows.map(function (r) {
    var j = num_(r.jahr), art = r.art === 'erledigt' ? 'erledigt' : 'zahl', quelle = ZIEL_QUELLEN[r.quelle] ? r.quelle : '';
    var start = leer_(r.start) ? null : num_(r.start), ziel = leer_(r.ziel) ? null : num_(r.ziel);
    var stand = leer_(r.stand) ? null : num_(r.stand), erledigt = istWahr_(r.erledigt);
    if (quelle && qw[j]) {
      stand = qw[j][quelle] === undefined ? null : qw[j][quelle];
      if (quelle === 'vermoegen' && start === null) start = qw[j].vermoegen_start;
    }
    if (start === null && art === 'zahl') start = 0;
    var f = 0;
    if (art === 'erledigt') f = erledigt ? 1 : 0;
    else if (ziel !== null && stand !== null) f = ziel === start ? (stand >= ziel ? 1 : 0) : (stand - start) / (ziel - start);
    f = Math.max(0, Math.min(1, f));
    var soll = j < jahr ? 1 : j > jahr ? 0 : anteilJahr;
    var status = f >= 1 ? 'erreicht' : j < jahr ? 'verfehlt' : j > jahr ? 'geplant' : f >= soll - 0.05 ? 'im_plan' : 'hinterher';
    return { id: r.id, jahr: j, titel: r.titel, bereich: r.bereich || '', art: art, quelle: quelle, start: start, ziel: ziel, stand: stand,
      einheit: r.einheit || '', erledigt: erledigt, notiz: r.notiz || '', reihenfolge: num_(r.reihenfolge), fortschritt: f, soll: soll, status: status };
  }).sort(function (a, b) { return a.jahr - b.jahr || a.reihenfolge - b.reihenfolge; });

  return {
    heute: heute, jahr: jahr, anteilJahr: anteilJahr, jahre: jahrListe, ziele: ziele,
    quellen: Object.keys(ZIEL_QUELLEN).map(function (k) { return { id: k, name: ZIEL_QUELLEN[k].name, einheit: ZIEL_QUELLEN[k].einheit }; })
  };
}

/** Ziel anlegen oder ändern: {id?, jahr, titel, bereich, art, quelle, start, ziel, stand, einheit, erledigt, notiz} */
function api_zielSave(z) {
  ensureZiele_();
  var titel = String(z.titel || '').trim().slice(0, 120);
  if (!titel) throw new Error('Titel fehlt.');
  var jahr = Math.round(num_(z.jahr));
  if (jahr < 2000 || jahr > 2100) throw new Error('Ungültiges Jahr.');
  var art = z.art === 'erledigt' ? 'erledigt' : 'zahl';
  var quelle = art === 'zahl' && ZIEL_QUELLEN[z.quelle] ? z.quelle : '';
  var zahl = function (v) { return leer_(v) || String(v).trim() === '' ? '' : num_(v); };
  if (art === 'zahl' && zahl(z.ziel) === '') throw new Error('Zielwert fehlt.');
  var patch = {
    jahr: jahr, titel: titel, bereich: String(z.bereich || '').slice(0, 40), art: art, quelle: quelle,
    start: art === 'zahl' ? zahl(z.start) : '', ziel: art === 'zahl' ? zahl(z.ziel) : '',
    stand: art === 'zahl' && !quelle ? zahl(z.stand) : '', einheit: art === 'zahl' ? String(z.einheit || '').slice(0, 20) : '',
    erledigt: art === 'erledigt' ? istWahr_(z.erledigt) : false, notiz: String(z.notiz || '').slice(0, 300),
    geaendert_am: new Date().toISOString()
  };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!z.id || !updateById_('ziele', z.id, patch)) {
      var max = 0;
      readTable_('ziele').forEach(function (r) { if (num_(r.jahr) === jahr) max = Math.max(max, num_(r.reihenfolge)); });
      patch.id = 'z' + Utilities.getUuid().slice(0, 8);
      patch.reihenfolge = max + 1;
      patch.erstellt_am = patch.geaendert_am;
      appendRow_('ziele', patch);
    }
  } finally { lock.releaseLock(); }
  return api_ziele();
}

/** Nur den Stand (Zahl) oder Erledigt-Haken ändern. */
function api_zielStand(id, wert) {
  ensureZiele_();
  var r = readTable_('ziele').filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Ziel nicht gefunden.');
  var patch = { geaendert_am: new Date().toISOString() };
  if (r.art === 'erledigt') patch.erledigt = !!wert;
  else if (!r.quelle) patch.stand = leer_(wert) || String(wert).trim() === '' ? '' : num_(wert);
  updateById_('ziele', id, patch);
  return api_ziele();
}

function api_zielDelete(id) {
  ensureZiele_();
  deleteById_('ziele', id);
  return api_ziele();
}

/** Ziel in ein anderes Jahr übernehmen (Stand und Haken werden zurückgesetzt). */
function api_zielKopieren(id, jahr) {
  ensureZiele_();
  var r = readTable_('ziele').filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Ziel nicht gefunden.');
  var art = r.art === 'erledigt' ? 'erledigt' : 'zahl';
  // Für messbare, manuell gepflegte Ziele startet das neue Jahr beim letzten Stand.
  var start = art === 'zahl' && !r.quelle && !leer_(r.stand) ? r.stand : (r.quelle === 'vermoegen' ? '' : r.start);
  return api_zielSave({ jahr: jahr, titel: r.titel, bereich: r.bereich, art: art, quelle: r.quelle, start: start,
    ziel: r.ziel, stand: '', einheit: r.einheit, erledigt: false, notiz: r.notiz });
}
