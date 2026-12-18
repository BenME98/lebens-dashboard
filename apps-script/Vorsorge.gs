/**
 * Vorsorge & Arzttermine: Vorsorgeplan, Impfungen, Termine, Gesundheitsprofil und Befunde.
 *
 * Tabellen:
 *   vorsorge_profil     schluessel | wert  (Geburtsdatum, Geschlecht, Raucherstatus, Ärzte, Notfalldaten …)
 *   vorsorge_termine    Arzttermine; status = geplant | erledigt; ref = ID aus VORSORGE_KATALOG oder eigene ID
 *   vorsorge_impfungen  Jede einzelne Impfdosis aus dem Impfpass; impfung = ID aus IMPF_KATALOG
 *   vorsorge_plan       Anpassungen: eigene Untersuchungen oder abweichendes Intervall / ausgeblendet für Katalog-IDs
 *
 * Grundlage der Empfehlungen (Stand Dezember 2026):
 *   - Früherkennung der gesetzlichen Krankenkassen (G-BA-Richtlinien, KBV): Check-up, Hautkrebs, Darm,
 *     Prostata, Gebärmutterhals, Brust, Bauchaorta, Lungenkrebs-Screening (seit 1. April 2026)
 *   - STIKO-Impfkalender 2026 (Robert Koch-Institut)
 *   - Zahnärztliche Kontrolle nach BEMA (2× pro Jahr, Bonusheft 1× pro Kalenderjahr)
 * Die Einträge sind eine Orientierung und ersetzen nicht die Beratung durch Hausarzt oder Hausärztin.
 * Der Status wird hier im Backend berechnet, damit Oberfläche und Glocke dasselbe anzeigen.
 */

var VS_TERMIN_SPALTEN = ['id', 'datum', 'uhrzeit', 'ref', 'titel', 'fach', 'arzt', 'status', 'ergebnis', 'notiz', 'erstellt_am'];
var VS_IMPF_SPALTEN = ['id', 'impfung', 'datum', 'dosis', 'impfstoff', 'charge', 'arzt', 'notiz', 'erstellt_am'];
var VS_PLAN_SPALTEN = ['id', 'name', 'fach', 'intervall_monate', 'aus', 'notiz'];
var VS_UNTERORDNER = ['Befunde & Arztbriefe', 'Labor', 'Impfpass', 'Überweisungen & Rezepte', 'Rechnungen'];

/** Profilfelder, die gespeichert werden dürfen (alles andere wird ignoriert). */
var VS_PROFIL_FELDER = ['geburtsdatum', 'geschlecht', 'raucher', 'raucher_jahre', 'packungsjahre', 'versicherung', 'krankenkasse',
  'hausarzt', 'zahnarzt', 'hautarzt', 'augenarzt', 'weitere_aerzte', 'blutgruppe', 'allergien', 'vorerkrankungen', 'dauermedikation',
  'familie', 'risiken', 'notfallkontakt', 'organspende', 'patientenverfuegung', 'vorsorgevollmacht', 'ordner_id'];

