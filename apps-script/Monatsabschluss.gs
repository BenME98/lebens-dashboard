/**
 * Monatsabschluss: Fragebogen am Monatsende, damit das Dashboard aktuell bleibt.
 *
 * Ablauf: Ab 3 Tagen vor Monatsende erscheint der Abschluss in der Glocke. Der Fragebogen
 * erfasst Kontostände und Depotwert (→ vermoegen_snapshots), tatsächliche Einnahmen,
 * vergessene Ausgaben (→ buchungen), geänderte Fixkosten (→ vertraege), Miete, Körpergewicht
 * und einen kurzen Rückblick. Ein Kontostands-Abgleich schätzt, wie viel nicht erfasst wurde.
 * Ein abgeschlossener Monat kann erneut geöffnet und geändert werden; die Buchungen aus dem
 * vorherigen Abschluss werden dabei ersetzt, nicht verdoppelt.
 *
 * Tabelle:
 *   monatsabschluss  monat, status (entwurf|abgeschlossen), abgeschlossen_am, vermoegen, einnahmen,
 *                    ausgaben, ueberschuss, sparquote, daten (JSON mit allen Antworten)
 */

var MA_SPALTEN = ['monat', 'status', 'abgeschlossen_am', 'vermoegen', 'einnahmen', 'ausgaben', 'ueberschuss', 'sparquote', 'daten'];
var MA_VORLAUF_TAGE = 3;      // so viele Tage vor Monatsende erscheint der Hinweis
var MA_NACHLAUF_TAGE = 10;    // bis zu diesem Tag im Folgemonat wird an einen offenen Vormonat erinnert
var MA_KONTEN = ['giro', 'tagesgeld', 'tr_cash', 'bargeld', 'aktien', 'etfs', 'krypto', 'sonstiges', 'schulden'];

function ensureMonatsabschluss_() { return ensureSheet_('monatsabschluss', MA_SPALTEN); }

function maMonat_(d) { return Utilities.formatDate(d || new Date(), CONFIG.zeitzone, 'yyyy-MM'); }
function maVormonat_(m) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1; if (mo < 1) { y--; mo = 12; } return y + '-' + ('0' + mo).slice(-2); }
function maLetzterTag_(m) { return new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); }
function maLabel_(m) {
  return ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
}
function maBuchungsdatum_(m) {
  var h = heute_();
  return h.slice(0, 7) === m ? h : m + '-' + ('0' + maLetzterTag_(m)).slice(-2);
}

/** Alle Abschlüsse als {monat: zeile}, daten bereits geparst. */
function maEintraege_() {
  var out = {};
  if (!hasTable_('monatsabschluss')) return out;
  readTable_('monatsabschluss').forEach(function (r) {
    var m = String(r.monat).slice(0, 7);
    var daten = {};
    try { daten = r.daten ? JSON.parse(r.daten) : {}; } catch (e) { daten = {}; }
    out[m] = { monat: m, status: String(r.status || 'entwurf'), abgeschlossen_am: r.abgeschlossen_am ? String(r.abgeschlossen_am).slice(0, 10) : '',
      vermoegen: num_(r.vermoegen), einnahmen: num_(r.einnahmen), ausgaben: num_(r.ausgaben), ueberschuss: num_(r.ueberschuss), sparquote: num_(r.sparquote), daten: daten };
  });
  return out;
}

/** Welcher Monat steht an? faellig = Hinweis zeigen. */
function maFaellig_(eintraege) {
  var h = heute_(), tag = +h.slice(8, 10), m = h.slice(0, 7), vm = maVormonat_(m);
  var fertig = function (x) { return eintraege[x] && eintraege[x].status === 'abgeschlossen'; };
  if (tag >= maLetzterTag_(m) - MA_VORLAUF_TAGE + 1 && !fertig(m)) {
    return { monat: m, faellig: true, stufe: tag === maLetzterTag_(m) ? 'warnung' : 'info', tageBisEnde: maLetzterTag_(m) - tag };
  }
  if (tag <= MA_NACHLAUF_TAGE && !fertig(vm)) {
    return { monat: vm, faellig: true, stufe: tag > 5 ? 'dringend' : 'warnung', ueberfaellig: true };
  }
  return { monat: m, faellig: false };
}

