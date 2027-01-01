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
  /* Header aliases, order matters (Dec 27): company/product/plan/
     insurer NAME is not a client name; Comments is notes, never
     FYC; Commission Amount is FYC, not case size; Client Age is
     age; Agent Split / Share of FYC / Split % is share; Death
     Benefit is size; Date Submitted is the app date. */
  const raw = String(h || "").toLowerCase().trim();
  const x = " " + raw.replace(/[_-]+/g, " ").replace(/\s+/g, " ") + " ";
  if (raw === "product category") return "category";
  if (raw === "funding" || raw === "funding source") return "funding";
  if (raw === "bookview linked tasks") return "linkedTasks";
  if (PII_COL.test(h)) return "pii";
  /* Identifier columns are never a name: "Client ID" used to map
     to name and a partial identifier became the case label. */
  if (/\b(client|customer|member|case|policy|account|insured|applicant|contract|certificate)\s*(id|no|number|num|ref)\b/.test(x) || raw === "id") return "pii";
  /* Money-adjacent columns that are not case size / not timing:
     an advance AMOUNT is not the premium, a paid DATE is not the
     app date and not a yes/no received flag. Not imported. */
  if (/\badvance\s*(amount|amt|\$)\b/.test(x) || /\b(commission\s*)?paid\s*date\b/.test(x) || /\bdate\s*paid\b/.test(x)) return "skip";
  if (/\b(notes?|comments?|remarks?|description|details?)\b/.test(x)) return "notes";
  if (/\b(beneficiary|spouse)\b/.test(x)) return "pii";
  /* A header ENDING in status/stage/step is a status column,
     whatever qualifier precedes it: "Carrier Status" used to map
     to company (value "Delivered" became the company, stage
     defaulted With Carrier), "Commission Status" to FYC,
     "Premium Status" to size. "Status Date" still ends in date
     and stays appdate; "Status Notes" already returned notes. */
  if (/\b(status|stage|step)\b[^a-z]*$/.test(raw)) return "status";
  if (/\b(advance received|advance paid|commission paid|paid advance)\b/.test(x)) return "advanceReceived";
  if (/\b(commission timing|payout timing|pay timing|advance commission|commission advance|paid on delivery|delivery commission)\b/.test(x)) return "commissionTiming";
  /* Commission Rate/% is not my share (Claude C). */
  if (/\bcommission\s*(%|percent|percentage|rate)(?![a-z])/.test(x) && !/\b(split|share)\b/.test(x)) return "skip";
  if (/\b(split|share)\b/.test(x) || /\bagent\s*%/.test(x)) return "share";
  if (/\b(fyc|commission|comm)\b/.test(x)) return "fyc";
  if (/\b(death benefit|face amount|face|coverage amount|benefit amount|insured amount|sum assured|case size|policy size|premium|investment|amount|size)\b/.test(x) && !/\b(mode|frequency)\b/.test(x)) return "size";
  if (raw === "dob" || /\b(date of birth|birth date)\b/.test(x)) return "pii"; /* "Client Age" = days-in-pipeline by house convention; BV-04 explicit app date still wins in impAge */
  if (/\b(age|days)\b/.test(x)) return "age";
  if (raw === "app" || /\b(date submitted|submitted date|submission date|application date|app date|date applied|submit date|date)\b/.test(x)) return "appdate";
  if (/\b(state|submitted in|issue state|resident state)\b/.test(x)) return "state";
  if (/\b(product type|plan type|policy type|coverage type|case type|type|line of business)\b/.test(x)) return "type";
  if (/\b(carrier|company|insurer|provider)\b/.test(x)) return "company";
  if (/\b(product|plan)\b/.test(x)) return "product";
  /* Producer/agent name is never the client (Claude C). */
  if (/\b(agent|producer|broker|advisor|adviser|representative|salesperson)\b/.test(x) &&
      /\b(name|first|last|full)\b/.test(x)) return "skip";
  if (/^(agent|producer|broker|advisor|adviser|representative)$/.test(raw)) return "skip";
  if (/\b(first name|fname|given name)\b/.test(x) || raw === "first") return "firstname";
  if (/\b(middle name|middle initial|mname)\b/.test(x) || raw === "middle") return "middlename";
  if (/\b(last name|lname|surname|family name)\b/.test(x) || raw === "last") return "lastname";
  if (/\b(label|case ref|reference)\b/.test(x)) return "label";
  if (/\b(status|stage|step|pipeline)\b/.test(x)) return "status";
  if (/\b(applicant|customer|insured|client|prospect|policyholder|member|owner|name)\b/.test(x)) return "name";
  return "skip";
}
let impHeaders = [], impData = [], impFields = [], impDelimiter = ",", impDupRemoved = 0, impDupCols = [];
let impPlanCache = null, impFilterCache = new Map(), impChoices = new Map(), impPreviewSig = null, impPreviewRaw = null;
function impFiltered(v, cap){
  const key = cap + "\u0001" + v;
  if (!impFilterCache.has(key)) impFilterCache.set(key, bvFilterStored(v, cap));
  return impFilterCache.get(key);
}
function openImport(){ document.getElementById("importBack").classList.add("open"); document.getElementById("importStep1").style.display = "block"; document.getElementById("importStep2").style.display = "none"; }
function closeImport(){ document.getElementById("importBack").classList.remove("open"); }
function backImport(){ document.getElementById("importStep1").style.display = "block"; document.getElementById("importStep2").style.display = "none"; }
function downloadTemplate(format){
  const csv = "Client Name,Status,Type,Company,Product,State,FYC,Premium/Investment Amount,Agent Share,Commission Timing,Advance Received,App Date,Notes\n" +
    "Example Client,Awaiting Funds,Annuity,Harborlight Mutual,Index Annuity,FL,2500,100000,1,Delivery,,2026-11-01,\n";
  const a = document.createElement("a");
  if(format==="xlsx"){
    const rows=[["Client Name","Status","Type","Company","Product","State","FYC","Premium/Investment Amount","Agent Share","Commission Timing","Advance Received","App Date","Notes"],["Example Client","Awaiting Funds","Annuity","Harborlight Mutual","Index Annuity","FL",2500,100000,1,"Delivery","","2026-11-01",""]];
    const bytes=BVExcel.writeWorkbook([{name:"Cases",rows,types:["","","","","","","currency","currency","number","","","date",""]},{name:"Instructions",rows:[["BookView import"],["Use labels only. Names become first-name-and-initials; identifiers are stripped on your device."],["One header row. Dates YYYY-MM-DD. FYC and Premium are currency. Agent Share 1 = 100%. Commission Timing: Advance or Delivery. Advance Received: Yes or No."]]}]);
    a.href=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"})); a.download="bookview-template.xlsx";
  }else{
  a.href = URL.createObjectURL(new Blob([csv], {type: "text/csv"}));
  a.download = "bookview-template.csv";
  }
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/* Export (Stage 2 product build, Dec 5 2026): ACTIVE cases only
   (BV-16) — archived/deleted cases are excluded so a reimport can
   never restore them as active, and the label travels under a
   "Case Label" header so reimport preserves it exactly instead of
   renumbering from row position. Labels only, because labels are
   all BookView ever stores. Tasks, carrier credits, splits and
   history are NOT in this file: it is a case list, not a backup,
   and the export says so. Runs entirely on the device. */
/* Flat active-case interchange, not a board backup. Task identities are
   regenerated on import; task text goes through the existing storage filter. */
function impLinkedTasks(raw){
  if (!raw) return [];
  if (raw.length > 65536) throw new Error("linked task cell exceeds limit");
  const tasks = JSON.parse(raw);
  if (!Array.isArray(tasks) || tasks.length > 100) throw new Error("invalid linked task list");
  return tasks.map(t => {
    if (!t || typeof t.t !== "string" || typeof t.done !== "boolean" ||
        (t.due != null && !/^\d{4}-\d{2}-\d{2}$/.test(t.due)) ||
        (t.dueTime != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.dueTime)) ||
        (t.remind != null && (!Number.isInteger(t.remind) || t.remind < 0 || t.remind > 10080)))
      throw new Error("invalid linked task");
    const title = bvFilterStored(t.t, 500);
    if (!title || title !== t.t) throw new Error("linked task text needs review");
    if(t.label && (typeof t.label!=="string" || bvFilterStored(t.label,60)!==t.label))throw new Error("linked task label needs review");
    return {t:title, done:t.done, due:t.due||null, dueTime:t.dueTime||null, remind:t.remind??null, ...(t.label?{label:t.label}:{})};
  });
}
function bvCaseExportRows(cases){
  const rows=[["Case Label","Status","Type","Company","Product","State","FYC","Premium/Investment Amount","Agent Share","Commission Timing","Advance Received","App Date","Notes","Product Category","Funding","BookView Linked Tasks"]];
  cases.filter(c=>!c.archivedAt&&!c.deletedAt).slice().sort((a,b)=>a.id-b.id).forEach(c=>{
    const tasks=JSON.stringify((c.tasks||[]).map(t=>({t:t.t,done:!!t.done,due:t.due||null,dueTime:t.dueTime||null,remind:t.remind==null?null:Number(t.remind),label:t.label||null})));
    impLinkedTasks(tasks); // refuse an export that would silently lose tasks on reimport
    rows.push([c.who,statusOf(c),c.type||"",c.company||"",c.product||"",normCaseState(c.state),c.fyc||0,c.size||0,shareFractionOf(c),commissionTimingOf(c)==="advance"?"Advance":commissionTimingOf(c)==="delivery"?"Delivery":"",advanceReceivedOf(c)===true?"Yes":advanceReceivedOf(c)===false?"No":"",appDateOf(c),c.detail||"",c.productCategory||"",c.funding||"",tasks]);
  });
  return rows;
}
function downloadBook(format){
  const activeCases=S.cases.filter(c=>!c.archivedAt&&!c.deletedAt);
  if(!activeCases.length){botText("No active cases to export.");return;}
  let rows;
  try { rows=bvCaseExportRows(activeCases); }
  catch(e){botText("Export stopped: linked tasks need review or exceed the interchange limit. Nothing was downloaded.");return;}
  if(format==="xlsx" && rows.some(r=>String(r[15]||"").length>32767)){botText("Linked tasks exceed Excel's cell limit. Use CSV instead.");return;}
  const a=document.createElement("a");
  if(format==="xlsx"){
    const stuck=activeCases.filter(c=>typeof isStuck==="function"&&isStuck(c));
    const summary=[["Metric","Value"],["Export scope","Active cases only — archived/deleted excluded; carrier credits, splits and history not included (not a full backup)"],["Cases",activeCases.length],["Stuck cases",stuck.length],["My FYC stuck",Math.round(stuck.reduce((sum,c)=>sum+myFyc(c),0)*100)/100],...commissionPhaseSummary().flatMap(ph=>[[ph.name+" pending my FYC",ph.total],[ph.name+" advance at submission",ph.advance],[ph.name+" advance received",ph.advanceReceived],[ph.name+" paid on delivery",ph.delivery],[ph.name+" timing not set",ph.unknown]])];
    const bytes=BVExcel.writeWorkbook([{name:"Cases",rows,types:["","","","","","","currency","currency","number","","","date","","","",""]},{name:"Summary",rows:summary,types:["","number"]}]);
    a.href=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"})); a.download="bookview-my-book.xlsx";
  }else{
    a.href=URL.createObjectURL(new Blob([rows.map(r=>r.map(bvCsvCell).join(",")).join("\n")],{type:"text/csv"})); a.download="bookview-my-book.csv";
  }
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  botText("Exported "+activeCases.length+" active cases with category, funding and linked tasks. This is NOT a backup: archived/deleted cases, credits, splits, other board data and history are excluded; notes are not restored by import.");
}
function sampleCSV(){ document.getElementById("csvText").value = SAMPLE_CSV; previewImport(); }
let bvExcelWorkbook=null, impSessionGeneration=0;
function bvImportResetForSession(){
  impSessionGeneration++;
  impHeaders=[];impData=[];impFields=[];impDupCols=[];impDupRemoved=0;
  impPlanCache=null;impFilterCache.clear();impChoices.clear();impPreviewSig=null;impPreviewRaw=null;
  bvExcelWorkbook=null;
  ["csvText","csvFile"].forEach(id=>{const el=document.getElementById(id);if(el)el.value="";});
  ["excelSheetPicker","importPreview"].forEach(id=>{const el=document.getElementById(id);if(el)el.textContent="";});
  closeImport();
}
function chooseExcelSheet(i){
  const sheet=bvExcelWorkbook&&bvExcelWorkbook.sheets[i]; if(!sheet)return;
  document.getElementById("csvText").value=BVExcel.rowsToTSV(sheet.rows);
  document.querySelectorAll("[data-excel-sheet]").forEach((b,j)=>b.setAttribute("aria-pressed",j===i?"true":"false"));
  previewImport();
}
/* Sheet auto-pick: the Cases-like sheet, not merely the largest.
   Summary/Instructions sheets beat a small Cases sheet on row
   count, and a hidden data sheet must never be the default.
   Score: visible only, name hint, recognized import headers. */