/* ------------------------------------------------------------------ */
/* Katalog: Vorsorgeuntersuchungen                                     */
/* ------------------------------------------------------------------ */
// intervall: Monate; 0 = einmalig. ab/bis: Alter in Jahren (bis inklusive). g: 'm' | 'w' | '' (alle).
// kasse: 'GKV' = Kassenleistung, 'teilweise' = je nach Kasse/Bonus, 'selbst' = meist Selbstzahler (IGeL).
var VORSORGE_KATALOG = [
  { id: 'checkup_jung', name: 'Gesundheits-Check-up (einmalig 18–34)', fach: 'Hausarzt', kat: 'Check-up', intervall: 0, ab: 18, bis: 34, kasse: 'GKV',
    info: 'Einmal zwischen 18 und 34: Anamnese, körperliche Untersuchung, Blutdruck, Impfstatus. Blutwerte (Cholesterin, Zucker) nur bei Risiko, zum Beispiel familiärer Vorbelastung oder Übergewicht.' },
  { id: 'checkup', name: 'Gesundheits-Check-up', fach: 'Hausarzt', kat: 'Check-up', intervall: 36, ab: 35, kasse: 'GKV',
    info: 'Ab 35 alle 3 Jahre: Untersuchung, Blutdruck, Cholesterin, Blutzucker, Urin und Impfcheck. Einmalig ist ein Test auf Hepatitis B und C enthalten.' },
  { id: 'zahn', name: 'Zahnärztliche Kontrolle', fach: 'Zahnarzt', kat: 'Zähne', intervall: 6, ab: 18, kasse: 'GKV',
    info: 'Zweimal im Jahr übernimmt die Kasse die Kontrolle. Mindestens einmal pro Kalenderjahr ins Bonusheft stempeln lassen: nach 5 Jahren lückenlos gibt es 70 % statt 60 % Festzuschuss für Zahnersatz, nach 10 Jahren 75 %.' },
  { id: 'zahnstein', name: 'Zahnsteinentfernung', fach: 'Zahnarzt', kat: 'Zähne', intervall: 12, ab: 18, kasse: 'GKV',
    info: 'Einmal pro Kalenderjahr Kassenleistung, meist zusammen mit der Kontrolle.' },
  { id: 'pzr', name: 'Professionelle Zahnreinigung', fach: 'Zahnarzt', kat: 'Zähne', intervall: 12, ab: 18, kasse: 'teilweise',
    info: 'Ein- bis zweimal pro Jahr sinnvoll. Viele Kassen geben einen Zuschuss (oft 40–80 € pro Jahr), Beleg einreichen.' },
  { id: 'haut', name: 'Hautkrebs-Screening', fach: 'Hautarzt oder Hausarzt', kat: 'Krebsfrüherkennung', intervall: 24, ab: 35, kasse: 'GKV',
    info: 'Ab 35 alle 2 Jahre Ganzkörper-Untersuchung der Haut. Viele Kassen zahlen es als Zusatzleistung schon ab 18 oder 20, bei der eigenen Kasse nachfragen. Bei vielen Muttermalen oder Hautkrebs in der Familie früher beginnen.', fam: 'hautkrebs' },
  { id: 'prostata', name: 'Krebsfrüherkennung Prostata & Genitale', fach: 'Urologe oder Hausarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 45, g: 'm', kasse: 'GKV',
    info: 'Ab 45 jährlich: Abtasten von Prostata, Genitalien und Lymphknoten. Der PSA-Test ist eine Selbstzahlerleistung, Nutzen vorher besprechen.', fam: 'prostatakrebs' },
  { id: 'hoden', name: 'Hoden selbst abtasten', fach: 'Selbstuntersuchung', kat: 'Selbstuntersuchung', intervall: 1, ab: 18, bis: 45, g: 'm', kasse: 'selbst', optional: true,
    info: 'Hodenkrebs tritt vor allem zwischen 20 und 45 auf. Einmal im Monat nach dem Duschen abtasten, Veränderungen ärztlich abklären lassen.' },
  { id: 'gyn', name: 'Gynäkologische Krebsfrüherkennung', fach: 'Frauenarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 20, g: 'w', kasse: 'GKV',
    info: '20–34: jährlich Untersuchung mit Zellabstrich (Pap). Ab 35: jährliche Untersuchung, Abstrich mit HPV-Test (Ko-Test) alle 3 Jahre.' },
  { id: 'chlamydien', name: 'Chlamydien-Test', fach: 'Frauenarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 18, bis: 24, g: 'w', kasse: 'GKV',
    info: 'Bis zum 25. Geburtstag einmal jährlich als Urintest.' },
  { id: 'brust', name: 'Brust abtasten (ärztlich)', fach: 'Frauenarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 30, g: 'w', kasse: 'GKV',
    info: 'Ab 30 jährlich, mit Anleitung zur Selbstuntersuchung.', fam: 'brustkrebs' },
  { id: 'mammo', name: 'Mammographie-Screening', fach: 'Screening-Zentrum', kat: 'Krebsfrüherkennung', intervall: 24, ab: 50, bis: 75, g: 'w', kasse: 'GKV',
    info: '50–75 alle 2 Jahre, die Einladung kommt per Post. Seit Juli 2024 können sich Frauen von 70 bis 75 selbst anmelden.', fam: 'brustkrebs' },
  { id: 'darm_test', name: 'Darmkrebs: Stuhltest (iFOBT)', fach: 'Hausarzt', kat: 'Krebsfrüherkennung', intervall: 24, ab: 50, kasse: 'GKV',
    info: 'Ab 50 alle 2 Jahre ein immunologischer Stuhltest, solange keine Darmspiegelung in den letzten 10 Jahren war. Seit 2025 gilt das für Männer und Frauen gleich.', fam: 'darmkrebs' },
  { id: 'darm_kolo', name: 'Darmkrebs: Darmspiegelung', fach: 'Gastroenterologe', kat: 'Krebsfrüherkennung', intervall: 120, ab: 50, max: 2, kasse: 'GKV',
    info: 'Ab 50 zwei Darmspiegelungen im Abstand von mindestens 10 Jahren (ab 65 eine). Bei Darmkrebs bei Eltern oder Geschwistern deutlich früher, meist 10 Jahre vor deren Erkrankungsalter.', fam: 'darmkrebs' },
  { id: 'aorta', name: 'Ultraschall Bauchaorta', fach: 'Hausarzt', kat: 'Krebsfrüherkennung', intervall: 0, ab: 65, g: 'm', kasse: 'GKV',
    info: 'Männer ab 65 einmalig: Früherkennung einer Erweiterung der Bauchschlagader (Aneurysma).' },
  { id: 'lunge', name: 'Lungenkrebs-Screening (Niedrigdosis-CT)', fach: 'Radiologie', kat: 'Krebsfrüherkennung', intervall: 12, ab: 50, bis: 75, kasse: 'GKV', raucher: true,
    info: 'Seit 1. April 2026 Kassenleistung für aktuelle und ehemalige starke Raucher von 50 bis 75: mindestens 25 Jahre geraucht und mindestens 15 Packungsjahre. Alle 12 Monate.' },
  { id: 'blut_vegan', name: 'Blutbild & Nährstoffe (vegan)', fach: 'Hausarzt', kat: 'Empfohlen für dich', intervall: 12, ab: 18, kasse: 'teilweise', vegan: true,
    info: 'Bei veganer Ernährung jährlich: Vitamin B12 (Holo-TC), Vitamin D, Ferritin, Zink, Jod, Omega-3-Index, Blutbild. Kleines Blutbild zahlt die Kasse bei Anlass, Nährstoffe oft selbst.' },
  { id: 'sport', name: 'Sportmedizinische Untersuchung', fach: 'Sportmediziner', kat: 'Empfohlen für dich', intervall: 24, ab: 18, kasse: 'teilweise', optional: true,
    info: 'Vor einem Halbmarathon oder intensivem Training sinnvoll: Ruhe- und Belastungs-EKG, Lunge, Blutdruck. Viele Kassen zahlen einen Zuschuss (oft 60–120 € alle 2 Jahre).' },
  { id: 'augen', name: 'Augenarzt-Kontrolle', fach: 'Augenarzt', kat: 'Empfohlen für dich', intervall: 36, ab: 18, kasse: 'selbst', optional: true,
    info: 'Ohne Beschwerden kein Kassenprogramm. Bis 40 bei Bedarf, ab 40 alle 2–3 Jahre mit Augeninnendruck (Glaukom, Selbstzahler), bei Glaukom in der Familie früher.', fam: 'glaukom' }
];

