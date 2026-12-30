/* BookView app — licenses. Classic script, load order in index.html; globals shared. */
/* LICENSE TRACKER CORE START — FIX-009 (Deploy 2, Dec 10, 2026).
   Pure tracker logic: normalization (legacy boolean appointments ->
   structured entries, losslessly), due-next ordering, the 90/60/30/7
   ladder, Can Sell derivation, and register-layout import parsing.
   No license numbers / NPN are ever stored; import discards them.
   Extracted verbatim by tests/license-tracker.test.mjs. */
const LIC_LINES = ["Life", "Accident & Health", "Variable Life & Variable Annuity",
  "Property", "Casualty", "Personal Lines", "Long-Term Care", "Medicare",
  "Dental", "Disability", "Annuity", "Securities"];
const LIC_LINE_ALIASES = {
  "life": "Life", "l": "Life",
  "health": "Accident & Health", "accident & health": "Accident & Health",
  "accident and health": "Accident & Health", "a&h": "Accident & Health", "h": "Accident & Health",
  "varann": "Variable Life & Variable Annuity", "varcon": "Variable Life & Variable Annuity",
  "variable": "Variable Life & Variable Annuity",
  "variable annuity": "Variable Life & Variable Annuity",
  "variable life": "Variable Life & Variable Annuity",
  "variable life & variable annuity": "Variable Life & Variable Annuity", "v": "Variable Life & Variable Annuity",
  "property": "Property", "p": "Property", "casualty": "Casualty", "c": "Casualty",
  "personal lines": "Personal Lines", "pl": "Personal Lines",
  "ltc": "Long-Term Care", "long-term care": "Long-Term Care", "long term care": "Long-Term Care",
  "medicare": "Medicare", "dental": "Dental", "disability": "Disability",
  "annuity": "Annuity", "securities": "Securities"
};
function licNormLine(x){
  const k = String(x || "").trim().toLowerCase().replace(/\s+/g, " ");
  return LIC_LINE_ALIASES[k] || (LIC_LINES.find(L => L.toLowerCase() === k) || "");
}
function licNormLines(xs){
  const out = [];
  (Array.isArray(xs) ? xs : String(xs || "").split(/[,;\/|]/)).forEach(x => {
    const n = licNormLine(x); if (n && !out.includes(n)) out.push(n);
  });
  return out;
}
/* Lines picker (AJ, Dec 23, 2026): clean dropdown bubble with a
   selected summary; menu stays open while toggling, checkmarks show
   picks, Clear/Done in the footer. State lives here, canonical order
   out — licPickedLines/licClearLinePicker keep their old contract. */
