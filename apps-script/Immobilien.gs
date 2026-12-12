/**
 * Immobilien: Portfolio, Finanzierung, Unterlagen und Kalkulationen.
 *
 * Tabellen (Prozentwerte als Dezimalzahl, z. B. 0.0479):
 *   immobilien          Stammdaten und Annahmen je Objekt; status = bestand | kalkulation
 *   immo_darlehen       Darlehen je Objekt (Annuität: Rate = Summe × (Zins + Tilgung) / 12, falls keine Rate angegeben)
 *   immo_investitionen  Anfängliche Investitionen (steuerlich: sofort | aktivieren)
 *   immo_kosten         Laufende Bewirtschaftungskosten pro Monat (umlagefaehig TRUE/FALSE)
 *
 * Gerechnet wird im Frontend (Immobilien.html), damit der Kalkulator live reagiert.
 * Unterlagen liegen in Drive unter Dashboard/dokumente/immobilien/<Kürzel>/.
 */

var IMMO_SPALTEN = ['id', 'kuerzel', 'name', 'adresse', 'status', 'art', 'kaufdatum', 'wohnflaeche', 'garage', 'kaufpreis',
  'makler_pct', 'notar_pct', 'grundbuch_pct', 'grest_pct', 'sonstige_nk_pct', 'kaltmiete', 'umlagefaehig_miete',
  'afa_satz', 'gebaeudeanteil', 'mietausfall_pct', 'ihr_qm_jahr', 'weg_ruecklage', 'kostensteigerung', 'mietsteigerung',
  'wertsteigerung', 'grenzsteuersatz', 'eigenkapital', 'notiz', 'ordner_id', 'geaendert_am'];
var IMMO_KIND = {
  immo_darlehen: ['id', 'immobilie_id', 'name', 'summe', 'zins', 'tilgung', 'rate', 'zinsbindung_bis', 'start'],
  immo_investitionen: ['id', 'immobilie_id', 'was', 'kosten', 'steuerlich', 'wert', 'datum'],
  immo_kosten: ['id', 'immobilie_id', 'name', 'betrag', 'umlagefaehig']
};
var IMMO_TEXT = ['id', 'kuerzel', 'name', 'adresse', 'status', 'art', 'kaufdatum', 'garage', 'notiz', 'ordner_id', 'geaendert_am',
  'immobilie_id', 'was', 'steuerlich', 'datum', 'zinsbindung_bis', 'start'];
var IMMO_UNTERORDNER = ['Kaufvertrag & Grundbuch', 'Finanzierung', 'Mietvertrag & Mieter', 'WEG & Hausgeld', 'Steuer', 'Rechnungen & Handwerker', 'Kalkulation'];

/** Erste Immobilie aus „Finale Berechnung.xlsx“ (Stand 12.12.2026). */
var IMMO_START = {
  id: 'i1', kuerzel: 'BoEl19', name: 'BoEl19', adresse: 'Musterstraße 123, 45678 Musterstadt', status: 'bestand', art: 'Eigentumswohnung',
  kaufdatum: '2026-10-09', wohnflaeche: 60, garage: 'nein', kaufpreis: 379700,
  makler_pct: 0, notar_pct: 0.01, grundbuch_pct: 0.005, grest_pct: 0.035, sonstige_nk_pct: 0,
  kaltmiete: 1960, umlagefaehig_miete: 100, afa_satz: 0.04, gebaeudeanteil: 0.8915, mietausfall_pct: 0.03, ihr_qm_jahr: 12,
  weg_ruecklage: 0, kostensteigerung: 0.01, mietsteigerung: 0.02, wertsteigerung: 0.02, grenzsteuersatz: 0.35, eigenkapital: 19500,
  notiz: 'Übernommen aus „Finale Berechnung.xlsx“. Adresse bitte ergänzen.',
  darlehen: [{ name: 'Darlehen I', summe: 350700, zins: 0.0479, tilgung: 0.01, rate: 1688.75 },
    { name: 'Darlehen II', summe: 39000, zins: 0.0874, tilgung: 0.02, rate: 349.05 }],
  investitionen: [{ was: 'Sofort nach Kauf', kosten: 61000, steuerlich: 'sofort', wert: 0 }],
  kosten: [{ name: 'Hausgeld (umlagefähiger Teil)', betrag: 100, umlagefaehig: true },
    { name: 'Hausgeld (nicht umlagefähiger Teil)', betrag: 70, umlagefaehig: false },
    { name: 'SEV-Verwaltung', betrag: 132, umlagefaehig: false },
    { name: 'Rechtsschutzversicherung', betrag: 30, umlagefaehig: false }]
};

