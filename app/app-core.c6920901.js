/* BookView app — core/board/sheet. Classic script, load order in index.html; globals shared. */
/* Phase 2 (audit Top 10 #2): ONE shared escaper for every innerHTML
   interpolation of user/book/Vera text, in this script and in
   bookview-cloud.js (which loads after this script and uses the
   global, with its own fallback). Covers & < > " ' so the same esc()
   is safe in text and in double/single-quoted attribute contexts.
   Intentional HTML (icons, structure, the draft card's bold prefix)
   is built by the renderers themselves — data never goes in raw.
   Inline handlers take numeric ids / indexes, never interpolated
   strings, because HTML-escaping cannot protect JS code context. */
function esc(v){
  return String(v == null ? "" : v).replace(/[&<>"']/g,
    ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}
/* Phase 2 (audit Top 10 #5): local caches are scoped per user+book.
   Signed-out/demo use keeps its own "local" scope (offline behavior
   unchanged); bookview-cloud.js switches the scope to
   u:<user id>:b:<board id> once the book is known, and clears every
   key for the user on sign-out (viewers included). The old unscoped
   keys are deleted on first run and never imported — they may hold
   another account's book on a shared computer. */
const BV_CACHE_BASES = ["bookviewV8", "bvDeletedSnapshots", "bvVocabOptions", "bvPendingSync", "bvSyncBase", "bvConflictRecovery"];
let bvCacheScope = "local";
function bvCacheKey(base, scope){ return base + ":" + (scope || bvCacheScope); }
function bvCacheScopeFor(userId, bookId){ return "u:" + userId + ":b:" + bookId; }
function bvCacheSetScope(scope){ bvCacheScope = scope || "local"; if (typeof bvThemeScope === "function") bvThemeScope(bvCacheScope); }
// Isolation uses strict enumeration/read/remove; a storage denial is not success.
function bvCacheUserKeys(userId, bookId){
  const prefix = BV_CACHE_BASES.map(b => b + ":u:" + userId + ":b:");
  return Object.keys(localStorage).filter(k => prefix.some(p =>
    bookId ? k === p + bookId : k.startsWith(p)) ||
    (k === "bvLastScope:" + userId && (!bookId ||
      localStorage.getItem(k) === bvCacheKey("bookviewV8", bvCacheScopeFor(userId, bookId)))) ||
    (!bookId && (k === "bvSample:" + userId + ":uuids" ||
      k.startsWith("bvSupInboxSeen:" + userId + ":") || k.startsWith("bvSupSeen:" + userId + ":") || k === "bvSupSeen:" + userId)));
}
function bvCacheUsers(){
  const users = new Set();
  Object.keys(localStorage).forEach(k => {
    const match = k.match(/^[^:]+:u:([^:]+):b:/);
    if (match && BV_CACHE_BASES.includes(k.split(":")[0])) users.add(match[1]);
    if (k.startsWith("bvLastScope:")) users.add(k.slice("bvLastScope:".length));
  });
  return [...users];
}
function bvCacheHasPending(userId, bookId){
  return bvCacheUserKeys(userId, bookId).some(k => {
    const raw = localStorage.getItem(k);
    if (raw === null) return false;
    if (k.startsWith("bvPendingSync:")) return true;
    if (!k.startsWith("bvConflictRecovery:") && !k.startsWith("bvDeletedSnapshots:")) return false;
    try { const v = JSON.parse(raw); return !v || typeof v !== "object" || Object.keys(v).length > 0; }
    catch(e){ return true; }
  });
}
function bvCacheClearUser(userId, bookId){
  // Remove the dirty marker last so a partial deletion is never mistaken for a clean cache.
  const keys = bvCacheUserKeys(userId, bookId).sort((a,b) =>
    Number(a.startsWith("bvPendingSync:")) - Number(b.startsWith("bvPendingSync:")));
  keys.forEach(k => { localStorage.removeItem(k); if (localStorage.getItem(k) !== null) throw Error("Cache removal failed"); });
  if (bvCacheUserKeys(userId, bookId).length) throw Error("Cache removal incomplete");
}
function bvCacheProbeRemoval(){
  const k = "bvIsolationProbe:" + crypto.randomUUID();
  localStorage.setItem(k, "1"); localStorage.removeItem(k);
  if (localStorage.getItem(k) !== null) throw Error("Cache removal unavailable");
}
try { BV_CACHE_BASES.forEach(b => localStorage.removeItem(b)); } catch(e){}

/* ============ SAMPLE DATA (case labels only — no client PII, by design) ============ */
const DAY = 86400000;
function inDays(n){ const d = new Date(Date.now() + n*DAY); return d.toISOString().slice(0,10); }

const SEED = {
  cases: [
    {id:1, who:"John M. S. 4", type:"Life", company:"Harborlight Mutual", product:"Term 20", status:"Underwriting", detail:"APS pending", age:23, fyc:2450, credits:2450, size:40000, share:0.5, splits:[{code:"000001", pct:50}], exam:inDays(2), docs:true, funding:"New money", waitingOn:"Carrier", stuck:true, tasks:[
      {t:"Schedule paramed exam", done:false, due:inDays(1)}, {t:"Order APS from clinic", done:true}, {t:"Confirm beneficiary split", done:true}]},
    {id:2, who:"Raj K. P. 6", type:"Annuity", company:"Summit Peak Life", product:"MYGA 5", status:"Awaiting Funds", detail:"Suitability review", age:16, fyc:3900, credits:0, size:250000, share:1, splits:[], docs:true, funding:"Rollover", waitingOn:"Carrier", stuck:true, tasks:[]},
    {id:3, who:"Maria A. K. 15", type:"Life", company:"Cedarbrook Mutual", product:"Whole Life", status:"Delivery Pending", detail:"Issued \u2014 awaiting delivery", age:4, fyc:1150, credits:1150, size:15000, share:1, splits:[], docs:true, funding:"New money", waitingOn:"Client", stuck:false, tasks:[
      {t:"Deliver policy & collect receipt", done:false, due:inDays(0)}]},
    {id:4, who:"David L. T. 12", type:"Medicare", company:"Willow Creek Health", product:"MA Plan", status:"Submitted", detail:"Enrollment submitted", age:6, fyc:310, credits:310, size:0, share:1, splits:[], docs:true, funding:"", waitingOn:"Carrier", stuck:false, tasks:[
      {t:"Verify PCP in network", done:true}, {t:"Send scope-of-appointment copy", done:false, due:inDays(2)}]},
    {id:5, who:"Alicia S. R. 9", type:"Advisory", company:"Stonebridge Capital", product:"Managed portfolio", status:"Awaiting Funds", detail:"Onboarding", age:9, fyc:1800, credits:0, size:190000, share:1, splits:[], docs:false, funding:"Transfer", waitingOn:"Client", recurring:true, stuck:false, tasks:[
      {t:"Collect signed advisory agreement", done:false, due:inDays(1)}, {t:"Link bank for contributions", done:false}]},
    {id:6, who:"Sarah R. N. 8", type:"Life", company:"Summit Peak Life", product:"IUL", status:"Underwriting", detail:"Medical records requested", age:12, fyc:2980, credits:2980, size:60000, share:0.5, splits:[{code:"000001", pct:50}], exam:inDays(-2), docs:true, funding:"New money", waitingOn:"Carrier", stuck:true, tasks:[
      {t:"Request medical records release", done:false, due:inDays(-1)}, {t:"Call underwriter re: rating class", done:false}]},
    {id:7, who:"Karen J. L. 16", type:"Annuity", company:"Pinecrest Life", product:"FIA", status:"Awaiting Funds", detail:"Funded \u2014 pending issue", age:3, fyc:4250, credits:4250, size:212000, share:0.4, splits:[{code:"000003", pct:60}], docs:true, funding:"Rollover", waitingOn:"Carrier", stuck:false, tasks:[
      {t:"Confirm beneficiary designations", done:true}]},
    {id:8, who:"Brenda A. H. 11", type:"Medicare", company:"Lakeside Health", product:"Med Supp", status:"Underwriting", detail:"Health questions", age:8, fyc:275, credits:275, size:0, share:1, splits:[], docs:true, funding:"", waitingOn:"Client", stuck:false, tasks:[
      {t:"Upload ID card copy", done:true}, {t:"Answer health-question follow-up", done:false, due:inDays(3)}]},
    {id:9, who:"Peter M. G. 18", type:"Life", company:"Copper Canyon Life", product:"Term 30", status:"With Carrier", detail:"Application taken", age:1, fyc:1720, credits:1720, size:30000, share:1, splits:[], exam:inDays(5), docs:false, funding:"New money", waitingOn:"Client", stuck:false, tasks:[
      {t:"Complete Part 2 health questions", done:false, due:inDays(0)}]},
    {id:10, who:"Laura J. M. 7", type:"Advisory", company:"Beacon Harbor Financial", product:"401(k) rollover", status:"Awaiting Funds", detail:"Transfer in progress", age:14, fyc:2300, credits:0, size:210000, share:0.5, splits:[{code:"000003", pct:50}], docs:true, funding:"Rollover", waitingOn:"Carrier", recurring:true, stuck:true, tasks:[]},
    {id:11, who:"Thomas A. W. 14", type:"Life", company:"Redwood Shield Life", product:"GUL", status:"With Carrier", detail:"Illustration approved", age:5, fyc:1940, credits:1940, size:136000, share:1, splits:[], docs:true, funding:"New money", waitingOn:"Client", stuck:false, tasks:[
      {t:"Send illustration for signature", done:false, due:inDays(2)}]},
    {id:12, who:"Naveen M. D. 3", type:"Annuity", company:"Summit Annuity", product:"MYGA 3", status:"Delivered", detail:"Issued & delivered", age:30, fyc:2650, credits:2650, size:100000, share:1, splits:[], docs:true, postDocs:true, funding:"Rollover", waitingOn:"", stuck:false, tasks:[
      {t:"Schedule welcome call", done:false, due:inDays(4)}]},
    {id:15, who:"Kavita R. D. 13", type:"Health", company:"Bluepine Health", product:"Silver PPO", status:"Submitted", detail:"Enrollment submitted", age:6, fyc:340, credits:340, size:0, share:1, splits:[], docs:false, funding:"", waitingOn:"Carrier", stuck:false, tasks:[
      {t:"Upload income verification docs", done:false, due:inDays(2)}]},
    {id:16, who:"Priya S. N. 2", type:"Dental", company:"Willow Dental", product:"PPO Premier", status:"Delivered", detail:"Issued & delivered", age:41, fyc:85, credits:85, size:1200, share:1, splits:[], docs:true, postDocs:false, funding:"", waitingOn:"", stuck:false, tasks:[
      {t:"Send ID card and welcome packet", done:false, due:inDays(3)}]},
    {id:17, who:"Paul R. S. 17", type:"Advisory", company:"Harborview Securities", product:"Investment account", status:"Prospect", detail:"Discovery call done", age:2, fyc:0, credits:0, size:250000, share:0.5, splits:[{code:"000002", pct:50}], docs:false, funding:"", waitingOn:"Me", stuck:false, tasks:[
      {t:"Send follow-up with account options", done:false, due:inDays(1)}]},
    {id:18, who:"Daniel V. M. 5", type:"Advisory", company:"Stonepath Investments", product:"Trust account", status:"Deposited", detail:"Funded", age:18, fyc:6000, credits:12000, size:600000, share:1, splits:[], docs:true, postDocs:true, funding:"Transfer", waitingOn:"", stuck:false, tasks:[]},
    {id:19, who:"Henry T. S. 1", type:"Life", company:"Great Lakes Mutual", product:"Whole Life", status:"Declined", detail:"Freelook \u2014 not taken", age:47, fyc:0, credits:0, size:150000, share:0.5, splits:[{code:"000001", pct:50}], docs:true, funding:"", waitingOn:"", stuck:false, tasks:[]},
    {id:20, who:"Kevin M. N. 10", type:"Annuity", company:"Harborlight Mutual", product:"HarborFlex VA", status:"Submitted", detail:"App submitted to carrier", age:9, fyc:3000, credits:3000, size:220000, share:0.95, splits:[{code:"000001", pct:5}], docs:false, funding:"Rollover", waitingOn:"Carrier", stuck:false, tasks:[
      {t:"Confirm funds release from prior carrier", done:false, due:inDays(3)}]}
  ],
  renewals: [
    {who:"George A. H. 19", line:"Life", carrier:"Evergreen Fraternal", date:inDays(6), premium:1840},
    {who:"Carlos D. B. 20", line:"Medicare", carrier:"Lakeside Health", date:inDays(13), premium:612},
    {who:"William E. J. 21", line:"Annuity", carrier:"Summit Annuity", date:inDays(21), premium:5200},
    {who:"Elena M. F. 22", line:"Life", carrier:"Redwood Shield Life", date:inDays(27), premium:1295}
  ],
  licenses: [
    {state:"California", expires:"2027-02-28", ce:"CE complete", appts:{"Pinecrest Life":1,"Evergreen Fraternal":1,"Prairie Mutual":1,"Summit Peak Life":1,"Copper Canyon Life":1,"Redwood Shield Life":1}},
    {state:"Arizona", expires:"2026-12-31", ce:"CE outstanding — 12 hrs remaining", appts:{"Pinecrest Life":1,"Summit Peak Life":1,"Summit Annuity":1,"Evergreen Fraternal":0}},
    {state:"Texas", expires:"2027-03-31", ce:"CE in progress", appts:{"Summit Peak Life":1,"Summit Annuity":1,"Evergreen Fraternal":1,"Lakeside Health":1}},
    {state:"Arkansas", expires:"2027-01-31", ce:"CE complete", appts:{"Willow Creek Health":1,"Lakeside Health":1,"Prairie Mutual":1}},
    {state:"Nevada", expires:"2027-06-30", ce:"CE complete", appts:{"Prairie Mutual":1,"Granite Peak Life":1,"Pinecrest Life":0}}
  ],
  events: [
    {off:0, time:"10:00", kind:"", title:"Follow-up call — underwriting (Sarah R. N. 8)"},
    {off:0, time:"2:00 PM", kind:"", title:"Policy delivery — Maria A. K. 15"},
    {off:1, time:"9:30 AM", kind:"task", title:"Paramed exam — John M. S. 4"},
    {off:1, time:"1:00 PM", kind:"", title:"Advisory agreement review — Alicia S. R. 9"},
    {off:2, time:"11:00 AM", kind:"", title:"Carrier rep meeting — Summit Peak Life"},
    {off:2, time:"", kind:"ren", title:"Renewal due — George A. H. 19 (Evergreen Fraternal)"},
    {off:3, time:"10:00 AM", kind:"", title:"Illustration review call — Thomas A. W. 14"},
    {off:3, time:"", kind:"task", title:"Due: scope-of-appointment copy — David L. T. 12"},
    {off:4, time:"", kind:"lic", title:"Arizona license renews in ~5 weeks"},
    {off:4, time:"3:00 PM", kind:"", title:"Welcome call — Naveen M. D. 3"},
    {off:5, time:"9:00 AM", kind:"due", title:"CE block — Texas, 2 hrs"}
  ]
};

SEED.cases.forEach((c,i) => {
  c.commissionTiming = i % 3 === 0 ? "advance" : i % 3 === 1 ? "delivery" : "unknown";
  c.advanceReceived = c.commissionTiming === "advance" && !["Prospect","Submitted"].includes(c.status) ? i % 2 === 0 : null;
  if (c.status === "Prospect" && !c.fyc) c.fyc = 8400;
});
/* ============ STATE ============ */
let S;
let bvCacheWarned = false;
try {
  const saved = localStorage.getItem(bvCacheKey("bookviewV8"));
  S = bvNormalizeState(saved ? JSON.parse(saved) : structuredClone(SEED), SEED);
} catch(e){ S = bvNormalizeState(structuredClone(SEED), SEED); }
/* Nov 24, 2026: included VA tasks rose from 300 to 1,000 — lift any balance still sitting at the old seed value. */
if (S.vaCredits === 300){ S.vaCredits = 1000; save(); }
function save(){
  try{ localStorage.setItem(bvCacheKey("bookviewV8"), JSON.stringify(S)); bvCacheWarned = false; }
  catch(e){
    /* Dec 27 review: local cache filled silently (~17k cases).
       Fail loud once per failure streak; cloud copy is the source
       of truth when signed in, export is the recovery path. */
    if (!bvCacheWarned){
      bvCacheWarned = true;
      try{var q=document.getElementById("bvQuotaAlert");if(!q){q=document.createElement("div");q.id="bvQuotaAlert";q.setAttribute("role","alert");q.style.cssText="position:fixed;left:12px;right:12px;bottom:76px;z-index:9999;background:#b00020;color:#fff;padding:14px 16px;border-radius:12px;font:600 14px/1.45 system-ui;box-shadow:0 8px 30px rgba(0,0,0,.35)";document.body.appendChild(q)}q.textContent="\u26a0\ufe0f Offline copy could not be saved: this device storage is full. Your signed-in book still syncs to the cloud. Export your book and clear old site data.";}catch(_){} try{ if (typeof botText === "function") botText("\u26a0\ufe0f This device's local cache is full, so the offline copy could not be saved. Your signed-in book still syncs to the cloud. To recover space, export your book (Download my book) and clear old site data, or use a device with more storage."); }catch(_){}
    }
    try{ console.warn("[BookView] local cache save failed", e && e.name); }catch(_){}
  }
}

const money = n => { const v = Number(n) || 0; return "$" + (v % 1
  ? v.toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2})
  : v.toLocaleString("en-US")); }; /* cents shown when present; whole dollars stay clean */ /* Phase 2: numeric coercion — money() output rides innerHTML */
