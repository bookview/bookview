/* BookView app — CSV import/license form/orb. Classic script, load order in index.html; globals shared. */
/* ============ v4.0 — CSV import, first run, license form ============ */
const STATES = ["Alabama","Alaska","Arizona","Arkansas","California","Colorado","Connecticut","Delaware","Florida","Georgia","Hawaii","Idaho","Illinois","Indiana","Iowa","Kansas","Kentucky","Louisiana","Maine","Maryland","Massachusetts","Michigan","Minnesota","Mississippi","Missouri","Montana","Nebraska","Nevada","New Hampshire","New Jersey","New Mexico","New York","North Carolina","North Dakota","Ohio","Oklahoma","Oregon","Pennsylvania","Rhode Island","South Carolina","South Dakota","Tennessee","Texas","Utah","Vermont","Virginia","Washington","West Virginia","Wisconsin","Wyoming"];
const MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];

const SAMPLE_CSV = "Client Name,SSN,Status,Product,State,FYC,Premium/Investment Amount,Agent Share,Notes\n" +
"Daniel R Kim,000-12-3456,Awaiting Funds,Summit Peak Life: Annuity,Florida,4100,212000,0.4,Funds coming from account 778899 - rollover\n" +
"Maria L Torres,000-23-4567,Underwriting,Cedarbrook Mutual: Life,CA,2900,40000,0.5,APS pending at clinic\n" +
"James P O'Neil,000-34-5678,Pending,Pinecrest Life: Life,Texas,1350,20000,1,New money\n" +
"Kavita S Nair,000-45-6789,Deposited,Stonebridge Capital,AZ,2100,225000,1,Transfer in from Beacon Harbor\n" +
"Tom W Becker,000-56-7890,Delivered,Willow Dental: Dental,Nevada,95,1200,1,\n" +
"Angela D Ruiz,000-67-8901,Submitted,Harborlight Mutual: Annuity,FL,3300,150000,0.95,HarborFlex VA - bank acct ending 4417";

