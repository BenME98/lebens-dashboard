// Lebens-Dashboard: die wichtigsten Kennzahlen aus dem großen Dashboard.
// Quelle: das Google-Dokument "Lebens-Dashboard Widget" in Bens Dashboard-Ordner, das Apps Script stündlich füllt (Widget.gs).
const DOC = "Lebens-Dashboard Widget";
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o });
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const P = (light, dark) => ({ light, dark }), LEFT = { maxWidth: "infinity", frameAlign: "leading" };
const INK = P("#15171A", "#F2F3F5"), ACCENT = P("#2D5BD8", "#8AA8FF"), ALERT = P("#B4342A", "#FF8A80");
const { t, second, hero, round, root } = system({ ground: P("#F4F5F7", "#111316"), well: P("#E8EAEE", "#1C1F24"), ink: INK, gray: P("#15171AB3", "#F2F3F5B3"), accent: ACCENT });
const MINE = { privacy: true, monospacedDigit: true };
const TAGE = ["", "Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"], MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const eur = v => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(Math.round(v));
const signed = v => (v > 0 ? "+" : "") + eur(v);
const k = v => (v >= 1000 ? new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }).format(v / 1000) + "k" : String(v));
// Das Dokument kommt als Markdown zurück: \[ \] \_ usw. werden entschärft.
const unmark = s => String(s).replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, "$1").trim();

function pick(raw) {
  const o = typeof raw === "object" && raw ? raw : null;
  if (!o || o.v !== 1) throw new Error("Widget-Dokument hat ein unbekanntes Format");
  return { vermoegen: o.vermoegen ?? null, cashflow: o.cashflow ?? null, depot: o.depot ?? null, training: o.training ?? null,
    hinweise: o.hinweise ? { anzahl: +o.hinweise.anzahl || 0, dringend: +o.hinweise.dringend || 0 } : null,
    monat: String(o.monat ?? ""), stand: Date.parse(o.stand) || null };
}