/** Kurzer Status für Dashboard-Karte und Glocke. */
function api_monatsabschlussStatus() {
  var e = maEintraege_(), f = maFaellig_(e);
  var verlauf = Object.keys(e).sort().reverse().filter(function (m) { return e[m].status === 'abgeschlossen'; }).slice(0, 12)
    .map(function (m) { var x = e[m]; return { monat: m, label: maLabel_(m), am: x.abgeschlossen_am, vermoegen: x.vermoegen, ueberschuss: x.ueberschuss, sparquote: x.sparquote }; });
  var vorschlag = f.monat;
  var h = heute_(), ab = h.slice(0, 8) + ('0' + (maLetzterTag_(h.slice(0, 7)) - MA_VORLAUF_TAGE + 1)).slice(-2);
  return { vorschlag: vorschlag, vorschlagLabel: maLabel_(vorschlag), faellig: f.faellig, stufe: f.stufe || null, ab: ab,
    entwurf: e[vorschlag] && e[vorschlag].status === 'entwurf', verlauf: verlauf, heute: heute_() };
}

/** Alles, was der Fragebogen für einen Monat braucht (Vorbelegung aus Vormonat und Daten). */
function api_monatsabschluss(monat) {
  monat = /^\d{4}-\d{2}$/.test(monat || '') ? monat : maMonat_();
  var e = maEintraege_(), eintrag = e[monat] || null;
  var fin = api_financeDashboard(monat);

  // Vormonat: letzter Abschluss oder Snapshot vor diesem Monat
  var vorAbschluss = Object.keys(e).sort().filter(function (m) { return m < monat && e[m].status === 'abgeschlossen'; }).pop();
  var snaps = readTable_('vermoegen_snapshots').map(function (r) {
    return { monat: String(r.monat).slice(0, 7), gesamt: num_(r.gesamt), bargeld: num_(r.bargeld), aktien: num_(r.aktien), etfs: num_(r.etfs), bank: num_(r.bank) };
  }).filter(function (r) { return r.monat < monat; }).sort(function (a, b) { return a.monat < b.monat ? -1 : 1; });
  var snap = snaps.length ? snaps[snaps.length - 1] : null;
  var vorher = null;
  if (vorAbschluss && (!snap || vorAbschluss >= snap.monat)) {
    var d = e[vorAbschluss].daten || {};
    vorher = { monat: vorAbschluss, quelle: 'abschluss', konten: d.konten || {}, investiert: d.einnahmen ? num_(d.einnahmen.investiert) : 0,
      ausblick: d.ausblick || null, gehalt: d.einnahmen ? num_(d.einnahmen.gehalt) : null };
  } else if (snap) {
    vorher = { monat: snap.monat, quelle: 'snapshot', konten: { giro: snap.bank, bargeld: snap.bargeld, aktien: snap.aktien, etfs: snap.etfs }, investiert: 0, ausblick: null, gehalt: null };
  }
  if (vorher) {
    var k = vorher.konten;
    vorher.liquide = num_(k.giro) + num_(k.tagesgeld) + num_(k.tr_cash) + num_(k.bargeld);
    vorher.gesamt = vorher.quelle === 'snapshot' ? snap.gesamt : MA_KONTEN.filter(function (x) { return x !== 'schulden'; }).reduce(function (s, x) { return s + num_(k[x]); }, 0);
  }

  var kat = fin.kategorien || [];
  var immobilien = [];
  if (hasTable_('immobilien')) {
    immobilien = readTable_('immobilien').filter(function (r) { return String(r.status) === 'bestand'; })
      .map(function (r) { return { id: String(r.id), name: String(r.name || r.kuerzel), kaltmiete: num_(r.kaltmiete), umlage: num_(r.umlagefaehig_miete) }; });
  }
  var trainings = null;
  if (hasTable_('training_log')) {
    var s = {};
    readTable_('training_log').forEach(function (l) { if (String(l.datum).slice(0, 7) === monat) s[l.datum + '|' + l.einheit_id] = 1; });
    trainings = Object.keys(s).length;
  }
  var depot = null;
  try { var dp = depotSummary_(); if (dp) depot = { einstand: dp.einstand, guthaben: dp.guthaben, letzterImport: dp.letzterImport ? String(dp.letzterImport).slice(0, 10) : null }; } catch (err) {}
  var einst = einstellungen_();

  return {
    monat: monat, label: maLabel_(monat), heute: heute_(), buchungsdatum: maBuchungsdatum_(monat),
    eintrag: eintrag,
    vorher: vorher,
    finanzen: {
      einnahmenPlan: fin.plan.einnahmen.filter(function (x) { return String(x.name).indexOf('Ø') !== 0; }),
      einnahmenSoll: fin.plan.einnahmenSumme, fixkosten: fin.plan.fixkosten, variabelSoll: fin.plan.ausgabenSumme - fin.plan.fixkosten,
      budgetStatus: fin.budgetStatus, ist: fin.ist, buchungen: fin.buchungen.length
    },
    kategorien: kat.filter(function (x) { return x.typ === 'Ausgabe'; }).map(function (x) { return String(x.name); }),
    einnahmeKategorie: (kat.filter(function (x) { return x.typ === 'Einnahme'; })[0] || { name: 'Sonstiges' }).name,
    vertraege: fin.vertraege.gruppen.reduce(function (a, g) {
      return a.concat(g.vertraege.map(function (v) { return { id: v.id, name: v.name, gruppe: g.name, monatlich: v.monatlich, intervall: v.intervall }; }));
    }, []),
    immobilien: immobilien,
    trainings: trainings,
    depot: depot,
    koerpergewicht: einst.koerpergewicht_kg === '' ? null : num_(einst.koerpergewicht_kg)
  };
}