/* ------------------------------------------------------------------ */
/* Katalog: Impfungen (STIKO 2026, Erwachsene)                         */
/* ------------------------------------------------------------------ */
// art: 'standard' | 'indikation' | 'reise'. intervall: Monate bis Auffrischung, 0 = keine regelmäßige Auffrischung.
// dosen: Dosen bis zum vollständigen Schutz.
var IMPF_KATALOG = [
  { id: 'td', name: 'Tetanus & Diphtherie', art: 'standard', intervall: 120, dosen: 1,
    info: 'Alle 10 Jahre auffrischen. Steht kein Datum im Impfpass, ärztlich prüfen lassen.' },
  { id: 'pertussis', name: 'Keuchhusten (Pertussis)', art: 'standard', intervall: 0, dosen: 1,
    info: 'Als Erwachsener einmal zusammen mit der nächsten Tetanus-Auffrischung (Kombiimpfstoff Tdap). In jeder Schwangerschaft erneut.' },
  { id: 'polio', name: 'Kinderlähmung (Polio)', art: 'standard', intervall: 0, dosen: 1,
    info: 'Wer als Kind grundimmunisiert wurde und eine Auffrischung als Jugendlicher hatte, ist geschützt. Fehlt die Auffrischung, einmal nachholen (oft als Vierfach-Impfstoff mit Tdap).' },
  { id: 'mmr', name: 'Masern, Mumps, Röteln', art: 'standard', intervall: 0, dosen: 2,
    info: 'Für alle nach 1970 Geborenen: zwei Impfungen im Impfpass gelten als vollständig. Bei nur einer oder unklarer Impfung einmal MMR nachholen.' },
  { id: 'covid', name: 'COVID-19', art: 'standard', intervall: 12, dosen: 3,
    info: 'Unter 60: Basisimmunität aus drei Kontakten (Impfung oder Infektion) reicht. Ab 60 und bei Grunderkrankungen jährlich im Herbst auffrischen.' },
  { id: 'grippe', name: 'Grippe (Influenza)', art: 'standard', intervall: 12, dosen: 1,
    info: 'Ab 60 jährlich im Oktober oder November. Jünger nur bei Grunderkrankung, Schwangerschaft, Gesundheitsberuf oder engem Tierkontakt (neu seit 2026).' },
  { id: 'pneumo', name: 'Pneumokokken', art: 'standard', intervall: 0, dosen: 1,
    info: 'Ab 60 einmal mit dem 20-valenten Konjugatimpfstoff. Früher bei bestimmten Grunderkrankungen.' },
  { id: 'zoster', name: 'Gürtelrose (Herpes zoster)', art: 'standard', intervall: 0, dosen: 2,
    info: 'Ab 60 zwei Dosen im Abstand von 2–6 Monaten. Seit 2026 schon ab 18 bei Immunschwäche oder schweren chronischen Krankheiten.' },
  { id: 'rsv', name: 'RSV', art: 'standard', intervall: 0, dosen: 1,
    info: 'Ab 75 einmal. Von 60 bis 74 bei schweren Grunderkrankungen oder im Pflegeheim.' },
  { id: 'hepb', name: 'Hepatitis B', art: 'indikation', intervall: 0, dosen: 3,
    info: 'Seit 1995 Teil der Kinderimpfungen, im Impfpass nachsehen. Für Erwachsene bei Gesundheitsberuf, chronischer Krankheit oder erhöhtem Risiko. Drei Dosen.' },
  { id: 'fsme', name: 'FSME (Zecken)', art: 'indikation', intervall: 60, dosen: 3,
    info: 'Für Aufenthalte in Risikogebieten (große Teile Bayerns und Baden-Württembergs, Teile Hessens, Thüringens, Sachsens). Drei Dosen, erste Auffrischung nach 3 Jahren, dann alle 5 Jahre (ab 50 bzw. 60 je nach Impfstoff alle 3 Jahre).' },
  { id: 'menacwy', name: 'Meningokokken ACWY', art: 'indikation', intervall: 0, dosen: 1, bis: 25,
    info: 'Seit 2026 Standard für 12- bis 14-Jährige, Nachholen bis 25. Älter nur bei Indikation oder Reisen.' },
  { id: 'hpv', name: 'HPV', art: 'indikation', intervall: 0, dosen: 2, bis: 26,
    info: 'Kassenleistung bis 17. Danach Nachholen möglich, viele Kassen zahlen bis 26. Nutzen ärztlich besprechen.' },
  { id: 'hepa', name: 'Hepatitis A', art: 'reise', intervall: 0, dosen: 2,
    info: 'Für Reisen in Länder mit schlechterer Hygiene. Zwei Dosen im Abstand von 6–12 Monaten, danach meist lebenslanger Schutz.' },
  { id: 'reise', name: 'Weitere Reiseimpfungen', art: 'reise', intervall: 0, dosen: 1,
    info: 'Typhus, Tollwut, Gelbfieber, Japanische Enzephalitis, Cholera, Dengue, Chikungunya (seit 2026 bei Ausbrüchen empfohlen). Etwa 6–8 Wochen vor der Reise beraten lassen. Welche Impfung es war, unter „Impfstoff“ eintragen.' }
];