const openTasks = c => c.tasks.filter(t => !t.done);
function fmtDate(iso){ const d = new Date(iso + "T12:00:00"); return d.toLocaleDateString("en-US",{month:"short", day:"numeric", year:"numeric"}); }
function fmtTime(hm){ const p = String(hm || "").split(":"); if (p.length < 2) return ""; const d = new Date(); d.setHours(+p[0], +p[1], 0, 0); return d.toLocaleTimeString("en-US",{hour:"numeric", minute:"2-digit"}); }
function daysUntil(iso){ const p = iso.split("-").map(Number); const a = new Date(p[0], p[1] - 1, p[2]); const n = new Date(); const b = new Date(n.getFullYear(), n.getMonth(), n.getDate()); return Math.round((a - b) / DAY); }

/* ============ TABS ============ */
function showTab(name){
  ["dash","tasks","lic","cal"].forEach(t => {
    document.getElementById("view-" + t).style.display = t === name ? "" : "none";
    document.getElementById("tab-" + t).classList.toggle("active", t === name);
  });
  var supView = document.getElementById("view-support");
  if (supView) supView.style.display = "none";
  var supTab = document.getElementById("tab-support");
  if (supTab) supTab.classList.remove("active");
  /* BV-19: switching to the calendar always re-renders it from
     live state — a task completed elsewhere must not linger. */
  if (name === "cal" && typeof renderCalendar === "function") renderCalendar();
  setTimeout(() => { if (typeof fitMonth === "function") fitMonth(); }, 0);
}

/* ============ DASHBOARD ============ */
let filter = "All";
/* BV-18: ONE 30-day renewal window everywhere — today through
   day 30 inclusive, date-only arithmetic (daysUntil is local
   calendar-day based, so DST/timezone cannot shift a record). */
function renewalsInWindow(){
  return (S.renewals || []).filter(r => {
    const d = typeof r.date === "string" ? r.date.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const n = daysUntil(d);
    return n >= 0 && n <= 30;
  });
}
function renderKPIs(){
  const active = S.cases.filter(c => !c.archivedAt && !c.deletedAt);
  const inflight = active.filter(c => INFLIGHT.includes(statusOf(c)));
  const stuck = active.filter(c => isStuck(c)); /* FIX-018: same definition as Vera's findings */
  /* Fidelity fix (AJ Dec 14): Pending is a COUNT with carrier
     (mockup), not in-flight FYC dollars. Carrier-side waitingOn
     values only; Sarah waiting on UW counts. */
  const pending = inflight.filter(c => /carrier|underwriter|^uw$|exam|aps|medical records|tpa|custodian/i.test(c.waitingOn || "")).length;
  const stuckMoney = stuck.reduce((a,c) => a + myFyc(c), 0);
  const q = quarterOf({age: 0});
  const produced = active.filter(c => DONE.includes(statusOf(c)) && quarterOf(c) === q).reduce((a,c) => a + myFyc(c), 0);
  /* Phase 2 design: mockup order Production/Cases/Pending/Stuck/
     Renewals; values and definitions unchanged, sublabels state
     each scope honestly. */
  document.getElementById("kpis").innerHTML =
    kpi(money(produced), "Production", "", "This quarter, my FYC") +
    kpi(inflight.length, "Cases", "", "In flight") +
    kpi(pending, "Pending", "", "With carrier") +
    kpi(stuck.length, "Stuck", stuck.length ? "bad" : "", stuck.length ? money(stuckMoney) + " my FYC stuck" : "None stuck") +
    kpi(renewalsInWindow().length, "Renewals", "", "Next 30 days"); /* BV-18 */
  function kpi(n, l, cls, sub){ return '<div class="kpi ' + (cls||"") + '"><div class="num">' + esc(n) + '</div><div class="lbl">' + esc(l) + '</div><div class="ksub">' + esc(sub||"") + '</div></div>'; }
  renderProduction();
}
const STATUSES = ["Prospect", "Submitted", "With Carrier", "Underwriting", "Awaiting Funds", "Deposited", "Delivery Pending", "Delivered", "Declined"];
const STATUS_COLORS = {"Prospect": "#579bfc", "Submitted": "#a25ddc", "With Carrier": "#fdab3d", "Underwriting": "#0085a3", "Awaiting Funds": "#ff642e", "Deposited": "#00c875", "Delivery Pending": "#9cd326", "Delivered": "#037f4c", "Declined": "#e2445c"};
const INFLIGHT = ["Prospect", "Submitted", "With Carrier", "Underwriting", "Awaiting Funds", "Delivery Pending"];
/* Taxonomy adopted Dec 16, 2026 (AJ): stage "Pending" is now
   "With Carrier" (the Pending KPI keeps its name for money/count),
   the middle phase is "Processing" ("Underwriting" is only a
   stage), and phase order matches stage order — Intake (Prospect),
   Processing (Submitted, With Carrier, Underwriting), Closing.
   Legacy "Pending" stage values (old rows, imports, drafts) read
   as With Carrier everywhere via canonStage/statusOf. */
const BV_PHASES = [
  {name:"Intake", stages:["Prospect"]},
  {name:"Processing", stages:["Submitted", "With Carrier", "Underwriting"]},
  {name:"Closing", stages:["Awaiting Funds", "Deposited", "Delivery Pending", "Delivered", "Declined"]}
];
const DONE = ["Deposited", "Delivered"];
function canonStage(v){
  const s = String(v == null ? "" : v).trim();
  if (!s || /^pending$/i.test(s)) return "With Carrier";
  const hit = STATUSES.find(x => x.toLowerCase() === s.toLowerCase());
  if (hit) return hit;
  /* Unknown/legacy stage spellings must still land in a phase —
     returning them raw made their money vanish from every phase
     total. Map common synonyms; anything else is With Carrier
     (in flight, Processing) rather than invisible. */
  const x = s.toLowerCase();
  /* BV-06: negated outcomes ("Not Delivered", "not in force",
     "never issued") must not match the positive stage words. */
  if (/\b(not|no|never|non)[- ]?(delivered|deposited|funded|paid|issued|approved|placed|in[- ]force)\b/.test(x)) return "With Carrier";
  if (/prospect|lead|quote/.test(x)) return "Prospect";
  if (/deposit|funded|paid/.test(x)) return "Deposited";
  if (/delivered|in force|placed/.test(x)) return "Delivered";
  if (/declin|not taken|freelook|withdrawn|lapsed/.test(x)) return "Declined";
  if (/underwrit|suitab|medical|aps|exam/.test(x)) return "Underwriting";
  if (/awaiting funds|fund|transfer|rollover/.test(x)) return "Awaiting Funds";
  if (/deliver|issued|approved/.test(x)) return "Delivery Pending";
  if (/submit|enroll|application taken|new business/.test(x)) return "Submitted";
  return "With Carrier";
}
function statusOf(c){ return canonStage(c && c.status); }
/* Stored share 50 means 50%, not 100% (bvShareFraction in
   bookview-pii; inline fallback for extracted-segment tests).
   myFyc keeps exact cents — totals must not round per case
   (3 x $100.50 = $301.50, not 3 x $101 = $303). */
const shareFractionOf = c => typeof bvShareFraction === "function"
  ? bvShareFraction(c && c.share)
  : (() => { const n = c && c.share != null && isFinite(c.share) ? Number(c.share) : 1;
      return Math.max(0, Math.min(1, n > 1 ? n / 100 : n)); })();
const myFyc = c => Math.round((isFinite(c.fyc) ? c.fyc : 0) * shareFractionOf(c) * 100) / 100;
/* Commission timing (Dec 28): timing says when the carrier pays;
   advanceReceived says whether an advance has actually landed.
   Legacy cases are honestly "unknown" — never inferred from stage. */
const COMMISSION_TIMINGS = ["unknown", "advance", "delivery"];
function commissionTimingOf(c){
  const v = String((c && (c.commissionTiming || c.commission_timing)) || "").toLowerCase().trim();
  if (/advance|submission|submitted|upfront/.test(v)) return "advance";
  if (/deliver|deposit|placed|in force/.test(v)) return "delivery";
  return "unknown";
}
function advanceReceivedOf(c){
  const v = c && (c.advanceReceived != null ? c.advanceReceived : c.advance_received);
  return v === true || v === "true" || v === 1 ? true : v === false || v === "false" || v === 0 ? false : null;
}
function commissionTimingLabel(c){
  const t = commissionTimingOf(c);
  if (t === "advance") return advanceReceivedOf(c) === true ? "Advance at submission — received" : "Advance at submission — not marked received";
  if (t === "delivery") return DONE.includes(statusOf(c)) ? "Paid on delivery/deposit" : "Paid on delivery/deposit — not yet";
  return "Commission timing not set";
}
function commissionPhaseSummary(){
  return BV_PHASES.map(ph => {
    const rows = S.cases.filter(c => !c.archivedAt && !c.deletedAt && ph.stages.includes(statusOf(c)));
    const pending = rows.filter(c => INFLIGHT.includes(statusOf(c)));
    const earned = rows.filter(c => DONE.includes(statusOf(c)));
    const sum = list => Math.round(list.reduce((a,c) => a + myFyc(c), 0) * 100) / 100; /* exact cents, rounded once at the total */
    const advance = pending.filter(c => commissionTimingOf(c) === "advance");
    return {name: ph.name, pending, earned, total: sum(pending), earnedTotal: sum(earned),
      advance: sum(advance), advanceReceived: sum(advance.filter(c => advanceReceivedOf(c) === true)),
      advanceExpected: sum(advance.filter(c => advanceReceivedOf(c) !== true)),
      delivery: sum(pending.filter(c => commissionTimingOf(c) === "delivery")),
      unknown: sum(pending.filter(c => commissionTimingOf(c) === "unknown"))};
  });
}
/* BV-03/04: app date is a fixed calendar date (c.appDate), never
   re-derived from a moving age offset. Age is display-only and
   recomputed from the date; legacy cases without appDate derive
   once from age for display until their next save stamps it. */
function appDateOf(c){
  const explicit = c && (c.appDate || c.app_date);
  if (typeof explicit === "string" && /^\d{4}-\d{2}-\d{2}/.test(explicit)) return explicit.slice(0, 10);
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (c.age || 0));
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function quarterOf(c){ const p = appDateOf(c).split("-").map(Number); return "Q" + (Math.floor((p[1] - 1) / 3) + 1) + " " + p[0]; }
function qKey(c){ const p = appDateOf(c).split("-").map(Number); return p[0] * 10 + Math.floor((p[1] - 1) / 3) + 1; }
function familyOf(p){
  p = (p || "").toLowerCase();
  if (/dental|vision/.test(p)) return "Dental";
  if (/medicare|med supp/.test(p)) return "Medicare";
  if (/annuit|myga|fia/.test(p)) return "Annuity";
  if (/advisor|managed|401/.test(p)) return "Advisory";
  if (/securit/.test(p)) return "Securities";
  if (/life|svul|gul/.test(p)) return "Life";
  if (/long[- ]term care|\bltc\b/.test(p)) return "Long-Term Care";
  if (/group/.test(p)) return "Group Benefits";
  if (/health|aca|medical/.test(p)) return "Health";
  if (/plan/.test(p)) return "Financial Plan";
  if (/disab/.test(p)) return "Disability";
  return "Other";
}
/* DEPLOY4 CORE START — case state (FIX-011) + stuck benchmarks
   (FIX-018) + draft verify flags. Pure logic, no DOM; extracted
   verbatim by tests/deploy4-app.test.mjs. */
