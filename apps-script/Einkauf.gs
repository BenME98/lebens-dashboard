/**
 * Einkauf & Essen: Basis-Bestellung für den REWE Lieferservice.
 *
 * REWE bietet keine offizielle Schnittstelle für Bestellungen. Das Dashboard bestellt deshalb
 * nicht selbst, sondern hält deine Standard-Liste, erinnert im gewählten Rhythmus und öffnet
 * je Artikel die passende Suche im REWE-Shop. Bestellt und bezahlt wird in deinem REWE-Konto.
 *
 * Tabellen:
 *   einkauf_basis  id, artikel, menge, kategorie, notiz, aktiv, reihenfolge
 *   meta           einkauf_letzte_bestellung, einkauf_bestellungen (Anzahl)
 */

var EINKAUF_START = [
  ['Tofu natur', '4 Pck.', 'Protein'], ['Sojadrink ungesüßt', '6 l', 'Protein'], ['Rote Linsen', '2 × 500 g', 'Protein'],
  ['Kichererbsen (Dose)', '4 Dosen', 'Protein'], ['Haferflocken', '2 × 500 g', 'Basis'], ['Vollkornreis', '1 kg', 'Basis'],
  ['Vollkornnudeln', '2 × 500 g', 'Basis'], ['Bananen', '1 Bund', 'Obst & Gemüse'], ['TK-Brokkoli', '2 × 750 g', 'Obst & Gemüse'],
  ['Erdnussmus', '1 Glas', 'Basis']
];

function ensureEinkauf_() {
  var sh = ensureSheet_('einkauf_basis', ['id', 'artikel', 'menge', 'kategorie', 'notiz', 'aktiv', 'reihenfolge']);
  if (sh.getLastRow() <= 1) {
    sh.getRange(2, 1, EINKAUF_START.length, 7).setValues(EINKAUF_START.map(function (a, i) {
      return ['k' + Utilities.getUuid().slice(0, 8), a[0], "'" + a[1], a[2], '', true, i + 1];
    }));
  }
}

function einkaufMeta_() {
  var m = {};
  if (hasTable_('meta')) readTable_('meta').forEach(function (r) { m[r.schluessel] = r.wert; });
  return m;
}

function einkaufStatus_(e) {
  var m = einkaufMeta_(), rhythmus = num_(e.einkauf_rhythmus_tage) || 7;
  var letzte = m.einkauf_letzte_bestellung ? String(m.einkauf_letzte_bestellung).slice(0, 10) : null;
  var naechste = letzte ? addTage_(letzte, rhythmus) : null;
  return { letzte: letzte, naechste: naechste, tage: naechste ? tageBis_(naechste) : null, rhythmus: rhythmus,
    anzahl: num_(m.einkauf_bestellungen) };
}

function api_einkauf() {
  ensureEinkauf_();
  var e = einstellungen_();
  var liste = readTable_('einkauf_basis').filter(function (r) { return r.aktiv === true || r.aktiv === 'TRUE'; })
    .sort(function (a, b) { return num_(a.reihenfolge) - num_(b.reihenfolge); })
    .map(function (r) { return { id: r.id, artikel: String(r.artikel), menge: String(r.menge || ''), kategorie: String(r.kategorie || ''), notiz: String(r.notiz || '') }; });
  return { liste: liste, status: einkaufStatus_(e), shop: 'https://www.rewe.de/shop/' };
}

/** Artikel anlegen/ändern: {id?, artikel, menge, kategorie, notiz} */
function api_einkaufSave(a) {
  ensureEinkauf_();
  var artikel = String(a.artikel || '').trim().slice(0, 80);
  if (!artikel) throw new Error('Artikel fehlt.');
  var patch = { artikel: artikel, menge: "'" + String(a.menge || '').slice(0, 30), kategorie: String(a.kategorie || 'Sonstiges').slice(0, 40),
    notiz: String(a.notiz || '').slice(0, 120), aktiv: true };
  if (!a.id || !updateById_('einkauf_basis', a.id, patch)) {
    patch.id = 'k' + Utilities.getUuid().slice(0, 8);
    patch.reihenfolge = readTable_('einkauf_basis').length + 1;
    appendRow_('einkauf_basis', patch);
  }
  return api_einkauf();
}

function api_einkaufDelete(id) {
  ensureEinkauf_();
  deleteById_('einkauf_basis', id);
  return api_einkauf();
}

/** Bestellung bei REWE erledigt: setzt den Rhythmus neu. */
function api_einkaufBestellt() {
  var m = einkaufMeta_();
  setMeta_('einkauf_letzte_bestellung', "'" + heute_());
  setMeta_('einkauf_bestellungen', num_(m.einkauf_bestellungen) + 1);
  return api_einkauf();
}

function einkaufHinweise_(e) {
  if (!hasTable_('einkauf_basis')) return [];
  var s = einkaufStatus_(e);
  if (s.tage === null || s.tage > 1) return [];
  return [{ id: 'einkauf-' + s.naechste, bereich: 'Einkauf & Essen', stufe: s.tage < 0 ? 'warnung' : 'info',
    titel: s.tage < 0 ? 'REWE-Bestellung überfällig' : (s.tage === 0 ? 'REWE-Bestellung heute fällig' : 'REWE-Bestellung morgen fällig'),
    text: 'Basis-Liste öffnen und im REWE-Shop bestellen.', faellig: s.naechste, link: '#einkauf' }];
}