var VS_FAMILIE = { darmkrebs: 'Darmkrebs', brustkrebs: 'Brust- oder Eierstockkrebs', prostatakrebs: 'Prostatakrebs', hautkrebs: 'Hautkrebs / Melanom',
  herz: 'Herzinfarkt oder Schlaganfall vor 60', diabetes: 'Diabetes', glaukom: 'Grüner Star (Glaukom)' };
var VS_RISIKEN = { chronisch: 'Chronische Erkrankung', immun: 'Immunschwäche', gesundheitsberuf: 'Gesundheits- oder Pflegeberuf',
  tierkontakt: 'Enger Tierkontakt (Schweine, Geflügel, Wildvögel)', fsme: 'Aufenthalte in FSME-Gebieten', reisen: 'Fernreisen', schwanger: 'Schwangerschaft oder Kinderwunsch' };

/* ------------------------------------------------------------------ */
/* Speicher                                                            */
/* ------------------------------------------------------------------ */

function ensureVorsorge_() {
  ensureSheet_('vorsorge_profil', ['schluessel', 'wert']);
  ensureSheet_('vorsorge_termine', VS_TERMIN_SPALTEN);
  ensureSheet_('vorsorge_impfungen', VS_IMPF_SPALTEN);
  ensureSheet_('vorsorge_plan', VS_PLAN_SPALTEN);
}

function vsProfil_() {
  var p = {};
  if (hasTable_('vorsorge_profil')) readTable_('vorsorge_profil').forEach(function (r) { if (r.schluessel) p[r.schluessel] = String(r.wert); });
  return p;
}

function vsText_(v, max) { return v === null || v === undefined || v === '' ? '' : "'" + String(v).slice(0, max || 300); }
function vsDatum_(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''; }

function addMonate_(datum, m) {
  var y = +datum.slice(0, 4), mo = +datum.slice(5, 7) - 1 + m, d = +datum.slice(8, 10);
  var ny = y + Math.floor(mo / 12), nm = ((mo % 12) + 12) % 12;
  var last = new Date(ny, nm + 1, 0).getDate();
  return ny + '-' + ('0' + (nm + 1)).slice(-2) + '-' + ('0' + Math.min(d, last)).slice(-2);
}

/* ------------------------------------------------------------------ */
/* Auswertung                                                          */
/* ------------------------------------------------------------------ */

function vsKontext_() {
  var p = vsProfil_(), e = einstellungen_(), heute = heute_();
  var geb = vsDatum_(p.geburtsdatum), alter = null;
  if (geb) {
    alter = +heute.slice(0, 4) - +geb.slice(0, 4);
    if (heute.slice(5) < geb.slice(5)) alter--;
  } else if (num_(e.alter) > 0) alter = num_(e.alter);
  var liste = function (s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x && x !== 'keine'; }); };
  return { p: p, heute: heute, geb: geb, alter: alter, g: p.geschlecht || '', fam: liste(p.familie), risiken: liste(p.risiken),
    vegan: String(e.ernaehrung || '').toLowerCase() === 'vegan', raucher: p.raucher || '' };
}

/** Datum, an dem jemand ein Alter erreicht (oder null ohne Geburtsdatum). */
function vsAbDatum_(k, alter) {
  if (k.geb) return (+k.geb.slice(0, 4) + alter) + k.geb.slice(4);
  if (k.alter !== null) return (+k.heute.slice(0, 4) + (alter - k.alter)) + '-01-01';
  return null;
}

function vsStatus_(letzte, intervall, k, bald) {
  if (!letzte) return { status: 'offen', faellig: k.heute };
  if (!intervall) return { status: 'erledigt', faellig: null };
  var f = addMonate_(letzte, intervall), t = tageBis_(f);
  return { status: t < 0 ? 'ueberfaellig' : t <= (bald || 60) ? 'bald' : 'ok', faellig: f };
}