const CASE_STATE_OPTIONS = [
  ["AL","Alabama"],["AK","Alaska"],["AZ","Arizona"],["AR","Arkansas"],
  ["CA","California"],["CO","Colorado"],["CT","Connecticut"],["DE","Delaware"],
  ["DC","District of Columbia"],["FL","Florida"],["GA","Georgia"],["HI","Hawaii"],
  ["ID","Idaho"],["IL","Illinois"],["IN","Indiana"],["IA","Iowa"],
  ["KS","Kansas"],["KY","Kentucky"],["LA","Louisiana"],["ME","Maine"],
  ["MD","Maryland"],["MA","Massachusetts"],["MI","Michigan"],["MN","Minnesota"],
  ["MS","Mississippi"],["MO","Missouri"],["MT","Montana"],["NE","Nebraska"],
  ["NV","Nevada"],["NH","New Hampshire"],["NJ","New Jersey"],["NM","New Mexico"],
  ["NY","New York"],["NC","North Carolina"],["ND","North Dakota"],["OH","Ohio"],
  ["OK","Oklahoma"],["OR","Oregon"],["PA","Pennsylvania"],["PR","Puerto Rico"],
  ["RI","Rhode Island"],["SC","South Carolina"],["SD","South Dakota"],["TN","Tennessee"],
  ["TX","Texas"],["UT","Utah"],["VT","Vermont"],["VA","Virginia"],
  ["WA","Washington"],["WV","West Virginia"],["WI","Wisconsin"],["WY","Wyoming"]
];
function normCaseState(v){
  const t = String(v == null ? "" : v).trim().replace(/\.$/, "");
  if (!t) return "";
  const hit = CASE_STATE_OPTIONS.find(([code, name]) =>
    code === t.toUpperCase() || name.toLowerCase() === t.toLowerCase());
  return hit ? hit[0] : "";
}
function caseStateName(code){
  const hit = CASE_STATE_OPTIONS.find(([c]) => c === normCaseState(code));
  return hit ? hit[1] : "";
}
function caseStateSelectHTML(selected){
  const sel = normCaseState(selected);
  return '<option value=""' + (sel ? "" : " selected") + '>— Not set —</option>' +
    CASE_STATE_OPTIONS.map(([code, name]) =>
      '<option value="' + esc(code) + '"' + (code === sel ? " selected" : "") + '>' +
      esc(code) + " — " + esc(name) + "</option>").join("");
}
/* "Florida case" / "case in Florida" / "in FL" / "state is FL".
   Codes must be uppercase in the message, so ordinary words that
   happen to be codes ("in", "or", "me") never match. */
function parseCaseStatePhrase(text){
  const s = String(text || "");
  const explicit = s.match(/\bstate\s*(?:is|:|=)\s*([A-Za-z][A-Za-z .]{1,30})/i);
  if (explicit){
    const c = normCaseState(explicit[1].replace(/\b(case|license|application)\b.*$/i, ""));
    if (c) return c;
  }
  const names = CASE_STATE_OPTIONS.slice().sort((a, b) => b[1].length - a[1].length);
  for (const [code, name] of names){
    const n = name.replace(/ /g, "\\s+");
    if (new RegExp("\\b" + n + "\\s+(case|application|submission)\\b", "i").test(s) ||
        new RegExp("\\b(?:in|from)\\s+" + n + "\\b", "i").test(s)) return code;
  }
  const m = s.match(/\b(?:in|from)\s+([A-Z]{2})\b/) ||
            s.match(/\b([A-Z]{2})\s+(?:case|application|submission)\b/);
  return m ? normCaseState(m[1]) : "";
}
function importStateOf(raw){
  const t = String(raw == null ? "" : raw).trim();
  const code = normCaseState(t);
  return { code, invalid: !!t && !code };
}
/* FIX-018: stall benchmarks replicated from the server knowledge
   layer (_shared/knowledge-data.ts STALL_BENCHMARKS, Deploy 3) so
   the board Stuck KPI, the Stuck filter, card flags and the
   built-in assistant agree with Vera's findings. warnDays is the
   at-risk midpoint (Vera's "watch"); stuckDays is the upper bound
   the KPI counts. Basis: "app-age" ages from the app date (the
   case age field when no app date is carried); "last-touch" ages
   from the last recorded movement (updated_at when the cloud row
   carries it, else the age field). Prospect follows the server's
   prospect-aging check, which ages from the app date. */
const STALL_BENCHMARKS = [
  {stage:"Submitted", lines:["Life","Annuity","Disability","Long-Term Care","Group Benefits","Advisory","Financial Plan","Securities","Dental","Other"], warnDays:3, stuckDays:5, basis:"app-age"},
  {stage:"Submitted", lines:["Medicare","Health"], warnDays:7, stuckDays:14, basis:"app-age"},
  {stage:"With Carrier", lines:["Life"], warnDays:30, stuckDays:56, basis:"app-age"},
  {stage:"Underwriting", lines:["Life"], warnDays:30, stuckDays:56, basis:"app-age"},
  {stage:"With Carrier", lines:["Disability"], warnDays:21, stuckDays:42, basis:"app-age"},
  {stage:"Underwriting", lines:["Disability"], warnDays:21, stuckDays:42, basis:"app-age"},
  {stage:"With Carrier", lines:["Long-Term Care"], warnDays:28, stuckDays:56, basis:"app-age"},
  {stage:"Underwriting", lines:["Long-Term Care"], warnDays:28, stuckDays:56, basis:"app-age"},
  {stage:"With Carrier", lines:["Annuity"], warnDays:5, stuckDays:10, basis:"app-age"},
  {stage:"Underwriting", lines:["Annuity"], warnDays:5, stuckDays:10, basis:"app-age"},
  {stage:"Awaiting Funds", lines:["Life","Annuity","Advisory","Securities","Financial Plan"], warnDays:14, stuckDays:42, basis:"app-age"},
  {stage:"Deposited", lines:["all"], warnDays:2, stuckDays:5, basis:"last-touch"},
  {stage:"Delivery Pending", lines:["all"], warnDays:7, stuckDays:30, basis:"last-touch"},
  {stage:"Prospect", lines:["all"], warnDays:30, stuckDays:60, basis:"last-touch"}
];
const CASE_LINE_ALIASES = {medical:"Health", dental:"Dental",
  "dental / vision":"Dental", vision:"Dental", plan:"Financial Plan",
  ltc:"Long-Term Care"};
function caseLineOf(c){
  const t = String((c && c.type) || "").trim();
  if (t) return CASE_LINE_ALIASES[t.toLowerCase()] || t;
  return familyOf((c && (c.productCategory || c.product)) || "");
}
function bvDayMs(v){
  if (v instanceof Date) return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate());
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}
function bvTodayMs(today){
  const ms = bvDayMs(today);
  return ms === null ? bvDayMs(new Date()) : ms;
}
function caseAgeDays(c, today){
  const app = bvDayMs(c && (c.appDate || c.app_date));
  if (app !== null) return Math.round((bvTodayMs(today) - app) / 86400000);
  return c && typeof c.age === "number" && isFinite(c.age) ? c.age : null;
}
function caseLastTouchDays(c, today){
  const upd = bvDayMs(c && (c.updatedAt || c.updated_at));
  return upd === null ? null : Math.round((bvTodayMs(today) - upd) / 86400000);
}
function stallBenchmarkFor(c){
  const stage = statusOf(c), line = caseLineOf(c);
  const cands = STALL_BENCHMARKS.filter(b => b.stage === stage &&
    (b.lines.includes("all") || b.lines.includes(line)));
  cands.sort((a, b) =>
    (b.lines.includes("all") ? 0 : 1) - (a.lines.includes("all") ? 0 : 1) ||
    a.stuckDays - b.stuckDays);
  return cands[0] || null;
}
/* One stuck definition for the whole board (FIX-018): the manual
   flag still forces stuck, and past the stage/line benchmark a
   case is stuck on its own — unless a follow-up task is already
   scheduled (open task due today or later), which downgrades it
   exactly as Vera's findings do. Delivered/Declined/archived/
   deleted cases are never stuck. */
function isStuck(c, today){
  if (!c || c.archivedAt || c.deletedAt) return false;
  const stage = statusOf(c);
  if (stage === "Delivered" || stage === "Declined") return false;
  if (c.stuck) return true;
  const bench = stallBenchmarkFor(c);
  if (!bench) return false;
  const age = (bench.basis === "app-age" || stage === "Prospect")
    ? caseAgeDays(c, today)
    : (caseLastTouchDays(c, today) ?? caseAgeDays(c, today));
  if (age === null || age < bench.stuckDays) return false;
  const todayISO = new Date(bvTodayMs(today)).toISOString().slice(0, 10);
  const scheduled = (c.tasks || []).some(t =>
    !t.done && t.due && String(t.due).slice(0, 10) >= todayISO);
  return !scheduled;
}
/* Draft verify flags (Deploy 4 taste layer): the server may attach
   flags[] / warnings[] to a draft (on the response, the action, or
   its payload). Collect defensively from every plausible shape;
   rendering is amber verify styling and never blocks Confirm. */
function draftFlagsOf(){
  const out = [], seen = new Set();
  const push = v => {
    const t = typeof v === "string" ? v.trim()
      : v && typeof v === "object"
        ? String(v.text || v.message || v.label || "").trim() : "";
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  };
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 3) return;
    ["flags", "warnings"].forEach(k => {
      if (Array.isArray(o[k])) o[k].forEach(push);
      else if (typeof o[k] === "string") push(o[k]);
    });
    if (typeof o.flag === "string") push(o.flag);
    walk(o.payload, depth + 1); walk(o.draft, depth + 1); walk(o.action, depth + 1);
  };
  for (const a of arguments) walk(a, 0);
  return out;
}
function draftFlagsHTML(flags){
  const list = draftFlagsOf({flags: flags || []});
  if (!list.length) return "";
  return '<div class="draft-flags" role="note">' +
    '<div class="draft-flags-h">Verify before you confirm</div><ul>' +
    list.map(f => "<li>" + esc(f) + "</li>").join("") + "</ul></div>";
}
/* DEPLOY4 CORE END */
function caseVisible(c){
  if (c.archivedAt) return false;
  if (c.deletedAt) return false;
  if (filter === "All") return true;
  if (filter === "Stuck") return isStuck(c);
  if (filter === "Completed") return DONE.includes(statusOf(c));
  return statusOf(c) === filter;
}
function statusSums(rows){
  const one = rows.filter(c => !c.recurring).reduce((a,c) => a + myFyc(c), 0);
  const rec = rows.filter(c => c.recurring).reduce((a,c) => a + myFyc(c), 0);
  const st = rows.filter(c => isStuck(c)).length;
  return (one ? money(one) + " FYC" : "") + (rec ? (one ? " + " : "") + money(rec) + "/yr" : "") + (st ? ' \u00B7 <span class="sstuck">' + st + " stuck</span>" : "");
}
function renderFilters(){
  const lines = FILTER_LINES;
  const countFor = l => {
    if (l === "Deleted") return S.cases.filter(c => c.deletedAt).length;
    if (l === "Archived") return S.cases.filter(c => c.archivedAt && !c.deletedAt).length;
    if (l === "All") return S.cases.filter(c => !c.archivedAt && !c.deletedAt).length;
    if (l === "Stuck") return S.cases.filter(c => isStuck(c)).length;
    if (l === "Completed") return S.cases.filter(c => !c.archivedAt && !c.deletedAt && DONE.includes(statusOf(c))).length;
    return S.cases.filter(c => !c.archivedAt && !c.deletedAt && statusOf(c) === l).length;
  };
  const phaseDot = l => {
    for (let i = 0; i < BV_PHASES.length; i++) if (BV_PHASES[i].stages.includes(l)) return '<span class="rail-dot p' + i + '"></span>';
    return "";
  };
  /* $10M polish (AJ Dec 16): no filter wall — zero-count stages
     hide (All stages + the active filter always stay, so a filter
     can always be cleared); the row scrolls horizontally. */
  document.getElementById("filters").innerHTML = lines
    .map((l, i) => ({l, i, n: countFor(l)}))
    .filter(x => x.l === "All" || x.n > 0 || filter === x.l)
    .map(x =>
    '<button class="' + (filter===x.l ? "active" : "") + '" onclick="setFilterIdx(' + x.i + ')">' + phaseDot(x.l) + esc(x.l === "All" ? "All stages" : x.l) + (x.l === "All" ? "" : ' <span class="fcnt">' + x.n + '</span>') + '</button>').join("");
}
function setFilter(l){ filter = l; renderFilters(); renderCases(); }
/* Phase 2: filter buttons pass an index — handlers never carry
   interpolated strings (the labels are constants today; the rule
   holds when they stop being constants). */
const FILTER_LINES = ["All"].concat(INFLIGHT, ["Completed", "Declined", "Stuck", "Archived", "Deleted"]);
function setFilterIdx(i){ if (FILTER_LINES[i]) setFilter(FILTER_LINES[i]); }
function linePill(line){
  const cls = line==="Annuity" ? "ann" : line==="Advisory" ? "adv" : line==="Securities" ? "adv" : line==="Medicare" ? "med" : (line==="Health" || line==="Medical") ? "mdc" : (line==="Dental / Vision" || line==="Dental") ? "den" : (line==="Financial Plan" || line==="Plan") ? "pln" : line==="Disability" ? "mdc" : line==="Long-Term Care" ? "med" : line==="Group Benefits" ? "adv" : "";
  return '<span class="pill ' + cls + '">' + esc(line) + '</span>';
}
function renderCases(){
  if (!S.cases.length) {
    document.getElementById("caseRows").innerHTML = '<tr><td colspan="6" class="empty-cell">No cases yet. Import your book from a CSV, or tell Vera to add a case \u2014 the board fills in from there.</td></tr>';
    document.getElementById("caseList").innerHTML = '<div class="empty-cell">No cases yet. Import your book from a CSV, or tell Vera to add a case.</div>';
    return;
  }
  if (filter === "Archived") { renderArchived(); return; }
  if (filter === "Deleted") { renderDeleted(); return; }
  const psShown = document.getElementById("phaseSeg"); if (psShown) psShown.style.display = "";
  const groups = STATUSES
    .map(s => ({s, rows: S.cases.filter(c => statusOf(c) === s && caseVisible(c)).slice().sort((a,b) => b.age - a.age)}))
    .filter(g => g.rows.length || filter === g.s);
  const total = groups.reduce((a,g) => a + g.rows.length, 0);
  const flagOf = c => {
    const ot = openTasks(c).length;
    if (isStuck(c) && ot === 0) return '<span class="flag court">\u25CF<span class="ftxt"> carrier\u2019s court</span></span>';
    if (isStuck(c)) return '<span class="flag">\u25CF<span class="ftxt"> stuck</span></span>';
    if (ot) return '<span class="dim">' + ot + " open task" + (ot>1?"s":"") + '</span>';
    return "";
  };
  const tableRow = c => {
    return '<tr style="--gc:' + (STATUS_COLORS[statusOf(c)] || '#579bfc') + '">' +
      '<td><button type="button" class="case-open" aria-label="Open case ' + esc(bvLabel(c.who)) + '" onclick="event.stopPropagation();openCase(' + (+c.id || 0) + ')"><span class="who">' + esc(bvLabel(c.who)) + '</span>' + (c.sample ? '<span class="sample-tag">Sample</span>' : '') + (c.product ? '<span class="pname">' + esc(c.product) + '</span>' : '') + '</button></td>' +
      '<td data-label="Product">' + linePill(c.type) + (c.company ? '<span class="pname">' + esc(c.company) + '</span>' : '') + '</td>' +
      '<td data-label="Stage" class="stagec">' + esc(c.detail || statusOf(c)) + '</td>' +
      '<td data-label="Age" class="age ' + (c.age>7 && INFLIGHT.includes(statusOf(c)) ? "hot" : "") + '">' + esc(c.age) + 'd</td>' +
      '<td data-label="FYC" class="money">' + money(myFyc(c)) + (shareFractionOf(c) < 1 && c.fyc ? ' <span class="dim">my share of ' + money(c.fyc) + ' gross</span>' : '') + (c.recurring ? '<span class="dim">/yr</span>' : '') + '</td>' +
      '<td>' + flagOf(c) + '</td></tr>';
  };
  document.getElementById("caseRows").innerHTML = total ? groups.map(g =>
    '<tr class="srow-h" style="--gc:' + (STATUS_COLORS[g.s] || '#579bfc') + '"><td colspan="6"><span class="sgname">' + esc(g.s) + ' \u00B7 ' + g.rows.length + '</span><span class="sgmeta">' + statusSums(g.rows) + '</span></td></tr>' +
    (g.rows.length ? g.rows.map(tableRow).join("") + '<tr class="addrow"><td colspan="6"><button type="button" class="add-case-btn" aria-label="Add case" onclick="openVA()">+ Add case</button></td></tr>' : '<tr><td colspan="6" class="dim" style="padding:10px 8px 16px">No cases in this status.</td></tr>')
  ).join("") : '<tr><td colspan="6" class="dim" style="padding:18px 8px">Nothing here under this filter.</td></tr>';
  document.getElementById("caseList").innerHTML = total ? boardHTML(groups) : '<div class="dim" style="padding:18px 4px">Nothing here under this filter.</div>';
  applyPhonePhase();
}
/* ============ ARCHIVED VIEW (Dec 8, 2026) ============
   Archived cases live outside the pipeline: this list is the only
   place they show. Opening one reuses the case sheet, which offers
   Restore / Delete there instead of Archive / Delete. */