/**
 * Speichert den Fragebogen. status 'entwurf' merkt sich nur die Antworten,
 * 'abgeschlossen' schreibt zusätzlich Snapshot, Buchungen, Vertragsbeträge und Körpergewicht.
 */
function api_monatsabschlussSave(p) {
  p = p || {};
  var monat = String(p.monat || '');
  if (!/^\d{4}-\d{2}$/.test(monat)) throw new Error('Ungültiger Monat.');
  if (monat > maMonat_()) throw new Error('Ein Monat in der Zukunft kann nicht abgeschlossen werden.');
  var status = p.status === 'abgeschlossen' ? 'abgeschlossen' : 'entwurf';
  var daten = maBereinigen_(p);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureMonatsabschluss_();
    var alt = maEintraege_()[monat];
    // Buchungen eines früheren Abschlusses dieses Monats zurücknehmen, damit nichts doppelt zählt
    var altIds = alt && alt.daten && alt.daten._buchungen ? alt.daten._buchungen : [];
    var zeile = { monat: "'" + monat, status: status, daten: '' };

    if (status === 'abgeschlossen') {
      altIds.forEach(function (id) { deleteById_('buchungen', id); });
      daten._buchungen = maBuchen_(monat, daten);
      maSnapshot_(monat, daten.konten);
      daten.vertraege.forEach(function (v) { updateById_('vertraege', v.id, { betrag_monatlich: v.betrag_monatlich }); });
      if (daten.bereiche.gewicht > 0) api_saveEinstellungen({ koerpergewicht_kg: daten.bereiche.gewicht });
      var fin = api_financeDashboard(monat);
      var einnahmen = fin.plan.einnahmenSumme + fin.ist.einnahmenExtra, ausgaben = fin.plan.fixkosten + fin.ist.variabel;
      zeile.abgeschlossen_am = "'" + heute_();
      zeile.vermoegen = maGesamt_(daten.konten);
      zeile.einnahmen = round2_(einnahmen);
      zeile.ausgaben = round2_(ausgaben);
      zeile.ueberschuss = round2_(einnahmen - ausgaben);
      zeile.sparquote = einnahmen ? round4_((einnahmen - ausgaben) / einnahmen) : 0;
    } else {
      daten._buchungen = altIds;   // Entwurf ändert nichts an bereits gebuchten Werten
      if (alt && alt.status === 'abgeschlossen') { zeile.status = 'abgeschlossen'; zeile.abgeschlossen_am = "'" + alt.abgeschlossen_am; }
    }
    zeile.daten = JSON.stringify(daten);
    if (!updateById_('monatsabschluss', monat, zeile)) appendRow_('monatsabschluss', zeile);
  } finally { lock.releaseLock(); }
  return { status: api_monatsabschlussStatus(), fragebogen: api_monatsabschluss(monat) };
}