const licLineState = {lfLine: new Set(), afLine: new Set()};
let licLinesOpen = "";
function licLinesSummary(name){
  const picked = licPickedLines(name);
  if (!picked.length) return '<span class="sum-none">Select lines</span>';
  if (picked.length <= 2) return esc(picked.join(", "));
  return esc(picked.slice(0, 2).join(", ")) + " +" + (picked.length - 2) + " more";
}
function licRenderLinePickers(){
  [["lfLinesPick","lfLine","Lines of authority"],
   ["afLinesPick","afLine","Appointment lines"]].forEach(([id,name,label]) => {
    const host = document.getElementById(id); if (!host) return;
    const open = licLinesOpen === name;
    let h = '<div class="lic-lines-dd" data-lines="' + name + '">' +
      '<button type="button" class="lic-lines-btn" id="' + name + 'Btn" aria-haspopup="listbox" ' +
      'aria-expanded="' + open + '" aria-label="' + label + '" title="' +
      esc(licPickedLines(name).join(", ") || "Select lines") +
      '" onclick="licLinesToggleMenu(\'' + name + '\',event)">' +
      licLinesSummary(name) + '</button>';
    if (open){
      h += '<div class="lic-lines-menu" role="listbox" aria-multiselectable="true" aria-label="' +
        label + '" onkeydown="licLinesKey(event,\'' + name + '\')">';
      h += LIC_LINES.map(L => {
        const on = licLineState[name].has(L);
        return '<button type="button" role="option" aria-selected="' + on +
          '" class="lic-lines-item" data-v="' + esc(L) +
          '" onclick="licLinesPick(\'' + name + '\',this.dataset.v)">' +
          '<span class="ck">' + (on ? "✓" : "") + '</span><span>' + esc(L) + '</span></button>';
      }).join("");
      h += '<div class="lic-lines-foot">' +
        '<button type="button" onclick="licLinesClear(\'' + name + '\')">Clear</button>' +
        '<button type="button" class="done" onclick="licLinesDone(\'' + name + '\')">Done</button></div>';
      h += '</div>';
    }
    host.innerHTML = h + '</div>';
  });
}
function licLinesToggleMenu(name, e){
  if (e) e.stopPropagation();
  licLinesOpen = licLinesOpen === name ? "" : name;
  licRenderLinePickers();
  if (licLinesOpen){
    const first = document.querySelector('[data-lines="' + name + '"] .lic-lines-item[aria-selected="true"]') ||
      document.querySelector('[data-lines="' + name + '"] .lic-lines-item');
    if (first) first.focus({preventScroll:true});
  }
}
function licLinesPick(name, v){
  if (licLineState[name].has(v)) licLineState[name].delete(v);
  else licLineState[name].add(v);
  licRenderLinePickers(); /* menu stays open, summary updates live */
  const item = document.querySelector('[data-lines="' + name + '"] .lic-lines-item[data-v="' + v + '"]');
  if (item) item.focus({preventScroll:true});
}
function licLinesClear(name){ licLineState[name].clear(); licRenderLinePickers(); }
function licLinesDone(name){
  licLinesOpen = ""; licRenderLinePickers();
  const b = document.getElementById(name + "Btn"); if (b) b.focus();
}
function licLinesKey(e, name){
  const items = Array.from(document.querySelectorAll('[data-lines="' + name + '"] .lic-lines-item'));
  const i = items.indexOf(document.activeElement);
  if (e.key === "Escape"){ e.preventDefault(); licLinesDone(name); }
  else if (e.key === "ArrowDown"){ e.preventDefault(); (items[i + 1] || items[0]).focus(); }
  else if (e.key === "ArrowUp"){ e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
}
document.addEventListener("click", e => {
  if (licLinesOpen && !e.target.closest(".lic-lines-dd")){
    licLinesOpen = ""; licRenderLinePickers();
  }
});
function licPickedLines(name){
  return LIC_LINES.filter(L => licLineState[name] && licLineState[name].has(L));
}
function licClearLinePicker(name){
  if (licLineState[name]) licLineState[name].clear();
  if (licLinesOpen === name) licLinesOpen = "";
  licRenderLinePickers();
}
function licDate(x){
  const s = String(x || "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + "-" + m[2] + "-" + m[3];
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m){ let y = +m[3]; if (y < 100) y += 2000;
    return y + "-" + String(+m[1]).padStart(2, "0") + "-" + String(+m[2]).padStart(2, "0"); }
  const months = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  m = s.toLowerCase().match(/^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (m && months[m[1].slice(0,3)])
    return m[3] + "-" + String(months[m[1].slice(0,3)]).padStart(2, "0") + "-" + String(+m[2]).padStart(2, "0");
  m = s.toLowerCase().match(/^([a-z]{3,9})\.?\s+(\d{4})$/);
  if (m && months[m[1].slice(0,3)]){
    const last = new Date(Date.UTC(+m[2], months[m[1].slice(0,3)], 0)).getUTCDate();
    return m[2] + "-" + String(months[m[1].slice(0,3)]).padStart(2, "0") + "-" + String(last).padStart(2, "0");
  }
  return null;
}
function licDays(dateISO, todayISO){
  if (!dateISO) return null;
  const a = Date.parse(dateISO + "T00:00:00Z");
  const b = Date.parse((todayISO || new Date().toISOString().slice(0, 10)) + "T00:00:00Z");
  if (isNaN(a) || isNaN(b)) return null;
  return Math.round((a - b) / 86400000);
}
function licAddMonths(dateISO, months){
  if (!dateISO) return null;
  const p = dateISO.split("-").map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1 + months, p[2]));
  return d.toISOString().slice(0, 10);
}
function licCeStatus(x){
  /* BV-21: negative/qualified wording is NEVER complete.
     "Incomplete" and "Not complete" contain "complete", and
     "partially/almost complete" is not complete either.
     Negation is checked first; only an unqualified positive
     (complete/done/current/finished/satisfied) reads complete.
     Empty, unrecognized, or contradictory text stays
     outstanding/in progress — never silently complete. */
  let s = " " + String(x || "").toLowerCase().replace(/[.,;:!?()]/g, " ") + " ";
  s = s.replace(/\b0(\.0+)?\s*(hrs?|hours?)?\s+remaining\b/g, " "); /* "0 remaining" is not a shortfall */
  if (/\b(incomplete|unfinished|not\s+(yet\s+)?(complete|completed|done|current|finished|satisfied|met)|never\s+(completed|done|finished)|no\s+ce\b|outstanding|overdue|short|remaining|not\s+started|deficient|missing|expired|pending)\b/.test(s))
    return "CE outstanding";
  if (/\b(partially|partial|almost|nearly|in\s+progress|in-progress|started|underway)\b/.test(s))
    return "CE in progress";
  if (/\b(complete|completed|done|current|finished|satisfied|met)\b/.test(s))
    return "CE complete";
  return "CE in progress";
}
function licCeHours(v, ceText){
  let n = (v === null || v === undefined || v === "") ? null : Number(v);
  if (n === null || !isFinite(n)){
    const m = String(ceText || "").match(/(\d+(?:\.\d+)?)\s*(?:hrs?|hours?)\s+remaining/i);
    n = m ? Number(m[1]) : null;
  }
  if (n === null || !isFinite(n) || n < 0 || n > 999) return null;
  return Math.round(n * 10) / 10;
}
function licNormCEEntries(v){
  return (Array.isArray(v) ? v : []).map(e => {
    const x = (e && typeof e === "object") ? e : {};
    const clean = t => (typeof bvStoredField === "function" ? (bvStoredField(t, 120) || "") : String(t || "").trim().slice(0, 120));
    const status = licCeStatus(x.status);
    return {provider: clean(x.provider), course: clean(x.course),
      topic: clean(x.topic), status,
      hours: licCeHours(x.hours, ""),
      completed_on: licDate(x.completed_on || x.completedOn || x.completion_date ||
        (status === "CE complete" ? (x.due || x.due_on) : null)),
      due: status === "CE complete" ? null : licDate(x.due || x.due_on),
      recorded_on: licDate(x.recorded_on || x.recordedOn)};
  }).filter(e => e.provider || e.course || e.topic).slice(-100);
}
function licCEEntryLabel(e){
  return [e.provider, e.course, e.topic].filter(Boolean).join(" · ");
}
function licNormAppt(v, state){
  // Legacy boolean -> structured entry, losslessly (true = appointed,
  // false = not appointed; no dates invented).
  if (typeof v === "boolean" || typeof v === "number")
    return {status: v ? "active" : "inactive", lines: [], counties: [],
      issued_on: null, expires_on: null,
      expiry_reason: v ? "until_terminated" : "not_appointed",
      line_dates: {}, training_status: "unknown"};
  const e = (v && typeof v === "object") ? v : {};
  const lineDates = {};
  if (e.line_dates && typeof e.line_dates === "object")
    Object.keys(e.line_dates).forEach(k => {
      const n = licNormLine(k); if (!n) return;
      const d = typeof e.line_dates[k] === "string" ? {expires_on: e.line_dates[k]} : (e.line_dates[k] || {}); /* BV-09 legacy string */
      lineDates[n] = {issued_on: licDate(d.issued_on || d.issued),
        expires_on: licDate(d.expires_on || d.expires),
        status: String(d.status || "active").toLowerCase()};
    });
  const isFL = /^(fl|florida)$/i.test(String(state || "").trim());
  return {
    status: ["active","pending","inactive","terminated"].includes(String(e.status || "").toLowerCase())
      ? String(e.status).toLowerCase() : "active",
    lines: licNormLines(e.lines),
    // County is Florida-only, appointment-level, multi-value.
    counties: isFL ? (Array.isArray(e.counties) ? e.counties.map(String).filter(Boolean)
      : (e.county ? [String(e.county)] : [])) : [],
    issued_on: licDate(e.issued_on || e.issued),
    expires_on: licDate(e.expires_on || e.expires),
    expiry_reason: String(e.expiry_reason || (e.expires_on || e.expires ? "date" : "until_terminated")),
    line_dates: lineDates,
    training_status: ["complete","in progress","outstanding","unknown"].includes(String(e.training_status || "").toLowerCase())
      ? String(e.training_status).toLowerCase() : "unknown"
  };
}
function licNormLicense(L){
  const src = (L && typeof L === "object") ? L : {};
  const state = String(src.state || "").trim();
  const perpetual = !!src.perpetual || /^(fl|florida)$/i.test(state) && !src.expires && !src.expires_on;
  const appts = {};
  Object.keys(src.appts || src.appointments || {}).forEach(k => {
    appts[k] = licNormAppt((src.appts || src.appointments)[k], state);
  });
  const training = (Array.isArray(src.training) ? src.training : []).map(t => ({
    name: String((t && t.name) || "").trim(),
    line: licNormLine(t && t.line),
    carrier: String((t && t.carrier) || "").trim(),
    status: ["complete","in progress","outstanding"].includes(String((t && t.status) || "").toLowerCase())
      ? String(t.status).toLowerCase() : "outstanding",
    due: licDate(t && (t.due || t.due_on || t.expires_on))
  })).filter(t => t.name);
  const cl = (src.checklist && typeof src.checklist === "object") ? src.checklist : {};
  const out = {
    state,
    expires: perpetual ? null : licDate(src.expires || src.expires_on),
    perpetual,
    issued: licDate(src.issued || src.issued_on),
    resident: ["resident","nonresident"].includes(String(src.resident || src.resident_status || "").toLowerCase())
      ? String(src.resident || src.resident_status).toLowerCase() : "unknown",
    licClass: String(src.licClass || src.license_class || "").trim(),
    lines: licNormLines(src.lines),
    status: ["active","pending","expired","inactive","suspended","revoked"].includes(String(src.status || "").toLowerCase())
      ? String(src.status).toLowerCase() : "active",
    ce: licCeStatus(src.ce || src.ce_status),
    ceHours: licCeHours(src.ceHours ?? src.ce_hours_remaining, src.ce || src.ce_status),
    ceHoursCompleted: licCeHours(src.ceHoursCompleted ?? src.ce_hours_completed, ""),
    ceDue: licDate(src.ceDue || src.ce_due_on),
    ceCompletedOn: licDate(src.ceCompletedOn || src.ce_completed_on),
    ceEntries: licNormCEEntries(src.ceEntries || src.ce_entries),
    finra: src.finra === true || src.finra_registered === true,
    training,
    checklist: {ce_done: !!cl.ce_done, ce_posted: !!cl.ce_posted,
      filed: !!cl.filed, new_date: !!cl.new_date},
    appts
  };
  if (src._id) out._id = src._id;
  return out;
}
function licStatusFor(days){
  if (days === null || days === undefined) return "current";
  if (days < 0) return "expired";
  if (days <= 90) return "due soon";
  return "current";
}
function licLadder(days){
  if (days === null || days === undefined) return "none";
  if (days < 0) return "expired";
  if (days <= 7) return "7";
  if (days <= 30) return "30";
  if (days <= 60) return "60";
  if (days <= 90) return "90";
  return "current";
}
function licApptActive(e, todayISO){
  if (!e || e.status !== "active") return false;
  const d = licDays(e.expires_on, todayISO);
  return d === null || d >= 0;
}
function licDueItems(licenses, todayISO){
  const today = todayISO || new Date().toISOString().slice(0, 10);
  const items = [];
  const push = (kind, L, title, date, extra) => {
    if (!date) return;
    const days = licDays(date, today);
    items.push(Object.assign({kind, state: L.state, title, date, days,
      status: licStatusFor(days), ladder: licLadder(days)}, extra || {}));
  };
  (licenses || []).map(licNormLicense).forEach(L => {
    if (L.perpetual){
      // Florida: license is perpetual while appointed; it expires
      // after 48 months with no appointment. Track that clock.
      const actives = Object.values(L.appts).filter(e => licApptActive(e, today));
      if (!actives.length){
        const ends = Object.values(L.appts).map(e => e.expires_on).filter(Boolean).sort();
        if (ends.length) push("license", L,
          L.state + " license — 48 months without an appointment ends it",
          licAddMonths(ends[ends.length - 1], 48), {perpetual: true});
        else items.push({kind: "license", state: L.state, perpetual: true,
          title: L.state + " license — perpetual, but no active appointment tracked",
          date: null, days: null, status: "due soon", ladder: "90"});
      }
    } else {
      push("license", L, L.state + " license renewal", L.expires);
    }
    if (L.ce !== "CE complete")
      push("ce", L, L.state + " CE — " + L.ce.replace(/^CE /, "") +
        (L.ceHours !== null && L.ceHours !== undefined ? " · " + L.ceHours + " hrs remaining" : "") +
        (L.ceEntries.length ? " · " + licCEEntryLabel(L.ceEntries[L.ceEntries.length - 1]) : ""),
        L.ceDue || L.expires);
    else if (L.ceDue) push("ce", L, L.state + " CE deadline", L.ceDue);
    L.training.forEach(t => {
      if (t.status !== "complete" || t.due)
        push("training", L, t.name + (t.carrier ? " (" + t.carrier + ")" : "") +
          " — " + L.state, t.due || L.expires, {carrier: t.carrier, line: t.line});
    });
    Object.keys(L.appts).forEach(carrier => {
      const e = L.appts[carrier];
      if (e.status === "inactive" || e.status === "terminated") return;
      push("appointment", L, carrier + " appointment — " + L.state +
        " (carrier renews this — confirm with carrier/upline)",
        e.expires_on, {carrier});
      Object.keys(e.line_dates).forEach(line => {
        const ld = e.line_dates[line];
        if (ld.expires_on && ld.expires_on !== e.expires_on)
          push("appointment", L, carrier + " " + line + " line — " + L.state,
            ld.expires_on, {carrier, line});
      });
    });
  });
  // Expired pin to the top (most overdue first), then ascending due
  // date; dateless warnings sit with the due-soon group.
  return items.sort((a, b) => {
    const rank = x => x.status === "expired" ? 0 : 1;
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const da = a.days === null ? 45 : a.days, db = b.days === null ? 45 : b.days;
    return da - db || String(a.title).localeCompare(String(b.title));
  });
}
function licNearestDue(L, todayISO){
  const items = licDueItems([L], todayISO).filter(i => i.days !== null);
  return items.length ? items[0].days : Infinity;
}
function licCanSell(Lraw, carrier, line, todayISO){
  const L = licNormLicense(Lraw);
  const today = todayISO || new Date().toISOString().slice(0, 10);
  const reasons = [];
  const wantLine = line ? licNormLine(line) : "";
  if (L.status !== "active") reasons.push("license " + L.status);
  const licDaysLeft = licDays(L.expires, today);
  if (!L.perpetual && licDaysLeft !== null && licDaysLeft < 0)
    reasons.push(L.state + " license expired");
  if (wantLine && L.lines.length && !L.lines.includes(wantLine))
    reasons.push("no " + wantLine + " line on the " + L.state + " license");
  if (wantLine === "Variable Life & Variable Annuity"){
    if (L.lines.length && !L.lines.includes("Life"))
      reasons.push("variable lines require an active Life line");
    if (!L.finra) reasons.push("variable lines require FINRA registration");
  }
  const e = L.appts[carrier];
  if (!e) reasons.push("not appointed with " + carrier + " in " + L.state);
  else {
    if (e.status !== "active") reasons.push(carrier + " appointment " + e.status);
    const ad = licDays(e.expires_on, today);
    if (ad !== null && ad < 0) reasons.push(carrier + " appointment expired");
    if (wantLine && e.lines.length && !e.lines.includes(wantLine))
      reasons.push(carrier + " appointment does not cover " + wantLine);
    if (wantLine && e.line_dates[wantLine]){
      const ld = licDays(e.line_dates[wantLine].expires_on, today);
      if (ld !== null && ld < 0) reasons.push(carrier + " " + wantLine + " line expired");
    }
    if (/^(fl|florida)$/i.test(L.state) && e.status === "active" && !e.counties.length)
      reasons.push("Florida appointment needs a county (or State Appointment Only)");
    if (e.training_status === "outstanding")
      reasons.push(carrier + " product training outstanding");
  }
  L.training.forEach(t => {
    if (t.status === "complete") return;
    if (t.carrier && t.carrier !== carrier) return;
    if (wantLine && t.line && t.line !== wantLine) return;
    if (t.carrier || t.line) reasons.push(t.name + " training " + t.status);
  });
  return {ok: reasons.length === 0, reasons};
}
/* ---- register-layout import (DWIS shape) ----
   Columns: State, County, License, Type (MASTER/APPOINTMENT),
   Lic ID, Issue Dt, Expire Dt, Line of Business block.
   License IDs / NPN are counted and DISCARDED — never returned. */