function archDate(c){ return new Date(c.archivedAt).toLocaleDateString("en-US", {month:"short", day:"numeric", year:"numeric"}); }
function archCard(c){
  const prod = [c.product || c.type, c.company].filter(Boolean).join(" \u00B7 ");
  return '<button type="button" class="bv-case arch-case" aria-label="Open case ' + esc(bvLabel(c.who)) + '" onclick="openCase(' + (+c.id || 0) + ')">' +
    '<span class="bv-who">' + esc(bvLabel(c.who)) + (c.sample ? '<span class="sample-tag">Sample</span>' : '') + '</span>' +
    '<span class="bv-amt">' + money(myFyc(c)) + (c.recurring ? '<span class="dim">/yr</span>' : '') + '<small>my FYC</small>' + (shareFractionOf(c) < 1 && c.fyc ? '<span class="dim"> of ' + money(c.fyc) + ' gross</span>' : '') + '</span>' +
    '<span class="bv-prod"><span class="bv-prod-t">' + esc(prod) + '</span><span class="bv-arch-date">Archived ' + esc(archDate(c)) + '</span></span></button>';
}
function renderArchived(){
  const arch = S.cases.filter(c => c.archivedAt && !c.deletedAt).slice()
    .sort((a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt));
  const ps = document.getElementById("phaseSeg"); if (ps) ps.style.display = "none";
  document.getElementById("caseRows").innerHTML = arch.length ? arch.map(c =>
    '<tr><td><button type="button" class="case-open" aria-label="Open case ' + esc(bvLabel(c.who)) + '" onclick="event.stopPropagation();openCase(' + (+c.id || 0) + ')"><span class="who">' + esc(bvLabel(c.who)) + '</span>' + (c.product ? '<span class="pname">' + esc(c.product) + '</span>' : '') + '</button></td>' +
    '<td data-label="Product">' + linePill(c.type) + (c.company ? '<span class="pname">' + esc(c.company) + '</span>' : '') + '</td>' +
    '<td data-label="Stage" class="stagec">Archived</td>' +
    '<td data-label="Age" class="age">' + archDate(c) + '</td>' +
    '<td data-label="FYC" class="money">' + money(myFyc(c)) + (c.recurring ? '<span class="dim">/yr</span>' : '') + '</td><td></td></tr>').join("")
    : '<tr><td colspan="6" class="dim" style="padding:18px 8px">Nothing archived yet.</td></tr>';
  document.getElementById("caseList").innerHTML = arch.length
    ? '<div class="arch-list">' + arch.map(archCard).join("") + '</div>'
    : '<div class="dim" style="padding:18px 4px">Nothing archived yet. Open a case and choose Archive to file it away \u2014 it stays restorable here.</div>';
}
/* ============ DELETED VIEW (Dec 8, 2026) ============
   Delete is a soft flag: c.deletedAt, an ISO timestamp (cloud column
   cases.deleted_at; null/absent = not deleted), exactly the shape of
   archivedAt. A deleted case leaves the board, the KPIs, the Tasks
   tab and the calendar, but every field and task is kept, and Bring
   back clears the flag — the case returns to the stage it was in (or
   to Archived, if it was archived when deleted). Only Delete forever
   removes the case outright: in cloud mode the case leaving S.cases
   is what the sync engine diffs into a tombstone + row delete. */
function delDate(c){ return new Date(c.deletedAt).toLocaleDateString("en-US", {month:"short", day:"numeric", year:"numeric"}); }
function delCard(c){
  const prod = [c.product || c.type, c.company].filter(Boolean).join(" \u00B7 ");
  const when = "Deleted " + delDate(c) + (c.deletedBy ? " \u00B7 by " + c.deletedBy : "");
  return '<button type="button" class="bv-case arch-case" aria-label="Open case ' + esc(bvLabel(c.who)) + '" onclick="openCase(' + (+c.id || 0) + ')">' +
    '<span class="bv-who">' + esc(bvLabel(c.who)) + (c.sample ? '<span class="sample-tag">Sample</span>' : '') + '</span>' +
    '<span class="bv-amt">' + money(myFyc(c)) + (c.recurring ? '<span class="dim">/yr</span>' : '') + '<small>my FYC</small>' + (shareFractionOf(c) < 1 && c.fyc ? '<span class="dim"> of ' + money(c.fyc) + ' gross</span>' : '') + '</span>' +
    '<span class="bv-prod"><span class="bv-prod-t">' + esc(prod) + '</span><span class="bv-arch-date">' + esc(when) + '</span></span></button>';
}
function renderDeleted(){
  const del = S.cases.filter(c => c.deletedAt).slice()
    .sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt));
  const ps = document.getElementById("phaseSeg"); if (ps) ps.style.display = "none";
  document.getElementById("caseRows").innerHTML = del.length ? del.map(c =>
    '<tr><td><button type="button" class="case-open" aria-label="Open case ' + esc(bvLabel(c.who)) + '" onclick="event.stopPropagation();openCase(' + (+c.id || 0) + ')"><span class="who">' + esc(bvLabel(c.who)) + '</span>' + (c.product ? '<span class="pname">' + esc(c.product) + '</span>' : '') + '</button></td>' +
    '<td data-label="Product">' + linePill(c.type) + (c.company ? '<span class="pname">' + esc(c.company) + '</span>' : '') + '</td>' +
    '<td data-label="Stage" class="stagec">Deleted</td>' +
    '<td data-label="Age" class="age">' + delDate(c) + '</td>' +
    '<td data-label="FYC" class="money">' + money(myFyc(c)) + (c.recurring ? '<span class="dim">/yr</span>' : '') + '</td><td></td></tr>').join("")
    : '<tr><td colspan="6" class="dim" style="padding:18px 8px">Nothing deleted.</td></tr>';
  document.getElementById("caseList").innerHTML = del.length
    ? '<div class="arch-list">' + del.map(delCard).join("") + '</div>'
    : '<div class="dim" style="padding:18px 4px">Nothing deleted. Open a case and choose Delete to move it here \u2014 it stays restorable until you delete it forever.</div>';
}
/* ============ v17 BOARD — phases, stage groups, two-axis cards ============
   Presentation only: same cases, same filter, same openCase() target.
   The table render above is unchanged (it still feeds #caseRows);
   this board is what is shown, at every width. */
/* bvLabel/bvLabelText: shared module app/bookview-pii.js (loaded above). */
const BV_FILE_CLOUD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18h9.5a4 4 0 0 0 .9-7.9A5.5 5.5 0 0 0 6.6 8.3 4.5 4.5 0 0 0 7 18z"/></svg>';
const BV_FILE_NONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke-dasharray="3.5 3.5"/></svg>';
function bvCard(c){
  const ot = openTasks(c).slice().sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")));
  const nx = ot[0];
  let ask, pill, tone;
  if (nx){
    ask = nx.t;
    if (nx.due){
      const d = daysUntil(nx.due);
      const dt = new Date(nx.due + "T12:00:00");
      pill = dt.toLocaleDateString("en-US", {weekday: "short"}) + ", " + dt.toLocaleDateString("en-US", {month: "short", day: "numeric"});
      tone = d <= 0 ? "urgent" : d <= 2 ? "soon" : "later";
    } else { pill = "No date"; tone = "closed"; }
  } else if (statusOf(c) === "Declined"){ ask = "Closed"; pill = c.age + "d"; tone = "closed"; }
  else if (isStuck(c)){ ask = c.detail || "No next step"; pill = "Stuck \u00B7 " + c.age + "d"; tone = "urgent"; }
  else { ask = c.detail || "No next step"; pill = c.age + "d"; tone = "closed"; }
  const prod = [c.product || c.type, c.company].filter(Boolean).join(" \u00B7 ");
  const file = c.docs
    ? '<span class="bv-file is-cloud" title="Case files in cloud storage">' + BV_FILE_CLOUD + 'Cloud</span>'
    : '<span class="bv-file" title="Case files not filed yet">' + BV_FILE_NONE + 'Not filed</span>';
  return '<button type="button" class="bv-case" aria-label="Open case ' + esc(bvLabel(c.who)) + '" onclick="openCase(' + (+c.id || 0) + ')">' +
    '<span class="bv-who">' + esc(bvLabel(c.who)) + (c.sample ? '<span class="sample-tag">Sample</span>' : '') + '</span>' +
    '<span class="bv-amt">' + money(myFyc(c)) + (c.recurring ? '<span class="dim">/yr</span>' : '') + '<small>my FYC</small>' + (shareFractionOf(c) < 1 && c.fyc ? '<span class="dim"> of ' + money(c.fyc) + ' gross</span>' : '') + '</span>' +
    '<span class="bv-prod"><span class="bv-prod-t">' + esc(prod) + '</span>' + file + '</span>' +
    '<span class="bv-task"><span class="bv-ask">' + esc(ask) + '</span><span class="bv-when ' + tone + '">' + esc(pill) + '</span></span></button>';
}
function boardHTML(groups){
  const byStatus = {};
  groups.forEach(g => { byStatus[g.s] = g.rows; });
  const html = BV_PHASES.map((ph, pi) => {
    const stages = ph.stages.map(s => {
      const rows = byStatus[s];
      if (!rows || (!rows.length && filter !== s)) return "";
      return '<div class="bv-stage' + (s === "Declined" ? " is-declined" : "") + '"><div class="bv-stage-name"><span>' + esc(s) + '</span><span class="bv-cnt">' + rows.length + '</span></div>' +
        (rows.length ? rows.map(bvCard).join("") : '<div class="dim" style="padding:2px 2px 10px;font-size:12.5px">No cases in this status.</div>') + '</div>';
    }).join("");
    if (!stages) return '<section class="bv-phase bv-phase-empty p' + pi + '" data-phase="' + pi + '"><h4>' + esc(ph.name) + '</h4><span>Nothing here</span></section>';
    const fyc = ph.stages.reduce((a, s) => a + (s === "Declined" ? 0 : (byStatus[s] || []).reduce((x, c) => x + myFyc(c), 0)), 0);
    return '<section class="bv-phase p' + pi + '" data-phase="' + pi + '"><div class="bv-phase-head"><h4>' + esc(ph.name) + '</h4><span class="bv-fyc">' + money(fyc) + ' FYC</span></div>' + stages + '</section>';
  }).join("");
  return '<div class="bv-phases">' + html + '</div>';
}
let phonePhase = null;
function setPhonePhase(i){ phonePhase = i; applyPhonePhase(); }
function applyPhonePhase(){
  const secs = Array.from(document.querySelectorAll("#caseList .bv-phase"));
  if (!secs.length) return;
  const target = secs.find(s => +s.dataset.phase === phonePhase) || secs[0];
  const tp = +target.dataset.phase;
  secs.forEach(s => s.classList.toggle("ph-on", s === target));
  document.querySelectorAll("#phaseSeg button").forEach(b => b.setAttribute("aria-pressed", +b.dataset.phase === tp ? "true" : "false"));
}
function renderProduction(){
  const grid = document.getElementById("commissionPhases");
  if (grid) {
    const notes = {
      Intake: "Nothing is submitted yet. Advance cases pay when the application goes in; delivery cases wait until delivery/deposit.",
      Processing: "Submitted does not automatically mean paid. Only advances marked received count as received.",
      Closing: "Awaiting Funds and Delivery Pending are still pending. Deposited/Delivered move to Production below."
    };
    grid.innerHTML = commissionPhaseSummary().map(ph => {
      const pct = v => ph.total > 0 ? Math.max(0, Math.min(100, v / ph.total * 100)) : 0;
      const advanceSub = ph.name === "Intake"
        ? "Pays when submitted"
        : money(ph.advanceReceived) + " received · " + money(ph.advanceExpected) + " not marked received";
      return '<article class="bv-comm-card" aria-label="' + esc(ph.name) + ' pending commission">' +
        '<div class="bv-comm-top"><h3>' + esc(ph.name) + '</h3><span class="bv-comm-count">' + ph.pending.length + ' pending case' + (ph.pending.length === 1 ? "" : "s") + '</span></div>' +
        '<div class="bv-comm-total">' + money(ph.total) + ' <small>pending my FYC</small></div>' +
        '<div class="bv-comm-bar" aria-hidden="true"><span class="advance" style="width:' + pct(ph.advance) + '%"></span><span class="delivery" style="width:' + pct(ph.delivery) + '%"></span><span class="unknown" style="width:' + pct(ph.unknown) + '%"></span></div>' +
        '<div class="bv-comm-row"><i class="advance"></i><span>Advance at submission<small>' + esc(advanceSub) + '</small></span><b>' + money(ph.advance) + '</b></div>' +
        '<div class="bv-comm-row"><i class="delivery"></i><span>Paid on delivery<small>Not paid until delivered/deposited</small></span><b>' + money(ph.delivery) + '</b></div>' +
        '<div class="bv-comm-row"><i class="unknown"></i><span>Timing not set<small>Set it in Edit or tell Vera</small></span><b>' + money(ph.unknown) + '</b></div>' +
        (ph.name === "Closing" && ph.earned.length ? '<div class="bv-comm-note"><b>' + money(ph.earnedTotal) + '</b> already deposited/delivered across ' + ph.earned.length + ' case' + (ph.earned.length === 1 ? "" : "s") + ' — counted in Production, not pending.</div>' : '<div class="bv-comm-note">' + esc(notes[ph.name]) + '</div>') +
        '</article>';
    }).join("");
  }
  const el = document.getElementById("production"); if (!el) return;
  const done = S.cases.filter(c => !c.archivedAt && !c.deletedAt && DONE.includes(statusOf(c)));
  const q = quarterOf({age: 0});
  const qDone = done.filter(c => quarterOf(c) === q);
  const mine = qDone.reduce((a,c) => a + myFyc(c), 0);
  const open = done.filter(c => !c.postDocs).length;
  el.innerHTML = '<h3>Production · ' + esc(q) + '</h3><p><b>' + money(mine) + ' my FYC</b> deposited/delivered · ' + qDone.length + ' case' + (qDone.length === 1 ? "" : "s") + (open ? ' · ' + open + ' awaiting post-delivery filing' : '') + '</p>';
}
function renderRenewals(){
  const el = document.getElementById("renewals"); if (!el) return;
  /* BV-18: same window as the KPI — overdue and beyond-day-30
     renewals never count here, and an empty window shows no
     stale "next" item. */
  const sorted = renewalsInWindow().sort((a,b) => String(a.date).localeCompare(String(b.date)));
  if (!sorted.length) { el.innerHTML = '<h3>Renewals — next 30 days</h3><p><b>0 renewals</b> in the next 30 days.</p>'; return; }
  const first = sorted[0];
  el.innerHTML = '<h3>Renewals — next 30 days</h3><p><b>' + sorted.length + ' renewal' + (sorted.length === 1 ? "" : "s") + '</b> · next ' + esc(bvLabel(first.who)) + ' · ' + esc(first.line) + ' · ' + esc(first.carrier) + ' · ' + esc(fmtDate(first.date)) + ' · ' + money(first.premium) + '/yr</p>';
}
/* ============ CASE SHEET + TASK STACK ============ */
let sheetCase = null;
/* BV-12: the open sheet must stay bound to the LIVE record.
   A refresh (reconcile adopt, board reload) replaces the case
   object in S.cases; without rebinding, sheet actions mutate the
   stale object and sync — which diffs S.cases — never sees them,
   while the pill still reports success. Rebind by server uuid
   when present (ids repeat across books), else by local id.
   A record that is gone (remote delete) closes the sheet: no
   editable stale object. An in-progress edit draft is detached
   (sheetDraft) and survives the swap; cancel then shows the
   refreshed record. */
