/* BookView shared PII + label module — SINGLE SOURCE (Dec 21, 2026).
   Loaded by app/index.html and demo.html (as app/bookview-pii.js)
   before their main scripts; bookview-cloud.js consumes the same
   globals. This replaces the three drifting copies that lived in
   app index.html, bookview-cloud.js (the *Cloud duplicates) and
   demo.html (weaker guard, newer label code). Edit PII/label logic
   HERE only — tools/stress-gate.mjs fails if a second definition
   reappears in any client file.
   Fail-closed contract: consumers check BV_PII_READY / typeof
   before sending anything to Vera; if this file failed to load,
   sends block instead of going out unredacted. */
"use strict";
/* Number-first labels (AJ, Dec 16, 2026): "33. Jade A A", no periods.
   Normalizes legacy name-first / initials labels for display. */
function bvLabel(who){
  const s = String(who || "").trim().replace(/\s+/g, " ");
  let m = s.match(/^(\d{1,5})\.?\s+([A-Za-z]+)(?:\s+([A-Za-z])\.?)?(?:\s+([A-Za-z])\.?)?$/);
  if (m) return m[1] + ". " + m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase() + (m[3] ? " " + m[3].toUpperCase() : "") + (m[4] ? " " + m[4].toUpperCase() : "");
  m = s.match(/^([A-Za-z]+)\s+([A-Za-z])\.?\s+([A-Za-z])\.?\s+(\d{1,5})$/);
  if (m) return m[4] + ". " + m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() + " " + m[2].toUpperCase() + " " + m[3].toUpperCase();
  /* Two-token name-first too ("Jane D 34" -> "34. Jane D"): the
     app copy handled this, the demo copy did not — merged here. */
  m = s.match(/^([A-Za-z]+)\s+([A-Za-z])\.?\s+(\d{1,5})$/);
  if (m) return m[3] + ". " + m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() + " " + m[2].toUpperCase();
  m = s.match(/^([A-Za-z]{2,4})\s+(\d{1,5})$/);
  if (m) return m[2] + ". " + m[1].toUpperCase();
  return s.replace(/\./g, "");
}
/* Number-first inside Vera prose too: server summaries/readbacks
   can embed the stored order ("Saved \u2014 Jane D 34 is on the
   board", "John M S 12"); display reorders, stored labels and
   already-number-first text are untouched. */
function bvLabelText(text){
  return String(text == null ? "" : text)
    .replace(/\b([A-Z][a-z]+)\s+([A-Z])\.?\s+([A-Z])\.?\s+(\d{1,5})\b/g,
      (m, f, mi, li, n) => n + ". " + f + " " + mi + " " + li)
    .replace(/\b([A-Z][a-z]+)\s+([A-Z])\.?\s+(\d{1,5})\b/g,
      (m, f, li, n) => n + ". " + f + " " + li);
}
function deriveLabel(name, n){
  /* Number-first label: "101. Daniel R K" — first name + initials,
     matching the product format ("33. Jade A A"), no periods. */
  const toks = String(name || "").replace(/[^A-Za-z ]/g, " ").split(/\s+/).filter(Boolean);
  if (!toks.length) return (100 + n) + ". CSV";
  const first = toks[0].charAt(0).toUpperCase() + toks[0].slice(1).toLowerCase();
  const ini = toks.length > 2 ? [toks[1][0], toks[toks.length - 1][0]]
            : toks.length > 1 ? [toks[1][0]] : [];
  return (100 + n) + ". " + first + (ini.length ? " " + ini.map(c => c.toUpperCase()).join(" ") : "");
}
/* Import-label sanitizer (shared): a label column is untrusted —
   keep only label-shaped values, normalized number-first; anything
   else (a full name, markup) is reduced to a derived label, never
   landed as-is. lab = raw label cell, name = raw name cell,
   n = 1-based row number for deriveLabel. */