function impSheetScore(s){
  if(s.state==="hidden"||s.state==="veryHidden")return -1e9;
  let score=0; const name=String(s.name||"").toLowerCase();
  if(/\b(cases?|clients?|pipeline|book|policies|applications?)\b/.test(name))score+=100;
  if(/\b(summary|instructions?|readme|cover|dashboard|totals?)\b/.test(name))score-=100;
  const header=(s.rows&&s.rows[0])||[];
  const fields=header.map(guessField);
  score+=fields.filter(f=>f!=="skip"&&f!=="pii"&&f!=="notes").length*10;
  if(fields.includes("name")||fields.includes("label")||fields.includes("firstname"))score+=25;
  if(fields.includes("fyc"))score+=25;
  score+=Math.min(s.rowCount||0,500)/100;
  return score;
}
async function fileCSV(ev){
  const f=ev.target.files[0]; if(!f)return;
  const generation=impSessionGeneration;
  const picker=document.getElementById("excelSheetPicker"); picker.style.display="none"; picker.innerHTML=""; bvExcelWorkbook=null;
  if(/\.(xlsx|xlsm)$/i.test(f.name)){
    if(f.size>5000000){botText("That Excel file is over 5 MB — BookView imports up to 5 MB / 5,000 rows at a time. Split it and import in batches.");return;}
    try{
      const workbook=await BVExcel.parse(await f.arrayBuffer());
      if(generation!==impSessionGeneration)return;
      bvExcelWorkbook=workbook;
      const visible=bvExcelWorkbook.sheets.map((s,i)=>({s,i})).filter(x=>x.s.state!=="veryHidden");
      picker.style.display="block";
      picker.innerHTML='<p class="dim" style="margin:0 0 8px">Choose a sheet. Header mapping and privacy stripping happen in preview, on your device.</p>'+visible.map(x=>'<button class="btn ghost" data-excel-sheet="'+x.i+'" aria-pressed="false" onclick="chooseExcelSheet('+x.i+')">'+esc(x.s.name)+' · '+x.s.rowCount+' rows</button>').join(" ")+(bvExcelWorkbook.warnings.length?'<p class="dim">'+esc(bvExcelWorkbook.warnings.join(" "))+'</p>':"");
      const best=visible.slice().sort((a,b)=>impSheetScore(b.s)-impSheetScore(a.s))[0];
      if(best)chooseExcelSheet(best.i);
    }catch(e){if(generation===impSessionGeneration)botText(e&&e.message?e.message:"That Excel file could not be read.");}
    return;
  }
  if(f.size>2000000){botText("That file is over 2 MB — BookView imports up to 2 MB / 5,000 rows at a time. Split it and import in batches.");return;}
  const r=new FileReader(); r.onload=()=>{if(generation!==impSessionGeneration)return;document.getElementById("csvText").value=r.result;previewImport();}; r.readAsText(f);
}
function inferStatus(raw){
  const x = (raw || "").toLowerCase().trim();
  /* BV-06: negated outcomes never match positive stage words. */
  if (/\b(not|no|never|non)[- ]?(delivered|deposited|funded|paid|issued|approved|placed|in[- ]force|lapsed)\b/.test(x) || /\bunpaid\b/.test(x)) return "With Carrier";
  if (/prospect|lead|quote/.test(x)) return "Prospect";
  /* In Force/Placed/Paid/Lapsed are not pending (Claude C). */
  if (/declin|not taken|freelook|withdrawn|lapsed/.test(x)) return "Declined";
  if (/delivered|in[- ]force|placed/.test(x)) return "Delivered";
  if (/deposit|funded|paid/.test(x)) return "Deposited";
  if (/underwrit|suitab/.test(x)) return "Underwriting";
  if (/fund|financ|transfer|onboard/.test(x)) return "Awaiting Funds";
  /* Issued/approved is not delivered: Delivery Pending. */
  if (/deliver|issued|approved/.test(x)) return "Delivery Pending";
  if (/submit|enroll/.test(x)) return "Submitted";
  /* Legacy "Pending" imports (and anything unrecognized) land
     With Carrier, the adopted name for that stage. */
  return "With Carrier";
}
/* deriveLabel/bvImpLabel: shared module app/bookview-pii.js.
   Import labels are now number-first ("101. Jane M D"), matching
   demo + product format; the old app copy emitted "JMD 101". */