function vsUntersuchungen_(k, termine, plan) {
  var erledigt = {}, geplant = {};
  termine.forEach(function (t) {
    if (!t.ref) return;
    var d = String(t.datum).slice(0, 10);
    if (t.status === 'erledigt') (erledigt[t.ref] = erledigt[t.ref] || []).push(d);
    else if (d >= k.heute && (!geplant[t.ref] || d < geplant[t.ref].datum)) geplant[t.ref] = { datum: d, id: t.id, uhrzeit: t.uhrzeit || '' };
  });
  var anp = {};
  plan.forEach(function (r) { anp[r.id] = r; });
  var items = VORSORGE_KATALOG.map(function (u) {
    var o = { id: u.id, name: u.name, fach: u.fach, kat: u.kat, intervall: u.intervall, kasse: u.kasse, info: u.info, optional: !!u.optional, eigen: false };
    var a = anp[u.id];
    if (a && String(a.intervall_monate) !== '') o.intervall = num_(a.intervall_monate);
    o.aus = !!(a && bool_(a.aus));
    o.famHinweis = u.fam && k.fam.indexOf(u.fam) >= 0 ? 'Familiäre Vorbelastung: früher oder häufiger mit deiner Ärztin oder deinem Arzt besprechen.' : '';
    var liste = (erledigt[u.id] || []).sort();
    o.letzte = liste.length ? liste[liste.length - 1] : null;
    o.anzahl = liste.length;
    o.geplant = geplant[u.id] || null;
    // Wer ist gemeint?
    var ab = u.ab;
    if (u.id === 'darm_kolo' && o.famHinweis) ab = 40;
    if (u.g && k.g && u.g !== k.g) o.relevanz = 'nein';
    else if (u.raucher && !(k.raucher === 'aktiv' || k.raucher === 'ehemals')) o.relevanz = 'nein';
    else if (u.raucher && (num_(k.p.raucher_jahre) < 25 || num_(k.p.packungsjahre) < 15)) o.relevanz = 'nein';
    else if (u.vegan && !k.vegan) o.relevanz = 'nein';
    else if (k.alter !== null && u.bis && k.alter > u.bis) o.relevanz = o.anzahl ? 'vorbei' : 'nein';
    else if (k.alter !== null && ab && k.alter < ab) { o.relevanz = 'spaeter'; o.ab = ab; o.abDatum = vsAbDatum_(k, ab); }
    else o.relevanz = u.g && !k.g ? 'pruefen' : 'ja';
    if (o.relevanz === 'ja' || o.relevanz === 'pruefen') {
      var s = vsStatus_(o.letzte, o.intervall, k);
      if (u.max && o.anzahl >= u.max) s = { status: 'erledigt', faellig: null };
      if (u.optional && !o.letzte) s = { status: 'optional', faellig: null };
      o.status = s.status; o.faellig = s.faellig;
    } else if (o.relevanz === 'spaeter') { o.status = 'spaeter'; o.faellig = o.abDatum; }
    else { o.status = 'nicht_relevant'; o.faellig = null; }
    return o;
  });
  // Stuhltest entfällt, solange eine Darmspiegelung jünger als 10 Jahre ist.
  var kolo = items.filter(function (x) { return x.id === 'darm_kolo'; })[0], test = items.filter(function (x) { return x.id === 'darm_test'; })[0];
  if (kolo && test && kolo.letzte && addMonate_(kolo.letzte, 120) >= k.heute && test.relevanz === 'ja') { test.status = 'ok'; test.faellig = addMonate_(kolo.letzte, 120); test.ersetzt = 'Nicht nötig: Darmspiegelung vom ' + kolo.letzte + '.'; }
  // Eigene Einträge
  plan.filter(function (r) { return !VORSORGE_KATALOG.some(function (u) { return u.id === r.id; }); }).forEach(function (r) {
    var liste = (erledigt[r.id] || []).sort(), letzte = liste.length ? liste[liste.length - 1] : null;
    var s = vsStatus_(letzte, num_(r.intervall_monate), k);
    items.push({ id: r.id, name: r.name, fach: r.fach, kat: 'Eigene', intervall: num_(r.intervall_monate), kasse: '', info: r.notiz || '',
      optional: false, eigen: true, aus: bool_(r.aus), letzte: letzte, anzahl: liste.length, geplant: geplant[r.id] || null,
      relevanz: 'ja', status: s.status, faellig: s.faellig, famHinweis: '' });
  });
  return items;
}

function vsImpfungen_(k, impfungen) {
  var proImpf = {};
  impfungen.forEach(function (i) { (proImpf[i.impfung] = proImpf[i.impfung] || []).push(String(i.datum).slice(0, 10)); });
  var r = function (x) { return k.risiken.indexOf(x) >= 0; };
  var a = k.alter === null ? 30 : k.alter;
  return IMPF_KATALOG.map(function (u) {
    var liste = (proImpf[u.id] || []).sort(), n = liste.length, letzte = n ? liste[n - 1] : null;
    var o = { id: u.id, name: u.name, art: u.art, intervall: u.intervall, dosen: u.dosen, info: u.info, anzahl: n, letzte: letzte, empfehlung: 'ja' };
    // Empfehlung für diese Person
    if (u.id === 'covid') o.intervall = a >= 60 || r('chronisch') || r('immun') ? 12 : 0;
    if (u.id === 'grippe' && !(a >= 60 || r('chronisch') || r('gesundheitsberuf') || r('tierkontakt') || r('schwanger') || r('immun'))) o.empfehlung = 'optional';
    if (u.id === 'pneumo' && a < 60 && !(r('chronisch') || r('immun'))) { o.empfehlung = 'spaeter'; o.ab = 60; }
    if (u.id === 'zoster' && a < 60 && !r('immun') && !(a >= 50 && r('chronisch'))) { o.empfehlung = 'spaeter'; o.ab = 60; }
    if (u.id === 'rsv' && a < 75 && !(a >= 60 && r('chronisch'))) { o.empfehlung = 'spaeter'; o.ab = a < 60 ? 60 : 75; }
    if (u.id === 'hepb' && !(r('gesundheitsberuf') || r('chronisch') || r('immun'))) o.empfehlung = 'optional';
    if (u.id === 'fsme' && !r('fsme')) o.empfehlung = 'optional';
    if ((u.id === 'menacwy' || u.id === 'hpv') && a > u.bis) o.empfehlung = 'optional';
    if (u.art === 'reise') o.empfehlung = r('reisen') ? 'reise' : 'optional';
    if (o.empfehlung === 'spaeter') o.abDatum = vsAbDatum_(k, o.ab);
    // Status
    if (o.empfehlung === 'spaeter') { o.status = n ? 'ok' : 'spaeter'; o.faellig = n ? null : o.abDatum; }
    else if (n === 0) { o.status = o.empfehlung === 'ja' ? 'offen' : 'optional'; o.faellig = o.empfehlung === 'ja' ? k.heute : null; }
    else if (n < u.dosen) {
      o.status = 'grundimmunisierung'; o.faellig = null;
      o.text = n + ' von ' + u.dosen + ' Dosen';
    } else if (o.intervall) {
      var iv = u.id === 'fsme' && n === u.dosen ? 36 : o.intervall;   // FSME: erste Auffrischung nach 3 Jahren
      var s = vsStatus_(letzte, iv, k, u.id === 'td' ? 180 : 60);
      if (u.id === 'grippe' || u.id === 'covid') {   // Saisonimpfung: fällig ab Oktober, wenn diese Saison noch nicht geimpft
        var saison = +k.heute.slice(5, 7) >= 9 ? k.heute.slice(0, 4) + '-09-01' : (+k.heute.slice(0, 4) - 1) + '-09-01';
        var naechsteSaison = +k.heute.slice(5, 7) >= 9 ? (+k.heute.slice(0, 4) + 1) + '-10-01' : k.heute.slice(0, 4) + '-10-01';
        s = letzte >= saison ? { status: 'ok', faellig: naechsteSaison } : +k.heute.slice(5, 7) >= 10 || +k.heute.slice(5, 7) <= 2 ? { status: 'offen', faellig: k.heute } : { status: 'bald', faellig: naechsteSaison };
      }
      o.status = s.status; o.faellig = s.faellig;
    } else { o.status = 'erledigt'; o.faellig = null; }
    return o;
  });
}