widget = {
  layout: 2,
  initialState: { d: null, id: null, ok: 0 },
  refreshMinutes: 60,
  async load(ctx) {
    const s = ctx.state;
    const find = async () => {
      const r = await connector.call("search_files", { query: "title = '" + DOC + "' and mimeType = 'application/vnd.google-apps.document' and trashed = false", orderBy: "modifiedTime desc", pageSize: 1, excludeContentSnippets: true });
      const f = r.data && Array.isArray(r.data.files) ? r.data.files[0] : null;
      if (!f && !(r.data && typeof r.data === "object")) throw new Error("Drive-Suche: unerwartete Antwort");
      return f && f.id ? f.id : null;
    };
    const read = async id => {
      const r = await connector.call("read_file_content", { fileId: id });
      const text = r.data && typeof r.data.fileContent === "string" ? r.data.fileContent : null;
      if (text === null) throw new Error("Drive-Datei: unerwartete Antwort");
      return text ? pick(JSON.parse(unmark(text))) : null;
    };
    if (!s.id) s.id = await find();
    if (!s.id) { s.d = null; s.ok = ctx.now; return; }
    let d;
    try { d = await read(s.id); } catch (e) { s.id = await find(); if (!s.id) throw e; d = await read(s.id); }
    s.d = d; s.ok = ctx.now;
  },
  actions: { async refresh(ctx) { await widget.load(ctx); } },

  render(ctx) {
    const f = ctx.family, W = ctx.width, H = ctx.height, d = ctx.state.d, col = { ...root, align: "leading", spacing: 0 }, gap = Spacer({ minLength: 0 });
    const refresh = round("arrow-clockwise", "Aktualisieren", "refresh", {}, { frameAlign: "topTrailing" });
    if (!d || !d.vermoegen) return VStack(col,
      HStack({ maxWidth: "infinity" }, t("Lebens-Dashboard", f === "small" ? 15 : 17, "semibold", LEFT), f === "small" ? null : refresh),
      gap, Icon("chart-line", { font: 34, style: "duotone", color: INK, fill: ACCENT, label: "Kennzahlen" }), gap,
      second("Noch leer", 15),
      f === "small" ? refresh : null);

    const vm = d.vermoegen, cf = d.cashflow, tr = d.training, hw = d.hinweise, dp = d.depot;
    const share = Math.max(0, Math.min(1, vm.gesamt / (vm.ziel || 100000)));
    const pct = Math.floor(share * 100) + " %";
    const old = d.stand && ctx.now - d.stand > 3 * 3600000 ? d.stand : null;
    const monat = MONATE[+d.monat.slice(5, 7) - 1] || "Monat";
    const trTxt = !tr || !tr.naechste ? "Kein Training geplant" : (tr.heute ? "Heute" : TAGE[tr.wochentag] || "") + ": " + tr.naechste;
    const bar = (w, h) => ZStack({ align: "leading", width: w, height: h, label: "Vermögen zum Ziel" },
      Capsule({ fill: { color: INK, opacity: 0.15 } }), Capsule({ fill: ACCENT, width: Math.max(h, w * share), privacy: true, accentable: true }));
    const dots = (size) => !tr || !tr.ziel ? null : HStack({ spacing: 5, label: "Trainings diese Woche" },
      Array.from({ length: Math.min(7, tr.ziel) }, (_, i) => Circle({ fill: i < tr.woche ? ACCENT : { color: INK, opacity: 0.2 }, width: size, height: size })));
    const meta = (s2, o = {}) => old ? HStack({ spacing: 4, ...o }, second(s2 + " · Stand", 13, { fixedSize: true }), Text({ date: old, style: "relative" }, { font: 13, color: P("#15171AB3", "#F2F3F5B3"), lineLimit: 1 })) : second(s2, 13, o);

    if (f === "small") {
      const alert = hw && hw.dringend > 0;
      return VStack(col,
        second("Vermögen", 15),
        t(eur(vm.gesamt), 28, "bold", { minScale: 0.7, accentable: true, contentTransition: "numericText", ...MINE }),
        gap,
        HStack({ spacing: 8, maxWidth: "infinity" }, bar(122 - 44, 8), second(pct, 13, { width: 36, frameAlign: "trailing", privacy: true })),
        gap,
        alert ? HStack({ spacing: 4 }, Icon("warning-circle", { font: 17, style: "fill", color: ALERT }), t(hw.dringend + " dringend", 13, "semibold", { color: ALERT }))
          : HStack({ spacing: 8 }, dots(7), tr ? second(tr.woche + "/" + tr.ziel + (tr.naechste ? " · " + (tr.heute ? "Heute" : TAGE[tr.wochentag] || "") : ""), 13) : null),
        t(tr && tr.naechste ? tr.naechste : "Kein Training geplant", 13, "semibold", { minScale: 0.8, padding: { top: 4 } }));
    }

    // Kopf: Vermögen mit Balken zum Ziel
    const head = (font, w, r = true) => VStack({ align: "leading", spacing: 0, maxWidth: "infinity" },
      HStack({ align: "top", maxWidth: "infinity" }, hero("Vermögen · Ziel " + k(vm.ziel) + " €", eur(vm.gesamt), font, MINE), Spacer(), r ? refresh : null),
      HStack({ spacing: 8, padding: { top: 8 }, maxWidth: "infinity" }, bar(w - 8 - 44, 8), second(pct, 13, { width: 44, frameAlign: "trailing", privacy: true })));

    if (f === "medium") {
      const cell = (label, value, o = {}) => VStack({ align: "leading", spacing: 2, ...LEFT }, second(label, 13), t(value, 15, "semibold", { minScale: 0.8, ...o }));
      return VStack(col, head(28, W - 40), gap, HStack({ spacing: 12, maxWidth: "infinity" },
        cf ? cell("Überschuss", signed(cf.ueberschussIst), { ...MINE, color: cf.ueberschussIst < 0 ? ALERT : INK }) : cell("Überschuss", "–"),
        cell("Training", tr ? tr.woche + " von " + tr.ziel : "–"),
        hw ? cell("Hinweise", hw.dringend ? hw.dringend + " dringend" : hw.anzahl + " offen", { color: hw.dringend ? ALERT : INK }) : cell("Hinweise", "–")));
    }

    // Large, Extra large, iPad: Kopf, Verlauf, Kennzahlen-Zeilen
    const xl = f === "extraLarge", wide = f === "extraWide";
    const rows = [
      cf ? ["Überschuss " + monat, signed(cf.ueberschussIst), { ...MINE, color: cf.ueberschussIst < 0 ? ALERT : INK }] : null,
      cf ? ["Budget ausgegeben", eur(cf.ausgegeben) + " von " + eur(cf.budget), MINE] : null,
      ["Training diese Woche", tr ? tr.woche + " von " + tr.ziel : "–", {}, dots(8)],
      hw ? ["Hinweise", hw.dringend ? hw.anzahl + " · " + hw.dringend + " dringend" : hw.anzahl + " offen", { color: hw.dringend ? ALERT : INK }] : null,
      (xl || wide) && cf ? ["Überschuss geplant", signed(cf.ueberschussPlan), MINE] : null,
      (xl || wide) && cf ? ["Sparquote geplant", Math.round(cf.sparquote * 100) + " %", MINE] : null,
      (xl || wide) && dp ? ["Dividenden " + d.monat.slice(0, 4), eur(dp.dividendenJahr), MINE] : null,
      (xl || wide) && tr ? ["Serie", tr.serie + (tr.serie === 1 ? " Woche" : " Wochen"), {}] : null,
    ].filter(Boolean);
    const ledger = (room) => { const h = Math.min(44, Math.floor(room / rows.length));
      return VStack({ spacing: 0, maxWidth: "infinity" }, rows.map(([label, value, o, extra]) => HStack({ spacing: 8, height: h, maxWidth: "infinity" },
        second(label, 15, LEFT), extra ?? null, t(value, 15, "semibold", { fixedSize: true, ...o })))); };
    const chart = (h, w) => VStack({ align: "leading", spacing: 4, width: w },
      vm.reihe && vm.reihe.length > 1 ? Chart({ type: "line", data: vm.reihe, color: ACCENT, lineWidth: 2.5, fill: { from: 0.18, to: 0 }, smooth: true, mark: { at: -1, dot: 7 }, xAxis: false, yAxis: false, height: h, width: w, privacy: true })
        : ZStack({ width: w, height: h }, second("Verlauf ab dem zweiten Monat", 13)),
      HStack({ width: w }, second("Letzte " + (vm.reihe ? vm.reihe.length : 0) + " Monate", 13), Spacer(), meta(vm.zielMonat ? "Ziel ca. " + vm.zielMonat.slice(5, 7) + "/" + vm.zielMonat.slice(0, 4) : "Stand " + vm.monat)));

    if (wide) {
      const cw = (W - 40 - 32) / 2;
      return HStack({ ...root, align: "top", spacing: 32 },
        VStack({ align: "leading", spacing: 16, width: cw, maxHeight: "infinity" }, head(34, cw, false), chart(H - 40 - 88 - 16 - 22, cw)),
        VStack({ align: "leading", spacing: 0, width: cw, maxHeight: "infinity" }, HStack({ height: 32, width: cw }, t("Kennzahlen", 17, "semibold", LEFT), refresh), ledger(H - 40 - 32)));
    }
    const headH = 88, chartH = xl ? 150 : 56, room = H - 40 - headH - 16 - chartH - 22 - 16;
    return VStack({ ...col, spacing: 16 }, head(34, W - 40), chart(chartH, W - 40), ledger(room));
  },
  extraWide: ctx => widget.render(ctx),

  lockScreen: {
    circular: ctx => { const v = ctx.state.d?.vermoegen; return v ? Gauge({ value: Math.min(v.gesamt, v.ziel), min: 0, max: v.ziel || 100000, valueLabel: k(v.gesamt), label: "Vermögen", style: "circularCapacity", privacy: true }) : Icon("chart-line", { font: 22, label: "Kennzahlen" }); },
    rectangular: ctx => { const d = ctx.state.d, v = d?.vermoegen;
      return VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
        Text("Vermögen", { font: 15, weight: "semibold", lineLimit: 1 }),
        Text(v ? eur(v.gesamt) : "Noch keine Daten", { font: 15, lineLimit: 1, minScale: 0.6, privacy: true }),
        v ? Progress({ value: Math.min(v.gesamt, v.ziel), total: v.ziel || 100000, privacy: true }) : Text(d?.training?.naechste ?? "", { font: 15, lineLimit: 1, color: "secondary" })); },
    inline: ctx => { const v = ctx.state.d?.vermoegen; return Text(v ? "Vermögen " + k(v.gesamt) + " €" : "Lebens-Dashboard", { privacy: true }); },
  },
};