function impCell(r, field){ const i = impFields.indexOf(field); return i >= 0 ? String(r[i] || "").trim().slice(0, 500) : ""; }
/* First + Middle + Last name columns combine before initials. */
function impName(r){
  const parts = [impCell(r, "firstname"), impCell(r, "middlename"), impCell(r, "lastname")].filter(Boolean);
  return parts.length ? parts.join(" ") : impCell(r, "name");
}
/* BV-16/BV-17 label provenance: an explicit label column, or a
   name cell that is already label-shaped (a legacy BookView export
   put "314. Vera C T" under Client Name), is an EXPLICIT label —
   preserved exactly, and a collision is reviewable, never silently
   renumbered. Anything else is a GENERATED label from the name:
   its number is a row-position artifact, so a collision renumbers
   to the next unused number instead of dropping the case. */
const IMP_LABEL_SHAPE = /^(\d{1,5}\.?\s+[A-Za-z]+(?:\s+[A-Za-z]\.?){0,2}|[A-Za-z]+(?:\s+[A-Za-z]\.?){1,2}\s+\d{1,5}|[A-Za-z]{2,4}\s+\d{1,5})$/;
function impLabelInfo(r, ri){
  const lab = impCell(r, "label").replace(/\s+/g, " ").trim();
  const name = impName(r).replace(/\s+/g, " ").trim();
  if (lab && IMP_LABEL_SHAPE.test(lab)) return {who: bvCapField(bvImpLabel(lab, name, ri + 1), 60), explicit: true};
  if (!lab && IMP_LABEL_SHAPE.test(name)) return {who: bvCapField(bvImpLabel(name, "", ri + 1), 60), explicit: true};
  return {who: bvCapField(bvImpLabel(lab, name, ri + 1), 60), explicit: false};
}
function impLabelFor(r, ri){ return impLabelInfo(r, ri).who; }
function impLabelNumber(who){
  const m = String(who || "").match(/^\s*(\d{1,5})\.?\s/) || String(who || "").match(/(\d{1,5})\s*$/);
  return m ? parseInt(m[1], 10) : null;
}
/* BV-16: a row that says it is deleted/archived/inactive never
   lands as an active case by default — it is skipped, with the
   reason shown in preview, for a deliberate decision. */