/** Welche Daten noch fehlen: Checkliste für den Einstieg. */
function vsCheckliste_(k, impfungen, termine) {
  var p = k.p, hatErledigt = termine.some(function (t) { return t.status === 'erledigt'; });
  return [
    { id: 'geburtsdatum', t: 'Geburtsdatum', d: 'Bestimmt, ab wann welche Untersuchung gilt.', ok: !!k.geb },
    { id: 'geschlecht', t: 'Geschlecht', d: 'Einige Früherkennungen gelten nur für Männer oder Frauen.', ok: !!p.geschlecht },
    { id: 'raucher', t: 'Raucherstatus', d: 'Für das Lungenkrebs-Screening ab 50.', ok: !!p.raucher },
    { id: 'aerzte', t: 'Hausarzt und Zahnarzt', d: 'Name, Telefon, Praxis. Hautarzt und Augenarzt, wenn vorhanden.', ok: !!(p.hausarzt && p.zahnarzt) },
    { id: 'impfpass', t: 'Impfpass übertragen', d: 'Jede Impfung mit Datum. Mindestens Tetanus, MMR, Polio, COVID.', ok: impfungen.length >= 3 },
    { id: 'letzte', t: 'Letzte Untersuchungen', d: 'Aus Bonusheft, Arztbriefen oder Gedächtnis: wann warst du zuletzt beim Zahnarzt, Check-up, Hautarzt?', ok: hatErledigt },
    { id: 'familie', t: 'Familiäre Vorbelastung', d: 'Krebs, Herz-Kreislauf oder Diabetes bei Eltern oder Geschwistern verschiebt Empfehlungen nach vorn.', ok: !!p.familie },
    { id: 'notfall', t: 'Notfalldaten', d: 'Blutgruppe, Allergien, Dauermedikation, Notfallkontakt.', ok: !!(p.notfallkontakt && (p.allergien || p.blutgruppe)) },
    { id: 'vorsorgedokumente', t: 'Organspende, Patientenverfügung, Vorsorgevollmacht', d: 'Ob es sie gibt und wo sie liegen. Organspende kannst du im Online-Register eintragen.', ok: !!(p.organspende && p.patientenverfuegung && p.vorsorgevollmacht) }
  ];
}

/* ------------------------------------------------------------------ */
/* Öffentliche API                                                     */
/* ------------------------------------------------------------------ */

function api_vorsorge() {
  ensureVorsorge_();
  var k = vsKontext_();
  var termine = readTable_('vorsorge_termine').map(function (t) { t.datum = String(t.datum).slice(0, 10); return t; })
    .sort(function (a, b) { return a.datum < b.datum ? 1 : -1; });
  var impfungen = readTable_('vorsorge_impfungen').map(function (i) { i.datum = String(i.datum).slice(0, 10); return i; })
    .sort(function (a, b) { return a.datum < b.datum ? 1 : -1; });
  var plan = readTable_('vorsorge_plan');
  var profil = {};
  VS_PROFIL_FELDER.forEach(function (f) { profil[f] = k.p[f] || ''; });
  return {
    heute: k.heute, alter: k.alter, profil: profil,
    untersuchungen: vsUntersuchungen_(k, termine, plan),
    impfungen: vsImpfungen_(k, impfungen),
    impfDosen: impfungen, termine: termine,
    checkliste: vsCheckliste_(k, impfungen, termine),
    familie: VS_FAMILIE, risiken: VS_RISIKEN, unterordner: VS_UNTERORDNER,
    katalog: { impfungen: IMPF_KATALOG.map(function (i) { return { id: i.id, name: i.name }; }) },
    stand: 'Dezember 2026 · G-BA/KBV-Früherkennung, STIKO-Impfkalender 2026'
  };
}