function bvRebindSheet(){
  if (!sheetCase) return null;
  const live = (S.cases || []).find(c => c === sheetCase) ||
    (S.cases || []).find(c => sheetCase._uuid ? c._uuid === sheetCase._uuid
                                              : c.id === sheetCase.id);
  if (!live){
    sheetCase = null; sheetConfirm = null;
    sheetEditing = false; sheetDraft = null; sheetEditErr = "";
    const back = document.getElementById("sheetBack");
    if (back) back.classList.remove("open");
    return null;
  }
  if (live !== sheetCase){
    sheetCase = live;
    const back = document.getElementById("sheetBack");
    if (!sheetEditing && back && back.classList.contains("open")){
      const typed = document.getElementById("newTask");
      const typedVal = typed ? typed.value : "";
      renderSheet();
      if (typedVal){
        const again = document.getElementById("newTask");
        if (again) again.value = typedVal;
      }
    }
  }
  return sheetCase;
}
function openCase(id){
  sheetConfirm = null; sheetEditing = false; sheetDraft = null; sheetEditErr = "";
  sheetCase = S.cases.find(c => c.id === id);
  renderSheet();
  document.getElementById("sheetBack").classList.add("open");
}
function closeSheet(){ bvDetailOpen = false; document.getElementById("sheetBack").classList.remove("open"); sheetCase = null; sheetConfirm = null; sheetEditing = false; sheetDraft = null; sheetEditErr = ""; }
function dueLabel(t){
  if (!t.due) return "";
  const d = daysUntil(t.due);
  if (d < 0) return '<div class="due over">Overdue by ' + Math.abs(d) + 'd</div>';
  if (d === 0) return '<div class="due">Due today' + (t.dueTime ? " · " + fmtTime(t.dueTime) : "") + '</div>';
  return '<div class="due">Due in ' + d + 'd · ' + fmtDate(t.due) + (t.dueTime ? " · " + fmtTime(t.dueTime) : "") + '</div>';
}
function renderSheet(){
  const c = bvRebindSheet(); if (!c) return; /* BV-12 */
  const open = c.tasks.map((t,i) => ({t,i})).filter(x => !x.t.done);
  const done = c.tasks.map((t,i) => ({t,i})).filter(x => x.t.done);
  const taskRow = x =>
    '<label class="task ' + (x.t.done ? "done" : "") + '"><input type="checkbox" ' + (x.t.done ? "checked" : "") + (c.deletedAt ? " disabled" : "") +
    ' onchange="toggleTask(' + x.i + ')"><span><span class="t">' + esc(x.t.t) + '</span>' + (x.t.done ? "" : dueLabel(x.t)) + '</span>' +
    (c.deletedAt ? '' : '<button type="button" class="due-chip" aria-label="Edit due date and time" onclick="openTaskEditor(' + (+c.id || 0) + ',' + x.i + ');event.preventDefault();event.stopPropagation();">' + "Edit date" + '</button>') +
    (c.deletedAt ? '' : '<button type="button" class="task-x" title="Delete this task" aria-label="Delete task" onclick="deleteTask(' + x.i + ');event.preventDefault();event.stopPropagation();">\u00D7</button>') + '</label>';
  const splits = (c.splits || []).map(s => s.code + " \u00B7 " + s.pct + "%").join(", ");
  const rows = [
    ["Status", statusOf(c) + (c.detail ? " \u2014 " + c.detail : "")],
    ["Type", c.type || "\u2014"],
    c.company ? ["Company", c.company] : null,
    normCaseState(c.state) ? ["State", caseStateName(c.state) + " (" + normCaseState(c.state) + ")"] : null,
    (c.productCategory || c.product) ? ["Product", [c.productCategory, c.product].filter(Boolean).join(" \u00B7 ")] : null,
    ["App date", fmtDate(appDateOf(c)) + " \u00B7 " + c.age + " days in flight"],
    c.archivedAt ? ["Archived", archDate(c)] : null,
    c.deletedAt ? ["Deleted", delDate(c) + (c.deletedBy ? " \u00B7 by " + c.deletedBy : "") + " \u2014 use Bring back to restore it"] : null,
    c.size ? ["Case size", money(c.size)] : null,
    ["FYC (gross)", money(c.fyc || 0) + " gross \u00B7 my share " + (Math.round(shareFractionOf(c) * 1000000) / 10000) + "% \u2192 " + money(myFyc(c)) + " mine"],
    ["Commission timing", commissionTimingLabel(c)],
    splits ? ["Split with", splits] : null,
    c.exam ? ["Medical exam", fmtDate(c.exam)] : null,
    ["Case files", c.docs ? "\u2713 In cloud storage" : "Not filed yet"],
    DONE.includes(statusOf(c)) ? ["Post-delivery files", c.postDocs ? "\u2713 Stored in cloud" : "Not stored yet"] : null,
    c.funding ? ["Funding", c.funding] : null,
    c.waitingOn ? ["Waiting on", c.waitingOn] : null
  ].filter(Boolean);
  document.getElementById("sheet").innerHTML =
    '<button class="sheet-close" onclick="closeSheet()" aria-label="Close case">\u2715</button>' +
    '<h3>' + esc(bvLabel(c.who)) + (c.product ? ' \u2014 ' + esc(c.product) : '') + '</h3>' +
    (sheetEditing ? editFormHTML(c) : '<div class="dgrid">' + rows.map(r => '<div class="dk">' + esc(r[0]) + '</div><div>' + esc(r[1]) + '</div>').join("") + '</div>') +
    (isStuck(c) && open.length === 0 && !c.deletedAt
      ? '<div class="court-banner">\u23F3 This case is stalled with <b>no open tasks on your side</b> \u2014 the ball is in the carrier\u2019s court. A status call is the only move.</div>' : '') +
    '<div class="stack-lbl">Task stack \u2014 open (' + open.length + ')</div>' +
    (open.length ? open.map(taskRow).join("") : '<p class="dim" style="padding:6px 0">No open tasks.</p>') +
    (done.length ? '<div class="stack-lbl">Closed (' + done.length + ')</div>' + done.map(taskRow).join("") : '') +
    (c.deletedAt ? '' :
    '<div class="add-task"><input id="newTask" type="text" aria-label="Add a task to this case" placeholder="Add a task to this case\u2026" onkeydown="if(event.key===\'Enter\')addTask()">' +
    '<button class="btn" onclick="addTask()">Add</button></div>') +
    '<div class="sheet-actions" id="sheetActions">' + actionsHTML(c) + '</div>';
}
function toggleTask(i){
  if (!bvRebindSheet() || !sheetCase.tasks[i]) return; /* BV-12 */
  const t = sheetCase.tasks[i]; t.done = !t.done;
  if (openTasks(sheetCase).length || !isStuck(sheetCase)) { /* computed stuck clears itself as the case moves */ }
  save(); renderSheet(); renderCases(); renderKPIs(); renderTasks(); renderCalendar(); /* BV-19 */
}
/* Per-task delete (Dec 8, 2026): tasks had no remove control at all,
   so removing one meant reaching for the case Delete \u2014 the root
   cause of AJ's accidental case deletion. The \u00D7 sits on the task
   row itself, far from the case action row, and needs no confirm:
   it removes only that task, through the same save() path (cloud
   per-row task sync rides it). preventDefault in the row markup
   keeps the click from toggling the row's checkbox. */
function deleteTask(i){
  if (!bvRebindSheet() || !sheetCase.tasks[i]) return; /* BV-12 */
  sheetCase.tasks.splice(i, 1);
  save(); renderSheet(); renderCases(); renderKPIs(); renderTasks(); renderCalendar(); /* BV-19 */
}
function addTask(){
  const inp = document.getElementById("newTask");
  const v0 = inp.value.trim(); if (!v0) return;
  /* Typed-field privacy filter (Dec 23 review). */
  if (typeof bvFilterTyped !== "function") return;
  const f = bvFilterTyped(v0);
  if (!f.ok){ if (typeof bvTaskToast === "function") bvTaskToast("That was only an identifier, so there was nothing left to save"); return; }
  if (!bvRebindSheet()) return; /* BV-12 */
  sheetCase.tasks.push({t: f.text, done: false});
  inp.value = "";
  if (f.shortened && typeof bvTaskToast === "function") bvTaskToast("Name shortened to a label");
  save(); renderSheet(); renderCases(); renderTasks();
}
/* ============ CASE LIFECYCLE — archive / restore / delete (Dec 8, 2026) ============
   Archive is one flag: c.archivedAt, an ISO timestamp (cloud column
   cases.archived_at; null/absent = active). An archived case leaves
   the board, the KPIs and the Tasks tab, but every field and task is
   kept; Restore clears the flag and the case returns to the stage it
   was in. Delete is the same shape of flag — c.deletedAt (cloud
   column cases.deleted_at) — because an accidental delete must be
   recoverable (AJ, Dec 8: "I should be able to bring back 'History'
   cases, sometimes agents may close it accidentally"): the case
   leaves every surface exactly like an archived one, waits under
   Deleted, and Bring back clears the flag. Only Delete forever, from
   the Deleted view's sheet, removes the case and its task stack
   outright — in cloud mode the case leaving S.cases is what the sync
   engine diffs into a row delete (a tombstone is written first; the
   case's task rows cascade). Since FIX-006 the tombstone carries a
   full snapshot of the case + tasks, and History can recover it —
   no user-facing delete is truly permanent (AJ, Dec 8, 2026). A soft delete writes NO tombstone: the
   case never leaves S.cases. Calendar events and licenses are
   separate objects and are never touched by any of these actions. */
function refreshBoard(){ save(); renderKPIs(); renderFilters(); renderCases(); renderTasks(); renderCalendar(); }
/* In-app confirm (Dec 8, 2026): Archive/Delete used window.confirm,
   which automated browsers swallow and which looked cheap anyway.
   The action row now swaps to an inline question with explicit
   Archive/Delete + Cancel buttons — same gate, product-grade UI. */