function impInactiveStatus(raw){
  return /^(deleted|archived|inactive|removed|void|cancell?ed)\b/i.test(String(raw || "").trim());
}
function impMoney(r, field){ return bvParseMoney(impCell(r, field), {delimiter: impDelimiter}); }
function shareInfo(r){ return bvParseShare(impCell(r, "share"), {delimiter: impDelimiter}); }
function impCommissionTiming(r){
  const v = impCell(r, "commissionTiming").toLowerCase();
  /* Negation first: "Not advance — paid on delivery" is delivery,
     "no advance" / "advance: no" is not advance. "As earned"
     (paid as premium is earned) is the non-advance side. */
  const negAdvance = /\b(not|no|never|non)[- ]?(an?\s+)?(advance|upfront)\b/.test(v) || /\badvance\s*[:=]\s*(no|n|false)\b/.test(v);
  if (/as[- ]earned|earned basis/.test(v)) return "delivery";
  if (!negAdvance && /advance|submission|submitted|upfront/.test(v)) return "advance";
  if (/deliver|deposit|placed|in force|as earned/.test(v)) return "delivery";
  if (negAdvance) return "delivery";
  /* An Advance Received answer implies advance timing — it used
     to be silently dropped when timing was blank. */
  if (impAdvanceReceived(r) !== null) return "advance";
  return "unknown";
}
function impAdvanceReceived(r){
  const v = impCell(r, "advanceReceived").toLowerCase().trim();
  if (/^(yes|y|true|1|received|paid)$/.test(v)) return true;
  if (/^(no|n|false|0|not received|unpaid)$/.test(v)) return false;
  return null;
}

/* Age (explicit column, else days since app date) clamped 0..120. */
function impAppDate(r){
  const canon = impCanonDate(impCell(r, "appdate"));
  return /^\d{4}-\d{2}-\d{2}$/.test(canon) ? canon : "";
}
function impAge(r){
  /* BV-04: an explicit app date is authoritative — a stray age
     column never overrides it. Day math on local calendar dates,
     not UTC instants (which shifted the date by timezone). */
  const ad = impAppDate(r);
  if (ad) {
    const p = ad.split("-").map(Number);
    const a = new Date(p[0], p[1] - 1, p[2], 12);
    const t = new Date(); t.setHours(12, 0, 0, 0);
    return Math.max(0, Math.min(3650, Math.round((t - a) / 86400000)));
  }
  const m = impCell(r, "age").match(/-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?/i);
  let age = m ? Math.round(parseFloat(m[0].replace(/,/g, ""))) : 0;
  return Math.max(0, Math.min(3650, age || 0)) /* age = days in pipeline, cap 10y */;
}
/* Exact duplicate rows (every cell identical, trimmed) import once. */
function impDedupe(rows){
  const seen = new Set(), out = []; let removed = 0;
  rows.forEach(r => {
    const key = r.map(c => String(c || "").trim()).join("\u0001").replace(/(\u0001)+$/, "");
    if (seen.has(key)) removed++; else { seen.add(key); out.push(r); }
  });
  return {rows: out, removed};
}

/* Stage provenance: missing/unrecognized stage still lands With
   Carrier (the board has no "unknown" stage), but it is a
   DISCLOSED default — preview counts it and the user confirms
   or fixes the file. Never a silent invention. Explicit legacy
   "Pending" / "With Carrier" is a stated stage, not a default. */
function impStatusInfo(raw){
  const x = (raw || "").toLowerCase().trim();
  const known = /prospect|deposit|delivered|declin|not taken|freelook|withdrawn|lapsed|underwrit|suitab|fund|financ|transfer|onboard|deliver|issued|submit|enroll|pending|with carrier|in[- ]force|placed|paid|approved|quote|lead/.test(x);
  return {status: inferStatus(raw), defaulted: !known};
}
/* Dedupe normalization (Dec 28 evening stress): company/product
   case, punctuation, corporate suffixes, and app-date format
   ("2026-11-01" vs "11/01/2026") used to defeat the landed key
   and double-import / double-count FYC. */
function impNormText(v){
  return String(v || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/\s+(inc|llc|corp|corporation|company|co|ltd|lp|llp)$/, "");
}
function impStem(who){
  return impNormText(String(who || "").replace(/^\d{1,5}\.?\s+/, "").replace(/\s+\d{1,5}$/, ""));
}
function impCanonDate(raw){
  const s = String(raw || "").trim();
  if (!s) return "";
  let y, mo, d, m;
  if ((m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4}|\d{2})(?!\d)/))) { mo = +m[1]; d = +m[2]; y = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3,9})[ -](\d{4}|\d{2})(?!\d)/))) {
    d = +m[1]; mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1; y = +m[3];
  } else if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4}|\d{2})(?!\d)/))) {
    mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1; d = +m[2]; y = +m[3];
  } else if (/^\d{5}$/.test(s) && +s >= 20000 && +s <= 80000) {
    const dt = new Date(Date.UTC(1899, 11, 30) + (+s) * 86400000);
    return dt.toISOString().slice(0, 10);
  } else return impNormText(s);
  /* "11/1/26": real date, pivot 70. */
  if (y < 100) y += y <= 69 ? 2000 : 1900;
  if (!mo || mo > 12 || !d || d > 31) return impNormText(s);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d)
    return impNormText(s);
  return dt.toISOString().slice(0, 10);
}
function impStateCodeOf(v){
  if (v && typeof v === "object") return String(v.code || "").toUpperCase();
  const s = String(v || "").trim();
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  const i = STATES.findIndex(x => x.toLowerCase() === s.toLowerCase());
  return i >= 0 ? "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ")[i] : impNormText(s);
}
/* Re-import against the board: label numbers are row-position
   artifacts, so match on label STEM + landed fields, not the
   exact who. A same-stem board case with no distinguishing
   fields (sparse/manual) blocks; a same-stem case whose
   company/product/FYC/size conflict is a genuinely different
   case and imports. */