/** Nimmt nur bekannte Felder, mit Grenzen. */
function maBereinigen_(p) {
  var txt = function (v, n) { return String(v || '').slice(0, n || 200); };
  var konten = {};
  MA_KONTEN.forEach(function (k) { var v = p.konten ? p.konten[k] : ''; konten[k] = v === '' || v === null || v === undefined ? '' : round2_(num_(v)); });
  var ein = p.einnahmen || {}, ber = p.bereiche || {}, rb = p.rueckblick || {}, ab = p.ausblick || {};
  var liste = function (arr, max) {
    return (arr || []).slice(0, max || 20).map(function (x) { return { betrag: round2_(num_(x.betrag)), kategorie: txt(x.kategorie, 60), notiz: txt(x.notiz, 120) }; })
      .filter(function (x) { return x.betrag > 0; });
  };
  var miete = {};
  Object.keys(ber.miete || {}).slice(0, 20).forEach(function (id) { miete[txt(id, 40)] = ber.miete[id] === true; });
  return {
    konten: konten,
    einnahmen: { gehalt: ein.gehalt === '' || ein.gehalt === undefined ? '' : round2_(num_(ein.gehalt)), plan: round2_(num_(ein.plan)),
      sonder: liste(ein.sonder, 10), investiert: round2_(num_(ein.investiert)) },
    nachtraege: liste(p.nachtraege, 30),
    differenzBuchen: round2_(Math.max(0, num_(p.differenzBuchen))),
    vertraege: (p.vertraege || []).slice(0, 100).filter(function (v) { return v && v.id; })
      .map(function (v) { return { id: txt(v.id, 40), name: txt(v.name, 80), betrag_monatlich: round2_(num_(v.betrag_monatlich)) }; }),
    vertraegeNotiz: txt(p.vertraegeNotiz, 300),
    bereiche: { sparplan: ber.sparplan === true, trExport: ber.trExport === true, miete: miete,
      immoKosten: round2_(num_(ber.immoKosten)), immoNotiz: txt(ber.immoNotiz, 200),
      gewicht: round2_(num_(ber.gewicht)), belege: ber.belege === true, termine: txt(ber.termine, 300) },
    rueckblick: { zufriedenheit: Math.max(0, Math.min(5, Math.round(num_(rb.zufriedenheit)))), gut: txt(rb.gut, 500), besser: txt(rb.besser, 500) },
    ausblick: { betrag: round2_(num_(ab.betrag)), notiz: txt(ab.notiz, 300) }
  };
}

function maGesamt_(k) {
  return round2_(MA_KONTEN.filter(function (x) { return x !== 'schulden'; }).reduce(function (s, x) { return s + num_(k[x]); }, 0));
}

/** Legt die Buchungen aus dem Fragebogen an und gibt ihre IDs zurück. */
function maBuchen_(monat, d) {
  var datum = maBuchungsdatum_(monat), ids = [], kat = readTable_('kategorien');
  var einnahmeKat = (kat.filter(function (x) { return x.typ === 'Einnahme'; })[0] || { name: 'Sonstiges' }).name;
  var neu = function (typ, betrag, kategorie, notiz) {
    if (!betrag) return;
    var id = Utilities.getUuid();
    appendRow_('buchungen', { id: id, datum: datum, typ: typ, betrag: round2_(betrag), kategorie: String(kategorie || 'Sonstiges').slice(0, 60),
      notiz: ('Monatsabschluss: ' + (notiz || '')).slice(0, 200), erstellt_am: new Date().toISOString() });
    ids.push(id);
  };
  var e = d.einnahmen;
  if (e.gehalt !== '' && e.plan && Math.abs(e.gehalt - e.plan) >= 0.01) neu('Einnahme', e.gehalt - e.plan, einnahmeKat, 'Abweichung Einnahmen vom Plan');
  e.sonder.forEach(function (x) { neu('Einnahme', x.betrag, einnahmeKat, x.notiz || 'Sonderzahlung'); });
  d.nachtraege.forEach(function (x) { neu('Ausgabe', x.betrag, x.kategorie, x.notiz || 'Nachgetragen'); });
  if (d.bereiche.immoKosten > 0) neu('Ausgabe', d.bereiche.immoKosten, maKat_(kat, ['Wohnen', 'Immobilien', 'Haus']), d.bereiche.immoNotiz || 'Immobilie');
  if (d.differenzBuchen > 0) neu('Ausgabe', d.differenzBuchen, maKat_(kat, ['Sonstiges']), 'Nicht zugeordnete Ausgaben laut Kontostand');
  return ids;
}