let sheetConfirm = null;
function actionsHTML(c){
  if (sheetEditing) return '<button class="btn" onclick="saveEdit()">Save</button><button class="btn plain" onclick="cancelEdit()">Cancel</button>';
  if (sheetConfirm === "archive") return '<span class="sa-q">Archive ' + esc(bvLabel(c.who)) + '? It leaves the board and your numbers \u2014 find it under Archived to restore it.</span><button class="btn" onclick="archiveCase()">Archive</button><button class="btn plain" onclick="cancelSheetConfirm()">Cancel</button>';
  if (sheetConfirm === "delete") return '<span class="sa-q">Delete ' + esc(bvLabel(c.who)) + '? It leaves the board and your numbers \u2014 find it under Deleted to bring it back.</span><button class="btn danger-quiet" onclick="deleteCase()">Delete</button><button class="btn plain" onclick="cancelSheetConfirm()">Cancel</button>';
  if (sheetConfirm === "deleteForever") return '<span class="sa-q">Delete ' + esc(bvLabel(c.who)) + ' forever? It leaves the board and Deleted \u2014 but History keeps a recoverable copy of the case and its tasks, so you can bring it back from there.</span><button class="btn danger-quiet" onclick="deleteForeverCase()">Delete forever</button><button class="btn plain" onclick="cancelSheetConfirm()">Cancel</button>';
  if (c.deletedAt)
    return '<button class="btn plain" onclick="bringBackCase()">Bring back</button><button class="btn danger-quiet" onclick="askSheetConfirm(\'deleteForever\')">Delete forever</button>';
  return c.archivedAt
    ? '<button class="btn plain edit-btn" onclick="startEdit()">Edit</button><button class="btn plain" onclick="restoreCase()">Restore</button><button class="btn danger-quiet" onclick="askSheetConfirm(\'delete\')">Delete case</button>'
    : '<button class="btn plain edit-btn" onclick="startEdit()">Edit</button><button class="btn plain" onclick="askSheetConfirm(\'archive\')">Archive</button><button class="btn danger-quiet" onclick="askSheetConfirm(\'delete\')">Delete case</button>';
}
function askSheetConfirm(kind){ sheetConfirm = kind; document.getElementById("sheetActions").innerHTML = actionsHTML(sheetCase); }
function cancelSheetConfirm(){ sheetConfirm = null; document.getElementById("sheetActions").innerHTML = actionsHTML(sheetCase); }
function archiveCase(){
  if (!bvRebindSheet()) return; /* BV-12 */
  sheetCase.archivedAt = new Date().toISOString();
  closeSheet(); refreshBoard();
}
function restoreCase(){
  if (!bvRebindSheet()) return; /* BV-12 */
  delete sheetCase.archivedAt;
  closeSheet(); refreshBoard();
}
function deleteCase(){
  if (!bvRebindSheet()) return; /* BV-12 */
  sheetCase.deletedAt = new Date().toISOString();
  /* who deleted it, when the app knows: cloud mode exposes the
     signed-in user on window.BV (demo mode has no identity, so the
     Deleted view simply omits it). Session-local garnish \u2014 the
     deleted_at column is the synced fact. */
  if (window.BV && window.BV.user && window.BV.user.email) sheetCase.deletedBy = window.BV.user.email;
  closeSheet(); refreshBoard();
}
function bringBackCase(){
  if (!bvRebindSheet()) return; /* BV-12 */
  delete sheetCase.deletedAt;
  delete sheetCase.deletedBy;
  closeSheet(); refreshBoard();
}
function deleteForeverCase(){
  if (!bvRebindSheet()) return; /* BV-12 */
  const id = sheetCase.id;
  /* FIX-006 (Dec 10, 2026): no delete is truly permanent. Stash a
     full snapshot of the case + tasks before it leaves S.cases; the
     cloud sync attaches it to the tombstone row, and History's
     Recover button re-inserts from it. The stash lives in
     localStorage so it survives the sync debounce and a reload. */
  try {
    const stash = JSON.parse(localStorage.getItem(bvCacheKey("bvDeletedSnapshots")) || "{}");
    stash[sheetCase._uuid || sheetCase.who] = JSON.parse(JSON.stringify(sheetCase));
    localStorage.setItem(bvCacheKey("bvDeletedSnapshots"), JSON.stringify(stash));
  } catch (e) { botText("Deletion stopped: local recovery snapshot could not be stored."); return; }
  S.cases = S.cases.filter(c => c.id !== id);
  closeSheet(); refreshBoard();
}

/* ============ DROPDOWN VOCABULARY (FIX-007 seeds + FIX-008 editable) ====
   Dec 10, 2026 (Deploy 2). Canonical seed lists from the Dec 8 dropdown
   research replace book-derived options (which inherited free-text junk
   like Funding "Pending" / Waiting on "UW"). Every book starts from the
   seeds; an agent can add / rename / remove options per list ("Manage
   options…" in each dropdown) and only the customized lists are stored
   (per book, cloud-synced via bookview-cloud.js into public.book_options;
   localStorage in demo/local mode). Untouched books store nothing.
   Legacy values (type "Medical" / "Dental" / "Plan", funding "Pending",
   waiting-on "UW", …) are never rewritten: the case's current value is
   always present and pre-selected in its dropdown, so an untouched
   Edit → Save is byte-identical. New picks use the new words.
   Product is two fields: Product category (curated per type) + Product
   name (free text, learned suggestions) — carrier product names are
   proprietary and a closed list would always be wrong. */
const VOCAB_SEEDS = {
  /* Taxonomy adopted Dec 16, 2026: the 10 case types. Legacy
     Long-Term Care / Group Benefits cases keep their stored word
     (selectable as the current value); new writes use these. */
  type: ["Life","Annuity","Advisory","Medicare","Health","Dental","Disability","Financial Plan","Securities","Other"],
  detail: {
    /* Adopted starters (Dec 16, 2026) lead each list; the richer
       FIX-007 options follow — nothing an agent could pick before
       was removed. */
    "Prospect": ["Application taken","Fact-find pending","Awaiting signature","Discovery Scheduled","Discovery Held","Fact-Finder Completed","Illustration Presented","Illustration Signed","Proposal Presented","Awaiting Client Decision"],
    "Submitted": ["Sent to carrier","Awaiting carrier receipt","Application Submitted","Received by Carrier","In Good Order","NIGO — Requirements Outstanding","Suitability Review","Best-Interest Review","Appointment / Licensing Pending","Submitted — Awaiting Interview"],
    "With Carrier": ["Requirements outstanding","Exam scheduled","Awaiting APS","Awaiting labs","Interview Pending","Exam Pending","APS Pending","Labs Pending","Premium Pending","Suitability Pending","NIGO Correction Pending"],
    "Underwriting": ["With underwriter","Additional info requested","Phone Interview Scheduled","Phone Interview Completed","Paramed Exam Scheduled","Paramed Exam Completed","Labs Pending","APS Ordered","APS Received","Underwriter Review"],
    "Awaiting Funds": ["Awaiting rollover","Awaiting 1035","Awaiting check","Check Pending","EFT / Bank Draft Pending","1035 Exchange Requested","Transfer / Rollover Requested","Awaiting Surrendering Carrier","Awaiting Custodian / TPA","CD / Brokerage Transfer Pending","Partial Funds Received"],
    "Deposited": ["Funds received","Funds Received & Applied","Premium Deposited","Transfer Completed","Account Funded","Contract Issued","Initial Deposit Confirmed","Awaiting Issue"],
    "Delivery Pending": ["Pending signatures","Delivery scheduled","Issued — Awaiting Delivery","Delivery Requirements Outstanding","Delivery Receipt Pending","Statement of Health Pending","Amendment Pending","Revised Illustration Pending","Premium Due at Delivery","eDelivery Sent — Awaiting Signature"],
    "Delivered": ["Complete","Delivered & Accepted","Placed — In Force","Delivery Receipt Signed","All Delivery Requirements Received","Contract Delivered","Account Opened & Funded","In Free-Look Period"],
    /* Declined outcomes are NOT synonyms to carriers — each is its own
       detail (research §1). Stage name itself is unchanged (taxonomy
       rename not picked yet). */
    "Declined": ["Declined by carrier","Withdrawn by client","Postponed by Carrier","Not Taken","Offer Not Accepted","Incomplete — Requirements Not Received","Cancelled Before Issue","Client Declined — No Longer Interested"]
  },
  company: ["Allianz Life","Athene","Corebridge Financial","Equitable","Jackson","Lincoln Financial","MassMutual","National Life Group","Nationwide","New York Life","Northwestern Mutual","Pacific Life","Principal","Protective","Prudential"],
  productCategory: {
    "Life": ["Term","Whole Life","IUL","GUL","UL","VUL","Final Expense","Single Premium Life","Survivorship","Other"],
    "Annuity": ["FIA","MYGA","Fixed Annuity","SPIA","DIA","VA","RILA","Other"],
    "Medicare": ["Medicare Advantage","Medicare Supplement","Part D (PDP)","Other"],
    "Health": ["ACA / Marketplace","Off-Exchange Individual","Short-Term Medical","Other"],
    "Dental": ["Dental","Vision","Dental / Vision Combo"],
    "Disability": ["Individual Disability","Group Disability","Business Overhead Expense","Other"],
    "Long-Term Care": ["Traditional LTC","Hybrid / Asset-Based LTC","LTC Rider","Other"],
    "Group Benefits": ["Group Health","Group Life","Group Dental / Vision","Group Disability","Voluntary Benefits","Other"]
    /* Advisory / Securities / Financial Plan / Other: no category
       dropdown — product name free text only (research §5). */
  },
  funding: ["New money","Rollover","1035 exchange","Transfer","Existing funds","New Money / Cash","Check","EFT / Bank Draft","1035 Exchange","IRA Transfer / Rollover","401(k) / Qualified Plan Rollover","Non-Qualified Transfer","Existing Cash Value","CD Maturity","Brokerage / Mutual Fund Transfer"],
  waitingOn: ["Client","Carrier","Exam","Underwriter","Agent","Exam Company","Medical Records / APS Provider","Surrendering Carrier / Custodian","Third-Party Administrator (TPA)"]
};
/* Legacy type words → new canonical word, for NEW writes only (Vera /
   fallback / import). Stored cases keep their stored value. */
const TYPE_ALIASES = {"medical":"Health","dental / vision":"Dental","plan":"Financial Plan","ltc":"Long-Term Care","long term care":"Long-Term Care","group":"Group Benefits"};
function canonCaseType(v){
  const t = String(v || "").trim();
  const hit = VOCAB_SEEDS.type.find(x => x.toLowerCase() === t.toLowerCase());
  if (hit) return hit;
  return TYPE_ALIASES[t.toLowerCase()] || null;
}
/* Customized lists only: {type:[…], detail:{Stage:[…]}, company:[…],
   productCategory:{Type:[…]}, funding:[…], waitingOn:[…]}.
   Cloud mode: bookview-cloud.js loads/saves this via bvVocabLoad /
   window.bvVocabPersist. Local/demo: localStorage. */
/* Stored free-text defense (Dec 27 critical fix): every typed
   field that persists passes the privacy filter + a length cap.
   Returns null when blocked (identifier / filter missing). */
function bvStoredField(v, max){
  const raw = String(v == null ? "" : v).trim();
  if (!raw) return "";
  if (typeof bvFilterStored === "function"){
    const r = bvFilterStored(raw, max || 120);
    if (typeof r === "string") return r ? r : null;
    return r && r.ok ? r.text : null;
  }
  if (typeof bvFilterTyped !== "function") return null;
  const f = bvFilterTyped(raw.slice(0, 8000));
  if (!f.ok) return null;
  return f.text.trim().slice(0, max || 120);
}
window.bvStoredField = bvStoredField;
let vocabCustom = {};
try { vocabCustom = JSON.parse(localStorage.getItem(bvCacheKey("bvVocabOptions")) || "{}") || {}; } catch(e){ vocabCustom = {}; }
function vocabCleanList(v){
  if (!Array.isArray(v)) return null;
  const out = [], seen = new Set();
  v.forEach(x => { const t = bvStoredField(x, 120) || "";
    if (t && !seen.has(t.toLowerCase())){ seen.add(t.toLowerCase()); out.push(t); } });
  return out.length ? out : null;
}
function vocabCleanCustom(raw){
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  /* Taxonomy migration for stored custom lists (Dec 16, 2026):
     a customized detail list keyed "Pending" becomes the
     "With Carrier" list (merged if both exist), a customized
     productCategory keyed "Dental / Vision" becomes "Dental",
     and legacy type words inside a customized type list map to
     the adopted words. Runs on every load; the migrated shape
     persists on the next save. */
  try {
    if (raw.detail && typeof raw.detail === "object" && raw.detail["Pending"]){
      raw = Object.assign({}, raw, {detail: Object.assign({}, raw.detail)});
      const legacy = raw.detail["Pending"]; delete raw.detail["Pending"];
      const cur = raw.detail["With Carrier"];
      raw.detail["With Carrier"] = Array.isArray(cur)
        ? cur.concat((Array.isArray(legacy) ? legacy : []).filter(
            x => !cur.some(y => String(y).toLowerCase() === String(x).toLowerCase())))
        : legacy;
    }
    if (raw.productCategory && typeof raw.productCategory === "object" &&
        raw.productCategory["Dental / Vision"] && !raw.productCategory["Dental"]){
      raw = Object.assign({}, raw, {productCategory: Object.assign({}, raw.productCategory)});
      raw.productCategory["Dental"] = raw.productCategory["Dental / Vision"];
      delete raw.productCategory["Dental / Vision"];
    }
    if (Array.isArray(raw.type)){
      raw = Object.assign({}, raw, {type: raw.type.map(x =>
        ({"medical":"Health","dental / vision":"Dental","plan":"Financial Plan"})[
          String(x).trim().toLowerCase()] || x)});
    }
  } catch(e){ /* migration is best-effort; seeds still apply */ }
  ["type","company","funding","waitingOn"].forEach(k => {
    const l = vocabCleanList(raw[k]); if (l) out[k] = l;
  });
  ["detail","productCategory"].forEach(k => {
    if (raw[k] && typeof raw[k] === "object"){
      const sub = {};
      Object.keys(raw[k]).forEach(sk => { const l = vocabCleanList(raw[k][sk]); if (l) sub[sk] = l; });
      if (Object.keys(sub).length) out[k] = sub;
    }
  });
  return out;
}
vocabCustom = vocabCleanCustom(vocabCustom);
/* Phase 2 (audit Top 10 #5): when bookview-cloud.js switches the
   cache scope to a signed-in user+book, the dropdown vocabulary
   reloads from THAT book's scoped cache (seeds when none) — a new
   book never inherits the previous book's words. The server copy
   (bvVocabLoad) then overwrites it when one exists. */
function bvVocabReloadScoped(){
  try { vocabCustom = vocabCleanCustom(JSON.parse(localStorage.getItem(bvCacheKey("bvVocabOptions")) || "{}")); }
  catch(e){ vocabCustom = {}; }
  bvPublishPiiAllow();
}
function vocabSeedList(field, sub){
  if (field === "detail") return (VOCAB_SEEDS.detail[sub] || []).slice();
  if (field === "productCategory") return (VOCAB_SEEDS.productCategory[sub] || []).slice();
  return (VOCAB_SEEDS[field] || []).slice();
}
/* The list an agent sees: their customized list if they made one,
   else the seed. Company also appends learned book values (seed is a
   suggestion list, never closed — research §7). */
/* Custom carriers are domain phrases too: publish them to the
   PII allowlist so "Acme Mutual Jane Doe" masks the carrier and
   still redacts the name (Dec 23 review). */
function bvPublishPiiAllow(){
  try {
    const co = (vocabCustom && Array.isArray(vocabCustom.company)) ? vocabCustom.company : [];
    window.bvPiiAllowExtra = co.slice();
  } catch(e){}
}
bvPublishPiiAllow();
function vocabList(field, sub){
  let custom = null;
  if (field === "detail" || field === "productCategory")
    custom = vocabCustom[field] && vocabCustom[field][sub];
  else custom = vocabCustom[field];
  const base = custom ? custom.slice() : vocabSeedList(field, sub);
  if (field === "company"){
    const have = new Set(base.map(x => x.toLowerCase()));
    efBookValues(o => o.company).forEach(v => {
      if (!have.has(v.toLowerCase())){ have.add(v.toLowerCase()); base.push(v); }
    });
  }
  return base;
}
function vocabIsCustom(field, sub){
  if (field === "detail" || field === "productCategory")
    return !!(vocabCustom[field] && vocabCustom[field][sub]);
  return !!vocabCustom[field];
}
function vocabReadOnly(){
  return document.body.classList.contains("bv-ro") ||
    (typeof window.bvVocabReadOnly === "function" && window.bvVocabReadOnly());
}
function vocabPersist(){
  try { localStorage.setItem(bvCacheKey("bvVocabOptions"), JSON.stringify(vocabCustom)); } catch(e){}
  bvPublishPiiAllow();
  if (typeof window.bvVocabPersist === "function") window.bvVocabPersist(vocabCustom);
}
/* Pure list edits (tested): return the new list or null when invalid.
   Rename/remove never touch stored case values — cases keep the word
   they were saved with; it stays selectable as the current value. */