function licParseDelimited(text){
  const s = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const delim = (s.split("\n")[0] || "").includes("\t") ? "\t" : ",";
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < s.length; i++){
    const ch = s[i];
    if (q){
      if (ch === '"'){ if (s[i+1] === '"'){ cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim){ row.push(cur); cur = ""; }
    else if (ch === "\n"){ row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += ch;
  }
  if (cur.length || row.length){ row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ""));
}
function licParseLob(blob){
  // LOB blob entries: "Summit Peak LIFE 01/01/2025 12/31/2027; Harborlight HEALTH ..."
  // or "Company: Line (issued .. expires ..)" separated by ; or newline.
  const out = [];
  String(blob || "").split(/[;\n]/).map(x => x.trim()).filter(Boolean).forEach(part => {
    const dates = part.match(/\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/g) || [];
    let rest = part;
    dates.forEach(d => { rest = rest.replace(d, " "); });
    rest = rest.replace(/\b(issued?|expires?|expiry|effective)\b/gi, " ")
      .replace(/[():]/g, " ").replace(/\s+/g, " ").trim();
    const words = rest.split(" ");
    let line = "", carrierWords = words;
    for (let n = Math.min(4, words.length); n >= 1; n--){
      const cand = words.slice(words.length - n).join(" ");
      const norm = licNormLine(cand);
      if (norm){ line = norm; carrierWords = words.slice(0, words.length - n); break; }
    }
    const carrier = carrierWords.join(" ").trim();
    if (carrier || line) out.push({carrier, line,
      issued_on: licDate(dates[0]), expires_on: licDate(dates[1])});
  });
  return out;
}
function licParseRegister(text){
  const rows = licParseDelimited(text);
  if (rows.length < 2) return {licenses: [], discardedIds: 0, warnings: ["No data rows found."]};
  const head = rows[0].map(h => String(h).trim().toLowerCase());
  const col = names => head.findIndex(h => names.some(n => h === n || h.includes(n)));
  const cState = col(["state"]), cCounty = col(["county"]),
    cType = col(["type"]), cLic = col(["license"]),
    cIssue = col(["issue"]), cExpire = col(["expire", "expiry", "renewal"]),
    cLob = col(["line of business", "lob", "lines"]),
    cCarrier = col(["carrier", "company"]),
    cResident = col(["resident"]), cClass = col(["class"]);
  const idCols = head.map((h, i) =>
    /(lic(ense)?\s*(id|no|number|#)|npn|crd)/.test(h) ? i : -1).filter(i => i >= 0);
  let discardedIds = 0;
  const byState = new Map();
  const warnings = [];
  const getLic = state => {
    const key = state.toLowerCase();
    if (!byState.has(key)) byState.set(key, licNormLicense({state, appts: {}}));
    return byState.get(key);
  };
  rows.slice(1).forEach((r, ri) => {
    idCols.forEach(i => { if (String(r[i] || "").trim()) discardedIds++; });
    const state = cState >= 0 ? String(r[cState] || "").trim() : "";
    if (!state){ warnings.push("Row " + (ri + 2) + " skipped — no state."); return; }
    const type = cType >= 0 ? String(r[cType] || "").trim().toUpperCase() : "";
    const issued = cIssue >= 0 ? licDate(r[cIssue]) : null;
    const expires = cExpire >= 0 ? licDate(r[cExpire]) : null;
    const county = cCounty >= 0 ? String(r[cCounty] || "").trim() : "";
    const lob = cLob >= 0 ? licParseLob(r[cLob]) : [];
    const L = getLic(state);
    if (type.includes("APPOINT")){
      const carrierCol = cCarrier >= 0 ? String(r[cCarrier] || "").trim() : "";
      const entries = lob.length ? lob : [{carrier: carrierCol, line: "",
        issued_on: issued, expires_on: expires}];
      entries.forEach(en => {
        const carrier = en.carrier || carrierCol ||
          (cLic >= 0 ? String(r[cLic] || "").trim() : "");
        if (!carrier){ warnings.push("Row " + (ri + 2) + " appointment skipped — no carrier."); return; }
        const prev = L.appts[carrier] || licNormAppt(true, state);
        if (en.line && !prev.lines.includes(en.line)) prev.lines.push(en.line);
        if (en.line) prev.line_dates[en.line] = {
          issued_on: en.issued_on || issued, expires_on: en.expires_on || expires,
          status: "active"};
        prev.issued_on = prev.issued_on || en.issued_on || issued;
        prev.expires_on = prev.expires_on || en.expires_on || expires;
        prev.expiry_reason = prev.expires_on ? "date" : "until_terminated";
        prev.status = "active";
        if (/^(fl|florida)$/i.test(state) && county &&
            !prev.counties.includes(county)) prev.counties.push(county);
        L.appts[carrier] = prev;
        if (en.line && !L.lines.includes(en.line)) L.lines.push(en.line);
      });
    } else {
      // MASTER (or untyped) row: the state license itself.
      if (issued) L.issued = issued;
      if (expires){ L.expires = expires; L.perpetual = false; }
      if (/^(fl|florida)$/i.test(state) && !expires) L.perpetual = true;
      if (cResident >= 0){
        const rv = String(r[cResident] || "").toLowerCase();
        if (rv.includes("non")) L.resident = "nonresident";
        else if (rv.includes("resident")) L.resident = "resident";
      }
      if (cClass >= 0 && String(r[cClass] || "").trim())
        L.licClass = String(r[cClass]).trim();
      lob.forEach(en => { if (en.line && !L.lines.includes(en.line)) L.lines.push(en.line); });
    }
  });
  const licenses = [...byState.values()].map(L => {
    if (/^(fl|florida)$/i.test(L.state))
      Object.keys(L.appts).forEach(c => {
        if (!L.appts[c].counties.length)
          warnings.push(L.state + " / " + c + ": Florida appointment has no county — add one (or State Appointment Only).");
      });
    return licNormLicense(L);
  });
  return {licenses, discardedIds, warnings};
}
function licMergeImport(existing, imported){
  // Preview-then-apply merge: imported states replace same-state
  // rows (appointments merged by carrier), other states untouched.
  const out = (existing || []).map(licNormLicense);
  (imported || []).forEach(imp => {
    const i = out.findIndex(L => L.state.toLowerCase() === imp.state.toLowerCase());
    if (i < 0){ out.push(licNormLicense(imp)); return; }
    const merged = Object.assign({}, out[i], imp,
      {appts: Object.assign({}, out[i].appts, imp.appts),
       _id: out[i]._id});
    out[i] = licNormLicense(merged);
    if (out[i] && merged._id) out[i]._id = merged._id;
  });
  return out;
}
/* LICENSE TRACKER CORE END */

/* ============ LICENSES — tracker (FIX-009, Deploy 2) ============ */
let licFilter = {q: "", kind: "all", status: "all"};
function licToday(){ return isoOf(new Date()); }
function licCountdown(days){
  if (days === null || days === undefined) return "no date tracked";
  if (days < 0) return "expired " + (-days) + "d ago";
  if (days === 0) return "due today";
  return days + "d left";
}
function licBadge(status, ladder){
  const cls = status === "expired" ? "lic-b-expired"
    : status === "due soon" ? "lic-b-soon" : "lic-b-current";
  const label = status === "expired" ? "Expired"
    : status === "due soon" ? "Due soon" + (ladder && ladder !== "none" ? " · " + ladder + "d alert" : "")
    : "Current";
  return '<span class="lic-badge ' + cls + '">' + label + "</span>";
}
function licSetFilter(k, v){ licFilter[k] = v; renderLicenses();
  if (k === "q"){ const inp = document.getElementById("licSearchInput");
    if (inp){ inp.focus(); const n = inp.value.length;
      try{ inp.setSelectionRange(n, n); }catch(e){} } } }
function licClearSearch(){ licFilter.q = ""; renderLicenses();
  const inp = document.getElementById("licSearchInput"); if (inp) inp.focus(); }
function licRunSearch(){
  const inp = document.getElementById("licSearchInput");
  licFilter.q = inp ? inp.value : licFilter.q;
  renderLicenses();
  const next = document.getElementById("licSearchInput");
  if (next){ next.focus(); const n = next.value.length;
    try{ next.setSelectionRange(n, n); }catch(e){} }
}
function licSearchKey(e){
  if (e.key === "Enter"){ e.preventDefault(); licRunSearch(); }
}
/* Phase 2: license row handlers pass indexes into this registry
   (rebuilt each renderLicenses) instead of interpolating state /
   carrier strings into onclick code. */
let licRowKeys = []; /* [{state, carrier?}] parallel to rendered rows */
function licToggleCheckIdx(i, key, on){
  const r = licRowKeys[i]; if (r) licToggleCheck(r.state, key, on);
}
function licDeleteLicenseIdx(i){
  const r = licRowKeys[i]; if (r) licDeleteLicense(r.state);
}
function licDeleteApptIdx(i){
  const r = licRowKeys[i]; if (r) licDeleteAppt(r.state, r.carrier);
}
function licToggleCheck(state, key, on){
  const L = S.licenses.find(l => l.state === state); if (!L) return;
  const n = licNormLicense(L); n.checklist[key] = !!on;
  Object.assign(L, n); save(); renderLicenses();
}
function licDeleteLicense(state){
  S.licenses = S.licenses.filter(l => l.state !== state);
  save(); renderLicenses(); renderCalendar();
  botText("Removed the " + state + " license from your tracker.");
}
function licDeleteAppt(state, carrier){
  const L = S.licenses.find(l => l.state === state); if (!L) return;
  const n = licNormLicense(L); delete n.appts[carrier];
  Object.assign(L, n); save(); renderLicenses(); renderCalendar();
}
function licAddAppointmentForm(){
  const state = document.getElementById("afState").value;
  const carrier = document.getElementById("afCarrier").value.trim();
  const countyEl = document.getElementById("afCounty");
  const county = countyEl ? countyEl.value.trim() : "";
  const exp = document.getElementById("afExp").value || null;
  const lines = licPickedLines("afLine");
  const L = S.licenses.find(l => l.state === state);
  if (!L || !carrier){ botText("Pick a tracked state and name the carrier to add an appointment."); return; }
  if (/^(fl|florida)$/i.test(state) && !county){
    botText("Florida appointments need a county — or enter “State Appointment Only” for telesales."); return;
  }
  const n = licNormLicense(L);
  n.appts[carrier] = licNormAppt({status: "active", lines,
    counties: county ? county.split(",").map(x => x.trim()).filter(Boolean) : [],
    expires_on: exp, expiry_reason: exp ? "date" : "until_terminated"}, state);
  lines.forEach(l => { if (!n.lines.includes(l)) n.lines.push(l); });
  Object.assign(L, n); licClearLinePicker("afLine");
  save(); renderLicenses(); renderCalendar();
  botText("Added — " + carrier + " appointment in " + state + " is on your tracker.");
}
let licAction = "license";
function licShowAction(a){
  licAction = ["license","appt","ce"].includes(a) ? a : "license";
  ["license","appt","ce"].forEach(k => {
    const panel = document.getElementById("licPanel-" + k);
    const tab = document.getElementById("licAct-" + k);
    if (panel) panel.hidden = k !== licAction;
    if (tab){ tab.classList.toggle("active", k === licAction);
      tab.setAttribute("aria-selected", String(k === licAction)); }
  });
  if (licAction === "ce") licSyncCEForm();
}
function licCECompleteMode(){
  const st = document.getElementById("ceStatus");
  return !st || st.value === "CE complete";
}
function licSyncCEDateLabel(){
  const complete = licCECompleteMode();
  const mode = complete ? "completed" : "due";
  const hrs = document.getElementById("ceHours");
  const date = document.getElementById("ceDate");
  const label = document.getElementById("ceDateLabel");
  const help = document.getElementById("ceDateHelp");
  if (date && date.dataset.mode && date.dataset.mode !== mode){
    const old = date.dataset.mode;
    date.dataset[old + "Date"] = date.value || "";
    if (hrs) date.dataset[old + "Hours"] = hrs.value || "";
    date.value = date.dataset[mode + "Date"] || "";
    if (hrs) hrs.value = date.dataset[mode + "Hours"] || "";
  }
  if (date){
    date.dataset.mode = mode;
    date.setAttribute("aria-label", complete ? "Continuing education completion date" : "Continuing education due date");
  }
  if (label) label.textContent = complete ? "Completion date" : "Due date";
  if (help) help.textContent = complete
    ? "Hours and completion date are for the continuing education (CE) you finished. Add the provider, course and topic so the record says what was actually completed."
    : "Hours are what is still needed, and the due date is when this continuing education (CE) must be finished. Add the provider, course and topic if you have them.";
}
function licSyncCEForm(){
  const sel = document.getElementById("ceState"); if (!sel) return;
  const L = (S.licenses || []).map(licNormLicense).find(l => l.state === sel.value);
  const st = document.getElementById("ceStatus");
  const hrs = document.getElementById("ceHours");
  const date = document.getElementById("ceDate");
  ["ceProvider","ceCourse","ceTopic"].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = ""; });
  if (!L){
    if (hrs) hrs.value = "";
    if (date){ date.value = ""; date.dataset.completedDate = ""; date.dataset.dueDate = "";
      date.dataset.completedHours = ""; date.dataset.dueHours = ""; delete date.dataset.mode; }
    licSyncCEDateLabel(); return;
  }
  if (st) st.value = L.ce;
  if (date){
    date.dataset.completedDate = L.ceCompletedOn || "";
    date.dataset.dueDate = L.ceDue || "";
    date.dataset.completedHours =
      (L.ceHoursCompleted === null || L.ceHoursCompleted === undefined) ? "" : String(L.ceHoursCompleted);
    date.dataset.dueHours =
      (L.ceHours === null || L.ceHours === undefined) ? "" : String(L.ceHours);
    delete date.dataset.mode;
    const complete = L.ce === "CE complete";
    date.value = complete ? (L.ceCompletedOn || "") : (L.ceDue || "");
    if (hrs) hrs.value = complete ? date.dataset.completedHours : date.dataset.dueHours;
  }
  licSyncCEDateLabel();
}
function licSaveCEForm(){
  const state = document.getElementById("ceState").value;
  const L = (S.licenses || []).find(l => l.state === state);
  if (!L){ botText("Add the state license first — continuing education attaches to it."); return; }
  const status = document.getElementById("ceStatus").value;
  const complete = status === "CE complete";
  const rawHrs = document.getElementById("ceHours").value.trim();
  const hours = rawHrs === "" ? null : Number(rawHrs);
  if (hours !== null && (!isFinite(hours) || hours < 0 || hours > 999)){
    botText("Continuing education hours needs to be a number from 0 to 999."); return;
  }
  const date = document.getElementById("ceDate").value || null;
  const _ceF = id => typeof bvStoredField === "function" ? bvStoredField(document.getElementById(id).value, 120) : document.getElementById(id).value.trim().slice(0,120);
  const detail = {provider: _ceF("ceProvider"), course: _ceF("ceCourse"), topic: _ceF("ceTopic")};
  if (detail.provider === null || detail.course === null || detail.topic === null){
    botText("That was only an identifier, so there were no continuing education details left to save."); return;
  }
  const n = licNormLicense(L);
  n.ce = status;
  if (complete){
    n.ceHours = 0; n.ceHoursCompleted = hours; n.ceCompletedOn = date;
  } else {
    n.ceHours = hours; n.ceDue = date;
  }
  if (detail.provider || detail.course || detail.topic)
    n.ceEntries = licNormCEEntries(n.ceEntries.concat([Object.assign(detail,
      {status, hours, completed_on: complete ? date : null,
       due: complete ? null : date,
       recorded_on: new Date().toISOString().slice(0,10)})]));
  n.checklist.ce_done = complete;
  Object.assign(L, n);
  save(); renderLicenses(); renderCalendar(); licSyncCEForm();
  botText("Saved — " + state + " " + status.toLowerCase() +
    (detail.provider || detail.course || detail.topic
      ? " · " + licCEEntryLabel(detail) : "") +
    (hours !== null ? ", " + hours + (complete ? " hrs" : " hrs remaining") : "") +
    (date ? (complete ? ", completed " : ", due ") + fmtDate(date) : "") + ".");
}
function licDeleteCEIdx(i){
  const k = licRowKeys[i]; if (!k || k.ceIdx === undefined) return;
  const L = (S.licenses || []).find(l => l.state === k.state); if (!L) return;
  const n = licNormLicense(L); n.ceEntries.splice(k.ceIdx, 1);
  Object.assign(L, n); save(); renderLicenses();
}
function renderLicenses(){
  licRenderLinePickers();
  const host = document.getElementById("licenses");
  if (!host) return;
  S.licenses = (S.licenses || []).map(licNormLicense);
  const today = licToday();
  const due = licDueItems(S.licenses, today);
  const counts = {expired: 0, soon: 0, current: 0};
  due.forEach(i => { counts[i.status === "due soon" ? "soon" : i.status]++; });
  const q = licFilter.q.toLowerCase();
  const shownDue = due.filter(i =>
    (licFilter.kind === "all" || i.kind === licFilter.kind ||
      (licFilter.kind === "ce-training" && (i.kind === "ce" || i.kind === "training"))) &&
    (licFilter.status === "all" || i.status === licFilter.status) &&
    (!q || (i.title + " " + i.state).toLowerCase().includes(q)));
  const kindLbl = {license: "License", appointment: "Appointment", ce: "CE", training: "Training"};
  let html = '<div class="lic-summary">' +
    '<div class="lic-sum"><b class="' + (counts.expired ? "lic-red" : "") + '">' + counts.expired + '</b><span>Expired</span></div>' +
    '<div class="lic-sum"><b class="' + (counts.soon ? "lic-amber" : "") + '">' + counts.soon + '</b><span>Due in 90 days</span></div>' +
    '<div class="lic-sum"><b>' + counts.current + '</b><span>Current</span></div>' +
    '<div class="lic-sum"><b>' + S.licenses.length + '</b><span>States tracked</span></div></div>';
  html += '<div class="lic-tools">' +
    '<div class="lic-search">' +
    '<input id="licSearchInput" type="search" placeholder="Search state/carrier" value="' + esc(licFilter.q) +
      '" oninput="licSetFilter(\'q\', this.value)" onkeydown="licSearchKey(event)" aria-label="Search licenses by state or carrier">' +
    (licFilter.q ? '<button type="button" class="lic-search-clear" aria-label="Clear search" onclick="licClearSearch()">\u00D7</button>' : '') +
    '<button type="button" class="lic-search-btn" aria-label="Search" title="Search" onclick="licRunSearch()">' +
    '<svg class="lic-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg></button>' +
    '</div>' +
    '<select onchange="licSetFilter(\'kind\', this.value)" aria-label="Filter by type">' +
      ["all|All", "license|Licenses", "appointment|Appointments", "ce-training|Continuing education & training"]
        .map(o => { const p = o.split("|");
          return '<option value="' + esc(p[0]) + '"' + (licFilter.kind === p[0] ? " selected" : "") + ">" + esc(p[1]) + "</option>"; }).join("") +
    "</select>" +
    '<select onchange="licSetFilter(\'status\', this.value)" aria-label="Filter by status">' +
      ["all|All statuses", "expired|Expired", "due soon|Due soon", "current|Current"]
        .map(o => { const p = o.split("|");
          return '<option value="' + esc(p[0]) + '"' + (licFilter.status === p[0] ? " selected" : "") + ">" + esc(p[1]) + "</option>"; }).join("") +
    "</select></div>";
  html += '<h3 class="lic-h">Due next — soonest first</h3>';
  html += shownDue.length ? shownDue.map(i =>
    '<div class="lic-due lic-due-' + esc(i.status.replace(" ", "-")) + '">' +
    '<span class="lic-kind">' + esc(kindLbl[i.kind] || i.kind) + "</span>" +
    '<span class="lic-due-t">' + esc(i.title) + "</span>" +
    '<span class="lic-due-d">' + (i.date ? esc(fmtDate(i.date)) + " · " : "") + esc(licCountdown(i.days)) + "</span>" +
    licBadge(i.status, i.ladder) + "</div>").join("")
    : '<div class="dim" style="padding:6px 2px">' +
      (S.licenses.length ? "Nothing matches that filter." :
        "No licenses tracked yet — add your first one below, or ask Vera.") + "</div>";
  licRowKeys = [];
  const states = S.licenses.slice().sort((a, b) =>
    licNearestDue(a, today) - licNearestDue(b, today) || a.state.localeCompare(b.state));
  html += '<h3 class="lic-h">By state — nearest due first</h3>';
  html += states.map(L => {
    const d = licDays(L.expires, today);
    const head = L.perpetual
      ? "Perpetual license — tracked through appointments & continuing education"
      : "Renews " + fmtDate(L.expires) + " · " + licCountdown(d); /* esc() at render below */
    const meta = [L.resident !== "unknown" ? L.resident : "", L.licClass,
      L.issued ? "issued " + esc(fmtDate(L.issued)) : "",
      L.lines.length ? L.lines.join(" · ") : "lines not recorded",
      L.ce + (L.ce === "CE complete"
        ? (L.ceHoursCompleted !== null && L.ceHoursCompleted !== undefined
            ? " · " + L.ceHoursCompleted + " hrs" : "") +
          (L.ceCompletedOn ? " · completed " + esc(fmtDate(L.ceCompletedOn)) : "")
        : (L.ceHours !== null && L.ceHours !== undefined
            ? " · " + L.ceHours + " hrs remaining" : "") +
          (L.ceDue ? " · CE due " + esc(fmtDate(L.ceDue)) : "")),
      L.finra ? "FINRA registered" : ""].filter(Boolean).join(" · ");
    const appts = Object.keys(L.appts).sort((a, b) => {
      const da = licDays(L.appts[a].expires_on, today), db = licDays(L.appts[b].expires_on, today);
      return (da === null ? Infinity : da) - (db === null ? Infinity : db) || a.localeCompare(b);
    }).map(carrier => {
      licRowKeys.push({state: L.state, carrier: carrier});
      const apptIdx = licRowKeys.length - 1;
      const e = L.appts[carrier];
      const ad = licDays(e.expires_on, today);
      const cs = licCanSell(L, carrier, "", today);
      const lineBadges = (e.lines.length ? e.lines : [""]).map(line => {
        const r = licCanSell(L, carrier, line, today);
        return '<span class="lic-can ' + (r.ok ? "ok" : "no") + '" title="' +
          esc(r.ok ? "Licensed, appointed, training current" : r.reasons.join("; ")) + '">' +
          (r.ok ? "✓ Can sell" : "✕ Can’t sell") + (line ? " · " + esc(line) : "") + "</span>";
      }).join(" ");
      return '<div class="lic-appt"><span class="lic-appt-c">' + esc(carrier) + "</span>" +
        '<span class="lic-appt-m">' + esc(e.status) +
        (e.counties.length ? " · " + esc(e.counties.join(", ")) : "") +
        (e.expires_on ? " · expires " + esc(fmtDate(e.expires_on)) + " · " + esc(licCountdown(ad))
          : e.expiry_reason === "until_terminated" ? " · until terminated" : "") +
        "</span>" + lineBadges +
        (cs.ok ? "" : '<span class="lic-why">' + esc(cs.reasons.join("; ")) + "</span>") +
        '<button class="lic-x" title="Remove appointment" onclick="licDeleteApptIdx(' + apptIdx + ')">×</button></div>';
    }).join("");
    licRowKeys.push({state: L.state});
    const licIdx = licRowKeys.length - 1;
    const cl = [["ce_done", "CE Done"], ["ce_posted", "CE Posted"],
      ["filed", "Filed"], ["new_date", "New Date Entered"]].map(p =>
      '<label class="lic-check"><input type="checkbox"' +
      (L.checklist[p[0]] ? " checked" : "") +
      ' onchange="licToggleCheckIdx(' + licIdx + ",'" + p[0] +
      "', this.checked)\"> " + esc(p[1]) + "</label>").join("");
    return '<div class="lic"><div class="lic-head"><span class="lic-state">' +
      esc(L.state) + '</span><span class="lic-exp ' +
      (d !== null && d <= 90 ? "soon" : "ok") + '">' + esc(head) + "</span>" +
      (L.perpetual ? "" : licBadge(licStatusFor(d), licLadder(d))) +
      '<button class="lic-x" title="Remove license" onclick="licDeleteLicenseIdx(' + licIdx + ')">×</button></div>' +
      '<div class="lic-ce">' + esc(meta) + "</div>" +
      L.ceEntries.map((e, ei) => {
        licRowKeys.push({state: L.state, ceIdx: ei});
        return '<div class="lic-ce-entry"><span><b>CE:</b> ' +
          esc(licCEEntryLabel(e)) + " — " + esc(e.status) +
          (e.hours !== null && e.hours !== undefined ? " · " + e.hours + " hrs" : "") +
          (e.completed_on ? " · completed " + esc(fmtDate(e.completed_on)) : "") +
          (e.due ? " · due " + esc(fmtDate(e.due)) : "") +
          (!e.completed_on && e.recorded_on ? " · recorded " + esc(fmtDate(e.recorded_on)) : "") +
          '</span><button class="lic-x" title="Remove continuing education entry" aria-label="Remove continuing education entry" onclick="licDeleteCEIdx(' +
          (licRowKeys.length - 1) + ')">×</button></div>';
      }).reverse().join("") +
      (L.training.length ? '<div class="lic-ce">Training: ' + L.training.map(t =>
        esc(t.name) + " — " + esc(t.status) +
        (t.due ? " · due " + esc(fmtDate(t.due)) : "")).join("; ") + "</div>" : "") +
      '<div class="lic-appts"><span class="chip-lbl">Carrier appointments</span>' +
      (appts || '<span class="dim">None tracked yet.</span>') + "</div>" +
      '<div class="lic-checks"><span class="chip-lbl">Renewal checklist</span>' + cl + "</div></div>";
  }).join("");
  host.innerHTML = html;
  const af = document.getElementById("afState");
  if (af){
    const cur = af.value;
    af.innerHTML = states.map(L => '<option' + (L.state === cur ? " selected" : "") +
      ">" + esc(L.state) + "</option>").join("");
    licSyncCounty();
  }
  const ceSel = document.getElementById("ceState");
  if (ceSel){
    const cur = ceSel.value;
    ceSel.innerHTML = states.length
      ? states.map(L => '<option' + (L.state === cur ? " selected" : "") +
          ">" + esc(L.state) + "</option>").join("")
      : '<option value="">Add a license first</option>';
  }
}
function licSyncCounty(){
  const af = document.getElementById("afState");
  const wrap = document.getElementById("afCountyWrap");
  if (!af || !wrap) return;
  wrap.style.display = /^(fl|florida)$/i.test(af.value || "") ? "" : "none";
}