function ensureImmo_() {
  var neu = !hasTable_('immobilien');
  ensureSheet_('immobilien', IMMO_SPALTEN);
  Object.keys(IMMO_KIND).forEach(function (t) { ensureSheet_(t, IMMO_KIND[t]); });
  if (neu) speichereImmo_(IMMO_START);
}

function immoWert_(k, v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v;
  if (IMMO_TEXT.indexOf(k) >= 0) return v === '' ? '' : "'" + String(v).slice(0, 300);
  var x = Number(v);
  return isFinite(x) ? x : '';
}

function speichereImmo_(o) {
  var id = o.id || ('i' + Utilities.getUuid().slice(0, 8));
  var row = {};
  IMMO_SPALTEN.forEach(function (k) { row[k] = immoWert_(k, o[k]); });
  row.id = "'" + id; row.geaendert_am = "'" + new Date().toISOString();
  row.status = o.status === 'bestand' ? 'bestand' : 'kalkulation';
  if (!updateById_('immobilien', id, row)) appendRow_('immobilien', row);
  var kinder = { immo_darlehen: o.darlehen, immo_investitionen: o.investitionen, immo_kosten: o.kosten };
  Object.keys(kinder).forEach(function (t) {
    var rest = readTable_(t).filter(function (r) { return String(r.immobilie_id) !== String(id); });
    var neu = (kinder[t] || []).slice(0, 20).map(function (c) {
      var r = {}; IMMO_KIND[t].forEach(function (k) { r[k] = c[k]; });
      r.id = c.id || (t.charAt(5) + Utilities.getUuid().slice(0, 8)); r.immobilie_id = id;
      return r;
    });
    writeTable_(t, IMMO_KIND[t], rest.concat(neu).map(function (r) {
      return IMMO_KIND[t].map(function (k) { return immoWert_(k, r[k]); });
    }));
  });
  return id;
}

function bool_(v) { return v === true || v === 'TRUE' || v === 'true'; }

function api_immobilien() {
  ensureImmo_();
  var kinder = {};
  Object.keys(IMMO_KIND).forEach(function (t) {
    readTable_(t).forEach(function (r) {
      var k = kinder[r.immobilie_id] || (kinder[r.immobilie_id] = { immo_darlehen: [], immo_investitionen: [], immo_kosten: [] });
      if (t === 'immo_kosten') r.umlagefaehig = bool_(r.umlagefaehig);
      k[t].push(r);
    });
  });
  var liste = readTable_('immobilien').map(function (r) {
    var k = kinder[r.id] || { immo_darlehen: [], immo_investitionen: [], immo_kosten: [] };
    r.darlehen = k.immo_darlehen; r.investitionen = k.immo_investitionen; r.kosten = k.immo_kosten;
    return r;
  });
  return { liste: liste, heute: heute_(), unterordner: IMMO_UNTERORDNER };
}

function api_immoSave(o) {
  ensureImmo_();
  if (!o || !String(o.name || o.kuerzel || '').trim()) throw new Error('Bitte einen Namen oder ein Kürzel angeben.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { var id = speichereImmo_(o); } finally { lock.releaseLock(); }
  var r = api_immobilien(); r.gespeichert = id;
  return r;
}

function api_immoDelete(id) {
  ensureImmo_();
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    deleteById_('immobilien', id);
    Object.keys(IMMO_KIND).forEach(function (t) {
      writeTable_(t, IMMO_KIND[t], readTable_(t).filter(function (r) { return String(r.immobilie_id) !== String(id); })
        .map(function (r) { return IMMO_KIND[t].map(function (k) { return immoWert_(k, r[k]); }); }));
    });
  } finally { lock.releaseLock(); }
  return api_immobilien();   // Drive-Ordner bleibt bewusst erhalten
}

/* ---------- Unterlagen in Drive ---------- */