function maKat_(kat, wunsch) {
  for (var i = 0; i < wunsch.length; i++) {
    var t = kat.filter(function (x) { return x.typ === 'Ausgabe' && String(x.name).toLowerCase().indexOf(wunsch[i].toLowerCase()) >= 0; })[0];
    if (t) return t.name;
  }
  return 'Sonstiges';
}

/** Schreibt oder ersetzt den Vermögensstand des Monats, in Monatsreihenfolge. */
function maSnapshot_(monat, k) {
  if (!MA_KONTEN.some(function (x) { return k[x] !== ''; })) return;
  var sh = ensureSheet_('vermoegen_snapshots', ['monat', 'gesamt', 'bargeld', 'aktien', 'etfs', 'bank']);
  var data = sh.getDataRange().getValues(), header = data[0];
  var werte = { monat: "'" + monat, gesamt: maGesamt_(k), bargeld: num_(k.bargeld), aktien: num_(k.aktien), etfs: num_(k.etfs),
    bank: round2_(num_(k.giro) + num_(k.tagesgeld) + num_(k.tr_cash)), krypto: num_(k.krypto), sonstiges: num_(k.sonstiges), schulden: num_(k.schulden) };
  var row = header.map(function (h) { return werte[h] !== undefined ? werte[h] : ''; });
  var mc = header.indexOf('monat');
  var key = function (v) { return v instanceof Date ? fmtDate_(v).slice(0, 7) : String(v).slice(0, 7); };
  for (var i = 1; i < data.length; i++) {
    var m = key(data[i][mc]);
    if (m === monat) { sh.getRange(i + 1, 1, 1, row.length).setValues([row]); return; }
    if (m > monat) { sh.insertRowBefore(i + 1); sh.getRange(i + 1, 1, 1, row.length).setValues([row]); return; }
  }
  sh.appendRow(row);
}

/** Regel für die Glocke (wird in Hinweise.gs eingesammelt). */
function monatsabschlussHinweise_() {
  var e = maEintraege_(), f = maFaellig_(e);
  if (!f.faellig) return [];
  var entwurf = e[f.monat] && e[f.monat].status === 'entwurf';
  var text = f.ueberfaellig
    ? 'Der Abschluss für ' + maLabel_(f.monat) + ' ist noch offen. Dauert etwa 5 Minuten.'
    : (f.tageBisEnde === 0 ? 'Heute ist der letzte Tag im Monat.' : 'Noch ' + f.tageBisEnde + (f.tageBisEnde === 1 ? ' Tag' : ' Tage') + ' bis Monatsende.')
      + ' Kontostände, Einnahmen und Ausgaben kurz abgleichen.';
  return [{ id: 'monatsabschluss-' + f.monat, bereich: 'Haushalt & Cashflow', stufe: f.stufe,
    titel: (entwurf ? 'Monatsabschluss ' + maLabel_(f.monat) + ' fortsetzen' : 'Monatsabschluss ' + maLabel_(f.monat)),
    text: (entwurf ? 'Entwurf gespeichert. ' : '') + text,
    faellig: f.monat + '-' + ('0' + maLetzterTag_(f.monat)).slice(-2), link: '#monatsabschluss' }];
}