function impBoardByStem(){
  const map = new Map();
  (S.cases || []).forEach(c => {
    const stem = impStem(c.who);
    if (!stem) return;
    if (!map.has(stem)) map.set(stem, []);
    map.get(stem).push(c);
  });
  return map;
}
function impBoardMatchCount(boardByStem, e, pp){
  const list = boardByStem.get(impStem(e.who)) || [];
  let count = 0;
  for (const c of list) {
    const pairs = [
      [impNormText(pp.company), impNormText(c.company)],
      [impNormText(pp.name), impNormText(c.product)],
      [impNormText(pp.type), impNormText(c.type)],
    ];
    let matches = 0, conflicts = 0, strong = 0;
    pairs.forEach(([a, b], i) => { if (a && b) {
      if (a === b) { matches++; if (i === 1) strong++; } else conflicts++; } });
    [[e.fyc, c.fyc], [e.size, c.size]].forEach(([a, b]) => {
      if (a && b) { if (Math.abs(a - b) < 0.005) { matches++; strong++; } else conflicts++; }
    });
    /* App-date/state/share conflict = different case (Claude C). */
    const boardDate = typeof (c.appDate || c.app_date) === "string" &&
      /^\d{4}-\d{2}-\d{2}/.test(c.appDate || c.app_date)
      ? (c.appDate || c.app_date).slice(0, 10) : "";
    if (e.appDate && boardDate) {
      if (e.appDate === boardDate) { matches++; strong++; } else conflicts++;
    }
    const eState = impStateCodeOf(e.state), cState = impStateCodeOf(c.state);
    if (eState && cState && !(e.state && e.state.invalid)) {
      if (eState === cState) matches++; else conflicts++;
    }
    if (c.share != null && e.share && !e.share.adjusted) {
      const boardShare = typeof bvShareFraction === "function"
        ? bvShareFraction(c.share)
        : Math.max(0, Math.min(1, Number(c.share) > 1 ? Number(c.share) / 100 : Number(c.share)));
      if (Math.abs(e.share.share - boardShare) < 0.005) matches++; else conflicts++;
    }
    const sparse = !impNormText(c.company) && !impNormText(c.product) &&
      !impNormText(c.type) && !c.fyc && !c.size;
    /* Company+type alone is not proof of the same case. */
    if (sparse || (!conflicts && matches >= 2 && strong >= 1)) count++;
  }
  return count;
}
function impBoardDupe(boardByStem, e, pp){
  return impBoardMatchCount(boardByStem, e, pp) > 0;
}
/* Policy identity, IN MEMORY ONLY (Dec 30 market-critical): two
   rows identical in every landed field but carrying different
   policy/certificate/contract numbers are two policies, not a
   duplicate — the number is the one thing that distinguishes
   them, and it used to be stripped before dedupe so only one
   imported. The raw number is never stored, logged, previewed,
   or put on the plan entry: only an ephemeral comparison key is used here,
   exactly like impNameKey compares the full name. A bare product word or placeholder is not an identity;
   separator refs like TEST-A are (retest BV03). */