function immoOrdner_(id) {
  var r = readTable_('immobilien').filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Immobilie nicht gefunden.');
  if (r.ordner_id) { try { return DriveApp.getFolderById(r.ordner_id); } catch (e) { /* neu anlegen */ } }
  var basis = subfolder_(DriveApp.getFolderById(CONFIG.folders.dokumente), 'immobilien');
  var name = String(r.kuerzel || r.name || id).replace(/[\\/:*?"<>|]/g, '-');
  var f = subfolder_(basis, name);
  IMMO_UNTERORDNER.forEach(function (u) { subfolder_(f, u); });
  updateById_('immobilien', id, { ordner_id: "'" + f.getId() });
  return f;
}

function api_immoDokumente(id) {
  var f = immoOrdner_(id), out = [];
  var dateien = function (ordner, pfad) {
    var it = ordner.getFiles();
    while (it.hasNext()) {
      var d = it.next();
      out.push({ name: d.getName(), url: d.getUrl(), ordner: pfad, groesse: d.getSize(), datum: Utilities.formatDate(d.getLastUpdated(), CONFIG.zeitzone, 'yyyy-MM-dd') });
    }
  };
  dateien(f, '');
  var sub = f.getFolders(), ordner = [];
  while (sub.hasNext()) { var s = sub.next(); ordner.push({ name: s.getName(), url: s.getUrl() }); dateien(s, s.getName()); }
  ordner.sort(function (a, b) { return IMMO_UNTERORDNER.indexOf(a.name) - IMMO_UNTERORDNER.indexOf(b.name); });
  return { url: f.getUrl(), ordner: ordner, dateien: out.sort(function (a, b) { return a.datum < b.datum ? 1 : -1; }) };
}

/** Upload aus der App: Datei als Base64, max. ca. 20 MB. */
function api_immoUpload(id, unterordner, name, mime, base64) {
  if (!base64 || base64.length > 28e6) throw new Error('Datei fehlt oder ist größer als 20 MB.');
  var f = immoOrdner_(id);
  var ziel = IMMO_UNTERORDNER.indexOf(unterordner) >= 0 ? subfolder_(f, unterordner) : f;
  var sauber = String(name || 'Dokument').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120);
  ziel.createFile(Utilities.newBlob(Utilities.base64Decode(base64), mime || 'application/octet-stream', sauber));
  return api_immoDokumente(id);
}

/* ---------- Hinweise ---------- */

function immoHinweise_(e) {
  if (!hasTable_('immobilien')) return [];
  var immo = {}, out = [], heute = heute_();
  readTable_('immobilien').forEach(function (r) { if (r.status === 'bestand') immo[r.id] = r; });
  readTable_('immo_darlehen').forEach(function (d) {
    var i = immo[d.immobilie_id];
    if (!i || !d.zinsbindung_bis) return;
    var t = tageBis_(String(d.zinsbindung_bis).slice(0, 10));
    if (t >= 0 && t <= 365) out.push({ id: 'zinsbindung-' + d.id, bereich: 'Immobilien', stufe: t <= 120 ? 'dringend' : 'warnung',
      titel: 'Zinsbindung ' + (d.name || 'Darlehen') + ' (' + (i.kuerzel || i.name) + ') endet in ' + Math.round(t / 30) + ' Monaten',
      text: 'Jetzt Anschlussfinanzierung vergleichen, ein Forward-Darlehen ist meist bis zu 5 Jahre vorher möglich.', faellig: String(d.zinsbindung_bis).slice(0, 10), link: '#immobilien' });
  });
  // 15-%-Grenze für anschaffungsnahe Herstellungskosten (3 Jahre nach Kauf)
  var inv = {};
  readTable_('immo_investitionen').forEach(function (x) { if (immo[x.immobilie_id] && x.steuerlich === 'sofort') inv[x.immobilie_id] = (inv[x.immobilie_id] || 0) + num_(x.kosten); });
  Object.keys(inv).forEach(function (id) {
    var i = immo[id], kauf = String(i.kaufdatum).slice(0, 10), ende = (+kauf.slice(0, 4) + 3) + kauf.slice(4);
    if (heute > ende) return;
    var nk = num_(i.makler_pct) + num_(i.notar_pct) + num_(i.grundbuch_pct) + num_(i.grest_pct) + num_(i.sonstige_nk_pct);
    var grenze = 0.15 * num_(i.gebaeudeanteil) * num_(i.kaufpreis) * (1 + nk) * 1.19;
    if (inv[id] > grenze) out.push({ id: 'grenze15-' + id, bereich: 'Immobilien', stufe: 'dringend',
      titel: (i.kuerzel || i.name) + ': 15-%-Grenze überschritten',
      text: 'Renovierung ' + Math.round(inv[id]).toLocaleString('de-DE') + ' € von ' + Math.round(grenze).toLocaleString('de-DE') + ' € bis ' + ende.split('-').reverse().join('.') + '. Darüber wird alles über die AfA abgeschrieben statt sofort.',
      faellig: ende, link: '#immobilien' });
  });
  return out;
}