function api_vorsorgeProfilSave(werte) {
  ensureVorsorge_();
  var sh = db_().getSheetByName('vorsorge_profil');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var data = sh.getDataRange().getValues();
    Object.keys(werte || {}).forEach(function (key) {
      if (VS_PROFIL_FELDER.indexOf(key) < 0 || key === 'ordner_id') return;
      var v = key === 'geburtsdatum' ? vsDatum_(werte[key]) : String(werte[key] === null || werte[key] === undefined ? '' : werte[key]).slice(0, 500);
      for (var i = 1; i < data.length; i++) if (data[i][0] === key) { sh.getRange(i + 1, 2).setValue(vsText_(v, 500)); return; }
      sh.appendRow([key, vsText_(v, 500)]); data.push([key, v]);
    });
  } finally { lock.releaseLock(); }
  return api_vorsorge();
}

/** Termin anlegen/ändern: {id?, datum, uhrzeit, ref, titel, fach, arzt, status, ergebnis, notiz} */
function api_vorsorgeTerminSave(t) {
  ensureVorsorge_();
  var datum = vsDatum_(t && t.datum);
  if (!datum) throw new Error('Bitte ein gültiges Datum angeben.');
  var ref = String(t.ref || '').slice(0, 40);
  var kat = VORSORGE_KATALOG.filter(function (u) { return u.id === ref; })[0];
  var titel = String(t.titel || (kat ? kat.name : '')).trim().slice(0, 120);
  if (!titel) throw new Error('Bitte einen Anlass angeben.');
  var row = { datum: vsText_(datum), uhrzeit: /^\d{1,2}:\d{2}$/.test(t.uhrzeit || '') ? vsText_(t.uhrzeit) : '', ref: vsText_(ref, 40), titel: vsText_(titel, 120),
    fach: vsText_(t.fach || (kat ? kat.fach : ''), 80), arzt: vsText_(t.arzt, 120), status: t.status === 'erledigt' ? 'erledigt' : 'geplant',
    ergebnis: vsText_(t.ergebnis, 500), notiz: vsText_(t.notiz, 500) };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    if (!t.id || !updateById_('vorsorge_termine', t.id, row)) {
      row.id = "'t" + Utilities.getUuid().slice(0, 8); row.erstellt_am = "'" + new Date().toISOString();
      appendRow_('vorsorge_termine', row);
    }
  } finally { lock.releaseLock(); }
  return api_vorsorge();
}

function api_vorsorgeTerminDelete(id) {
  ensureVorsorge_();
  deleteById_('vorsorge_termine', id);
  return api_vorsorge();
}

/** Impfdosis anlegen/ändern: {id?, impfung, datum, dosis, impfstoff, charge, arzt, notiz} */
function api_vorsorgeImpfungSave(i) {
  ensureVorsorge_();
  var datum = vsDatum_(i && i.datum);
  if (!datum) throw new Error('Bitte ein gültiges Datum angeben.');
  if (!IMPF_KATALOG.some(function (x) { return x.id === i.impfung; })) throw new Error('Unbekannte Impfung.');
  var row = { impfung: vsText_(i.impfung, 20), datum: vsText_(datum), dosis: vsText_(i.dosis, 40), impfstoff: vsText_(i.impfstoff, 120),
    charge: vsText_(i.charge, 40), arzt: vsText_(i.arzt, 120), notiz: vsText_(i.notiz, 300) };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    if (!i.id || !updateById_('vorsorge_impfungen', i.id, row)) {
      row.id = "'m" + Utilities.getUuid().slice(0, 8); row.erstellt_am = "'" + new Date().toISOString();
      appendRow_('vorsorge_impfungen', row);
    }
  } finally { lock.releaseLock(); }
  return api_vorsorge();
}

function api_vorsorgeImpfungDelete(id) {
  ensureVorsorge_();
  deleteById_('vorsorge_impfungen', id);
  return api_vorsorge();
}

/** Plan anpassen: Katalog-ID mit {intervall_monate, aus} oder eigene Untersuchung {name, fach, intervall_monate, notiz}. */
function api_vorsorgePlanSave(r) {
  ensureVorsorge_();
  var istKatalog = VORSORGE_KATALOG.some(function (u) { return u.id === r.id; });
  var name = String(r.name || '').trim().slice(0, 80);
  if (!istKatalog && !name) throw new Error('Bitte einen Namen angeben.');
  var iv = r.intervall_monate === '' || r.intervall_monate === null || r.intervall_monate === undefined ? '' : Math.max(0, Math.min(240, Math.round(num_(r.intervall_monate))));
  var row = { name: vsText_(name, 80), fach: vsText_(r.fach, 80), intervall_monate: iv, aus: !!r.aus, notiz: vsText_(r.notiz, 300) };
  var id = r.id || ('e' + Utilities.getUuid().slice(0, 8));
  if (!updateById_('vorsorge_plan', id, row)) { row.id = "'" + id; appendRow_('vorsorge_plan', row); }
  return api_vorsorge();
}

function api_vorsorgePlanDelete(id) {
  ensureVorsorge_();
  deleteById_('vorsorge_plan', id);
  return api_vorsorge();
}

/* ---------- Befunde in Drive: Dashboard/dokumente/gesundheit ---------- */