function vocabAddOption(list, value){
  const v = bvStoredField(value, 120); if (v === null) return null;
  if (!v || list.some(x => x.toLowerCase() === v.toLowerCase())) return null;
  return list.concat([v]);
}
function vocabRenameOption(list, i, value){
  const v = bvStoredField(value, 120); if (v === null) return null;
  if (!v || i < 0 || i >= list.length) return null;
  if (list.some((x, j) => j !== i && x.toLowerCase() === v.toLowerCase())) return null;
  const out = list.slice(); out[i] = v; return out;
}
function vocabRemoveOption(list, i){
  if (i < 0 || i >= list.length || list.length <= 1) return null;
  return list.filter((_, j) => j !== i);
}
function vocabSetList(field, sub, list){
  if (field === "detail" || field === "productCategory"){
    vocabCustom[field] = vocabCustom[field] || {};
    if (list) vocabCustom[field][sub] = list; else delete vocabCustom[field][sub];
    if (!Object.keys(vocabCustom[field]).length) delete vocabCustom[field];
  } else {
    if (list) vocabCustom[field] = list; else delete vocabCustom[field];
  }
  vocabPersist();
}
/* ---- Manage options editor (one list at a time) ---- */
let vocabManage = null; /* {field, sub, title} */
const VOCAB_TITLES = {type:"Type", detail:"Stage detail", company:"Company",
  productCategory:"Product category", funding:"Funding", waitingOn:"Waiting on"};
function openVocabManage(field, sub){
  vocabManage = {field: field, sub: sub || "",
    title: VOCAB_TITLES[field] + (sub ? " — " + sub : "")};
  renderVocabManage("");
  document.getElementById("vocabBack").classList.add("open");
}
function closeVocabManage(){
  vocabManage = null;
  document.getElementById("vocabBack").classList.remove("open");
  if (sheetEditing) renderSheet(); /* dropdowns pick up the new lists */
}
function renderVocabManage(err){
  if (!vocabManage) return;
  const ro = vocabReadOnly();
  /* Company editor edits the seed/custom base only — learned book
     values are appended at render time and are not removable here. */
  const base = (vocabManage.field === "company" && !vocabIsCustom("company"))
    ? VOCAB_SEEDS.company.slice()
    : (vocabManage.field === "company"
        ? (vocabCustom.company || []).slice()
        : vocabList(vocabManage.field, vocabManage.sub));
  const rows = base.map((v, i) =>
    '<div class="vo-row"><input class="ef-in" value="' + esc(v) + '"' +
    (ro ? " disabled" : ' onchange="vocabRename(' + i + ',this.value)"') +
    ' aria-label="Option ' + (i + 1) + '">' +
    (ro ? "" : '<button class="btn plain" onclick="vocabRemove(' + i + ')">Remove</button>') +
    '</div>').join("");
  document.getElementById("vocabSheet").innerHTML =
    '<button class="sheet-close" onclick="closeVocabManage()" aria-label="Close">&times;</button>' +
    '<h3>Manage options — ' + esc(vocabManage.title) + '</h3>' +
    '<p class="meta">' + (ro
      ? "You have view-only access to this book, so these options are read-only."
      : "These are your book's words for this dropdown — Vera uses them too. Renaming or removing an option never changes cases already saved with it.") + '</p>' +
    '<div class="vo-list">' + rows + '</div>' +
    (ro ? "" :
      '<div class="vo-add"><input class="ef-in" id="voNew" aria-label="New option" placeholder="New option" ' +
      'onkeydown="if(event.key===\'Enter\')vocabAdd()">' +
      '<button class="btn" onclick="vocabAdd()">Add</button></div>' +
      (vocabIsCustom(vocabManage.field, vocabManage.sub)
        ? '<p class="vo-note"><button class="btn plain" onclick="vocabReset()">Reset to the standard list</button></p>' : "")) +
    '<div class="vo-err' + (err ? " show" : "") + '">' + esc(err || "") + '</div>';
}
function vocabCurrentBase(){
  if (vocabManage.field === "company")
    return vocabIsCustom("company") ? (vocabCustom.company || []).slice()
                                     : VOCAB_SEEDS.company.slice();
  return vocabList(vocabManage.field, vocabManage.sub);
}
function vocabAdd(){
  if (!vocabManage || vocabReadOnly()) return;
  const el = document.getElementById("voNew");
  const next = vocabAddOption(vocabCurrentBase(), el ? el.value : "");
  if (!next) return renderVocabManage("That option is empty or already in the list.");
  vocabSetList(vocabManage.field, vocabManage.sub, next);
  renderVocabManage("");
}
function vocabRename(i, value){
  if (!vocabManage || vocabReadOnly()) return;
  const next = vocabRenameOption(vocabCurrentBase(), i, value);
  if (!next) return renderVocabManage("Options can't be empty or repeat another option.");
  vocabSetList(vocabManage.field, vocabManage.sub, next);
  renderVocabManage("");
}
function vocabRemove(i){
  if (!vocabManage || vocabReadOnly()) return;
  const next = vocabRemoveOption(vocabCurrentBase(), i);
  if (!next) return renderVocabManage("A dropdown needs at least one option.");
  vocabSetList(vocabManage.field, vocabManage.sub, next);
  renderVocabManage("");
}
function vocabReset(){
  if (!vocabManage || vocabReadOnly()) return;
  vocabSetList(vocabManage.field, vocabManage.sub, null);
  renderVocabManage("");
}

/* ============ CASE EDIT — manual editing in the sheet (Dec 8, 2026) ============
   AJ: "we need to give them the ability to edit/update their cases
   manually." The sheet was display-only, so a mislabeled case (Vera's
   "S T. K. 25") could not be fixed anywhere. Edit swaps the fact grid
   for a form over a DRAFT copy — every keystroke lands in the draft,
   never the case — so Cancel truly discards and re-renders (task
   toggles, split add/remove) can't lose typed work. Save validates,
   writes the case, and goes through the same save() path as every
   other mutation (localStorage locally; bookview-cloud.js wraps
   window.save in cloud mode, and every field below is already in
   casePayload: label/status/detail/type/company/product, app_date
   via age, fyc, my_share, case_size, exam_date, docs_in_cloud,
   post_delivery_docs, funding_source, waiting_on, splits).
   App date is edited as a date and stored back as age — the model
   carries age, and both converters derive the date from it.
   Archive state is NOT a form field: it stays with Archive/Restore.
   Errors are a plain inline line in the form — no native pop-ups. */
let sheetEditing = false;
let sheetDraft = null;
let sheetEditErr = "";
const LABEL_RE = /^(?:\d{1,5}\.?\s+[A-Za-z][A-Za-z'’-]*\s+[A-Za-z]\.?\s+[A-Za-z]\.?|\d{1,5}\.?\s+[A-Za-z][A-Za-z'’-]*\s+[A-Za-z]\.?|[A-Za-z][A-Za-z'’-]*\s+[A-Za-z]\.?\s+[A-Za-z]\.?\s+\d{1,5}|[A-Za-z][A-Za-z'’-]*\s+[A-Za-z]\.?\s+\d{1,5})$/;
/* AJ (Dec 8, 2026): "they should all be dropdowns — makes it easy to
   choose." Every Edit field whose value comes from a known or
   vocabulary is a <select>: FIX-007 canonical seeds (or the agent's
   FIX-008 customized lists) for Type / Stage detail (per stage) /
   Company (+ learned book values) / Product category (per type) /
   Funding / Waiting on; product NAME stays free text with learned
   suggestions; split codes
   over the codes the book already splits with. Each of those also
   carries the case's current value (always present, always
   pre-selected, even when no list contains it) and an "Other…" entry
   that reveals a text input whose value is saved verbatim. Picking a
   value writes the same string the old text input wrote — a select is
   just a chooser; the cloud payload is unchanged. */
let efOther = {}; /* vocab fields currently in "Other…" free-text mode (UI-only, per edit session) */
function efBookValues(fn){
  const seen = new Set();
  (S.cases || []).forEach(c => { const v = String(fn(c) || "").trim(); if (v) seen.add(v); });
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}
function efSplitCodes(){
  const seen = new Set();
  (S.cases || []).forEach(c => (c.splits || []).forEach(s => { const v = String(s.code || "").trim(); if (v) seen.add(v); }));
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}
function efOptions(values, current, withOther, otherOn, manage){
  const v = String(current || "");
  let h = '<option value=""' + (!otherOn && v === "" ? " selected" : "") + '>\u2014</option>';
  values.forEach(val => { h += '<option value="' + esc(val) + '"' + (!otherOn && val === v ? " selected" : "") + '>' + esc(val) + '</option>'; });
  if (!otherOn && v !== "" && values.indexOf(v) === -1)
    h += '<option value="' + esc(v) + '" selected>' + esc(v) + '</option>';
  if (withOther) h += '<option value="__other__"' + (otherOn ? " selected" : "") + '>Other\u2026</option>';
  /* FIX-008: every managed dropdown carries its editor entry. Viewers
     see it too — the editor opens read-only for them. */
  if (manage) h += '<option value="__manage__">Manage options\u2026</option>';
  return h;
}
function efVocabHTML(k, values, ph, manageField, manageSub){
  const other = !!efOther[k];
  /* Phase 2: k/manageField are code constants; manageSub is book
     data (stage/type), so it is derived in editVocab, never
     interpolated into the handler. */
  let h = '<select class="ef-in" onchange="editVocab(\'' + k + '\',this.value,\'' +
    (manageField || "") + '\')">' +
    efOptions(values, sheetDraft[k], true, other, !!manageField) + '</select>';
  if (other) h += '<input class="ef-in ef-other" id="efOther-' + esc(k) + '" type="text" aria-label="' + esc(ph) + '" placeholder="' + esc(ph) + '" value="' + esc(sheetDraft[k]) + '" oninput="editField(\'' + k + '\',this.value)">';
  return h;
}

/* Stage detail custom dropdown. Delivery Pending / Delivered are
   STATUSES (taxonomy Dec 16), not details — AJ looked for them in
   this menu, so the menu now carries a "Move to stage" section:
   picking one advances the case status (full cycle incl. Delivery
   Pending -> Delivered) and seeds that stage's first detail. */
let bvDetailOpen = false;
function bvDetailHTML(){
  const d = sheetDraft, vals = vocabList("detail", d.status);
  const cur = efOther.detail ? "Other…" : (d.detail || "—");
  let h = '<div class="bv-dd"><button type="button" class="bv-dd-btn" id="bvDetailBtn" aria-haspopup="listbox" aria-expanded="' + bvDetailOpen + '" onclick="bvDetailToggle(event)">' + esc(cur) + '</button>';
  if (bvDetailOpen){
    h += '<div class="bv-dd-menu" role="listbox" aria-label="Stage detail" onkeydown="bvDetailKey(event)">';
    const item = (label, fn, checked, cls) =>
      '<button type="button" role="option" aria-selected="' + !!checked + '" class="bv-dd-item' + (cls ? " " + cls : "") + '" onclick="' + fn + '"><span class="ck">' + (checked ? "✓" : "") + '</span><span>' + esc(label) + '</span></button>';
    /* Forward flow first: Delivery Pending / Delivered visible
       without scrolling the detail list. Moving back stays on the
       Status field above. Declined is an outcome, listed last. */
    const fwd = STATUSES.slice(STATUSES.indexOf(d.status) + 1).filter(st => st !== "Declined");
    if (fwd.length || d.status !== "Declined"){
      h += '<div class="bv-dd-head">Move to stage</div>';
      fwd.forEach(st => {
        h += item(st, "bvDetailMove(this.dataset.v)", false, "move").replace('class="bv-dd-item move"', 'class="bv-dd-item move" data-v="' + esc(st) + '"');
      });
      if (d.status !== "Declined")
        h += item("Declined", "bvDetailMove(this.dataset.v)", false, "move").replace('class="bv-dd-item move"', 'class="bv-dd-item move" data-v="Declined"');
      h += '<div class="bv-dd-sep"></div>';
    }
    h += '<div class="bv-dd-head">' + esc(d.status) + ' details</div>';
    h += item("—", "bvDetailPick('')", !efOther.detail && !d.detail);
    vals.forEach(v => { h += item(v, "bvDetailPick(this.dataset.v)", !efOther.detail && d.detail === v).replace('class="bv-dd-item"', 'class="bv-dd-item" data-v="' + esc(v) + '"'); });
    if (!efOther.detail && d.detail && vals.indexOf(d.detail) === -1)
      h += item(d.detail, "bvDetailPick(this.dataset.v)", true).replace('class="bv-dd-item"', 'class="bv-dd-item" data-v="' + esc(d.detail) + '"');
    h += item("Other…", "bvDetailPick('__other__')", !!efOther.detail);
    h += '<div class="bv-dd-sep"></div>' + item("Manage options…", "bvDetailPick('__manage__')", false);
    h += '</div>';
  }
  h += '</div>';
  if (efOther.detail) h += '<input class="ef-in ef-other" id="efOther-detail" type="text" aria-label="New stage detail" placeholder="New stage detail" value="' + esc(d.detail) + '" oninput="editField(\'detail\',this.value)">';
  return h;
}
function bvDetailToggle(e){ if (e) e.stopPropagation(); bvDetailOpen = !bvDetailOpen; renderSheet();
  if (bvDetailOpen){ const m = document.querySelector(".bv-dd-menu .bv-dd-item[aria-selected='true']") || document.querySelector(".bv-dd-item"); if (m) m.focus({preventScroll:true}); const mn=document.querySelector(".bv-dd-menu"); if(mn) mn.scrollTop=0; } }