function impPolicyCols(){
  const cols = [];
  (impHeaders || []).forEach((h, i) => {
    const x = " " + String(h || "").replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase().replace(/[^a-z0-9#]+/g, " ").trim() + " ";
    if (/\b(policy|certificate|contract|account|case|application|app)\s*(?:(?:no|num|number|id|ref)\b|#)/.test(x) ||
        /^\s*(policy|certificate|contract)\s*$/.test(x)) cols.push(i);
  });
  return cols;
}
function impPolicyKey(r, cols){
  /* Identity = a digit-bearing ref, or a separator-bearing
     alphanumeric ref like TEST-A / TEST-B (retest kit BV03).
     Placeholders (DEMO-ONLY, N/A, TBD...) and bare product
     words are not identities. In memory only. */
  const vals = cols.map(i => String(r[i] || "").trim().toUpperCase())
    .filter(v => v && !/^(DEMO|PLACEHOLDER|UNKNOWN|NONE|TBD|N\/A|NA)([-_/].*)?$/.test(v) &&
      (/\d/.test(v) || /^[A-Z]{2,}[-_/][A-Z0-9]+$/.test(v)))
    .filter(Boolean).sort();
  if (!vals.length) return "";
  return JSON.stringify(vals); // ephemeral equality only; never rendered or persisted
}
/* Original full name, normalized, for IN-MEMORY duplicate
   comparison only (Dec 30 stress): "John Smith" and "John Stone"
   both label "John S" and, with identical fields, the landed key
   used to skip Stone as a duplicate of Smith. The full name is
   compared here and nowhere else — it is never stored, logged,
   previewed, or put on the plan entry; only the initials label
   lands. "Smith, John" and "John Smith" are the same key. */
function impNameKey(r){
  let raw = impName(r).trim();
  const comma = raw.indexOf(",");
  if (comma > 0) raw = raw.slice(comma + 1) + " " + raw.slice(0, comma);
  return raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function impBoardSig(){
  return JSON.stringify(S.cases || []);
}

/* One plan for preview + import so the preview count is the
   import count: rows with no product info, or a label already
   on the board / earlier in this batch, are counted as skipped
   in both places. */
/* Duplicate mapped columns: the most authoritative header wins,
   NEVER the first one (Dec 30 market-critical). First-wins made
   the import depend on column order: a file with Status=
   Delivered plus a workflow Stage=With Carrier imported
   Delivered, but rearranging the columns imported With Carrier
   (same flip for Company/Carrier, FYC/Commission Amount,
   Premium/Face Amount). Priority is a property of the header
   alone, so any column order imports identically; ties (the
   same header twice) keep the first. Gross-vs-net FYC still
   prefers gross (FYC is stored gross; share is applied on top,
   so a net column read as gross would shrink my FYC twice).
   Losers become "skip" and are named in the preview.
   PII/notes/skip may repeat freely. */
const IMP_FIELD_PRIORITY = {
  status: [[/^status$/, 100], [/(policy|case|application|client) status$/, 90],
    [/ status$/, 80], [/^stage$/, 70], [/ stage$/, 60], [/pipeline/, 40],
    [/next step$/, 30], [/ step$/, 25], [/^step$/, 20]],
  fyc: [[/\b(gross|total)\b/, 110], [/^fyc$/, 100], [/first year/, 90],
    [/commission amount$/, 80], [/^commission$/, 70], [/\b(net|my|agent)\b/, 10],
    [/commission|comm/, 60]],
  size: [[/premium investment/, 100], [/^premium( amount)?$/, 95], [/investment/, 85],
    [/case size|policy size/, 70],
    [/face|death benefit|coverage amount|benefit amount|insured amount|sum assured/, 30],
    [/amount/, 50], [/size/, 45]],
  company: [[/^company( name)?$/, 100], [/^carrier( name)?$/, 90],
    [/^insurer( name)?$/, 80], [/provider/, 60], [/company|carrier|insurer/, 70]],
  product: [[/^product( name)?$/, 100], [/product/, 90], [/^plan( name)?$/, 80], [/plan/, 70]],
  type: [[/^type$/, 100], [/ type$/, 80], [/line of business/, 60]],
  name: [[/^client name$/, 100], [/^name$/, 90], [/ name$/, 80],
    [/^(client|customer|applicant|insured|policyholder|member|owner|prospect)$/, 70]],
  label: [[/^case label$/, 100], [/^label$/, 90], [/label/, 85], [/case ref|reference/, 60]],
  state: [[/^state$/, 100], [/ state$/, 80], [/submitted in/, 60]],
  appdate: [[/^(app|application) date$/, 100],
    [/date submitted|submitted date|submission date|date applied|submit date/, 90],
    [/^app$/, 50], [/^date$/, 40], [/date/, 30]],
  age: [[/^age$/, 100], [/ age$/, 90], [/days/, 50]],
  share: [[/^agent share$/, 100], [/share/, 85], [/split/, 75], [/agent/, 70]],
  commissionTiming: [[/commission timing/, 100], [/payout timing|pay timing/, 80],
    [/advance commission|commission advance/, 60], [/paid on delivery|delivery commission/, 50]],
  advanceReceived: [[/advance received/, 100], [/advance paid|commission paid|paid advance/, 80]],
  firstname: [[/first name/, 100], [/fname|given name/, 80], [/^first$/, 60]],
  middlename: [[/middle name|middle initial/, 100], [/mname/, 80], [/^middle$/, 60]],
  lastname: [[/last name/, 100], [/lname|surname|family name/, 80], [/^last$/, 60]],
};
function impFieldPriority(h, f){
  const x = String(h || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const rules = IMP_FIELD_PRIORITY[f] || [];
  for (const [re, score] of rules) if (re.test(x)) return score;
  return 50;
}
function impResolveFields(headers){
  const fields = headers.map(guessField), warnings = [], keep = {};
  fields.forEach((f, i) => {
    if (f === "skip" || f === "pii" || f === "notes") return;
    if (!(f in keep) ||
        impFieldPriority(headers[i], f) > impFieldPriority(headers[keep[f]], f)) keep[f] = i;
  });
  fields.forEach((f, i) => {
    if (f === "skip" || f === "pii" || f === "notes" || keep[f] === i) return;
    fields[i] = "skip";
    warnings.push('"' + headers[i] + '" duplicates "' + headers[keep[f]] + '" — only "' + headers[keep[f]] + '" imports');
  });
  return {fields, warnings};
}
function impPlan(){
  if (impPlanCache && impPlanCache.data === impData && impPlanCache.fields === impFields &&
      impPlanCache.headers === impHeaders &&
      impPlanCache.board === impBoardSig()) return impPlanCache.plan;
  const seen = new Set(S.cases.map(c => c.who));
  const usedNums = new Set(S.cases.map(c => impLabelNumber(c.who)).filter(n => n != null));
  const boardByStem = impBoardByStem();
  const policyCols = impPolicyCols();
  let importable = 0, skipped = 0, renumbered = 0;
  /* Pass 1: build every entry plus its landed identity. The
     policy comparison lives only in this parallel array — never on
     the entry, so it cannot reach preview, storage, or logs. */
  const meta = [];
  const entries = impData.map((r, ri) => {
    const labelInfo = impLabelInfo(r, ri);
    const who = labelInfo.who;
    const pp = impParts(r);
    const fycInfo = bvParseMoneyInfo(impCell(r, "fyc"), {delimiter: impDelimiter});
    const sizeInfo = bvParseMoneyInfo(impCell(r, "size"), {delimiter: impDelimiter});
    const e = {r, ri, who, pp, skip: "", labelExplicit: labelInfo.explicit,
      labelRenumbered: false, generatedWho: "", fyc: fycInfo.value, size: sizeInfo.value,
      moneyFlags: [...new Set([...fycInfo.flags, ...sizeInfo.flags])],
      share: shareInfo(r), age: impAge(r), appDate: impAppDate(r), status: impStatusInfo(impCell(r, "status")).status,
      statusDefaulted: impStatusInfo(impCell(r, "status")).defaulted,
      commissionTiming: impCommissionTiming(r), advanceReceived: impAdvanceReceived(r),
      state: importStateOf(impCell(r, "state")),
      category: impFiltered(impCell(r,"category"),120), funding: impFiltered(impCell(r,"funding"),120), tasks: []};
    try { e.tasks=impLinkedTasks(String(r[impFields.indexOf("linkedTasks")]||"")); }
    catch(e2){ e.skip="invalid linked tasks — fix and re-preview"; }
    /* Near-duplicates: rows that differ only in stripped columns
       (notes/SSN) or name casing land as the same case and used
       to double-import and double-count FYC. Dedupe on everything
       that actually lands; an explicit differing label keeps
       rows distinct, and so does a differing policy number
       (impPolicyKey) — two policies for one client are two
       cases even when every landed field is identical. */
    const landedKey = [(impNameKey(r) || impStem(who)),
      impNormText(impCell(r, "label")), impNormText(pp.type),
      impNormText(pp.company), impNormText(pp.name), e.status,
      e.fyc, e.size, e.share.share, impStateCodeOf(e.state), e.commissionTiming,
      e.advanceReceived, e.category, e.funding, JSON.stringify(e.tasks), impCanonDate(impCell(r, "appdate")),
      impCell(r, "appdate") ? "" : impCell(r, "age").replace(/[^0-9]/g, "")].join("\u0001");
    meta.push({landedKey, policyKey: impPolicyKey(r, policyCols) ? JSON.stringify([impNormText(pp.company),impPolicyKey(r, policyCols)]) : "", labelInfo});
    return e;
  });
  const seenLanded = new Map(), seenPolicy = new Set();
  let unresolved=0;
  entries.forEach((e, idx) => {
    const {landedKey, policyKey, labelInfo} = meta[idx], pp=e.pp, r=e.r;
    let who=e.who;
    const landedPolicies=seenLanded.get(landedKey);
    const boardMatches=impBoardMatchCount(boardByStem,e,pp);
    const collision=seen.has(who)||(impLabelNumber(who)!=null&&usedNums.has(impLabelNumber(who)));
    const probable=boardMatches>0 || (!!landedPolicies&&(!policyKey||landedPolicies.has("")||landedPolicies.has(policyKey))) ||
      (!!policyKey&&seenPolicy.has(policyKey)) || (labelInfo.explicit&&collision);
    if (!e.skip && !pp.type&&!pp.company&&!pp.name) e.skip="no product info";
    if (!e.skip && impInactiveStatus(impCell(r,"status"))) e.skip="inactive status — not imported as active";
    if (!e.skip && e.moneyFlags.length) e.skip="invalid or capped money — correct before import";
    if (!e.skip && probable) {
      e.review=boardMatches?"possible existing board case":labelInfo.explicit&&collision?"explicit label collision":"possible duplicate in file";
      const choice=impChoices.get(e.ri);
      if(choice==="skip") e.skip="reviewed duplicate / collision";
      else if(choice!=="keep"){e.skip="awaiting duplicate decision";unresolved++;}
    }
    if(!e.skip&&collision){
      const stem=who.replace(/^\d{1,5}\.?\s+/,"");
      let n=(impLabelNumber(who)||100)+1;
      while(n<=99999&&(usedNums.has(n)||seen.has(n+". "+stem))) n++;
      if(n>99999)e.skip="no unused label number available — review before importing";
      else{e.generatedWho=who;e.labelRenumbered=true;who=n+". "+stem;e.who=who;renumbered++;}
    }
    if (e.skip) skipped++;
    else {
      seen.add(who); importable++;
      if (!seenLanded.has(landedKey)) seenLanded.set(landedKey, new Set());
      seenLanded.get(landedKey).add(policyKey);
      if (policyKey) seenPolicy.add(policyKey);
      const num = impLabelNumber(who); if (num != null) usedNums.add(num);
    }
  });
  const plan = {entries, importable, skipped, renumbered, unresolved};
  impPlanCache = {data: impData, fields: impFields, headers: impHeaders, board: impBoardSig(), plan};
  return plan;
}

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
  /* Every stored free-text field is PII-filtered + capped
     (identifiers fail closed to "" via bvFilterStored). */
  return {type: impFiltered(type, 60), company: impFiltered(company, 120), name: impFiltered(name, 120)};
}
function shareOf(r){ return shareInfo(r).share; }
function previewImport(){
  impPreviewSig=null; document.getElementById("importGo").disabled=true;
  const raw = document.getElementById("csvText").value;
  if (raw.length > 2000000){ botText("That paste is over 2 MB — BookView imports up to 2 MB / 5,000 rows at a time. Split it and import in batches."); return; }
  const parsed = bvParseDelimited(raw);
  if (parsed.error){ botText("That file has an unterminated quoted field — a quote opens and never closes, so the rest of the file would be swallowed. Fix the quote and paste again; nothing was imported."); return; }
  const rows = parsed.rows;
  if (rows.length < 2){ botText("I couldn't read cases from that. Paste comma-, tab- (Excel), or semicolon-separated data with a header row first, plus at least one case row."); return; }
  if (rows.length > 5001){ botText("That's " + (rows.length - 1) + " rows — BookView imports up to 5,000 rows at a time. Split it and import in batches."); return; }
  const colCount = Math.max.apply(null, rows.map(r => r.length));
  if (colCount > 64){ botText("That's " + colCount + " columns — BookView imports up to 64 columns at a time. Remove the extra columns and try again."); return; }
  if (!rows[0].some(h => guessField(h) !== "skip")){ botText("I couldn't recognize any columns in that header row. Include headers like Client Name, Status, Company, Product, FYC — comma, tab, or semicolon separated."); return; }
  impDelimiter = parsed.delimiter;
  impHeaders = rows[0];
  impData = rows.slice(1); impDupRemoved = 0;
  const resolved = impResolveFields(impHeaders);
  impFields = resolved.fields; impDupCols = resolved.warnings;
  impPlanCache = null; impFilterCache = new Map();
  impChoices=new Map();impPreviewSig=impBoardSig();impPreviewRaw=raw;
  renderImportPreview();
}
function impChoose(ri, value){
  if(impPreviewSig!==impBoardSig()){previewImport();return;}
  impChoices.set(ri,value);impPlanCache=null;renderImportPreview();
}
function renderImportPreview(){
  const plan = impPlan();
  const fieldName = {category:"Product category",funding:"Funding",linkedTasks:"Linked tasks",pii:"Identifier \u2014 always stripped", notes:"Notes \u2014 stripped (can carry account details)", name:"Name \u2192 initials label", firstname:"First name \u2192 initials label", middlename:"Middle name \u2192 initials label", lastname:"Last name \u2192 initials label", label:"Case label", type:"Type", company:"Company", product:"Product \u2014 split into type, company, name", status:"Status", fyc:"FYC", size:"Case size", share:"My share", commissionTiming:"Commission timing — Advance or Delivery", advanceReceived:"Advance received — Yes or No", appdate:"App date", age:"Age (days)", state: "State \u2014 saved as its code (FL, CA\u2026)", skip: "Not imported"};
  let html = '<table class="mapt"><tr><th>Your column</th><th>BookView does this</th></tr>' + impHeaders.map((h, i) =>
    '<tr' + ((impFields[i] === "pii" || impFields[i] === "notes") ? ' class="piirow"' : "") + '><td>' + esc(h) + '</td><td>' + esc(fieldName[impFields[i]]) + '</td></tr>').join("") + '</table>';
  html += '<p class="dim" style="margin:12px 0 4px">First rows as they will land \u2014 identifiers and notes are not shown or saved:</p>';
  html += plan.entries.slice(0, 5).map(e => { const st = e.state; return '<div class="improw">' + esc(e.who) + ' \u00B7 ' + esc([e.pp.type, e.pp.company, e.pp.name, st.code].filter(Boolean).join(" \u00B7 ")) + ' \u00B7 ' + esc(e.status) + ' \u00B7 FYC ' + ("$"+bvClampMoney(e.fyc * e.share.share).toFixed(2)) + (e.skip ? ' \u00B7 <span class="dim">skipped \u2014 ' + esc(e.skip) + '</span>' : '') + (st.invalid ? ' \u00B7 <span class="dim">state not recognized \u2014 left blank</span>' : '') + '</div>'; }).join("");
  html += '<p>Rows: '+impData.length+' = '+plan.importable+' ready + '+(plan.skipped-plan.unresolved)+' skipped + '+plan.unresolved+' awaiting review.</p>';
  const ready=plan.entries.filter(e=>!e.skip);
  const cents=k=>ready.reduce((n,e)=>n+Math.round(e[k]*100),0);
  html += '<p>Ready gross FYC: $'+(cents("fyc")/100).toFixed(2)+' · premium/size: $'+(cents("size")/100).toFixed(2)+'</p>';
  plan.entries.filter(e=>e.review).forEach(e=>{
    html+='<div class="improw">Row '+(e.ri+2)+' · '+esc(e.who)+' · '+esc(e.review)+' <select aria-label="Decision for row '+(e.ri+2)+'" onchange="impChoose('+e.ri+',this.value)"><option value="">Review required</option><option value="keep" '+(impChoices.get(e.ri)==="keep"?"selected":"")+'>Keep as distinct (renumber if needed)</option><option value="skip" '+(impChoices.get(e.ri)==="skip"?"selected":"")+'>Skip as duplicate</option></select></div>';
  });
  const badStates = plan.entries.filter(e => e.state.invalid).length;
  if (badStates) html += '<p class="dim" style="margin:8px 0 0">' + badStates + ' row' + (badStates === 1 ? "" : "s") + ' ha' + (badStates === 1 ? "s" : "ve") + ' a state BookView doesn\u2019t recognize \u2014 those cases import with the state left blank.</p>';
  if (impDupRemoved) html += '<p class="dim" style="margin:8px 0 0">' + impDupRemoved + ' exact duplicate row' + (impDupRemoved === 1 ? "" : "s") + ' removed \u2014 each case imports once.</p>';
  if (plan.renumbered) {
    const moves = plan.entries.filter(e => e.labelRenumbered).slice(0, 10)
      .map(e => esc(e.generatedWho) + ' \u2192 ' + esc(e.who)).join(", ");
    html += '<p class="dim" style="margin:8px 0 0">' + plan.renumbered + ' generated label' + (plan.renumbered === 1 ? "" : "s") + ' collided with a case already on the board and will land under the next unused number: ' + moves + (plan.renumbered > 10 ? ", \u2026" : "") + '. Review these before importing — they are distinct cases, not duplicates.</p>';
  }
  if (plan.skipped) {
    const reasons = {};
    plan.entries.forEach(e => { if (e.skip) reasons[e.skip] = (reasons[e.skip] || 0) + 1; });
    html += '<p class="dim" style="margin:8px 0 0">' + plan.skipped + ' row' + (plan.skipped === 1 ? "" : "s") + ' will be skipped (' + Object.keys(reasons).map(k => reasons[k] + " \u00D7 " + esc(k)).join("; ") + ').</p>';
  }
  impDupCols.forEach(w => { html += '<p class="dim" style="margin:8px 0 0">Duplicate column: ' + esc(w) + '.</p>'; });
  const moneyFlagged = plan.entries.filter(e => e.moneyFlags && e.moneyFlags.length);
  if (moneyFlagged.length) {
    const kinds = [...new Set(moneyFlagged.flatMap(e => e.moneyFlags))];
    const label = {formula: "a spreadsheet formula BookView can't evaluate (row skipped — paste values instead)", clamped: "an amount over $1B (row skipped)", unrecognized: "an amount BookView couldn't read (row skipped)"};
    html += '<p class="dim" style="margin:8px 0 0">' + moneyFlagged.length + ' row' + (moneyFlagged.length === 1 ? "" : "s") + ' had ' + kinds.map(k => label[k] || k).join("; ") + '.</p>';
  }
  const statusDefaulted = plan.entries.filter(e => !e.skip && e.statusDefaulted).length;
  if (statusDefaulted) html += '<p class="dim" style="margin:8px 0 0">' + statusDefaulted + ' row' + (statusDefaulted === 1 ? "" : "s") + ' had no recognizable stage \u2014 they will import as With Carrier. Cancel and fix the file if that is wrong.</p>';
  const shareAdjusted = plan.entries.filter(e => e.share.adjusted).length;
  if (shareAdjusted) html += '<p class="dim" style="margin:8px 0 0">' + shareAdjusted + ' row' + (shareAdjusted === 1 ? "" : "s") + ' had a share BookView adjusted \u2014 missing or unrecognized counts as 100%, negative as 0%, over 100% capped at 100%.</p>';
  document.getElementById("importPreview").innerHTML = html;
  document.getElementById("importGo").disabled=!!plan.unresolved || !plan.importable;
  document.getElementById("importGo").textContent = "Import " + plan.importable + " case" + (plan.importable === 1 ? "" : "s");
  document.getElementById("importStep1").style.display = "none";
  document.getElementById("importStep2").style.display = "block";
}
function doImport(){
  if(impPreviewSig!==impBoardSig()||impPreviewRaw!==document.getElementById("csvText").value){previewImport();botText("Board or file changed; review the new preview before importing.");return;}
  const plan = impPlan();
  if(plan.unresolved||!plan.importable)return;
  let added = 0, badStates = 0;
  const firstId = Math.max(Date.now(), ...S.cases.map(c=>Number(c.id)||0))+1;
  plan.entries.forEach(e => {
    if (e.skip) return;
    const ri = e.ri;
    const st = e.state;
    if (st.invalid) badStates++;
    S.cases.push({id: firstId + ri, _uuid: (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : undefined, who: bvCapField(e.who, 60), type: e.pp.type, company: e.pp.company, product: e.pp.name, state: st.code, status: e.status, detail: "",
      age: e.age, appDate: e.appDate || appDateOf({age: e.age}), fyc: e.fyc, credits: 0,
      size: e.size, share: e.share.share, commissionTiming: e.commissionTiming,
      advanceReceived: e.commissionTiming === "advance" ? e.advanceReceived : null, splits: [],
      docs: false, productCategory:e.category, funding:e.funding, waitingOn: "", stuck: false, tasks:e.tasks});
    added++;
  });
  impPreviewSig=null;
  const skipped = plan.skipped; impPlanCache = null; impFilterCache = new Map();
  save(); renderKPIs(); renderFilters(); renderCases(); renderTasks(); renderCalendar();
  closeImport();
  botText("Imported " + added + " case" + (added === 1 ? "" : "s") + " onto your board" + (plan.renumbered ? " \u2014 " + plan.renumbered + " generated label" + (plan.renumbered === 1 ? " was" : "s were") + " renumbered to an unused number (distinct cases, shown in preview)" : "") + (badStates ? " \u2014 " + badStates + " row" + (badStates === 1 ? "" : "s") + " had an unrecognized state, left blank" : "") + (impDupRemoved ? " \u2014 " + impDupRemoved + " exact duplicate row" + (impDupRemoved === 1 ? "" : "s") + " removed" : "") + (skipped ? " \u2014 " + skipped + " row" + (skipped === 1 ? "" : "s") + " skipped (reasons shown in preview)" : "") + ". Anything that looked like a client identifier \u2014 and every free-text note \u2014 was stripped on your device before anything was saved.");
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