function bvImpLabel(lab, name, n){
  lab = String(lab || "").replace(/\s+/g, " ").trim();
  if (lab) {
    if (/^\d{1,5}\.?\s+[A-Za-z]+(?:\s+[A-Za-z]\.?){0,2}$/.test(lab) ||
        /^[A-Za-z]+(?:\s+[A-Za-z]\.?){1,2}\s+\d{1,5}$/.test(lab) ||
        /^[A-Za-z]{2,4}\s+\d{1,5}$/.test(lab))
      return bvLabel(lab);
    return deriveLabel(lab, n);
  }
  return deriveLabel(name, n);
}
/* CSV columns that are identifiers by header: always stripped. */
const BV_PII_COL = /(ssn|social|dob|birth|phone|email|address|policy\s*(no|num|#)|account|member\s*id)/i;
/* PII hardening (Dec 21, 2026; stress-fix same day): full names in
   context, phones, emails, SSNs. A full name is shortened to a
   first-name-and-initials label ("Add Jane Doe" -> "Add Jane D")
   before display/send/history, so the surname never reaches Vera
   or the chat transcript; other identifiers hard-block via
   bvPIIHit. Covered name shapes: verb-first ("Add/Call/Move Jane
   Doe"), sentence-start, trigger words, lowercase after a trigger
   ("add jane doe"), "Doe, Jane" / "Doe,Jane", hyphenated and
   apostrophe names ("Mary-Jane Watson", "Jane O'Brien"), middle
   name or initial ("Jane Marie Doe", "Jane M Doe"). Conservative
   elsewhere: carriers/products/stages ("New York Life", "North
   American", "Term Life", "Delivery Pending") and labels
   ("34. Jane D") never trip it. Exclusions are regex lookaheads,
   not callback skips, so a skipped phrase ("New Prospect Jane
   Doe") still lets the real name match at the next anchor.
   SINGLE SOURCE: this file (app/bookview-pii.js) is the only
   copy — app, demo and cloud all load it; edit here only. */

/* Domain allowlist (Dec 23, 2026 review fix): exact multiword
   carrier / stage / stage-detail / product phrases are masked
   before the name rules and restored after, so "Awaiting Funds",
   "Principal Financial" and "chase underwriting" are never read
   as First+Last. Exact phrases only — single tokens stay
   redactable ("Jane Funds", "Principal Doe" still shorten).
   Mirror list in server _shared/redact.ts; stress gate compares. */
var BV_ALLOW_PHRASES = [
  "Client Declined No Longer Interested",
  "Incomplete Requirements Not Received",
  "All Delivery Requirements Received",
  "Delivery Requirements Outstanding",
  "eDelivery Sent Awaiting Signature",
  "Brokerage Mutual Fund Transfer",
  "Surrendering Carrier Custodian",
  "Third-Party Administrator (TPA",
  "Appointment Licensing Pending",
  "Awaiting Surrendering Carrier",
  "CD Brokerage Transfer Pending",
  "NIGO Requirements Outstanding",
  "Medical Records APS Provider",
  "Revised Illustration Pending",
  "Submitted Awaiting Interview",
  "Statement of Health Pending",
  "Transfer Rollover Requested",
  "Funds Received and Applied",
  "Account Opened and Funded",
  "Additional info requested",
  "Business Overhead Expense",
  "Initial Deposit Confirmed",
  "Phone Interview Completed",
  "Phone Interview Scheduled",
  "Principal Financial Group",
  "Midland National Life",
  "Thrivent Financial",
  "Midland National",
  "Third Party Administrator",
  "Awaiting carrier receipt",
  "Awaiting Client Decision",
  "Delivery Receipt Pending",
  "Issued Awaiting Delivery",
  "Requirements outstanding",
  "Delivery Receipt Signed",
  "NIGO Correction Pending",
  "Off-Exchange Individual",
  "Premium Due at Delivery",
  "Awaiting Custodian TPA",
  "Cancelled Before Issue",
  "Delivered and Accepted",
  "EFT Bank Draft Pending",
  "Hybrid Asset-Based LTC",
  "Illustration Presented",
  "Non-Qualified Transfer",
  "Paramed Exam Completed",
  "Paramed Exam Scheduled",
  "Partial Funds Received",
  "Application Submitted",
  "Brighthouse Financial",
  "Fact-Finder Completed",
  "Individual Disability",
  "IRA Transfer Rollover",
  "Best Interest Review",
  "Best-Interest Review",
  "continuing education",
  "Corebridge Financial",
  "Disability Insurance",
  "Fidelity Investments",
  "Massachusetts Mutual",
  "Postponed by Carrier",
  "Prudential Financial",
  "Declined by carrier",
  "Dental Vision Combo",
  "Discovery Scheduled",
  "Existing Cash Value",
  "Foresters Financial",
  "Group Dental Vision",
  "Illustration Signed",
  "In Free-Look Period",
  "Medicare Supplement",
  "National Life Group",
  "Northwestern Mutual",
  "Principal Financial",
  "Received by Carrier",
  "Single Premium Life",
  "Statement of Health",
  "Suitability Pending",
  "Withdrawn by client",
  "Awaiting Signature",
  "Awaiting signature",
  "chase requirements",
  "chase underwriting",
  "Contract Delivered",
  "Delivery scheduled",
  "Harborlight Mutual",
  "Medicare Advantage",
  "Medicare ID",
  "Offer Not Accepted",
  "Pending signatures",
  "Proposal Presented",
  "Securian Financial",
  "Short-Term Medical",
  "Suitability Review",
  "Transfer Completed",
  "Underwriter Review",
  "Voluntary Benefits",
  "Amendment Pending",
  "Application taken",
  "Awaiting Delivery",
  "Awaiting rollover",
  "Awaiting Rollover",
  "Fact-find pending",
  "Fidelity Guaranty",
  "Interview Pending",
  "Lincoln Financial",
  "Premium Deposited",
  "United Healthcare",
  "Critical Illness",
  "Delivery Pending",
  "Delivery Receipt",
  "Dental Insurance",
  "Free Look Period",
  "Group Disability",
  "Health Insurance",
  "Jackson National",
  "Summit Peak Life",
  "Vision Insurance",
  "With underwriter",
  "ACA Marketplace",
  "American Equity",
  "Contract Issued",
  "Global Atlantic",
  "Medical Records",
  "Mutual of Omaha",
  "Phone Interview",
  "Placed In Force",
  "Premium Pending",
  "Sent to carrier",
  "Social Security",
  "Traditional LTC",
  "Account Funded",
  "Awaiting Check",
  "Awaiting check",
  "Awaiting Funds",
  "Awaiting Issue",
  "Discovery Held",
  "eDelivery Sent",
  "EFT Bank Draft",
  "Exam scheduled",
  "Existing funds",
  "Financial Plan",
  "Funds Received",
  "Funds received",
  "Group Benefits",
  "Life Insurance",
  "Long Term Care",
  "Long-Term Care",
  "New Money Cash",
  "North American",
  "Universal Life",
  "Awaiting Labs",
  "Awaiting labs",
  "chase carrier",
  "Check Pending",
  "Final Expense",
  "Fixed Annuity",
  "In Good Order",
  "National Life",
  "New York Life",
  "Pending Tasks",
  "Variable Life",
  "Allianz Life",
  "APS Received",
  "Awaiting APS",
  "Delta Dental",
  "Exam Company",
  "Exam Pending",
  "Group Dental",
  "Group Health",
  "John Hancock",
  "Labs Pending",
  "Pacific Life",
  "Paramed Exam",
  "With Carrier",
  "APS Ordered",
  "APS Pending",
  "CD Maturity",
  "Issued Paid",
  "Mass Mutual",
  "Part D (PDP",
  "Penn Mutual",
  "Wells Fargo",
  "Chase Bank",
  "chase labs",
  "Group Life",
  "Vera Tasks",
  "Whole Life",
  "chase aps",
  "follow up",
  "LTC Rider",
  "New Money",
  "New money",
  "Not Taken",
  "Term Life",
  "In Force"
];
function bvMaskAllow(text){
  var extra = (typeof window !== "undefined" && Array.isArray(window.bvPiiAllowExtra))
    ? window.bvPiiAllowExtra.filter(function(p){ return typeof p === "string" && p.trim().indexOf(" ") > 0; })
    : [];
  var list = BV_ALLOW_PHRASES.concat(extra).sort(function(a,b){ return b.length - a.length; });
  var saved = [];
  var out = String(text);
  list.forEach(function(phrase){
    var pat = phrase.trim().split(/\s+/).map(function(w){
      return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("[\\s-]+");
    out = out.replace(new RegExp("\\b" + pat + "\\b", "gi"), function(m){
      var tok = "BVallow" + saved.length;
      saved.push(m);
      return tok;
    });
  });
  return { text: out, saved: saved };
}
function bvUnmaskAllow(text, saved){
  return String(text).replace(/BVallow(\d+)/g, function(m, i){
    return saved[Number(i)] != null ? saved[Number(i)] : m;
  });
}

function bvRedactFullNames(text){
  var NOT_PAIR = "(?:New York|York Life|North American|Pacific Life|Lincoln Financial|Prudential Financial|Fidelity and|Delaware Life|Mass Mutual|John Hancock|Term Life|Whole Life|Universal Life|Variable Life|Life Insurance|Health Insurance|Dental Insurance|Vision Insurance|Disability Insurance|Final Expense|Long Term|Critical Illness|With Carrier|Delivery Pending|Pending Tasks|Vera Tasks|Book View|Google Drive|Social Security|Date Of|Corebridge Financial|Northwestern Mutual|Mutual of|National Life|Delta Dental|Allianz Life|United Healthcare|New Prospect|New Client|New Case|Penn Mutual|Issued Paid)";
  var NOT_FIRST = "(?:Add|Move|Show|What|When|Who|How|Why|Update|Close|Open|Call|Send|Make|Take|Check|List|Find|Tell|Give|Book|Set|Put|Get|Ask|Note|Save|Delete|Remove|Change|Rename|Import|Schedule|Remind|Follow|Text|Email|Contact|Needs|Wants|Doing|Review|Create|Log|Enter|Thanks|Thank|Hello|Morning|Afternoon|Evening|Saved|Here|There|This|That|Your|Yours|Vera|BookView|Prospect|Client|Case|Today|Tomorrow|Tonight|Yesterday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)";
  var NOT_LAST = "(?:Today|Tomorrow|Tonight|Yesterday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Term|Life|Insurance|Case|Prospect|Client|Submitted|Pending|Approved|Issued|Delivered|Declined|Carrier|Tasks|Paid|Mutual|Dollar|Dollars|Million|Thousand|Hundred)";
  var NOT_FIRST_L = "(?:add|call|move|new|prospect|client|case|term|whole|life|health|dental|vision|final|expense|million|dollar|thousand|hundred|pending|submitted|approved|issued|delivered|declined|delivery|carrier|vera|bookview|today|tomorrow|tonight|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|social|security|google|drive|the|a|an|my|your|her|his|their|this|that|it|me|us|him|them|up|out|back|in|on|to|for|with|at|by|from|about|please|thanks|thank|hello|hi|hey|follow|needs|wants|doing|review|check|show|list|find|get|set|put|make|take|give|tell|ask|note|save|book|what|when|who|how|why|is|are|was|were|be|been|do|does|did|have|has|had|will|would|can|could|should|not|no|yes|ok|okay|sure|just|also|still|already|now|then|here|there|all|any|some|more|most|other|another|same|first|second|last|next|weekly|monthly|daily|annual|yearly|quarterly|minimum|maximum|total|full|half|double|single|joint|individual|group|family|spouse|wife|husband|mother|father|sister|brother|daughter|son|friend|neighbor|doctor|dentist|agent|advisor|manager|owner|assistant|office|home|work|cell|phone|email|address|number|policy|account|premium|face|amount|quote|application|app|form|file|document|task|reminder|meeting|appointment|license|state|states|residents)";
  var NOT_LAST_L = "(?:today|tomorrow|tonight|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|term|life|insurance|case|cases|prospect|prospects|client|clients|submitted|pending|approved|issued|delivered|declined|carrier|tasks|task|dollar|dollars|million|thousand|hundred|quote|application|policy|premium|license|licenses|appointment|meeting|reminder|note|notes|file|form|number|address|phone|email|office|home|work|cell|residents|agents|people|person|man|woman|guy|lady|friend|wife|husband|spouse|mother|father|family|group|plan|plans|coverage|benefit|benefits|health|dental|vision|disability|annuity|retirement|income|tax|taxes|money|cash|check|payment|bill|bills|due|overdue|stuck|waiting|ready|done|complete|completed|finished|started|new|old|big|small|large|high|low|good|bad|best|better|more|less|most|least|very|really|please|thanks|thank|again|back|up|out|in|on|to|for|with|at|by|from|about|after|before|during|until|since|per|each|every|all|any|some|no|not|yes|ok|okay|sure|now|then|here|there|where|when|what|who|how|why|is|are|was|were|will|would|can|could|should|do|does|did|have|has|had|get|got|make|made|take|took|give|gave|tell|told|ask|asked|call|called|text|email|send|sent|move|moved|add|added|update|updated|check|checked|follow|following|wants|want|needs|need|likes|like|loves|hates|works|lives|live|named|known|looking|interested|able|available|busy|free|open|closed|left|right|first|second|third|last|next|other|another|same|different|own|only|even|also|just|still|already|always|never|often|sometimes|maybe|probably|much|many|few|several|both|either|neither|one|two|three|four|five|six|seven|eight|nine|ten)";
  var W = "(?:Mc[A-Z][a-z]+|[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+|[A-Z](?=['\\u2019][A-Za-z]))(?:[-'\\u2019](?:Mc[A-Z][a-z]+|[A-Za-zÀ-ÖØ-Þà-öø-ÿ][a-zà-öø-ÿ]+))*";
  var WL = "(?:[a-z]{2,}(?:[-'][a-z]+)*|[a-z]'[a-z]{2,})";
  var TRIG = "(?:[Aa]dd|[Cc]all|[Mm]ove|[Tt]ext|[Ee]mail|[Cc]ontact|[Pp]rospect|[Cc]lient(?:\\s+(?:is|named))?|[Nn]ame\\s+is|[Mm]et|[Mm]eet|[Ww]ith|[Ff]or|[Tt]o|[Ff]rom|[Aa]bout|[Aa]nd|[Aa]lso|[Nn]ew|[Nn]amed|[Cc]alled|[Ww]ife|[Hh]usband|[Ss]pouse|[Pp]artner|[Bb]eneficiary(?:\\s+is)?|[Cc]o-?signer|[Gg]uarantor|[Aa]pplicant|[Oo]wner|[Mm]other|[Ff]ather|[Dd]aughter|[Ss]on|[Uu]pdate|[Ss]chedule|[Rr]emind|[Rr]ename|[Dd]elete|[Rr]emove|[Cc]lose|[Oo]pen|[Ss]end|[Cc]reate|[Ll]og|[Ee]nter|[Mm]r\\.?|[Mm]rs\\.?|[Mm]s\\.?|[Mm]iss|[Dd]r\\.?)";
  var TRIG_L = "(?:add|call|move|text|email|contact|prospect|client(?:\\s+(?:is|named))?|name\\s+is|met|meet|with|for|to|from|about|and|also|new|named|called|wife|husband|spouse|partner|beneficiary(?:\\s+is)?|co-?signer|guarantor|applicant|owner|mother|father|daughter|son|update|schedule|remind|rename|delete|remove|close|open|send|create|log|enter|mr\\.?|mrs\\.?|ms\\.?|miss|dr\\.?)";
  var PRE = "(^|[.!?:;]\\s+|\\n\\s*|[\"\\u201c(]\\s*|\\bBVallow\\d+\\s+|\\b" + TRIG + "\\s+)";
  var PRE_L = "(^|[.!?:;]\\s+|\\n\\s*|[\"\\u201c(]\\s*|\\b" + TRIG_L + "\\s+)";
  function capName(s){
    return s.split("-").map(function(p){
      return p.charAt(0).toUpperCase() + p.slice(1);
    }).join("-");
  }
  var masked = bvMaskAllow(String(text == null ? "" : text));
  var out = masked.text;

  /* Coordinated names: "jane and john doe joint policy",
     "add jane and john doe", "Jane and John Doe" -> both first
     names kept, shared surname initialled. Runs before pair
     rules so the surname cannot leak as a middle name. */
  out = out.replace(new RegExp("(^|[.!?:;]\\s+|\\n\\s*|\\bBVallow\\d+\\s+|\\b" + TRIG + "\\s+)(?!" + NOT_FIRST + "\\b)(" + W + ")\\s+and\\s+(?!" + NOT_FIRST + "\\b)(" + W + ")\\s+(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, f1, f2, last){ return pre + f1 + " and " + f2 + " " + last.charAt(0); });
  out = out.replace(new RegExp("(^|[.!?:;]\\s+|\\n\\s*|\\bBVallow\\d+\\s+|\\b" + TRIG_L + "\\s+)(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+and\\s+(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")(?=\\s+(?:joint|policy|case|application|needs|wants|called|texted|emailed|asked)\\b|\\s*$)", "g"),
    function(m, pre, f1, f2, last){ return pre + capName(f1) + " and " + capName(f2) + " " + last.charAt(0).toUpperCase(); });
  out = out.replace(new RegExp("\\b(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+and\\s+(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")(?=\\s+(?:joint|policy|case|application)\\b)", "g"),
    function(m, f1, f2, last){ return capName(f1) + " and " + capName(f2) + " " + last.charAt(0).toUpperCase(); });
  /* Plural surname: "the Smiths called" / "the smiths called"
     -> "the S called". Domain plurals excluded. */
  out = out.replace(/\b([Tt]he) ([A-Z][a-z]+)s\b(?=\s+(?:called|texted|emailed|asked|said|want|wants|need|needs|family)\b|\s*$)/g,
    function(m, the, last){
      if (/^(Fund|Task|Case|Carrier|Client|Prospect|Requirement|License|Appointment|Detail|Stage|Option|Member|Agent|Owner|Beneficiar|Polic|Premium|Payment|Check|Lab|Record|Note|Reminder|Meeting|Dollar|Year|Month|Week|Day)$/.test(last)) return m;
      return the + " " + last.charAt(0);
    });
  out = out.replace(/\b(the) ([a-z]+)s(?=\s+(?:called|texted|emailed|asked|said|want|wants|need|needs|family)\b)/g,
    function(m, the, last){
      if (/^(fund|task|case|carrier|client|prospect|requirement|license|appointment|detail|stage|option|member|agent|owner|polic|premium|payment|check|lab|record|note|reminder|meeting|dollar|year|month|week|day)$/.test(last)) return m;
      return the + " " + last.charAt(0).toUpperCase();
    });
  out = out.replace(/\b(call|text|email|contact) the ([A-Z][a-z]+|[a-z]+)s\b/gi,
    function(m, verb, last){
      if (/^(fund|task|case|carrier|client|prospect|requirement|license|appointment|detail|stage|option|member|agent|owner|polic|premium|payment|check|lab|record|note|reminder|meeting|dollar|year|month|week|day)$/i.test(last)) return m;
      return verb + " the " + last.charAt(0).toUpperCase();
    });
  /* Title + single surname: "Mr. Smith" -> "Mr. S". */
  out = out.replace(/\b(Mr|Mrs|Ms|Miss|Dr)\.\s+(?!Paid\b|Mutual\b)([A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+)\b(?!\s+(?:[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]+|[A-Z])\b)/g,
    function(m, title, last){ return title + ". " + last.charAt(0); });
  /* "Doe, Jane" / "Doe,Jane" (+ optional middle) -> "Jane D" */
  out = out.replace(new RegExp(PRE + "(?!" + NOT_FIRST + "\\b)(" + W + "),\\s*(?!" + NOT_FIRST + "\\b)(" + W + ")(?:\\s+(?:(?!" + NOT_LAST + "\\b)(" + W + ")|([A-Z])\\.?))?\\b", "g"),
    function(m, pre, last, first, mid, midInit){
      var mi = mid ? mid.charAt(0) : (midInit || "");
      return pre + first + " " + (mi ? mi + " " : "") + last.charAt(0);
    });
  out = out.replace(new RegExp(PRE_L + "(?!" + NOT_FIRST_L + "\\b)(" + WL + "),\\s*(?!" + NOT_FIRST_L + "\\b)(" + WL + ")(?:\\s+(?:(?!" + NOT_LAST_L + "\\b)(" + WL + ")|([a-z])\\.?))?\\b", "g"),
    function(m, pre, last, first, mid, midInit){
      var mi = mid ? mid.charAt(0).toUpperCase() : (midInit ? midInit.toUpperCase() : "");
      return pre + capName(first) + " " + (mi ? mi + " " : "") + last.charAt(0).toUpperCase();
    });
  /* Particle surnames: "Jane van der Berg", "Jane De La Cruz" —
     the plain pair rule either misses these or leaves the final
     surname standing ("Jane D L Cruz"). */
  out = out.replace(new RegExp(PRE + "(?!" + NOT_FIRST + "\\b)(" + W + ")\\s+(?:(?:van|von|de|der|den|la|le|di|du|Van|Von|De|Der|Den|La|Le|Di|Du)\\s+){1,2}(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, first, last){ return pre + first + " " + last.charAt(0); });
  /* Capitalized full name, optional middle name/initial */
  out = out.replace(new RegExp(PRE + "(?!" + NOT_PAIR + "\\b)(?!" + NOT_FIRST + "\\b)(" + W + ")\\s+(?:(?:(?!" + NOT_LAST + "\\b)(" + W + ")|([A-Z])\\.?)\\s+)?(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, first, mid, midInit, last){
      var mi = mid ? mid.charAt(0) : (midInit || "");
      return pre + first + " " + (mi ? mi + " " : "") + last.charAt(0);
    });
  /* Lowercase full name, only right after a trigger word (or an
     allowlisted phrase: "Awaiting Funds jane doe" still redacts) */
  out = out.replace(new RegExp("\\b((?:BVallow\\d+|" + TRIG_L + ")\\s+)(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?:(?:(?!" + NOT_LAST_L + "\\b)(" + WL + ")|([a-z])\\.?)\\s+)?(?!" + NOT_LAST_L + "\\b)(" + WL + ")\\b", "g"),
    function(m, pre, first, mid, midInit, last){
      var mi = mid ? mid.charAt(0).toUpperCase() : (midInit ? midInit.toUpperCase() : "");
      return pre + capName(first) + " " + (mi ? mi + " " : "") + last.charAt(0).toUpperCase();
    });
  /* ALL-CAPS names after a trigger / at sentence start:
     "Add JANE DOE" -> "Add Jane D". Carrier/product/stage phrases
     stay via the same exclusion lists, uppercased. */
  out = out.replace(new RegExp(PRE + "(?!" + NOT_PAIR.toUpperCase() + "\\b)(?!" + NOT_FIRST.toUpperCase() + "\\b)([A-Z]{2,})\\s+(?!" + NOT_LAST.toUpperCase() + "\\b)([A-Z]{2,})\\b", "g"),
    function(m, pre, first, last){
      return pre + first.charAt(0) + first.slice(1).toLowerCase() + " " + last.charAt(0);
    });
  /* Lowercase/accented pair at sentence start before a verb:
     "jane doe needs paramed", "josé garcía needs paramed".
     Also adverb+verb ("jane doe still needs…"), possessive
     ("jane doe's paramed…"), dash ("jane doe - needs…"), and a
     bare domain noun ("jane doe paramed"). Carrier/stage pairs
     ("penn mutual", "issued paid", "term life") stay excluded. */
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)(?!(?:the|a|an|my|your|her|his|name|wife|husband|client|prospect|this|that|it|penn|issued|term|whole|life|health|pending|delivery|new|north|national|mutual|follow|note|reminder|task)\b)([a-zà-öø-ÿ]{2,}(?:[-'][a-zà-öø-ÿ]+)*)\s+(?!(?:is|mutual|paid|life|insurance|case|pending|submitted|approved|issued|delivered|declined|carrier|tasks|today|tomorrow)\b)([a-zà-öø-ÿ]{2,}(?:[-'][a-zà-öø-ÿ]+)*)(?=(?:'s|\u2019s)?\s+(?:(?:still|also|just)\s+)?(?:needs|wants|is|has|called|texted|emailed|asked|said|lives|works|scheduled|booked|missed|cancelled|canceled|signed|sent|paramed|exam|aps|quote|application|appointment|meeting)\b|\s+-\s+(?:needs|wants|is|has)\b|(?:'s|\u2019s)\b)/g,
    function(m, pre, first, last){ return pre + capName(first) + " " + last.charAt(0).toUpperCase(); });
  /* Lowercase pair anywhere before a person-verb, and after
     note-style prefixes / "w/": "note jane doe needs paramed",
     "follow up jane doe needs paramed", "new case jane doe",
     "follow up w/ jane doe". Exclusion lists keep harmless
     pairs ("penn mutual case", "issued paid case") intact. */
  out = out.replace(new RegExp("\\b((?:note|reminder|task|fyi|update|follow[\\s-]up(?:\\s+w/)?|please\\s+note|new\\s+case|w/)\\s+)(?!(?:needs|wants|is|has|called|texted|emailed|asked|said|lives|works|scheduled|doing|review|check)\\b)(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")\\b", "gi"),
    function(m, pre, first, last){ return pre + capName(first.toLowerCase()) + " " + last.charAt(0).toUpperCase(); });
  out = out.replace(new RegExp("\\b(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")(?=\\s+(?:needs|wants|called|texted|emailed|asked|lives|works)\\b)", "g"),
    function(m, first, last){ return capName(first) + " " + last.charAt(0).toUpperCase(); });
  /* Initial-first: "Add J. Doe" -> "Add J. D" (surname discarded). */
  out = out.replace(new RegExp("\\b(" + TRIG + "\\s+)([A-Z])\\.\\s+(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, init, last){ return pre + init + ". " + last.charAt(0); });
  /* Dec 27 review: single surname as subject ("Garcia needs a
     callback") and separator disguises ("Jane.Doe", "jane_doe").
     Pattern rules only — model-based server detection remains a
     launch blocker; this does not generalize to every name. */
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)(?!(?:Midland|Thrivent|Principal|Penn|Issued|Delivery|Pending|Submitted|Approved|Declined|Carrier|Policy|Premium|License|Renewal|Meeting|Birthday|Callback|Follow|Review|Update|Still|Also|Just|Note|What|When|Who|How|Why|This|That|There|Here|Today|Tomorrow|Vera|BookView|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)\b)([A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]{2,})(?=\s+(?:needs|wants|called|texted|emailed|asked|said)\b)/g,
    function(m, pre, last){ return pre + last.charAt(0); });
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)(?!(?:midland|thrivent|principal|penn|issued|delivery|pending|submitted|approved|declined|carrier|policy|premium|license|renewal|meeting|birthday|callback|follow|review|update|still|also|just|note|what|when|who|how|why|this|that|there|here|today|tomorrow|vera|bookview)\b)([a-zà-öø-ÿ]{3,})(?=\s+(?:needs\s+a\s+callback|needs|wants|called|texted|emailed|asked)\b)/g,
    function(m, pre, last){ return pre + last.charAt(0).toUpperCase(); });
  out = out.replace(new RegExp("\\b(" + TRIG + "\\s+)(?!"+NOT_FIRST+"\\b)(" + W + ")[._](?!"+NOT_LAST+"\\b)(" + W + ")\\b", "g"),
    function(m, pre, first, last){ return pre + first + " " + last.charAt(0); });
  out = out.replace(new RegExp("\\b(" + TRIG_L + "\\s+)(?!"+NOT_FIRST_L+"\\b)(" + WL + ")[._](?!"+NOT_LAST_L+"\\b)(" + WL + ")\\b", "g"),
    function(m, pre, first, last){ return pre + capName(first) + " " + last.charAt(0).toUpperCase(); });
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)([A-Z][a-z]+)[._]([A-Z][a-z]+)(?=\s+(?:needs|wants|called|texted|emailed|asked|is|has)\b)/g,
    function(m, pre, first, last){ return pre + first + " " + last.charAt(0); });
  return bvUnmaskAllow(out, masked.saved);
}
function bvPIIHit(text){
  var x = String(text || "");
  /* SSN: dashed / spaced / dotted groups, or bare 9 digits */
  if (/\b\d{3}[-.\s]\d{2}[-.\s]\d{4}\b/.test(x)) return true;
  if (/\b\d{9}\b/.test(x)) return true;
  if (/\b\d{10}\b/.test(x)) return true;
  if (/\b1\d{10}\b/.test(x)) return true;
  /* Phone: separators optional, so bare 10-digit and
     "(555)5550123" match too; optional leading 1 / +1 */
  if (/(?:\+?1[\s.\-]?)?(?:\(\d{3}\)|\b\d{3})[\s.\-]?\d{3}[\s.\-]?\d{4}\b/.test(x)) return true;
  if (/\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/.test(x)) return true;
  /* SSN variants: 3-3-3 groups, single-spaced digit runs */
  if (/\b\d{3} \d{3} \d{3}\b/.test(x)) return true;
  if (/(?:\b\d ){6,}\d\b/.test(x)) return true;
  /* Spelled-out digit sequences (7+): "one two three four five
     six seven" — SSN/phone dictated as words */
  if (/\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?:[\s,-]+(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)){6,}\b/i.test(x)) return true;
  /* Last-four references: "ssn ends in 6789", "last four 6789" */
  if (/\b(ssn|social security|last\s*(four|4))\b[^0-9]{0,16}\d{4}\b/i.test(x)) return true;
  /* Keyed identifiers, bare or explicit: "policy AB12345678",
     "account 12345678", "acct #99887766", "claim number CLM-123456".
     Token must contain a digit, so "policy docs" stays clean. */
  if (/\b(account|acct|policy|member|claim|routing|card)\s*(no\.?|number|#|id)?\s*[:#]?\s*(?=[A-Za-z0-9-]{4,}\b)[A-Za-z0-9-]*\d[A-Za-z0-9-]*/i.test(x)) return true;
  /* Card numbers grouped 4-4-4-4 / 4-6-5 */
  if (/\b\d{4}[\s-]\d{4}[\s-]\d{4}[\s-]\d{4}\b/.test(x)) return true;
  if (/\b\d{4}[\s-]\d{6}[\s-]\d{5}\b/.test(x)) return true;
  if (/\b\d{13,19}\b/.test(x)) return true;
  /* DOB with a date: "born 01/02/1980", "birthday is January 2 1980".
     Bare operational dates (expiries, exams) stay clean. */
  if (/\b(dob|d\.o\.b\.|date of birth|born|birth\s*date|birthday)\b[^0-9]{0,16}(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/i.test(x)) return true;
  if (/\b(dob|date of birth|born|birth\s*date|birthday)\b[^0-9]{0,16}(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(st|nd|rd|th)?,?\s+\d{4}\b/i.test(x)) return true;
  /* Street address / PO box / city-state-zip / keyed zip */
  if (/\b\d{1,6}\s+(?:[A-Za-z]+\s+){0,3}(street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|place|pl|way|highway|hwy)\b\.?/i.test(x)) return true;
  if (/\bp\.?\s?o\.?\s+box\s+\d+\b/i.test(x)) return true;
  if (/,?\s*\b[A-Z][a-z]+,?\s+[A-Z]{2}\s+\d{5}(-\d{4})?\b/.test(x)) return true;
  if (/\b(zip|zipcode|postal code)\b[^0-9]{0,8}\d{5}\b/i.test(x)) return true;
  /* Obfuscated / dotless email: "jane at example dot com", "jane@example" */
  if (/\b[A-Za-z0-9._%+-]+\s+at\s+[A-Za-z0-9-]+\s+dot\s+(com|net|org|io|co|edu|gov|info|biz|me)\b/i.test(x)) return true;
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]{2,}(?![\w.-])/.test(x)) return true;
  if (/\b[A-Za-z]{2}\d{6,10}\b/.test(x)) return true;
  if (/\b\d{3}[-.]\d{4}\b/.test(x)) return true;
  /* 7-digit phone only with a call/phone keyword ("call 555-0123") */
  if (/\b(call|phone|tel|cell|text)\b[^0-9]{0,12}\d{3}[-. ]\d{4}\b/i.test(x)) return true;
  if (/\b(ssn|social security|date of birth|dob|policy number|account number|phone number|email address|home address)\b/i.test(x)) return true;
  /* Driver's license + Medicare/MBI (Dec 23 review): keyed forms
     and bare MBI shape. Bare "license" alone stays sendable —
     agent license/NPN is public. */
  if (/\b(driver'?s?\s+licen[cs]e|dl)\s*(no\.?|number|#|id)?\s*[:#]?\s*[A-Za-z0-9-]*\d[A-Za-z0-9-]*/i.test(x)) return true;
  if (/\b(medicare|mbi)\s*(no\.?|number|#|id)?\s*(is\s+)?[:#]?\s*(?=[A-Za-z0-9-]{4,}\b)[A-Za-z0-9-]*\d[A-Za-z0-9-]*/i.test(x)) return true;
  if (/\b[1-9][A-Za-z][A-Za-z0-9]-?\d-?[A-Za-z]-?[A-Za-z0-9]\d-?[A-Za-z]{2}\d{2}\b/.test(x)) return true;
  /* Full name: exactly what the redactor would shorten, so the
     gate and the redactor can never disagree. After redaction
     the label ("Jane D") no longer hits. */
  return bvRedactFullNames(x) !== x;
}
window.bvLabel = bvLabel;
window.bvLabelText = bvLabelText;
window.deriveLabel = deriveLabel;
window.bvImpLabel = bvImpLabel;
window.BV_PII_COL = BV_PII_COL;
/* Typed-field filter (Dec 23 review): task text/labels, renames
   and support chat were saved as typed. Same contract as Vera
   send — redact full names to labels, hard-block identifiers,
   fail closed if this module is somehow absent at call time
   (callers check typeof). Returns {ok, text, shortened}. */
var BV_MAX_TEXT_CHARS = 8000;
function bvTextTooLong(text){ return String(text == null ? "" : text).length > BV_MAX_TEXT_CHARS; }
function bvFilterTyped(text){
  var raw = String(text == null ? "" : text);
  if (bvTextTooLong(raw)) return { ok: false, text: raw, shortened: false, reason: "too_long" };
  var red = bvRedactFullNames(raw);
  if (bvPIIHit(red)) return { ok: false, text: raw, shortened: false };
  return { ok: true, text: red, shortened: red !== raw };
}
window.bvFilterTyped = bvFilterTyped;
window.BV_MAX_TEXT_CHARS = BV_MAX_TEXT_CHARS;
window.bvTextTooLong = bvTextTooLong;
/* Shared import/export utilities (Dec 27, 2026): app + demo load
   this module, so money/delimiter/CSV-formula rules cannot drift. */
function bvParseMoney(raw){
  if (typeof raw === "number") return isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
  var s = String(raw == null ? "" : raw).trim();
  if (!s) return 0;
  s = s.replace(/^[=+\-@\t\r]+(?=[=+\-@])/, ""); /* formula prefix junk */
  var neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  if (/^-/.test(s)) { neg = true; s = s.slice(1).trim(); }
  if (/-$/.test(s)) { neg = true; s = s.slice(0, -1).trim(); }
  var mult = 1, m = s.match(/([kKmM])\s*$/);
  if (m) { mult = /k/i.test(m[1]) ? 1000 : 1000000; s = s.slice(0, m.index).trim(); }
  s = s.replace(/[$£€\s]/g, "").replace(/,/g, "");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s)) return 0;
  var v = parseFloat(s) * mult;
  return Math.round((neg ? -v : v) * 100) / 100;
}
function bvParseDelimited(text){
  var s = String(text == null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  var first = s.split("\n").find(function(l){ return l.trim() !== ""; }) || "";
  var counts = { ",": 0, "\t": 0, ";": 0 }, q = false;
  for (var i = 0; i < first.length; i++) {
    var ch = first[i];
    if (ch === '"') q = !q;
    else if (!q && counts.hasOwnProperty(ch)) counts[ch]++;
  }
  var delim = counts["\t"] >= counts[","] && counts["\t"] >= counts[";"] && counts["\t"] > 0 ? "\t"
    : counts[";"] > counts[","] ? ";" : ",";
  var rows = [], row = [], cur = ""; q = false;
  for (var j = 0; j < s.length; j++) {
    var c = s[j];
    if (q) {
      if (c === '"') { if (s[j+1] === '"') { cur += '"'; j++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return { rows: rows.filter(function(r){ return r.some(function(c){ return String(c).trim() !== ""; }); }), delimiter: delim };
}
function bvCsvCell(v){
  var s = String(v == null ? "" : v);
  /* Spreadsheet formula injection: neutralize leading = + - @
     (and tab/CR tricks) unless it is a plain negative number. */
  if (/^[\t\r ]*[=+@]/.test(s) || (/^[\t\r ]*-/.test(s) && !/^-\d+(?:\.\d+)?$/.test(s.trim())))
    s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function bvCapField(v, max){ return String(v == null ? "" : v).trim().slice(0, max || 120); }
window.bvParseMoney = bvParseMoney;
window.bvParseDelimited = bvParseDelimited;
window.bvCsvCell = bvCsvCell;
window.bvCapField = bvCapField;
window.BV_ALLOW_PHRASES = BV_ALLOW_PHRASES;
window.bvRedactFullNames = bvRedactFullNames;
window.bvPIIHit = bvPIIHit;
/* Back-compat aliases: cloud historically carried its own copies
   under these names; they now point at the one implementation. */
window.bvRedactFullNamesCloud = bvRedactFullNames;
window.bvPIIHitCloud = bvPIIHit;
window.BV_PII_READY = true;