function bvDetailClose(){ if (!bvDetailOpen) return; bvDetailOpen = false; renderSheet(); }
function bvDetailPick(v){ bvDetailOpen = false; editVocab("detail", v, "detail"); }
function bvDetailMove(st){
  if (!sheetDraft || STATUSES.indexOf(st) === -1) return;
  bvDetailOpen = false; efOther.detail = false;
  sheetDraft.status = st;
  const first = vocabList("detail", st)[0];
  sheetDraft.detail = first || "";
  renderSheet();
}
function bvDetailKey(e){
  const items = Array.from(document.querySelectorAll(".bv-dd-item"));
  const i = items.indexOf(document.activeElement);
  if (e.key === "Escape"){ e.preventDefault(); bvDetailClose(); const b = document.getElementById("bvDetailBtn"); if (b) b.focus(); }
  else if (e.key === "ArrowDown"){ e.preventDefault(); (items[i + 1] || items[0]).focus(); }
  else if (e.key === "ArrowUp"){ e.preventDefault(); (items[i - 1] || items[items.length - 1]).focus(); }
}
document.addEventListener("click", e => { if (bvDetailOpen && !e.target.closest(".bv-dd")) bvDetailClose(); });
function editVocab(k, v, manageField){
  if (!sheetDraft) return;
  if (v === "__manage__"){
    const manageSub = k === "detail" ? sheetDraft.status
      : k === "productCategory" ? (canonCaseType(sheetDraft.type) || sheetDraft.type) : "";
    renderSheet(); openVocabManage(manageField || k, manageSub || ""); return;
  }
  if (v === "__other__"){ efOther[k] = true; sheetDraft[k] = ""; }
  else { efOther[k] = false; sheetDraft[k] = v; }
  renderSheet();
  if (v === "__other__"){ const el = document.getElementById("efOther-" + k); if (el) el.focus(); }
}
function editType(v){
  if (!sheetDraft) return;
  if (v === "__manage__"){ renderSheet(); openVocabManage("type", ""); return; }
  sheetDraft.type = v;
  renderSheet(); /* product-category options follow the type */
}
function editStatus(v){ if (!sheetDraft) return; bvDetailOpen = false; sheetDraft.status = v; renderSheet(); /* detail options follow the stage */ }
function efSplitCodeHTML(s, i){
  const other = !!s.other;
  let h = '<select class="ef-in ef-code" aria-label="Split agent code" onchange="editSplitCode(' + i + ',this.value)">' + efOptions(efSplitCodes(), s.code, true, other) + '</select>';
  if (other) h += '<input class="ef-in ef-other" type="text" aria-label="Agent code" placeholder="Agent code" value="' + esc(s.code) + '" oninput="editSplitOther(' + i + ',this.value)">';
  return h;
}
function editSplitCode(i, v){
  if (!sheetDraft || !sheetDraft.splits[i]) return;
  const s = sheetDraft.splits[i];
  if (v === "__other__"){ s.other = true; s.code = ""; }
  else { s.other = false; s.code = v; }
  renderSheet();
}
function editSplitOther(i, v){ if (sheetDraft && sheetDraft.splits[i]) sheetDraft.splits[i].code = v; }
function efAge(){
  if (!sheetDraft || !sheetDraft.appDate) return 0;
  const a = new Date(sheetDraft.appDate + "T12:00:00"); if (isNaN(a)) return 0;
  const t = new Date(); t.setHours(12, 0, 0, 0);
  return Math.max(0, Math.round((t - a) / 86400000));
}
function startEdit(){
  if (!bvRebindSheet()) return; /* BV-12 */
  if (sheetCase.deletedAt) return; /* a deleted case is read-only until brought back (no Edit button is offered either) */
  if (document.body.classList.contains("bv-ro")) return; /* viewers never edit (the button is CSS-hidden too) */
  sheetConfirm = null;
  const c = sheetCase;
  sheetDraft = {
    who: c.who || "",
    status: statusOf(c),
    detail: c.detail || "",
    type: c.type || "",
    company: c.company || "",
    product: c.product || "",
    productCategory: c.productCategory || "",
    state: normCaseState(c.state),
    appDate: appDateOf(c),
    fyc: c.fyc || 0,
    sharePct: Math.round(shareFractionOf(c) * 1000000) / 10000, /* BV-08: 37.5% stays 37.5, never rounded to 38 */
    size: c.size || 0,
    exam: c.exam || "",
    docs: !!c.docs,
    postDocs: !!c.postDocs,
    funding: c.funding || "",
    waitingOn: c.waitingOn || "",
    commissionTiming: commissionTimingOf(c),
    advanceReceived: advanceReceivedOf(c) === true,
    splits: (c.splits || []).map(s => ({code: s.code || "", pct: s.pct == null ? "" : s.pct}))
  };
  sheetEditErr = "";
  efOther = {};
  sheetEditing = true;
  renderSheet();
}
function editField(k, v){
  if (!sheetDraft) return;
  sheetDraft[k] = v;
  if (k === "commissionTiming") { if (v !== "advance") sheetDraft.advanceReceived = false; renderSheet(); return; }
  /* the two derived read-only lines track the draft live */
  if (k === "fyc" || k === "sharePct"){
    const el = document.getElementById("efMyFyc");
    if (el) el.textContent = money(Math.round((Number(sheetDraft.fyc) || 0) * (Number(sheetDraft.sharePct) || 0)) / 100);
  }
  if (k === "appDate"){
    const el = document.getElementById("efAge");
    if (el) el.textContent = efAge() + " days in flight \u2014 from the app date";
  }
}
function editCheck(k, el){ if (sheetDraft) sheetDraft[k] = !!el.checked; }
function editSplit(i, k, v){ if (sheetDraft && sheetDraft.splits[i]) sheetDraft.splits[i][k] = v; }
function addSplit(){ if (!sheetDraft) return; sheetDraft.splits.push({code: "", pct: ""}); renderSheet(); }
function removeSplit(i){ if (!sheetDraft) return; sheetDraft.splits.splice(i, 1); renderSheet(); }
function cancelEdit(){ bvDetailOpen = false; sheetEditing = false; sheetDraft = null; sheetEditErr = ""; efOther = {}; renderSheet(); }
function editFormHTML(c){
  const d = sheetDraft;
  const row = (k, v) => '<div class="dk">' + esc(k) + '</div><div>' + v + '</div>';
  const txt = (k, v, extra) => '<input class="ef-in" type="text" value="' + esc(v) + '" oninput="editField(\'' + k + '\',this.value)"' + (extra || "") + '>';
  const num = (k, v, attrs) => '<input class="ef-in" type="number" value="' + esc(v) + '" oninput="editField(\'' + k + '\',this.value)"' + (attrs || "") + '>';
  const opt = STATUSES.map(s => '<option value="' + esc(s) + '"' + (s === d.status ? " selected" : "") + '>' + esc(s) + '</option>').join("");
  const splitRows = d.splits.map((s, i) =>
    '<div class="ef-split">' + efSplitCodeHTML(s, i) +
    '<input class="ef-in ef-pct" type="number" min="0" max="100" aria-label="Split percent" placeholder="%" value="' + esc(s.pct) + '" oninput="editSplit(' + i + ',\'pct\',this.value)">' +
    '<button class="btn plain" onclick="removeSplit(' + i + ')">Remove</button></div>').join("");
  return '<div class="ef-grid">' +
    row("Label", txt("who", d.who, ' aria-label="Label"')) +
    row("Status", '<select class="ef-in" aria-label="Status" onchange="editStatus(this.value)">' + opt + '</select>') +
    row("Stage detail", bvDetailHTML()) +
    row("Type", '<select class="ef-in" aria-label="Type" onchange="editType(this.value)">' + efOptions(vocabList("type"), d.type, false, false, true) + '</select>') +
    row("Company", efVocabHTML("company", vocabList("company"), "New company", "company", "")) +
    (vocabSeedList("productCategory", canonCaseType(d.type) || d.type).length || d.productCategory
      ? row("Product category", efVocabHTML("productCategory",
          vocabList("productCategory", canonCaseType(d.type) || d.type),
          "New product category", "productCategory", canonCaseType(d.type) || d.type))
      : "") +
    row("Product name", '<input class="ef-in" type="text" list="efProductNames" aria-label="Product name" placeholder="Carrier product name (e.g. Term 20)" value="' + esc(d.product) + '" oninput="editField(\'product\',this.value)">' +
      '<datalist id="efProductNames">' + efBookValues(o => o.product).map(v => '<option value="' + esc(v) + '">').join("") + '</datalist>') +
    row("State", '<select class="ef-in" aria-label="State" onchange="editField(\'state\',this.value)">' + caseStateSelectHTML(d.state) + '</select>') +
    row("App date", '<input class="ef-in" type="date" aria-label="App date" value="' + esc(d.appDate) + '" onchange="editField(\'appDate\',this.value)">') +
    row("Age", '<span class="ef-ro" id="efAge">' + efAge() + ' days in flight — from the app date</span>') +
    row("FYC (gross)", num("fyc", d.fyc, ' min="0" step="any" aria-label="FYC gross"')) +
    row("My share %", num("sharePct", d.sharePct, ' min="0" max="100" step="any" aria-label="My share percent"')) +
    row("My FYC", '<span class="ef-ro"><span id="efMyFyc">' + money(Math.round((Number(d.fyc) || 0) * (Number(d.sharePct) || 0)) / 100) + '</span> — my share of gross FYC</span>') +
    row("Commission timing", '<select class="ef-in" aria-label="Commission timing" onchange="editField(\'commissionTiming\',this.value)">' +
      [["unknown","Timing not set"],["advance","Advance at submission"],["delivery","Paid on delivery/deposit"]].map(o => '<option value="' + o[0] + '"' + (d.commissionTiming === o[0] ? " selected" : "") + '>' + o[1] + '</option>').join("") + '</select>') +
    row("Advance received", '<label class="ef-check"><input type="checkbox"' + (d.advanceReceived ? " checked" : "") + (d.commissionTiming === "advance" ? "" : " disabled") + ' onchange="editCheck(\'advanceReceived\',this)"> Advance has actually been received</label>') +
    row("Case size", num("size", d.size, ' min="0" step="any" aria-label="Case size"')) +
    row("Medical exam", '<input class="ef-in" type="date" aria-label="Medical exam date" value="' + esc(d.exam) + '" onchange="editField(\'exam\',this.value)">') +
    row("Case files", '<label class="ef-check"><input type="checkbox"' + (d.docs ? " checked" : "") + ' onchange="editCheck(\'docs\',this)"> Filed in cloud storage</label>') +
    row("Post-delivery files", '<label class="ef-check"><input type="checkbox"' + (d.postDocs ? " checked" : "") + ' onchange="editCheck(\'postDocs\',this)"> Stored in cloud</label>') +
    row("Funding", efVocabHTML("funding", vocabList("funding"), "New funding source", "funding", "")) +
    row("Waiting on", efVocabHTML("waitingOn", vocabList("waitingOn"), "Waiting on", "waitingOn", "")) +
    (c.archivedAt ? row("Archived", '<span class="ef-ro">' + archDate(c) + ' — use Restore to unarchive</span>') : '') +
    row("Split with", '<div>' + splitRows + '<button class="btn plain" onclick="addSplit()">Add split</button></div>') +
    '</div>' +
    '<div class="ef-err' + (sheetEditErr ? " show" : "") + '" id="editErr">' + esc(sheetEditErr) + '</div>';
}
function saveEdit(){
  if (!bvRebindSheet() || !sheetDraft) return; /* BV-12: draft lands on the live record */
  const c = sheetCase, d = sheetDraft;
  const fail = msg => { sheetEditErr = msg; renderSheet(); };
  const who = (d.who || "").trim().replace(/\s+/g, " ");
  if (!LABEL_RE.test(who)) return fail("Label needs the house format — first name, middle initial, last initial, number (e.g. Sarah T. K. 25).");
  if (S.cases.some(o => o.id !== c.id && bvLabel(o.who).toLowerCase() === bvLabel(who).toLowerCase()))
    return fail("Another case already uses the label \u201C" + who + "\u201D.");
  const fyc = Number(d.fyc); if (isNaN(fyc) || fyc < 0) return fail("FYC must be a number, 0 or more.");
  const size = Number(d.size); if (isNaN(size) || size < 0) return fail("Case size must be a number, 0 or more.");
  const pct = Number(d.sharePct); if (isNaN(pct) || pct < 0 || pct > 100) return fail("My share must be between 0 and 100%.");
  if (!COMMISSION_TIMINGS.includes(d.commissionTiming)) return fail("Commission timing needs Advance, Delivery, or Timing not set.");
  const appD = new Date((d.appDate || "") + "T12:00:00");
  if (!d.appDate || isNaN(appD)) return fail("App date needs a valid date.");
  const today = new Date(); today.setHours(12, 0, 0, 0);
  if (appD > today) return fail("App date can't be in the future.");
  if (d.exam && isNaN(new Date(d.exam + "T12:00:00"))) return fail("Medical exam needs a valid date, or leave it empty.");
  const splits = [];
  for (const s of d.splits){
    const code = (s.code || "").trim(); if (!code) continue;
    const p = Number(s.pct);
    if (isNaN(p) || p < 0 || p > 100) return fail("Split % for " + code + " must be between 0 and 100.");
    splits.push({code: code, pct: p});
  }
  /* BV-07: validate EVERYTHING on the detached draft before any
     mutation — a rejected/canceled edit must leave the case (and
     the next sync) byte-identical to the original. */
  const _stored = {};
  for (const [k, max] of [["detail",240],["type",60],["company",120],["product",120],["productCategory",120],["funding",120],["waitingOn",120]]){
    const v = bvStoredField(d[k], max);
    if (v === null) return fail("That looks like a client identifier in " + k + " — use a case label instead. Nothing was saved.");
    _stored[k] = v;
  }
  c.who = typeof bvLabel === "function" ? bvLabel(who) : who; /* canonical number-first */
  c.status = d.status;
  if (!INFLIGHT.includes(c.status)) c.stuck = false; /* same rule as a Vera stage move */
  c.detail = _stored.detail;
  c.type = _stored.type;
  c.company = _stored.company;
  c.product = _stored.product;
  /* only write when changed, so an untouched Edit -> Save on a
     pre-Deploy-2 case stays byte-identical (no new empty key) */
  if (_stored.productCategory !== (c.productCategory || ""))
    c.productCategory = _stored.productCategory;
  /* same only-when-changed rule for state (FIX-011) */
  if (normCaseState(d.state) !== normCaseState(c.state))
    c.state = normCaseState(d.state);
  c.appDate = d.appDate; /* BV-03: fixed calendar date */
  c.age = Math.round((today - appD) / 86400000);
  c.fyc = fyc;
  c.size = size;
  c.share = pct / 100;
  if (d.exam) c.exam = d.exam; else delete c.exam;
  c.docs = !!d.docs;
  if (!!d.postDocs !== !!c.postDocs) c.postDocs = !!d.postDocs;
  c.funding = _stored.funding;
  c.waitingOn = _stored.waitingOn;
  if (d.commissionTiming !== commissionTimingOf(c)) c.commissionTiming = d.commissionTiming;
  const nextAdvanceReceived = d.commissionTiming === "advance" ? !!d.advanceReceived : null;
  if (nextAdvanceReceived !== advanceReceivedOf(c)) c.advanceReceived = nextAdvanceReceived;
  c.splits = splits;
  sheetEditing = false; sheetDraft = null; sheetEditErr = ""; efOther = {};
  save(); refreshBoard(); renderSheet();
}