function parseCSV(text){ return bvParseDelimited(text).rows; }
const PII_COL = window.BV_PII_COL; /* shared: app/bookview-pii.js */
function guessField(h){
  const x = " " + h.toLowerCase().trim() + " ";
  if (PII_COL.test(h)) return "pii";
  if (/note/.test(x)) return "notes";
  if (/\bstate\b|submitted in/.test(x)) return "state";
  if (/label|case\s*ref|reference/.test(x)) return "label";
  if (/name|client/.test(x)) return "name";
  if (h.toLowerCase().trim() === "app" || /app.*date/.test(x)) return "appdate";
  if (/ type |product type/.test(x)) return "type";
  if (/company|carrier/.test(x)) return "company";
  if (/product|plan/.test(x)) return "product";
  if (/fyc/.test(x)) return "fyc";
  if (/premium|investment|amount|case size/.test(x)) return "size";
  if (/share/.test(x)) return "share";
  if (/status|stage|step/.test(x)) return "status";
  if (/commission|comm/.test(x)) return "fyc";
  if (/age|days/.test(x)) return "age";
  if (/insurer/.test(x)) return "company";
  return "skip";
}
let impHeaders = [], impData = [], impFields = [];
function openImport(){ document.getElementById("importBack").classList.add("open"); document.getElementById("importStep1").style.display = "block"; document.getElementById("importStep2").style.display = "none"; }
function closeImport(){ document.getElementById("importBack").classList.remove("open"); }
function backImport(){ document.getElementById("importStep1").style.display = "block"; document.getElementById("importStep2").style.display = "none"; }
function downloadTemplate(){
  const csv = "Client Name,Status,Type,Company,Product,State,FYC,Premium/Investment Amount,Agent Share,App Date,Notes\n" +
    "Example Client,Awaiting Funds,Annuity,Harborlight Mutual,Index Annuity,FL,2500,100000,1,2026-11-01,\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], {type: "text/csv"}));
  a.download = "bookview-template.csv";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/* Export (Stage 2 product build, Dec 5 2026): the whole book as CSV,
   in the same de-identified format as the import template above —
   labels only, because labels are all BookView ever stores. Runs
   entirely on the device, from the board already loaded. */
function downloadBook(){
  if (!S.cases.length){ botText("Your board is empty — there's nothing to download yet. Import a CSV, load the sample book, or tell Vera to add a case first."); return; }
  const csvEsc = bvCsvCell;
  const lines = ["Client Name,Status,Type,Company,Product,State,FYC,Premium/Investment Amount,Agent Share,App Date,Notes"];
  S.cases.slice().sort((a, b) => a.id - b.id).forEach(c => {
    lines.push([c.who, statusOf(c), c.type || "", c.company || "", c.product || "", normCaseState(c.state), c.fyc || 0, c.size || 0, c.share == null ? 1 : c.share, appDateOf(c), c.detail || ""].map(csvEsc).join(","));
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n")], {type: "text/csv"}));
  a.download = "bookview-my-book.csv";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function sampleCSV(){ document.getElementById("csvText").value = SAMPLE_CSV; previewImport(); }
function fileCSV(ev){ const f = ev.target.files[0]; if (!f) return; if (f.size > 2000000){ botText("That file is over 2 MB — BookView imports up to 2 MB / 5,000 rows at a time. Split it and import in batches."); return; } const r = new FileReader(); r.onload = () => { document.getElementById("csvText").value = r.result; previewImport(); }; r.readAsText(f); }
function inferStatus(raw){
  const x = (raw || "").toLowerCase().trim();
  if (/prospect/.test(x)) return "Prospect";
  if (/deposit/.test(x)) return "Deposited";
  if (/delivered/.test(x)) return "Delivered";
  if (/declin|not taken|freelook/.test(x)) return "Declined";
  if (/underwrit|suitab/.test(x)) return "Underwriting";
  if (/fund|financ|transfer|onboard/.test(x)) return "Awaiting Funds";
  if (/deliver/.test(x)) return "Delivery Pending";
  if (/submit|enroll/.test(x)) return "Submitted";
  if (/issued/.test(x)) return "Delivered";
  /* Legacy "Pending" imports (and anything unrecognized) land
     With Carrier, the adopted name for that stage. */
  return "With Carrier";
}
/* deriveLabel/bvImpLabel: shared module app/bookview-pii.js.
   Import labels are now number-first ("101. Jane M D"), matching
   demo + product format; the old app copy emitted "JMD 101". */
function impCell(r, field){ const i = impFields.indexOf(field); return i >= 0 ? String(r[i] || "").trim().slice(0, 500) : ""; }
function impLabelFor(r, ri){ return bvImpLabel(impCell(r, "label"), impCell(r, "name"), ri + 1); }
function typeName(x){
  if (/annuit/i.test(x)) return "Annuity";
  if (/life|svul/i.test(x)) return "Life";
  if (/securit/i.test(x)) return "Securities";
  if (/dental|vision/i.test(x)) return "Dental / Vision";
  if (/medicare|med supp/i.test(x)) return "Medicare";
  if (/long[- ]term care|\bltc\b/i.test(x)) return "Long-Term Care";
  if (/group/i.test(x)) return "Group Benefits";
  if (/health|medical|aca/i.test(x)) return "Health";
  if (/disab/i.test(x)) return "Disability";
  if (/plan/i.test(x)) return "Financial Plan";
  if (/401|advisor/i.test(x)) return "Advisory";
  return x;
}
function splitFused(raw){
  const s = (raw || "").trim();
  if (!s) return {type: "", company: "", name: ""};
  const m = s.match(/^([^:]+):\s*(.+)$/);
  if (m) {
    const left = m[1].trim(), right = m[2].trim();
    return {type: typeName(right), company: left === "Other" ? "" : left, name: ""};
  }
  const advMap = {fidelity: "Fidelity", vanguard: "Vanguard", blackrock: "BlackRock", schwab: "Schwab"};
  const advHit = Object.keys(advMap).find(k => s.toLowerCase().startsWith(k));
  if (advHit) return {type: "Advisory", company: advMap[advHit], name: ""};
  if (/financial plan/i.test(s)) return {type: "Financial Plan", company: "", name: ""};
  return {type: typeName(s), company: "", name: ""};
}
function impParts(r){
  let type = impCell(r, "type"), company = impCell(r, "company"), name = impCell(r, "product");
  if (!type && !company) { const parts = splitFused(name); type = parts.type; company = parts.company; name = parts.name; }
  return {type, company, name};
}
function shareOf(r){
  const v = bvParseMoney(String(impCell(r, "share")).replace(/%$/, ""));
  if (isNaN(v)) return 1;
  return v > 1 ? v / 100 : v;
}
function previewImport(){
  const raw = document.getElementById("csvText").value;
  if (raw.length > 2000000){ botText("That paste is over 2 MB — BookView imports up to 2 MB / 5,000 rows at a time. Split it and import in batches."); return; }
  const parsed = bvParseDelimited(raw);
  const rows = parsed.rows;
  if (rows.length < 2){ botText("I couldn't read cases from that. Paste comma-, tab- (Excel), or semicolon-separated data with a header row first, plus at least one case row."); return; }
  if (rows.length > 5001){ botText("That's " + (rows.length - 1) + " rows — BookView imports up to 5,000 rows at a time. Split it and import in batches."); return; }
  if (!rows[0].some(h => guessField(h) !== "skip")){ botText("I couldn't recognize any columns in that header row. Include headers like Client Name, Status, Company, Product, FYC — comma, tab, or semicolon separated."); return; }
  impHeaders = rows[0]; impData = rows.slice(1); impFields = impHeaders.map(guessField);
  const fieldName = {pii:"Identifier \u2014 always stripped", notes:"Notes \u2014 stripped (can carry account details)", name:"Name \u2192 initials label", label:"Case label", type:"Type", company:"Company", product:"Product \u2014 split into type, company, name", status:"Status", fyc:"FYC", size:"Case size", share:"My share", appdate:"App date", age:"Age (days)", state: "State \u2014 saved as its code (FL, CA\u2026)", skip: "Not imported"};
  let html = '<table class="mapt"><tr><th>Your column</th><th>BookView does this</th></tr>' + impHeaders.map((h, i) =>
    '<tr' + ((impFields[i] === "pii" || impFields[i] === "notes") ? ' class="piirow"' : "") + '><td>' + esc(h) + '</td><td>' + esc(fieldName[impFields[i]]) + '</td></tr>').join("") + '</table>';
  html += '<p class="dim" style="margin:12px 0 4px">First rows as they will land \u2014 identifiers and notes are not shown or saved:</p>';
  html += impData.slice(0, 5).map((r, ri) => { const pp = impParts(r); const st = importStateOf(impCell(r, "state")); return '<div class="improw">' + esc(impLabelFor(r, ri)) + ' \u00B7 ' + esc([pp.type, pp.company, pp.name, st.code].filter(Boolean).join(" \u00B7 ")) + ' \u00B7 ' + esc(inferStatus(impCell(r, "status"))) + ' \u00B7 FYC ' + money(Math.round(bvParseMoney(impCell(r, "fyc")) * shareOf(r))) + (st.invalid ? ' \u00B7 <span class="dim">state not recognized \u2014 left blank</span>' : '') + '</div>'; }).join("");
  const badStates = impData.filter(r => importStateOf(impCell(r, "state")).invalid).length;
  if (badStates) html += '<p class="dim" style="margin:8px 0 0">' + badStates + ' row' + (badStates === 1 ? "" : "s") + ' ha' + (badStates === 1 ? "s" : "ve") + ' a state BookView doesn\u2019t recognize \u2014 those cases import with the state left blank.</p>';
  document.getElementById("importPreview").innerHTML = html;
  document.getElementById("importGo").textContent = "Import " + impData.length + " case" + (impData.length === 1 ? "" : "s");
  document.getElementById("importStep1").style.display = "none";
  document.getElementById("importStep2").style.display = "block";
}
function doImport(){
  let added = 0, skipped = 0, badStates = 0;
  impData.forEach((r, ri) => {
    const who = impLabelFor(r, ri);
    const pp = impParts(r);
    if ((!pp.type && !pp.company && !pp.name) || !who || S.cases.find(c => c.who === who)){ skipped++; return; }
    let age = parseInt(impCell(r, "age"), 10);
    if (isNaN(age)) { const ad = impCell(r, "appdate"); const d = ad ? new Date(ad) : null; age = d && !isNaN(d) ? Math.max(0, Math.round((Date.now() - d.getTime()) / 86400000)) : 0; }
    const st = importStateOf(impCell(r, "state"));
    if (st.invalid) badStates++;
    S.cases.push({id: Date.now() + ri, who: bvCapField(who, 60), type: bvCapField(pp.type, 60), company: bvCapField(pp.company, 120), product: bvCapField(pp.name, 120), state: st.code, status: inferStatus(impCell(r, "status")), detail: "",
      age: age || 0, fyc: bvParseMoney(impCell(r, "fyc")), credits: 0,
      size: bvParseMoney(impCell(r, "size")), share: shareOf(r), splits: [],
      docs: false, funding: "", waitingOn: "", stuck: false, tasks: []});
    added++;
  });
  save(); renderKPIs(); renderFilters(); renderCases(); renderTasks(); renderCalendar();
  closeImport();
  botText("Imported " + added + " case" + (added === 1 ? "" : "s") + " onto your board" + (badStates ? " \u2014 " + badStates + " row" + (badStates === 1 ? "" : "s") + " had an unrecognized state, left blank" : "") + (skipped ? " \u2014 " + skipped + " row" + (skipped === 1 ? "" : "s") + " skipped (no product info, or the label was already on the board)" : "") + ". Anything that looked like a client identifier \u2014 and every free-text note \u2014 was stripped on your device before anything was saved.");
}
function addLicenseForm(){
  const st = document.getElementById("lfState").value.trim();
  const exp = document.getElementById("lfExp").value || null;
  const ce = document.getElementById("lfCE").value;
  const resident = document.getElementById("lfResident").value;
  const lines = licPickedLines("lfLine");
  const perpetual = /^(fl|florida)$/i.test(st) && !exp;
  if (!st || (!exp && !perpetual)) { botText("To add a license, I need the state and its renewal date (Florida can skip the date — it's perpetual while appointed)."); return; }
  if (S.licenses.find(l => l.state.toLowerCase() === st.toLowerCase())) { botText("You're already tracking " + st + "."); return; }
  S.licenses.push(licNormLicense({state: st, expires: exp, perpetual, ce, resident, lines, appts: {}}));
  document.getElementById("lfState").value = ""; document.getElementById("lfExp").value = "";
  licClearLinePicker("lfLine");
  save(); renderLicenses(); renderCalendar();
  botText("Added — " + st + " is on your Licenses tab" + (perpetual
    ? ", tracked through its appointments and CE."
    : ", renewal " + fmtDate(exp) + ", and it's on the calendar."));
}

function drawOrb(ctx, S, t){
  ctx.clearRect(0, 0, S, S);
  const cx = S / 2, cy = S / 2, R = S * 0.38, u = S / 76;
  const fract = x => x - Math.floor(x);
  // soft core glow, deeper at the core so the sphere reads on light backgrounds
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.18);
  glow.addColorStop(0, "rgba(88,110,255,0.34)");
  glow.addColorStop(0.5, "rgba(86,110,240,0.16)");
  glow.addColorStop(0.85, "rgba(86,110,240,0.05)");
  glow.addColorStop(1, "rgba(86,110,240,0)");
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, R * 1.18, 0, 7); ctx.fill();
  // micro dust: a deterministic starfield in slow orbit
  const N = 250, GA = 2.39996;
  const rot = t * 0.045;
  for (let i = 0; i < N; i++){
    const h1 = fract(Math.sin(i * 12.9898) * 43758.5453);
    const h2 = fract(Math.sin(i * 78.233) * 12543.123);
    const h3 = fract(Math.sin(i * 37.719) * 9876.543);
    const fr = Math.sqrt((i + 0.5) / N) * (0.30 + 0.70 * h1);
    const a = i * GA + rot * (0.55 + 0.45 * h2) + Math.sin(t * 0.10 + h3 * 6.283) * 0.05;
    const breathe = 1 + 0.03 * Math.sin(t * 0.32 + h2 * 6.283);
    const r = R * fr * breathe;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * 0.94;
    const tw = 0.55 + 0.45 * Math.sin(t * (0.22 + h3 * 0.35) + h1 * 6.283);
    const depth = 1 - fr * 0.5;
    const rad = Math.max(0.35, (0.45 + h2 * 0.85) * u * depth);
    ctx.fillStyle = "rgba(" + Math.round(92 + 88 * h3) + "," + Math.round(128 + 72 * h2) + ",255," + (0.35 + 0.6 * tw * depth).toFixed(3) + ")";
    ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fill();
  }
  // a few brighter anchor stars, very slow pulse
  for (let k = 0; k < 7; k++){
    const h1 = fract(Math.sin(k * 51.31) * 24634.63), h2 = fract(Math.sin(k * 17.17) * 31231.7);
    const a = k * 2.39996 + rot * 0.8, r = R * (0.25 + 0.6 * h1);
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * 0.94;
    const pulse = 0.6 + 0.4 * Math.sin(t * 0.4 + h2 * 6.283);
    ctx.fillStyle = "rgba(215,230,255," + (0.9 * pulse).toFixed(3) + ")";
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.8, 1.25 * u), 0, 7); ctx.fill();
  }
}
(function initOrbs(){
  const list = [];
  document.querySelectorAll("canvas.va-orb").forEach(cv => list.push({ctx: cv.getContext("2d"), S: cv.width}));
  if (!list.length) return;
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches){ list.forEach(o => drawOrb(o.ctx, o.S, 0.8)); return; }
  const loop = ts => { const t = ts / 1000; list.forEach(o => drawOrb(o.ctx, o.S, t)); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
})();