function vsOrdner_() {
  ensureVorsorge_();
  var p = vsProfil_();
  if (p.ordner_id) { try { return DriveApp.getFolderById(p.ordner_id); } catch (e) { /* neu anlegen */ } }
  var f = subfolder_(DriveApp.getFolderById(CONFIG.folders.dokumente), 'gesundheit');
  VS_UNTERORDNER.forEach(function (u) { subfolder_(f, u); });
  var sh = db_().getSheetByName('vorsorge_profil'), data = sh.getDataRange().getValues(), gesetzt = false;
  for (var i = 1; i < data.length; i++) if (data[i][0] === 'ordner_id') { sh.getRange(i + 1, 2).setValue("'" + f.getId()); gesetzt = true; }
  if (!gesetzt) sh.appendRow(['ordner_id', "'" + f.getId()]);
  return f;
}

function api_vorsorgeDokumente() {
  var f = vsOrdner_(), out = [], ordner = [];
  var dateien = function (o, pfad) {
    var it = o.getFiles();
    while (it.hasNext()) {
      var d = it.next();
      out.push({ name: d.getName(), url: d.getUrl(), ordner: pfad, groesse: d.getSize(), datum: Utilities.formatDate(d.getLastUpdated(), CONFIG.zeitzone, 'yyyy-MM-dd') });
    }
  };
  dateien(f, '');
  var sub = f.getFolders();
  while (sub.hasNext()) { var s = sub.next(); ordner.push({ name: s.getName(), url: s.getUrl() }); dateien(s, s.getName()); }
  ordner.sort(function (a, b) { return VS_UNTERORDNER.indexOf(a.name) - VS_UNTERORDNER.indexOf(b.name); });
  return { url: f.getUrl(), ordner: ordner, dateien: out.sort(function (a, b) { return a.datum < b.datum ? 1 : -1; }) };
}

/** Upload aus der App: Datei als Base64, max. ca. 20 MB. */
function api_vorsorgeUpload(unterordner, name, mime, base64) {
  if (!base64 || base64.length > 28e6) throw new Error('Datei fehlt oder ist größer als 20 MB.');
  var f = vsOrdner_();
  var ziel = VS_UNTERORDNER.indexOf(unterordner) >= 0 ? subfolder_(f, unterordner) : f;
  var sauber = String(name || 'Dokument').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120);
  ziel.createFile(Utilities.newBlob(Utilities.base64Decode(base64), mime || 'application/octet-stream', sauber));
  return api_vorsorgeDokumente();
}

/* ---------- Hinweise (Glocke) ---------- */

function vorsorgeHinweise_() {
  if (!hasTable_('vorsorge_termine')) return [{ id: 'vorsorge-start', bereich: 'Vorsorge', stufe: 'info', titel: 'Vorsorge einrichten',
    text: 'Geburtsdatum, Impfpass und letzte Arztbesuche eintragen, dann erinnert dich das Dashboard an alle Termine.', link: '#vorsorge' }];
  var d = api_vorsorge(), out = [];
  var offen = [];
  d.untersuchungen.concat(d.impfungen.map(function (i) { i.impf = true; return i; })).forEach(function (x) {
    if (x.aus || x.optional) return;
    var name = (x.impf ? 'Impfung ' : '') + x.name;
    if (x.geplant) return;   // Termin steht schon
    if (x.status === 'ueberfaellig') out.push({ id: 'vs-' + x.id, bereich: 'Vorsorge', stufe: 'warnung', titel: name + ' ist fällig',
      text: 'Zuletzt am ' + fmtDe_(x.letzte) + '. Jetzt einen Termin vereinbaren.', faellig: x.faellig, link: '#vorsorge' });
    else if (x.status === 'bald' && tageBis_(x.faellig) <= 30) out.push({ id: 'vs-' + x.id, bereich: 'Vorsorge', stufe: 'info', titel: name + ' bald fällig',
      text: 'Fällig am ' + fmtDe_(x.faellig) + '. Termin rechtzeitig ausmachen.', faellig: x.faellig, link: '#vorsorge' });
    else if (x.status === 'offen') offen.push(name);
  });
  if (offen.length) out.push({ id: 'vs-offen', bereich: 'Vorsorge', stufe: 'info', titel: offen.length + ' Vorsorge-Punkte ohne Datum',
    text: offen.slice(0, 4).join(', ') + (offen.length > 4 ? ' und ' + (offen.length - 4) + ' weitere' : '') + '. Letztes Datum eintragen oder Termin planen.', link: '#vorsorge' });
  d.termine.forEach(function (t) {
    if (t.status !== 'geplant') return;
    var tage = tageBis_(t.datum);
    if (tage >= 0 && tage <= 7) out.push({ id: 'vs-termin-' + t.id, bereich: 'Vorsorge', stufe: tage <= 1 ? 'warnung' : 'info',
      titel: (tage === 0 ? 'Heute' : tage === 1 ? 'Morgen' : 'In ' + tage + ' Tagen') + ': ' + t.titel + (t.uhrzeit ? ' um ' + t.uhrzeit : ''),
      text: [t.arzt, t.fach].filter(String).join(' · ') || 'Arzttermin', faellig: t.datum, link: '#vorsorge' });
    else if (tage < 0 && tage >= -60) out.push({ id: 'vs-nach-' + t.id, bereich: 'Vorsorge', stufe: 'info', titel: 'Wie war der Termin: ' + t.titel + '?',
      text: 'Termin vom ' + fmtDe_(t.datum) + ' als erledigt markieren, damit der nächste Termin richtig berechnet wird.', link: '#vorsorge' });
  });
  return out;
}

function fmtDe_(d) { return d ? String(d).slice(0, 10).split('-').reverse().join('.') : ''; }
