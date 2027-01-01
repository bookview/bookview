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
     matching the product format ("33. Jade A A"), no periods.
     Reversed import names ("Featherstone, Marisol") are surname-
     first: the comma is the signal, so the label is built from
     the given name and the surname is initialled, never kept. */
  let rawName = String(name || "");
  const comma = rawName.indexOf(",");
  if (comma > 0) {
    const lastPart = rawName.slice(0, comma).replace(/[^A-Za-z' -]/g, " ").split(/\s+/).filter(Boolean);
    const givenPart = rawName.slice(comma + 1).replace(/[^A-Za-z' -]/g, " ").split(/\s+/)
      .filter(t => t && !/^(jr|sr|ii|iii|iv|v|md|phd|esq)$/i.test(t));
    if (lastPart.length && givenPart.length)
      rawName = givenPart.concat(lastPart).join(" ");
  }
  const toks = rawName.replace(/[^A-Za-z ]/g, " ").split(/\s+/)
    .filter(t => t && !/^(jr|sr|ii|iii|iv|v|md|phd|esq)$/i.test(t));
  if (!toks.length) return (100 + n) + ". CSV";
  const first = toks[0].charAt(0).toUpperCase() + toks[0].slice(1, 40).toLowerCase();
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
    return bvCapField(deriveLabel(lab, n), 60);
  }
  return bvCapField(deriveLabel(name, n), 60);
}
/* CSV columns that are identifiers by header: always stripped. */
const BV_PII_COL = /(ssn|social|dob|birth|phone|email|address|policy\s*(no|num|#)|account|member\s*id|passport|tax\s*(id|identification)|\btin\b|\bein\b|certificate\s*(no|number|#|id)|medicare|\bmbi\b|driver'?s?\s+licen[cs]e)/i;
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
  "National Guardian",
  "Diminished Capacity Red Flags",
  "Lead Vendor Invoice",
  "Red Flags Training",
  "Lab Slip",
  "Paramed Vendor",
  "Athene Performance Elite",
  "Athene Agility",
  "Brighthouse SmartCare",
  "Lincoln MoneyGuard",
  "Nationwide YourLife",
  "Nationwide Peak",
  "Protective Classic Choice",
  "Symetra SwiftProtector",
  "Transamerica Trendsetter",
  "Transamerica Trendsetter Super",
  "Banner OPTerm",
  "Securian SecureCare",
  "Prudential FlexGuard",
  "Jackson Perspective",
  "Corebridge Power Series",
  "Equitable Structured Capital",
  "Sammons Financial",
  "Americo Financial",
  "Foresters Advantage Plus",
  "Aflac Accident Advantage",
  "Unum Group",
  "MetLife Premier",
  "New York Life Secure Wealth",
  "Secure Wealth",
  "Summit Peak",
  "Performance Elite",
  "Classic Choice",
  "Structured Capital",
  "Power Series",
  "Advantage Plus",
  "Accident Advantage",
  "Reinstatement Application",
  "EFT Authorization",
  "Paid-Up Additions",
  "Accelerated Death Benefit",
  "New Business Submitted",
  "Signature Pages Missing",
  "Exam Results Pending",
  "Labs Results Received",
  "Records Requested",
  "Compliance Approval Pending",
  "Replacement Approval Pending",
  "Illustration Approval Pending",
  "Delivery Appointment Scheduled",
  "Annual Review Scheduled",
  "Premium Draft Scheduled",
  "Commission Statement Posted",
  "Open Enrollment Webinar",
  "Persistency Report",
  "Direct Mail Lead",
  "Standard Tobacco Rating",
  "Height and Weight Chart",
  "Build Chart Rating",
  "Texas Appointment",
  "New York Regulation",
  "Sagicor Life",
  "Global Atlantic ForeAccumulation",
  "Fidelity and Guaranty",
  "Mutual Trust Life",
  "Combined Insurance",
  "Colonial Life",
  "MassMutual Whole Life",
  "Guardian Whole Life",
  "Ohio National Whole Life",
  "Waiver of Premium Rider",
  "Guaranteed Insurability Option",
  "Term Conversion Privilege",
  "Lapse Notice",
  "Beneficiary Change Form",
  "Ownership Change Request",
  "Address Change Form",
  "Bank Draft Authorization",
  "Roth Conversion Illustration",
  "Qualified Longevity Annuity",
  "Fixed Indexed Annuity",
  "Multi-Year Guaranteed Annuity",
  "Single Premium Immediate Annuity",
  "Deferred Income Annuity",
  "Chronic Illness Rider",
  "Return of Premium Term",
  "Level Term",
  "Annual Renewable Term",
  "Dividend Option Election",
  "Premium Waiver Benefit",
  "Disability Income Rider",
  "Overloan Protection Rider",
  "Terminal Illness Rider",
  "Nursing Home Confinement",
  "Attending Physician Statement",
  "Treadmill Test Results",
  "Signature Page Missing",
  "Replacement Form",
  "Illustration Ledger",
  "Suitability Questionnaire",
  "Best Interest Documentation",
  "Trusted Contact Designation",
  "Senior Investor Protection",
  "Vulnerable Adult Exploitation",
  "Diminished Capacity",
  "Anti-Money Laundering",
  "Continuing Education Ethics",
  "License Renewal Appointment",
  "Carrier Contracting Paperwork",
  "Errors and Omissions Renewal",
  "Commission Chargeback Notice",
  "Convention Qualification",
  "Leaders Conference Registration",
  "Client Appreciation Dinner",
  "Seminar Dinner Marketing",
  "Telesales Script Compliance",
  "Orphan Policyholder Reassignment",
  "Succession Planning Workshop",
  "Downline Recruiting Webinar",
  "Upline Override Statement",
  "Birthday Rule Window",
  "Special Enrollment Verification",
  "Medicare Enrollment Period",
  "Social Security Optimization",
  "Estate Planning Seminar",
  "Retirement Income Planning",
  "Tax Diversification Workshop",
  "Preferred Plus Rating",
  "California License Renewal",
  "Florida CE Credits",
  "Best Interest Regulation",
  "March Birthday List",
  "April Premium Draft",
  "May Delivery Appointment",
  "June Annual Reviews",
  "August Convention Trip",
  "Assurant",
  "Homesteaders Life",
  "Pekin Life",
  "Minnesota Life",
  "Manhattan Life",
  "Lafayette Life",
  "Illinois Mutual",
  "Columbus Life",
  "Cincinnati Life",
  "Boston Mutual",
  "Baltimore Life",
  "Funeral Directors Life",
  "National Guardian Life",
  "Arch Capital",
  "Renaissance Re",
  "Everest Re",
  "Partner Re",
  "Hannover Re",
  "Munich Re",
  "Swiss Re",
  "Spanish American",
  "Portuguese Fraternal",
  "Polish Falcons",
  "Pioneer American",
  "Philadelphia American Life",
  "North Coast Life",
  "Missouri Valley Life",
  "Liberty Bankers",
  "Kansas City Life",
  "American Amicable",
  "Midland",
  "Thrivent",
  "Modern Woodmen",
  "Sons of Norway",
  "Grace Period Notice",
  "Collateral Assignment",
  "Absolute Assignment",
  "Conversion Privilege",
  "Guaranteed Insurability",
  "Accidental Death",
  "Accidental Death Benefit",
  "Long Term Care Rider",
  "Critical Illness Rider",
  "Child Rider",
  "Registered Index Linked",
  "Multi Year Guaranteed",
  "Fixed Indexed",
  "Deferred Income",
  "Qualified Longevity",
  "Charitable Remainder",
  "Executive Bonus",
  "Buy Sell",
  "Key Person",
  "Deferred Compensation",
  "Protective Life",
  "Banner Life",
  "Foresters Life",
  "Gleaner Life",
  "Woodmen Life",
  "Catholic United",
  "Catholic United Financial",
  "Royal Neighbors",
  "Royal Neighbors of America",
  "Security Benefit",
  "Security Benefit Life",
  "American National",
  "Ohio National",
  "Ohio National Life",
  "National Western",
  "National Western Life",
  "Columbian Financial Group",
  "Columbian Financial",
  "Colonial Penn Life",
  "Colonial Penn",
  "Preferred Plus",
  "Beneficiary Change",
  "Grace Period",
  "Social Security Claiming",
  "Social Security Benefits",
  "Social Security Administration",
  "Guardian Life Disability",
  "Guardian Life Insurance",
  "Guardian Life",
  "Renewals Due",
  "Renewal Due",
  "New Mexico",
  "New Hampshire",
  "New Jersey",
  "North Carolina",
  "South Carolina",
  "North Dakota",
  "South Dakota",
  "Rhode Island",
  "West Virginia",
  "District of Columbia",
  "Annuity Suitability", "Best Interest Standard", "Long Term Care",
  "Anti Money Laundering", "Continuing Education", "Ethics Training",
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
  "In Force",
  /* Commission share phrases (Dec 30 fix A): after a comma the
     name rule read "my share 50%" as a person ("My S 50%"), so
     Vera never saw the stated share and saved 100%. */
  "commission share",
  "agent share",
  "agent split",
  "my share",
  "our share",
  "my split",
  "our split"
];
var BV_ALLOW_RE = null;
/* Dec 30, 2026 perf: bvRedactFullNames built ~45 giant RegExps on
   every call (~5.8ms) — a 5k-row import took ~29s in filtering.
   Patterns are static, so compile once and reuse. Global regexes
   are only used with String.replace, which resets lastIndex. */
var BV_RE_CACHE = new Map();
function bvRe(pat, flags){
  var k = (flags || "") + "\n" + pat;
  var r = BV_RE_CACHE.get(k);
  if (!r){
    if (BV_RE_CACHE.size > 1024) BV_RE_CACHE.clear();
    r = new RegExp(pat, flags);
    BV_RE_CACHE.set(k, r);
  }
  return r;
}
var BV_RE_AT = [];
function bvReAt(id, pat, flags){
  var r = BV_RE_AT[id];
  if (!r){ r = new RegExp(pat, flags); BV_RE_AT[id] = r; }
  return r;
}
var BV_DOMAIN_SET = null;
var BV_NOT_DOM = null, BV_DOMX = null, BV_NOTDOMX = null, BV_SURNAME_FIRST = null;
function bvAllowRe(extra){
  if (!extra.length && BV_ALLOW_RE) return BV_ALLOW_RE;
  var list = BV_ALLOW_PHRASES.concat(extra).sort(function(a,b){ return b.length - a.length; });
  var pat = list.map(function(phrase){
    return phrase.trim().split(/[^A-Za-z0-9]+/).filter(Boolean).map(function(w){
      return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("[\\s\\-/&()]+");
  }).join("|");
  var re = bvRe("\\b(?:" + pat + ")\\b", "gi");
  if (!extra.length) BV_ALLOW_RE = re;
  return re;
}
function bvMaskAllow(text){
  var extra = (typeof window !== "undefined" && Array.isArray(window.bvPiiAllowExtra))
    ? window.bvPiiAllowExtra.filter(function(p){ return typeof p === "string" && p.trim().indexOf(" ") > 0; })
    : [];
  var saved = [];
  var out = String(text).replace(bvAllowRe(extra), function(m){
    var tok = "BVallow" + saved.length;
    saved.push(m);
    return tok;
  });
  out = bvMaskWork(out, saved);
  out = bvMaskCommon(out, saved);
  return { text: out, saved: saved };
}
/* Work-term allowlist (Dec 30, 2026 Claude blockers): carriers,
   products, every dropdown value and task phrases are work
   vocabulary, never a person. Phrases + non-surname tokens mask
   unconditionally; surname-like carrier tokens (Jackson,
   Lincoln, Delta...) mask only in work context (after a work
   trigger or before a work noun) so "Jane Jackson" still
   shortens. Mirror in server _shared/redact.ts. */
var BV_WORK_PHRASES = [
  "Awaiting 1035",
  "1035 Exchange Requested",
  "Funds Received Applied",
  "Delivered Accepted",
  "Account Opened Funded",
  "Part D PDP",
  "1035 exchange",
  "401k Qualified Plan Rollover",
  "Third-Party Administrator TPA",
  "NIGO — Requirements Outstanding",
  "Appointment / Licensing Pending",
  "Submitted — Awaiting Interview",
  "EFT / Bank Draft Pending",
  "Transfer / Rollover Requested",
  "Awaiting Custodian / TPA",
  "CD / Brokerage Transfer Pending",
  "Funds Received & Applied",
  "Issued — Awaiting Delivery",
  "eDelivery Sent — Awaiting Signature",
  "Delivered & Accepted",
  "Placed — In Force",
  "Account Opened & Funded",
  "Incomplete — Requirements Not Received",
  "Client Declined — No Longer Interested",
  "Part D (PDP)",
  "ACA / Marketplace",
  "Dental / Vision Combo",
  "Hybrid / Asset-Based LTC",
  "Group Dental / Vision",
  "New Money / Cash",
  "EFT / Bank Draft",
  "IRA Transfer / Rollover",
  "401(k) / Qualified Plan Rollover",
  "Brokerage / Mutual Fund Transfer",
  "Medical Records / APS Provider",
  "Surrendering Carrier / Custodian",
  "Third-Party Administrator (TPA)",
  "Oscar Health",
  "Kaiser Permanente",
  "Blue Cross",
  "Blue Shield",
  "Blue Cross Blue Shield",
  "State Farm",
  "Liberty Mutual",
  "American Family",
  "Country Financial",
  "Farm Bureau",
  "Western Southern",
  "Great American",
  "Washington National",
  "Bankers Life",
  "Sun Life",
  "Canada Life",
  "Edward Jones",
  "Raymond James",
  "Commonwealth Financial",
  "Cambridge Investment",
  "LPL Financial",
  "Charles Schwab",
  "Seattle Life",
  "Philadelphia American",
  "Combined Insurance Company",
  "Forethought Life",
  "Resolution Life",
  "MassMutual Ascend",
  "Cedarbrook Mutual",
  "Willow Creek Health",
  "Stonebridge Capital",
  "Pinecrest Life",
  "Lakeside Health",
  "Copper Canyon Life",
  "Beacon Harbor Financial",
  "Redwood Shield Life",
  "Summit Annuity",
  "Bluepine Health",
  "Willow Dental",
  "Harborview Securities",
  "Stonepath Investments",
  "Great Lakes Mutual",
  "Indexed Universal Life",
  "Guaranteed Universal Life",
  "Variable Universal Life",
  "Mortgage Protection",
  "Cancer Insurance",
  "Hospital Indemnity",
  "Short Term Disability",
  "Long Term Disability",
  "Hybrid LTC",
  "Multi Year Guaranteed Annuity",
  "Registered Index Linked Annuity",
  "Variable Annuity",
  "Immediate Annuity",
  "Deferred Annuity",
  "Prescription Drug",
  "Dental Vision",
  "Premium Finance",
  "IRA Rollover",
  "401k Rollover",
  "Roth Conversion",
  "Qualified Plan",
  "Non Qualified",
  "Survivorship Life",
  "Second To Die",
  "Joint Life",
  "Return Of Premium",
  "Waiver Of Premium",
  "Paid Up Additions",
  "Dividend Option",
  "Asset Based LTC",
  "Income Annuity",
  "Guaranteed Income",
  "Lifetime Income",
  "Living Benefits",
  "Death Benefit",
  "Cash Value",
  "Face Amount",
  "Premium Check",
  "Bank Draft",
  "Ownership Change",
  "Address Change",
  "Trusted Contact",
  "Signature Page",
  "Estate Planning",
  "Retirement Income",
  "Tax Diversification",
  "Open Enrollment",
  "Special Enrollment",
  "Birthday Rule",
  "Conversion Option",
  "collect premium",
  "upload documents",
  "verify bank draft",
  "confirm delivery",
  "order paramed",
  "request records",
  "obtain signature",
  "gather documents",
  "prepare illustration",
  "submit application",
  "schedule exam",
  "deliver policy",
  "issue contract",
  "renew license",
  "convert term",
  "exchange policy",
  "check in",
  "reach out",
  "get back",
  "premium draft",
  "signed application",
  "voided check",
  "direct deposit",
  "wire transfer",
  "funds transfer",
  "rollover check",
  "surrender form",
  "transfer form",
  "exchange form",
  "application packet",
  "delivery packet",
  "contract delivery",
  "free look",
  "good order",
  "Great-West",
  "Auto-Owners",
  "UnitedHealthcare",
  "Bright Health",
  "Friday Health",
  "return of premium rider",
  "premium rider",
  "elimination period",
  "text message",
  "voice message",
  "waiver of premium claim",
  "claim filed"
];
var BV_WORK_ALWAYS = "aetna equitable transamerica massmutual athene prudential nationwide protective symetra sagicor ameritas assurity brighthouse corebridge securian foresters thrivent metlife aflac unum cigna humana anthem kaiser centene molina wellcare ambetter allianz americo genworth manulife voya talcott empower ameriprise trustmark homesteaders woodmenlife geico progressive allstate travelers chubb zurich amica erie shelter farmers usaa tiaa bcbs highmark carefirst premera regence alignment clover devoted scan unitedhealthcare vanguard schwab medigap survivorship deposited iul gul vul fia myga spia dia rila ltc ppo hmo epo hdhp hsa fsa pdp eft aps nigo tpa ira va ul";
var BV_WORK_CONTEXT = "american baltimore banner beacon benefits bluepine boston capital catholic cedarbrook cincinnati colonial columbus combined delta fidelity financial gleaner guardian hancock harborlight harborview healthcare insurance investments jackson lafayette lakes lakeside lincoln manhattan midland mutual national ohio pacific pekin penn pinecrest redwood royal securities security stonebridge stonepath summit united western woodmen bright friday horizon oscar principal hartford";
var BV_WORK_ACRONYMS = "IUL GUL VUL FIA MYGA SPIA DIA RILA LTC PPO HMO EPO HDHP HSA FSA PDP EFT APS NIGO TPA IRA VA UL MA BCBS USAA TIAA";

var BV_WORK_RE = null;
function bvWorkRe(){
  if (BV_WORK_RE) return BV_WORK_RE;
  function esc(w){ return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  var phrases = BV_WORK_PHRASES.slice().sort(function(a,b){ return b.length - a.length; })
    .map(function(p){ return p.trim().split(/[^A-Za-z0-9]+/).filter(Boolean).map(esc).join("[\\s\\-/&()]+"); });
  var always = BV_WORK_ALWAYS.split(" ").sort(function(a,b){ return b.length - a.length; }).map(esc);
  BV_WORK_RE = {
    phrase: new RegExp("\\b(?:" + phrases.join("|") + ")\\b", "gi"),
    always: new RegExp("\\b(?:" + always.join("|") + ")\\b", "gi"),
    acronym: new RegExp("\\b(?:" + BV_WORK_ACRONYMS.split(" ").join("|") + ")\\b", "g"),
    ctxPre: new RegExp("(\\b(?:company|carrier|product|funding|status|detail|type|stage|with|at|from|to|for|via|add|new|set|change|update|move|switch|overwrite|replace|quote|policy|case|the|a|an|underwriting|illustration|application|contract|plan|coverage|medicare|health|life|annuity|term|group|dental|vision|disability|final|expense|BVallow\\d+|[A-Z]\\.?|\\d{1,5}\\.)\\s+)(" +
      BV_WORK_CONTEXT.split(" ").sort(function(a,b){ return b.length - a.length; }).map(esc).join("|") + ")\\b", "gi"),
    ctxPost: new RegExp("\\b(" +
      BV_WORK_CONTEXT.split(" ").sort(function(a,b){ return b.length - a.length; }).map(esc).join("|") +
      ")(?=\\s+(?:case|policy|quote|application|app|premium|underwriting|illustration|contract|plan|coverage|insurance|life|annuity|medicare|health|term|dental|vision|disability|iul|gul|vul|fia|myga|spia|dia|rila|ltc|ppo|hmo|va|ul|whole|universal|variable|final|expense|group|benefits|financial|mutual|national|western|security|benefit|neighbors|united|healthcare|tomorrow|today)\\b)", "gi")
  };
  return BV_WORK_RE;
}
function bvMaskWork(text, saved){
  var re = bvWorkRe();
  function tok(m){ var t = "BVallow" + saved.length; saved.push(m); return t; }
  var out = String(text).replace(re.phrase, tok);
  out = out.replace(re.acronym, tok);
  out = out.replace(re.always, tok);
  out = out.replace(re.ctxPre, function(m, pre, w){ return pre + tok(w); });
  out = out.replace(re.ctxPost, function(m, w){ return tok(w); });
  return out;
}


/* Common-word run masking (Dec 31, 2026 held-out fidelity): a run
   of 2+ ordinary English / work-vocabulary tokens ("QA only",
   "North Star Assurance", "annual review booked", "Waiting On
   Carrier") is prose, not a person, even in Title Case. Mask the
   run before the name rules so they cannot initial it. The word
   list is general vocabulary only: name-like common words (Faith,
   Hope, Grace, Summer Fields, Willow Creek) and identifier
   keywords (policy/account/claim/ssn/dob/...) are deliberately
   absent, strong person triggers (add/call/client:/spouse is)
   before a run suppress masking so "add April Showers" still
   shortens, and a lone common token is never masked here.
   App/device/sync/edit vocabulary (desktop, offline, edit, sync,
   browser, layout, version, backup...) is ordinary note/detail
   prose and is included on the same basis; name-like or
   identifier words (field, page, post, story, cloud, clock,
   account, password, member...) stay deliberately absent. The
   same vocabulary is mirrored in the lone-token keep set
   (BV_SINGLE_KEEP / SINGLE_KEEP) so a one-word detail is not
   initialled either.
   Mirror in server _shared/redact.ts (maskCommonS). */
var BV_COMMON_WORDS =
 "the a an and or but if then else when while until since before after during between into upon against through " +
 "via per for with without within about above below under over again further once here there all any both each " +
 "few more most other some such no nor not only own same so than too very can will just should now is are was " +
 "were be been being have has had having do does did doing would could shall may might must ought you he she it " +
 "we they me him her us them my your his its our their mine yours ours theirs this that these those am as at by " +
 "from in of on to off out up down who whom whose which what where why how because although however therefore " +
 "thus hence meanwhile otherwise instead besides moreover nevertheless nonetheless regardless anyway finally " +
 "first second third last next previous another every either neither none someone anyone everyone nobody " +
 "somebody anybody everybody something anything everything nothing one two three four five six seven eight nine " +
 "ten eleven twelve dozen half double single today tomorrow tonight yesterday morning afternoon evening night " +
 "noon midnight monday tuesday wednesday thursday friday saturday sunday january february march april june july " +
 "august september october november december week weeks month months year years day days hour hours minute " +
 "minutes annual monthly weekly daily quarterly yearly weekend holiday holidays anniversary deadline deadlines " +
 "calendar date dates time times season seasons spring summer fall winter case cases client clients prospect " +
 "prospects lead leads carrier carriers premium premiums quote quotes application applications illustration " +
 "illustrations signature signatures document documents paperwork form forms file files record records note " +
 "notes task tasks meeting meetings appointment appointments callback callbacks reminder reminders review " +
 "reviews summary summaries report reports statement statements invoice invoices receipt receipts contract " +
 "contracts plan plans coverage coverages benefit benefits rider riders option options conversion conversions " +
 "exchange exchanges transfer transfers rollover rollovers replacement replacements surrender surrenders " +
 "maturity dividend dividends billing payment payments deposit deposits withdrawal withdrawals contribution " +
 "contributions distribution distributions allocation allocations commission commissions expense expenses income " +
 "incomes salary salaries budget budgets fund funds funding bank banks draft drafts check checks money cash " +
 "dollar dollars percent percentage rate rates amount amounts balance balances value values price prices cost " +
 "costs fee fees charge charges refund refunds credit credits debit debits loan loans mortgage mortgages estate " +
 "estates trust trusts attorney attorneys lawyer lawyers doctor doctors clinic clinics hospital hospitals lab " +
 "labs result results exam exams paramed parameds medical health dental vision disability annuity annuities " +
 "assurance reinsurance underwriting underwriter underwriters approval approvals requirement requirements " +
 "delivery deliveries enrollment enrollments registration registrations renewal renewals training trainings " +
 "course courses ethics office offices home homes number numbers reference references detail details status " +
 "statuses stage stages type types category categories product products company companies group groups team " +
 "teams agent agents advisor advisors manager managers owner owners beneficiary beneficiaries spouse spouses " +
 "wife husband partner partners applicant applicants insured customer customers person people family families " +
 "child children parent parents mother father sister brother daughter son aunt uncle cousin neighbor neighbors " +
 "friend friends role roles job jobs work works business businesses service services program programs project " +
 "projects campaign campaigns event events seminar seminars workshop workshops conference conferences webinar " +
 "webinars dinner dinners lunch lunches breakfast breakfasts party parties celebration celebrations appreciation " +
 "recognition recognitions award awards bonus bonuses tier tiers production productions persistency lapse lapses " +
 "reinstatement reinstatements contestability incontestability clause clauses provision provisions exclusion " +
 "exclusions limitation limitations guarantee guarantees guaranteed waiver waivers elimination period periods " +
 "inflation protection protections compound simple interest interests cap caps floor floors participation " +
 "participations spread spreads index indices portfolio portfolios investment investments retirement retirements " +
 "pension pensions roth traditional qualified nonqualified taxable taxfree deferred immediate fixed indexed " +
 "variable universal whole term life lives death deaths accidental dismemberment key buy sell agreement " +
 "agreements charitable remainder preneed funeral funerals burial burials cremation cremations cemetery " +
 "cemeteries memorial memorials nursing assisted living memory care cares wellness preventive routine physical " +
 "mental behavioral financial legal education college colleges school schools university universities institute " +
 "institutes academy academies foundation foundations association associations society societies council " +
 "councils department departments bureau bureaus agency agencies administration administrations authority " +
 "authorities board boards committee committees initiative initiatives holdings associates consulting solutions " +
 "systems technologies technology software platform platforms network networks center centers centre centres " +
 "laboratory laboratories cooperative cooperatives federation federations alliance alliances coalition " +
 "coalitions consortium partnership partnerships corporation corporations incorporated incorporation limited " +
 "liability llc inc corp ltd plc add adds added call calls called calling text texts texted contact contacts " +
 "contacted meet meets met send sends sent sending receive receives received receiving confirm confirms " +
 "confirmed confirming verify verifies verified verifying submit submits submitted submitting request requests " +
 "requested requesting obtain obtains obtained gather gathers gathered prepare prepares prepared drafted deliver " +
 "delivers delivered issue issues issued renew renews renewed convert converts converted schedule schedules " +
 "scheduled reschedule rescheduled book books booked booking cancel cancels cancelled canceled sign signs signed " +
 "signing attach attaches attached upload uploads uploaded download downloads print prints printed copy copies " +
 "copied scan scans scanned filed filing log logs logged enter enters entered create creates created open opens " +
 "opened close closes closed delete deletes deleted remove removes removed rename renames renamed update updates " +
 "updated change changes changed move moves moved switch switches switched replace replaces replaced follow " +
 "follows followed checked chase chases chased collect collects collected pay pays paid paying owe owes owed " +
 "wait waits waiting await awaits awaiting need needs needed want wants wanted like likes liked prefer prefers " +
 "preferred ask asks asked thank thanks thanked remind reminds reminded noted visit visits visited ping pings " +
 "pinged nudge nudges nudged talk talks talked speak speaks spoke reach reaches reached get gets got getting " +
 "give gives gave take takes took make makes made keep keeps kept put puts set sets setting show shows showed " +
 "list lists listed find finds found look looks looked see sees saw tell tells told save saves saved start " +
 "starts started finish finishes finished complete completes completed done worked working live lived join joins " +
 "joined joining leave leaves left arrive arrives arrived return returns returned bring brings brought buys " +
 "bought sells sold selling try tries tried trying help helps helped use uses used using go goes going gone come " +
 "comes came coming run runs running write writes wrote read reads reading estimate estimates estimated revisit " +
 "revisits revisited discuss discusses discussed reviewed approve approves approved decline declines declined " +
 "accept accepts accepted reject rejects rejected offer offers offered quoted apply applies applied enroll " +
 "enrolls enrolled register registers registered sort sorts sorted order orders ordered rank ranks ranked filter " +
 "filters filtered grouped hold holds held holding forward forwards forwarded reply replies replied respond " +
 "responds responded answer answers answered question questions questioned explain explains explained describe " +
 "describes described provide provides provided include includes included contain contains contained require " +
 "requires required allow allows allowed permit permits permitted enable enables enabled ensure ensures ensured " +
 "determine determines determined decide decides decided choose chooses chose select selects selected pick picks " +
 "picked assign assigns assigned designate designates designated appoint appoints appointed hire hires hired " +
 "fire fires fired promote promotes promoted retire retires retired resign resigns resigned transferred relocate " +
 "relocates relocated travel travels traveled drove fly flies flew stay stays stayed remain remains " +
 "remained continue continues continued begin begins began end ends ended stop stops stopped pause pauses paused " +
 "resume resumes resumed delay delays delayed postpone postpones postponed advance advances advanced expedite " +
 "expedites expedited process processes processed handle handles handled manage manages managed coordinate " +
 "coordinates coordinated arrange arranges arranged organize organizes organized planned planning ready readies " +
 "readied finalize finalizes finalized conclude concludes concluded wrap wraps wrapped launch launches launched " +
 "introduce introduces introduced present presents presented demonstrate demonstrates demonstrated teach teaches " +
 "taught train trains trained coach coaches coached mentor mentors mentored supervise supervises supervised " +
 "oversee oversees oversaw monitor monitors monitored track tracks tracked measure measures measured evaluate " +
 "evaluates evaluated assess assesses assessed audit audits audited inspect inspects inspected examine examines " +
 "examined investigate investigates investigated research researches researched study studies studied analyze " +
 "analyzes analyzed compare compares compared contrast contrasts contrasted summarize summarizes summarized " +
 "reported documented recorded archive archives archived store stores stored retrieve retrieves retrieved search " +
 "searches searched locate locates located identify identifies identified validate validates validated certify " +
 "certifies certified authorize authorizes authorized admit admits admitted discharge discharges discharged " +
 "treat treats treated diagnose diagnosed prescribe prescribes prescribed refer refers referred " +
 "recommend recommends recommended suggest suggests suggested advise advises advised counsel counsels counseled " +
 "consult consults consulted new old big small large high low best better good great full total final different " +
 "important urgent pending active inactive stuck funded expired valid current former future recent early late " +
 "soon still already also even really quite rather pretty almost nearly mostly mainly especially generally " +
 "usually often sometimes always never ever yet twice please hello sure sorry well right back front top bottom " +
 "north south east west central local national western eastern northern southern general specific special " +
 "regular standard plus prime elite premier superior basic simplified critical long short medium moderate severe " +
 "mild chronic acute vacation auto property casualty umbrella flood earthquake theft accident naive cafe facade " +
 "protege fiance fiancee cliche touche entree souffle brulee creme alabama alaska arizona arkansas california " +
 "colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana " +
 "maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada hampshire jersey " +
 "mexico york carolina dakota ohio oklahoma oregon pennsylvania rhode island tennessee texas utah vermont " +
 "virginia washington wisconsin wyoming columbia rico guam peak peaks summit summits ridge ridges valley valleys " +
 "river rivers lake lakes mountain mountains ocean oceans coast coasts harbor harbors bay bays islands bridge " +
 "bridges park parks garden gardens forest forests meadow meadows prairie prairies desert deserts canyon canyons " +
 "cliff cliffs falls springs creek creeks brook brooks stream streams pond ponds shore shores beach beaches dune " +
 "dunes bluff bluffs hollow hollows grove groves orchard orchards vineyard vineyards farm farms ranch ranches " +
 "barn barns cabin cabins lodge lodges cottage cottages house houses apartment apartments condo condos townhouse " +
 "townhouses duplex duplexes villa villas mansion mansions manor manors castle castles palace palaces tower " +
 "towers plaza plazas square squares " +
 " " +
 " cove coves point points landing landings crossing crossings junction junctions " +
 "station stations depot depots terminal terminals airport airports port ports marina marinas dock docks pier " +
 "piers wharf wharves lighthouse lighthouses census censuses payroll payrolls elsewhere window windows rule " +
 "rules strategy strategies claiming due re regarding concerning bakery bakeries restaurant restaurants grocery groceries store stores shop shops market markets hotel hotels motel motels warehouse warehouses factory factories salon salons barber barbers gym gyms studio studios pharmacy pharmacies mail mails mailing postage stamp stamps envelope envelopes package packages parcel parcels pickup pickups shipment shipments tracking label labels barcode barcodes inventory inventories stock stocks shelf shelves aisle aisles checkout checkouts cashier cashiers vendor vendors supplier suppliers distributor distributors wholesaler wholesalers retailer retailers merchant merchants seller sellers buyer buyers consumer consumers star stars moon moons sun suns sky skies cloud clouds rain rains snow snows wind winds storm storms thunder lightning rainbow rainbows comet comets meteor meteors planet planets galaxy galaxies universe universes cosmos aurora auroras eclipse eclipses dawn dawns dusk dusks twilight twilights sunrise sunrises sunset sunsets crown crowns eagle eagles lion lions tiger tigers bear bears wolf wolves fox foxes deer horse horses mustang mustangs buffalo elk moose antelope gazelle zebra giraffe elephant dragon dragons phoenix griffin unicorn angel angels saint saints holy sacred divine eternal infinite supreme paramount royal imperial majestic grand greater greatest major minor senior junior elder elders younger oldest youngest newest latest earliest influence influences influencer influencers batch batches main docs doc break breaks employer employers employee employees employment employments workplace workplaces workforce workforces career careers occupation occupations profession professions industry industries sector sectors " +
 " desktop desktops laptop laptops tablet tablets mobile mobiles device devices browser browsers screen screens keyboard keyboards mouse touchpad touchpads printer printers scanner scanners camera cameras microphone microphones speaker speakers headphones charger chargers battery batteries layout layouts menu menus icon icons image images photo photos video videos audio folder folders paragraph paragraphs section sections header headers footer footers title titles subtitle subtitles caption captions comment comments notification notifications alert alerts popup popups modal modals dialog dialogs input inputs checkbox checkboxes dropdown dropdowns toggle toggles slider sliders timer timers alarm alarms settings profile profiles avatar avatars channel channels thread threads offline online sync synced syncing unsynced autosave autosaved unsaved queued queue queues retry retries connection connections connect connected connecting disconnect disconnected internet wifi signal signals server servers remote remotely storage database databases data merge merged merging conflict conflicts resolve resolved resolving resolution resolutions version versions backup backups restore restored restoring archiving duplicate duplicates duplicated original originals temporary permanently partial partially incomplete failed failure failures error errors warning warnings successful successfully edit edits edited editing editor editors revise revised revising revision revisions amend amended amending correction corrections correct corrected correcting fix fixes fixing modify modified modifying modification modifications adjust adjusted adjusting adjustment adjustments tweak tweaks tweaked tweaking wording phrasing spelling grammar punctuation format formatted formatting font fonts size sizes spacing alignment alignments margin margins padding paste pasted pasting undo redo typing typed import imports imported importing export exports exported exporting refresh refreshed refreshing reload reloaded reloading cache cached caching scroll scrolled scrolling zoom zoomed zooming click clicked clicking tap tapped tapping tab tabs mode modes app apps entry entries shown history histories access accesses accessed accessing item items level levels position positions shortcut shortcuts volume volumes setup setups lost";
var BV_COMMON_SET = null;
function bvCommonTok(raw){
  if (!BV_COMMON_SET) BV_COMMON_SET = new Set(BV_COMMON_WORDS.split(" "));
  if (BV_COMMON_SET.has(raw)) return true;
  var w = String(raw).toLowerCase().replace(/['\u2019]s$/, "");
  if (!/^[a-z'-]+$/.test(w)) w = w.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  if (BV_COMMON_SET.has(w)) return true;
  /* Prefix derivation: an ordinary prefixed form of a common word
     ("unsaved", "rechecked", "preapproved", "unpaid", "overdue")
     is prose too, without listing every derivation. The stem must
     itself be a listed common word of 4+ letters, so name-shaped
     tokens ("Prescott", "Underwood", "Misty") never derive. */
  var pm = w.match(/^(?:un|re|pre|non|over|under|out|mis|dis)([a-z'-]{4,})$/);
  return !!(pm && BV_COMMON_SET.has(pm[1]));
}
function bvMaskCommon(text, saved){
  var s = String(text);
  var re = /[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u0100-\u017f]+(?:[-'][A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u0100-\u017f]+)*/g;
  var toks = [], m;
  while ((m = re.exec(s))) toks.push({ w: m[0], i: m.index, e: m.index + m[0].length });
  if (toks.length < 2) return s;
  function cls(t){
    var w = t.w;
    if (w === "BVallow" && /\d/.test(s.charAt(t.e))) return "allow";
    if (/^(add|call|text|email|contact|met|meet|visit|ping|nudge|ask|thank|remind)$/i.test(w)) return "trigger";
    if (/^[A-Z]{2,6}$/.test(w) && !/^[-\u2013\u2014\/_\.][0-9]/.test(s.slice(t.e, t.e + 2))) return "acronym";
    if (w.split("-").every(function(p){ return bvCommonTok(p); })) return "common";
    return "other";
  }
  var classes = toks.map(cls);
  /* A trigger verb right after a common word is a noun in prose
     ("wellness visit summary"), not an instruction ("visit Jane
     Doe"): reclassify it common so the run can mask. */
  for (var ci = 1; ci < toks.length; ci++)
    if (classes[ci] === "trigger" && /^ +$/.test(s.slice(toks[ci - 1].e, toks[ci].i)) &&
        (classes[ci - 1] === "common" || classes[ci - 1] === "acronym"))
      classes[ci] = "common";
  var mask = toks.map(function(){ return false; });
  var i = 0;
  while (i < toks.length){
    var c0 = classes[i];
    if (c0 !== "common" && c0 !== "acronym"){ i++; continue; }
    var j = i;
    while (j + 1 < toks.length &&
           (classes[j + 1] === "common" || classes[j + 1] === "acronym") &&
           /^ +$/.test(s.slice(toks[j].e, toks[j + 1].i))) j++;
    var commons = 0, k;
    for (k = i; k <= j; k++) if (classes[k] === "common") commons++;
    var acronymLate = false, roleTrigMonth = false, seenRoleTrig = false;
    for (k = i; k <= j; k++){
      if (classes[k] === "acronym" && k > i) acronymLate = true;
      if (/^(client|prospect|lead|applicant|customer|insured|beneficiary|spouse|wife|husband|partner|owner|mother|father|sister|brother|daughter|son|aunt|uncle|cousin|neighbor|add|call|text|email|contact|met|meet|visit|ping|nudge|ask|thank|remind)$/i.test(toks[k].w)) seenRoleTrig = true;
      else if (seenRoleTrig && /^(january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|winter)$/i.test(toks[k].w)) roleTrigMonth = true;
    }
    if (j > i && commons >= 1 && !acronymLate && !roleTrigMonth){
      var before = s.slice(Math.max(0, toks[i].i - 80), toks[i].i).replace(/BVallow(\d+)(\s*)$/, function(mm, n, sp){
        return (saved[Number(n)] || "") + sp;
      });
      var strong = /\b(add|call|text|email|contact|met|meet|visit|ping|nudge|ask|thank|remind|named|follow\s+up\s+with|check\s+in\s+with|reach\s+out\s+to|talk\s+to|speak\s+with|referred\s+by|signed\s+by|name\s+is)\s*[-:]?\s*$/i.test(before) ||
        /\b(client|prospect|lead|applicant|customer|insured|beneficiary|spouse|wife|husband|partner|owner|mother|father|sister|brother|daughter|son|aunt|uncle|cousin|neighbor|attorney|trustee|guardian|executor|annuitant|grantor|settlor|payor|payer|cosigner|co-signer|guarantor)\s+(is|named)\s*[-:]?\s*$/i.test(before) ||
        /\b(client|prospect|lead|applicant|customer|insured|beneficiary|spouse|wife|husband|partner|owner|name)\s*[-:]\s*$/i.test(before);
      var roleAlone = /\b(client|prospect|lead|applicant|customer|insured|beneficiary|spouse|wife|husband|partner|owner|mother|father|sister|brother|daughter|son|aunt|uncle|cousin|neighbor|attorney|trustee|guardian|executor|annuitant|grantor|settlor|payor|payer|cosigner|co-signer|guarantor)\s+$/i.test(before);
      var first = toks[i].w;
      var verbish = /^(joins?|joined|wants?|wanted|needs?|needed|signed|sends?|sent|calling|calls?|called|asks?|asked|meets?|met|visits?|visited|works?|worked|lives?|lived|scheduled|booked|missed|cancelled|canceled|texted|emailed|said|says|is|are|was|were|has|have|had|will|would|can|could|should|may|might|must|does|did|gets?|got|takes?|took|makes?|made|keeps?|kept|starts?|started|ends?|ended|comes?|came|goes?|went|arrives?|arrived|returns?|returned|leaves?|left)$/i.test(first);
      /* Role noun opening the run + month/season next ("beneficiary
         April Showers", "spouse Summer Fields") is a person, not
         prose: leave it for the name rules. */
      var roleMonth = /^(client|prospect|lead|applicant|customer|insured|beneficiary|spouse|wife|husband|partner|owner|mother|father|sister|brother|daughter|son|aunt|uncle|cousin|neighbor)$/i.test(first) &&
        /^(january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|winter)$/i.test(toks[i + 1].w);
      /* Context guard: a common run that other rules key on must
         stay visible — person-verb / lone-noun tails after a name
         ("Pemberton wants term", "Bergstrom file is ready",
         "remind Casimir on Friday"), function-word runs before a
         name ("send the Adeyemi documents", "date of birth"),
         spelled-digit runs ("one two three ..."), and month runs
         after a digit ("turns 35 on February 9"). Masking those
         leaked the identifier the context would have caught. */
      var numWords = 0, hasLone = false, hasVerb = false, hasMonth = false;
      for (k = i; k <= j; k++){
        var lowk = toks[k].w.toLowerCase();
        if (/^(zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/.test(lowk)) numWords++;
        if (/^(file|case|policy|application|account|quote|illustration|paperwork|folder|docs|documents|record|records|claim|renewal|premium|appointment|meeting|joint)$/.test(lowk)) hasLone = true;
        if (/^(needs|wants|called|texted|emailed|asked|said|lives|works|scheduled|booked|missed|cancelled|canceled|signed|sent|need|want|call|text|email|ask|say|lives|work|schedule|book|miss|cancel|sign|send|ends|ending)$/.test(lowk)) hasVerb = true;
        if (/^(january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(lowk)) hasMonth = true;
      }
      var prevCls = i > 0 ? classes[i - 1] : null;
      var nextCls = j + 1 < toks.length ? classes[j + 1] : null;
      var firstLow = toks[i].w.toLowerCase(), lastLow = toks[j].w.toLowerCase();
      var prevWord = i > 0 ? toks[i - 1].w.toLowerCase() : "";
      var contextSkip = numWords >= 2 ||
        (numWords >= 1 && /^\s+\d/.test(s.slice(toks[j].e, toks[j].e + 8))) ||
        (prevCls === "other" &&
          !/^(policy|account|acct|claim|member|certificate|cert|passport|pol)$/.test(prevWord) &&
          (hasVerb || hasLone ||
          /^(and|or|about|for|to|from|with|at|on|in|of|by|per|via|through|after|before|during|wife|husband|spouse|partner|benefit|benefits|rider|riders|joint|ends|ending|last)$/.test(firstLow))) ||
        (nextCls !== null && nextCls !== "common" && nextCls !== "acronym" &&
          (/^(the|a|an|of|her|his|their|my|your|our|its|this|that|last)$/.test(lastLow) ||
           (j - i < 2 && /^(from|to|for|with|at|on|in|by)$/.test(lastLow)))) ||
        (hasMonth && /\d\s*$/.test(before));
      if (!contextSkip && !strong && !roleMonth && !(roleAlone && !verbish && /^[A-Z\u00c0-\u00d6\u00d8-\u00de]/.test(first)))
        for (k = i; k <= j; k++) mask[k] = true;
    }
    i = j + 1;
  }
  if (!mask.some(Boolean)) return s;
  var out = "", pos = 0, k2 = 0;
  while (k2 < toks.length){
    if (!mask[k2]){ k2++; continue; }
    var a = k2;
    while (k2 + 1 < toks.length && mask[k2 + 1] && /^ +$/.test(s.slice(toks[k2].e, toks[k2 + 1].i))) k2++;
    out += s.slice(pos, toks[a].i);
    var tok = "BVallow" + saved.length;
    saved.push(s.slice(toks[a].i, toks[k2].e));
    out += tok;
    pos = toks[k2].e;
    k2++;
  }
  return out + s.slice(pos);
}

var BV_WORK_SET = null;
function bvWorkValue(v){
  if (!BV_WORK_SET){
    BV_WORK_SET = new Set();
    BV_WORK_PHRASES.concat(BV_ALLOW_PHRASES).forEach(function(p){
      BV_WORK_SET.add(p.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
    });
    (BV_WORK_ALWAYS + " " + BV_WORK_CONTEXT).split(" ").forEach(function(w){ BV_WORK_SET.add(w); });
    BV_WORK_ACRONYMS.split(" ").forEach(function(w){ BV_WORK_SET.add(w.toLowerCase()); });
  }
  return BV_WORK_SET.has(String(v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
}
function bvUnmaskAllow(text, saved){
  return String(text).replace(/BVallow(\d+)/g, function(m, i){
    return saved[Number(i)] != null ? saved[Number(i)] : m;
  });
}


/* Single-token values that are carriers / operational words, not
   surnames: a lone stored/free-text token outside this set is
   initialled ("Pemberton" -> "P") because a surname alone must
   never be stored, and pattern rules cannot tell it from a first
   name. Mirror set in server _shared/redact.ts. */
var BV_SINGLE_KEEP = new Set(("allianz prudential metlife aflac athene transamerica nationwide protective symetra sagicor ameritas assurity banner principal thrivent midland securian foresters brighthouse corebridge lincoln pacific delta united guardian penn fidelity vanguard schwab ameriprise tiaa usaa geico nationwide mutual national financial insurance healthcare annuity medicare health dental vision disability advisory securities other term whole universal variable prospect prospects client clients case cases carrier carriers policy policies premium premiums quote quotes application applications submitted pending approved issued delivered declined delivery awaiting funds received signature signatures interview exam paramed labs records medical suitability underwriting review reviews task tasks vera bookview google drive social security new york north american final expense critical illness long care group benefits guaranty northwestern massachusetts onboarding funded discovery illustration enrollment transfer rollover conversion replacement surrender maturity dividend dividends billing collections placement servicing retention prospecting marketing networking referral referrals intake processing closing deposit deposits withdrawal withdrawals contribution contributions distribution distributions allocation allocations rebalance rebalancing performance meeting meetings appointment appointments callback callbacks followup paperwork documents documentation verification license licenses renewal renewals appointment ce ethics training appointment appointments january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday today tomorrow tonight yesterday morning afternoon evening hello thanks thank please note reminder update follow check call text email contact add move send create log enter open close delete remove rename schedule remind prospect lead insured beneficiary spouse wife husband owner applicant trustee payor payer executor annuitant grantor settlor guarantor cosigner complete completed done finished open closed active inactive stuck waiting ready kaplan webce examfx passperfect adbanker noble prometric pearson vue testing center university college institute academy school " + BV_WORK_ALWAYS + " " + BV_WORK_CONTEXT +
  " life annuity medicare health dental vision disability advisory securities term whole universal variable client carrier exam agent underwriter complete prospect submitted delivered declined awaiting funds check transfer rollover collect chase upload verify confirm submit order request obtain gather prepare draft deliver issue renew convert exchange custodian" + " desktop desktops laptop laptops tablet tablets mobile mobiles device devices browser browsers screen screens keyboard keyboards mouse touchpad touchpads printer printers scanner scanners camera cameras microphone microphones speaker speakers headphones charger chargers battery batteries layout layouts menu menus icon icons image images photo photos video videos audio folder folders paragraph paragraphs section sections header headers footer footers title titles subtitle subtitles caption captions comment comments notification notifications alert alerts popup popups modal modals dialog dialogs input inputs checkbox checkboxes dropdown dropdowns toggle toggles slider sliders timer timers alarm alarms settings profile profiles avatar avatars channel channels thread threads offline online sync synced syncing unsynced autosave autosaved unsaved queued queue queues retry retries connection connections connect connected connecting disconnect disconnected internet wifi signal signals server servers remote remotely storage database databases data merge merged merging conflict conflicts resolve resolved resolving resolution resolutions version versions backup backups restore restored restoring archiving duplicate duplicates duplicated original originals temporary permanently partial partially incomplete failed failure failures error errors warning warnings successful successfully edit edits edited editing editor editors revise revised revising revision revisions amend amended amending correction corrections correct corrected correcting fix fixes fixing modify modified modifying modification modifications adjust adjusted adjusting adjustment adjustments tweak tweaks tweaked tweaking wording phrasing spelling grammar punctuation format formatted formatting font fonts size sizes spacing alignment alignments margin margins padding paste pasted pasting undo redo typing typed import imports imported importing export exports exported exporting refresh refreshed refreshing reload reloaded reloading cache cached caching scroll scrolled scrolling zoom zoomed zooming click clicked clicking tap tapped tapping tab tabs mode modes app apps entry entries shown history histories access accesses accessed accessing item items level levels position positions shortcut shortcuts volume volumes setup setups lost").split(" "));
/* Zero-width / NBSP disguises: "Jane\u200bDoe" -> "Jane Doe",
   "Ja\u200bne" -> "Jane". Applied before every name/identifier
   check so the gate and the redactor see the same text. */
var BV_HOMOGLYPH = {"\u0430":"a","\u0435":"e","\u043e":"o","\u0440":"p","\u0441":"c","\u0443":"y","\u0445":"x","\u0456":"i","\u0457":"i","\u0458":"j","\u0455":"s","\u04bb":"h","\u0410":"A","\u0412":"B","\u0415":"E","\u041a":"K","\u041c":"M","\u041d":"H","\u041e":"O","\u0420":"P","\u0421":"C","\u0422":"T","\u0425":"X","\u03b1":"a","\u03bf":"o","\u03bd":"v","\u03c4":"t","\u03c1":"p","\u03ba":"k","\u03c7":"x","\u03c9":"w","\u0391":"A","\u0392":"B","\u0395":"E","\u0397":"H","\u0399":"I","\u039a":"K","\u039c":"M","\u039d":"N","\u039f":"O","\u03a1":"P","\u03a4":"T","\u03a7":"X","\u0396":"Z"};
function bvNormalizePiiText(text){
  return String(text == null ? "" : text)
    .replace(/[\uff01-\uff5e]/g, function(ch){ return String.fromCharCode(ch.charCodeAt(0) - 0xfee0); })
    .replace(/\u3000/g, " ")
    .replace(/%40/gi, "@").replace(/&#0*64;|&#x0*40;/gi, "@")
    .replace(/[\u0370-\u03ff\u0400-\u04ff]/g, function(ch){ return BV_HOMOGLYPH[ch] || ch; })
    .replace(/([a-zà-öø-ÿĀ-ſ])[\u200b\u200c\u200d\u2060\ufeff\u00ad]+([A-ZÀ-ÖØ-ÞĀ-ſ])/g, "$1 $2")
    .replace(/[\u200b\u200c\u200d\u2060\ufeff\u00ad]/g, "")
    .replace(/[\u00a0\u202f]/g, " ");
}
/* Arabic-Indic / Eastern Arabic / fullwidth digits -> ASCII, for
   identifier detection only (the text itself is blocked, never
   rewritten with the digits). */
var BV_DIGIT_MAP = null;
function bvNormalizeDigits(text){
  if (!BV_DIGIT_MAP){
    BV_DIGIT_MAP = {};
    var bases = [0x660,0x6f0,0x7c0,0x966,0x9e6,0xa66,0xae6,0xb66,0xbe6,0xc66,0xce6,0xd66,0xde6,0xe50,0xed0,0xf20,0x1040,0x1090,0x17e0,0x1810,0x1946,0x19d0,0x1a80,0x1a90,0x1b50,0x1bb0,0x1c40,0x1c50,0xa620,0xa8d0,0xa900,0xa9d0,0xa9f0,0xaa50,0xabf0,0xff10];
    for (var i = 0; i < bases.length; i++)
      for (var d = 0; d <= 9; d++) BV_DIGIT_MAP[bases[i] + d] = String(d);
    for (var d2 = 0; d2 <= 8; d2++) BV_DIGIT_MAP[0x2460 + d2] = String(d2 + 1);
    BV_DIGIT_MAP[0x24ea] = "0";
    BV_DIGIT_MAP[0xb9] = "1"; BV_DIGIT_MAP[0xb2] = "2"; BV_DIGIT_MAP[0xb3] = "3";
    for (var d3 = 0; d3 <= 9; d3++) BV_DIGIT_MAP[0x2070 + d3] = String(d3);
  }
  return String(text).replace(/[^\x00-\x7f]/g, function(ch){
    var v = BV_DIGIT_MAP[ch.codePointAt(0)];
    return v != null ? v : ch;
  });
}
function bvRedactFullNames(text){
  /* Blank-line freeze (Dec 28 external review): 8,000 newlines
     made the sentence-start anchors quadratic (~3-6s). Collapse
     long whitespace runs first; a single newline keeps the
     sentence-start semantics the rules rely on. */
  text = String(text == null ? "" : text).replace(/\s{8,}/g, function(m){
    return m.indexOf("\n") >= 0 ? "\n" : " ";
  });
  var NOT_PAIR = "(?:New York|York Life|North American|Pacific Life|Lincoln Financial|Prudential Financial|Fidelity and|Delaware Life|Mass Mutual|John Hancock|Term Life|Whole Life|Universal Life|Variable Life|Life Insurance|Health Insurance|Dental Insurance|Vision Insurance|Disability Insurance|Final Expense|Long Term|Critical Illness|With Carrier|Delivery Pending|Pending Tasks|Vera Tasks|Book View|Google Drive|Social Security|Date Of|Corebridge Financial|Northwestern Mutual|Mutual of|National Life|National Western|Ohio National|American National|Security Benefit|Royal Neighbors|Catholic United|Delta Dental|Allianz Life|United Healthcare|New Prospect|New Client|New Case|Penn Mutual|Issued Paid)";
  var NOT_FIRST = "(?:Collect|Chase|Upload|Verify|Confirm|Submit|Order|Request|Obtain|Gather|Prepare|Draft|Deliver|Issue|Renew|Convert|Exchange|Transfer|Rollover|Sort|Sorted|Oldest|Newest|Youngest|Earliest|Latest|Healthcare|Assigned|Case|Claims|Advance|Trust|Tax|Financial|Insurance|General|Downline|Recruiting|Agency|Mortgage|Loan|Escrow|Notary|Authorized|National|Annuity|Paramed|Fraternal|Rate|Option|Expires|Agreement|Plan|Trust|Contract|Cap|Conversion|Key|Employee|Bonus|Funding|Illustration|Paperwork|Certificate|Lock|Soon|Exercised|Scheduled|Contingent|Dependent|Emergency|Primary|Joint|Covered|Church|Golf|Office|Deferred|Charitable|Qualified|Registered|Accidental|Guaranteed|Absolute|Collateral|Executive|Add|Move|Show|What|When|Who|How|Why|Update|Close|Open|Call|Send|Make|Take|Check|List|Find|Tell|Give|Book|Set|Put|Get|Ask|Note|Save|Delete|Remove|Change|Rename|Import|Schedule|Remind|Follow|Text|Email|Contact|Needs|Wants|Doing|Review|Create|Log|Enter|Thanks|Thank|Hello|Morning|Afternoon|Evening|Saved|Here|There|This|That|Your|Yours|Vera|BookView|Prospect|Client|Case|Today|Tomorrow|Tonight|Yesterday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)";
  var NOT_LAST = "(?:Check|Premium|Policy|Quote|Application|Illustration|Signature|Records|Labs|Exam|Contract|Plan|Coverage|Exchange|Rollover|Transfer|Draft|Receipt|Form|Forms|Document|Documents|Oldest|Newest|Youngest|Earliest|Latest|First|Paperwork|Paramed|Scheduled|Fraternal|Certificate|Rate|Lock|Option|Exercised|Expires|Soon|Agreement|Funding|Plan|Illustration|Trust|Annuity|Contract|Cap|Conversion|Employee|Bonus|Both|All|both|all|about|the|for|with|Today|Tomorrow|Tonight|Yesterday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Term|Life|Insurance|Case|Prospect|Client|Submitted|Pending|Approved|Issued|Delivered|Declined|Carrier|Tasks|Paid|Mutual|Dollar|Dollars|Million|Thousand|Hundred|Interested|Looking|Needs|Wants)";
  var NOT_FIRST_C = NOT_FIRST.replace(/\|January\|February\|March\|April\|May\|June\|July\|August\|September\|October\|November\|December/, "");
  var NOT_FIRST_L = "(?:collect|chase|upload|verify|confirm|submit|order|request|obtain|gather|prepare|draft|deliver|issue|renew|convert|exchange|transfer|rollover|sort|sorted|oldest|newest|youngest|earliest|latest|called|vendor|invoice|twice|aunt|uncle(?:\\s+is)?|cousin(?:\\s+is)?|grandmother(?:\\s+is)?|grandfather(?:\\s+is)?|stepmother|stepson|roommate(?:\\s+is)?|landlord(?:\\s+is)?|tenant(?:\\s+is)?|employer(?:\\s+is)?|supervisor(?:\\s+is)?|mentor(?:\\s+is)?|pastor(?:\\s+is)?|rabbi|priest|imam|coach(?:\\s+is)?|teacher(?:\\s+is)?|nurse(?:\\s+is)?|pharmacist|therapist(?:\\s+is)?|counselor(?:\\s+is)?|realtor(?:\\s+is)?|mortgage|loan|escrow|notary|signer(?:\\s+is)?|authorized|healthcare|advance|trust|tax|financial|insurance|general|upline(?:\\s+is)?|downline|recruiting|agency|assigned|case|claims|examiner(?:\\s+is)?|paramed|lab|translator(?:\\s+is)?|interpreter(?:\\s+is)?|driver(?:\\s+is)?|witness(?:\\s+is)?|successor|estate|american|kansas|liberty|missouri|north|philadelphia|pioneer|polish|portuguese|spanish|swiss|munich|hannover|partner|everest|renaissance|arch|assurant|national|funeral|prearranged|final|direct|seminar|podcast|client|beneficiary|orphan|chargeback|convention|leaders|top|local|senior|vulnerable|diminished|social|estate|annuity|paramed|fraternal|rate|option|expires|agreement|plan|trust|contract|cap|conversion|key|employee|bonus|funding|illustration|paperwork|certificate|lock|soon|exercised|scheduled|guaranteed|insurability|privilege|assignment|deferred|compensation|charitable|remainder|qualified|longevity|indexed|linked|registered|accidental|absolute|collateral|executive|child|rider|critical|illness|grace|notice|commission|statement|credits|ce|due|add|change|request|form|period|letter|rating|plus|preferred|claiming|strategy|trustee|payor|payer|insured|referred|referral|call|move|new|quick|prospect|client|case|term|whole|life|health|dental|vision|final|expense|million|dollar|thousand|hundred|pending|submitted|approved|issued|delivered|declined|delivery|carrier|vera|bookview|timed|scheduled|today|tomorrow|tonight|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|social|security|google|drive|the|a|an|my|your|her|his|their|this|that|it|me|us|him|them|up|out|back|in|on|to|for|with|at|by|from|about|please|thanks|thank|hello|hi|hey|follow|needs|wants|doing|review|check|show|list|find|get|set|put|make|take|give|tell|ask|note|save|book|what|when|who|how|why|is|are|was|were|be|been|do|does|did|have|has|had|will|would|can|could|should|not|no|yes|ok|okay|sure|just|also|still|already|now|then|here|there|all|any|some|more|most|other|another|same|first|second|last|next|weekly|monthly|daily|annual|yearly|quarterly|minimum|maximum|total|full|half|double|single|joint|individual|group|family|spouse|wife|husband|mother|father|sister|brother|daughter|son|friend|neighbor|doctor|dentist|agent|advisor|manager|owner|assistant|office|home|work|cell|phone|email|address|number|policy|account|premium|face|amount|quote|application|app|form|file|document|task|reminder|meeting|appointment|license|state|states|residents)";
  var NOT_LAST_L = "(?:oldest|newest|youngest|earliest|latest|twice|invoice|vendor|called|amicable|city|bankers|valley|coast|american|falcons|fraternal|society|re|reinsurance|treaty|retrocession|collateral|sidecar|capital|mortgage|preneed|funeral|directors|contract|telesales|script|mail|vendor|marketing|dinner|sponsorship|read|appreciation|event|audit|campaign|policyholder|assignment|succession|plan|reserve|hold|qualification|trip|conference|invitation|producer|recognition|chapter|meeting|safe|act|investor|protection|capacity|protocol|seminar|optimization|planning|workshop|paperwork|paramed|scheduled|fraternal|certificate|rate|lock|option|exercised|expires|soon|agreement|funding|plan|illustration|trust|annuity|contract|cap|conversion|employee|bonus|child|rider|illness|notice|mailed|commission|statement|credits|today|change|request|requests|form|forms|period|letter|rating|plus|preferred|claiming|strategy|tomorrow|tonight|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|term|life|insurance|case|cases|prospect|prospects|client|clients|submitted|pending|approved|issued|delivered|declined|carrier|tasks|task|dollar|dollars|million|thousand|hundred|quote|application|policy|premium|license|licenses|appointment|meeting|reminder|note|notes|file|form|number|address|phone|email|office|home|work|cell|residents|agents|people|person|man|woman|guy|lady|friend|wife|husband|spouse|mother|father|family|group|plan|plans|coverage|benefit|benefits|health|dental|vision|disability|annuity|retirement|income|tax|taxes|money|cash|check|payment|bill|bills|due|overdue|stuck|waiting|ready|done|complete|completed|finished|started|new|old|big|small|large|high|low|good|bad|best|better|more|less|most|least|very|really|please|thanks|thank|again|back|up|out|in|on|to|for|with|at|by|from|about|after|before|during|until|since|per|each|every|all|any|some|no|not|yes|ok|okay|sure|now|then|here|there|where|when|what|who|how|why|is|are|was|were|will|would|can|could|should|do|does|did|have|has|had|get|got|make|made|take|took|give|gave|tell|told|ask|asked|call|called|text|email|send|sent|move|moved|add|added|update|updated|check|checked|follow|following|wants|want|needs|need|likes|like|loves|hates|works|lives|live|named|known|looking|interested|able|available|busy|free|open|closed|left|right|first|second|third|last|next|other|another|same|different|own|only|even|also|just|still|already|always|never|often|sometimes|maybe|probably|much|many|few|several|both|either|neither|one|two|three|four|five|six|seven|eight|nine|ten)";
  var NOT_FIRST_LC = NOT_FIRST_L.replace(/\|january\|february\|march\|april\|may\|june\|july\|august\|september\|october\|november\|december/, "");
  var W = "(?:Mc[A-Z][a-z]{1,29}|[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]{1,29}|[A-Z](?=['\\u2019][A-Za-z]))(?:[-'\\u2019](?:Mc[A-Z][a-z]{1,29}|[A-Za-zÀ-ÖØ-Þà-öø-ÿ][a-zà-öø-ÿ]{1,29})){0,3}";
  var WL = "(?:[a-z]{2,30}(?:[-'][a-z]{1,30}){0,3}|[a-z]'[a-z]{2,30})";
  var TRIG = "(?:[Aa]dd|[Cc]all(?:\\s+back)?|[Ff]ollow\\s+up(?:\\s+with)?|[Rr]each\\s+out\\s+to|[Cc]heck\\s+in\\s+with|[Gg]et\\s+back\\s+to|[Mm]ove|[Tt]ext|[Ee]mail|[Cc]ontact|[Pp]rospect|[Ll]ead|[Cc]lient(?:\\s+(?:is|named))?|[Nn]ame\\s+is|[Mm]et|[Mm]eet|[Ww]ith|[Ff]or|[Tt]o|[Ff]rom|[Aa]bout|[Aa]nd|[Aa]lso|[Nn]ew|[Nn]amed|[Cc]alled|[Ww]ife(?:\\s+is)?|[Hh]usband(?:\\s+is)?|[Ss]pouse(?:\\s+is)?|[Pp]artner(?:\\s+is)?|[Bb]eneficiary(?:\\s+is)?|[Cc]o-?signer(?:\\s+is)?|[Gg]uarantor(?:\\s+is)?|[Aa]pplicant(?:\\s+is)?|[Oo]wner(?:\\s+is)?|[Mm]other(?:\\s+is)?|[Ff]ather(?:\\s+is)?|[Dd]aughter(?:\\s+is)?|[Ss]on(?:\\s+is)?|[Rr]eferred\\s+by|[Rr]eferral\\s+from|[Ii]ntroduced\\s+by|[Tt]rustee(?:\\s+is)?|[Pp]ayor(?:\\s+is)?|[Pp]ayer(?:\\s+is)?|[Pp][Oo][Aa](?:\\s+is)?|[Pp]ower\\s+of\\s+attorney(?:\\s+agent)?(?:\\s+is)?|[Ee]xecutor(?:\\s+is)?|[Aa]nnuitant(?:\\s+is)?|[Gg]rantor(?:\\s+is)?|[Ss]ettlor(?:\\s+is)?|[Ii]nsured(?:\\s+is)?|[Aa]sk|[Tt]hank|[Uu]pdate|[Ss]chedule|[Rr]emind|[Rr]ename|[Dd]elete|[Rr]emove|[Cc]lose|[Oo]pen|[Ss]end|[Cc]reate|[Ll]og|[Ee]nter|[Ss]ister(?:\\s+is)?|[Bb]rother(?:\\s+is)?|[Nn]eighbor(?:\\s+is)?|[Cc]o-?worker(?:\\s+is)?|[Cc][Pp][Aa](?:\\s+is)?|[Aa]ttorney(?:\\s+is)?|[Gg]uardian(?:\\s+is)?|[Cc]onservator(?:\\s+is)?|[Bb]ookkeeper(?:\\s+is)?|[Oo]ffice\\s+manager(?:\\s+is)?|[Cc]hurch\\s+member|[Gg]olf\\s+buddy|[Cc]ontingent\\s+beneficiary(?:\\s+is)?|[Pp]rimary\\s+insured(?:\\s+is)?|[Jj]oint\\s+insured(?:\\s+is)?|[Cc]overed\\s+spouse|[Dd]ependent\\s+child|[Ee]mergency\\s+contact(?:\\s+is)?|[Pp]er|[Vv]ia|[Cc]are\\s+of|[Aa]ttention|[Cc]c|[Ss]igned\\s+by|[Ww]itnessed\\s+by|[Ww]aiting\\s+on|[Aa]waiting\\s+docs\\s+from|[Pp]ing|[Nn]udge|[Vv]isit|[Ss]peak\\s+with|[Tt]alk\\s+to|[Aa]unt(?:\\s+is)?|[Uu]ncle(?:\\s+is)?|[Cc]ousin(?:\\s+is)?|[Gg]randmother(?:\\s+is)?|[Gg]randfather(?:\\s+is)?|[Ss]tepmother|[Ss]tepfather|[Ss]tepson|[Ss]tepdaughter|[Ii]n-law|[Rr]oommate(?:\\s+is)?|[Ll]andlord(?:\\s+is)?|[Tt]enant(?:\\s+is)?|[Ee]mployer(?:\\s+is)?|[Ss]upervisor(?:\\s+is)?|[Mm]entor(?:\\s+is)?|[Pp]astor(?:\\s+is)?|[Rr]abbi|[Pp]riest|[Ii]mam|[Cc]oach(?:\\s+is)?|[Tt]eacher(?:\\s+is)?|[Pp]rincipal|[Nn]urse(?:\\s+is)?|[Pp]harmacist|[Tt]herapist(?:\\s+is)?|[Cc]ounselor(?:\\s+is)?|[Rr]ealtor(?:\\s+is)?|[Mm]ortgage\\s+broker|[Ll]oan\\s+officer|[Ee]scrow\\s+officer|[Nn]otary\\s+public|[Ss]igner(?:\\s+is)?|[Cc]o-owner|[Cc]o-borrower|[Aa]uthorized\\s+user|[Hh]ealthcare\\s+proxy(?:\\s+is)?|[Aa]dvance\\s+directive\\s+agent(?:\\s+is)?|[Tt]rust\\s+protector|[Tt]ax\\s+preparer|[Ff]inancial\\s+advisor|[Ii]nsurance\\s+agent|[Gg]eneral\\s+agent|[Uu]pline(?:\\s+is)?|[Dd]ownline\\s+agent|[Rr]ecruiting\\s+manager|[Aa]gency\\s+owner|[Aa]ssigned\\s+underwriter(?:\\s+is)?|[Cc]ase\\s+manager(?:\\s+is)?|[Cc]laims\\s+adjuster|[Ee]xaminer(?:\\s+is)?|[Pp]aramed\\s+tech|[Ll]ab\\s+tech|[Tt]ranslator(?:\\s+is)?|[Ii]nterpreter(?:\\s+is)?|[Dd]river(?:\\s+is)?|[Ww]itness(?:\\s+is)?|[Ss]uccessor\\s+trustee|[Cc]o-trustee|[Ee]state\\s+attorney|[Bb]y|[Tt]hrough|[Mm]r\\.?|[Mm]rs\\.?|[Mm]s\\.?|[Mm]iss|[Dd]r\\.?)";
  var TRIG_L = "(?:add|call(?:\\s+back)?|follow\\s+up(?:\\s+with)?|reach\\s+out\\s+to|check\\s+in\\s+with|get\\s+back\\s+to|move|text|email|contact|prospect|lead|client(?:\\s+(?:is|named))?|name\\s+is|met|meet|with|for|to|from|about|and|also|new|named|called|wife(?:\\s+is)?|husband(?:\\s+is)?|spouse(?:\\s+is)?|partner(?:\\s+is)?|beneficiary(?:\\s+is)?|co-?signer(?:\\s+is)?|guarantor(?:\\s+is)?|applicant(?:\\s+is)?|owner(?:\\s+is)?|mother(?:\\s+is)?|father(?:\\s+is)?|daughter(?:\\s+is)?|son(?:\\s+is)?|referred\\s+by|referral\\s+from|introduced\\s+by|trustee(?:\\s+is)?|payor(?:\\s+is)?|payer(?:\\s+is)?|poa(?:\\s+is)?|power\\s+of\\s+attorney(?:\\s+agent)?(?:\\s+is)?|executor(?:\\s+is)?|annuitant(?:\\s+is)?|grantor(?:\\s+is)?|settlor(?:\\s+is)?|insured(?:\\s+is)?|ask|thank|update|schedule|remind|rename|delete|remove|close|open|send|create|log|enter|sister(?:\\s+is)?|brother(?:\\s+is)?|neighbor(?:\\s+is)?|co-?worker(?:\\s+is)?|cpa(?:\\s+is)?|attorney(?:\\s+is)?|guardian(?:\\s+is)?|conservator(?:\\s+is)?|bookkeeper(?:\\s+is)?|office\\s+manager(?:\\s+is)?|church\\s+member|golf\\s+buddy|contingent\\s+beneficiary(?:\\s+is)?|primary\\s+insured(?:\\s+is)?|joint\\s+insured(?:\\s+is)?|covered\\s+spouse|dependent\\s+child|emergency\\s+contact(?:\\s+is)?|per|via|care\\s+of|attention|cc|signed\\s+by|witnessed\\s+by|waiting\\s+on|awaiting\\s+docs\\s+from|ping|nudge|visit|speak\\s+with|talk\\s+to|aunt(?:\\s+is)?|uncle(?:\\s+is)?|cousin(?:\\s+is)?|grandmother(?:\\s+is)?|grandfather(?:\\s+is)?|stepmother|stepfather|stepson|stepdaughter|in-law|roommate(?:\\s+is)?|landlord(?:\\s+is)?|tenant(?:\\s+is)?|employer(?:\\s+is)?|supervisor(?:\\s+is)?|mentor(?:\\s+is)?|pastor(?:\\s+is)?|rabbi|priest|imam|coach(?:\\s+is)?|teacher(?:\\s+is)?|principal|nurse(?:\\s+is)?|pharmacist|therapist(?:\\s+is)?|counselor(?:\\s+is)?|realtor(?:\\s+is)?|mortgage\\s+broker|loan\\s+officer|escrow\\s+officer|notary\\s+public|signer(?:\\s+is)?|co-owner|co-borrower|authorized\\s+user|healthcare\\s+proxy(?:\\s+is)?|advance\\s+directive\\s+agent(?:\\s+is)?|trust\\s+protector|tax\\s+preparer|financial\\s+advisor|insurance\\s+agent|general\\s+agent|upline(?:\\s+is)?|downline\\s+agent|recruiting\\s+manager|agency\\s+owner|assigned\\s+underwriter(?:\\s+is)?|case\\s+manager(?:\\s+is)?|claims\\s+adjuster|examiner(?:\\s+is)?|paramed\\s+tech|lab\\s+tech|translator(?:\\s+is)?|interpreter(?:\\s+is)?|driver(?:\\s+is)?|witness(?:\\s+is)?|successor\\s+trustee|co-trustee|estate\\s+attorney|by|through|mr\\.?|mrs\\.?|ms\\.?|miss|dr\\.?)";
  var PRE = "(^|[.!?:;]\\s+|\\n\\s*|[\"\\u201c(]\\s*|\\[removed\\]\\s+|\\bBVallow\\d+\\s+|\\b(?:[Pp]olicy|[Aa]ccount|[Aa]cct|[Cc]ertificate|[Cc]ert|[Cc]laim|[Mm]ember|[Cc]ase)\\s+(?:#|no\\.?|number)?\\s*[A-Z0-9][A-Z0-9-]*\\s+|\\b" + TRIG + "\\s+)";
  var PRE_L = "(^|[.!?:;]\\s+|\\n\\s*|[\"\\u201c(]\\s*|\\[removed\\]\\s+|\\b(?:policy|account|acct|certificate|cert|claim|member|case)\\s+(?:#|no\\.?|number)?\\s*[a-z0-9][a-z0-9-]*\\s+|\\b" + TRIG_L + "\\s+)";
  function capName(s){
    return s.split("-").map(function(p){
      return p.charAt(0).toUpperCase() + p.slice(1);
    }).join("-");
  }
  var masked = bvMaskAllow(bvNormalizePiiText(text));
  var out = masked.text;

  /* Supplementary shapes (Dec 27 fresh failures): mixed case,
     hyphen/slash/dot/underscore separators, label-dash prefixes
     ("Client-Jane Doe"), brackets, reversed "Doe, Jane" in those
     contexts, initial+surname, second occurrences. Domain words
     are lookahead exclusions (not callback skips) so a skipped
     phrase cannot consume the real name after it. Carriers are
     already masked above; single carrier tokens (Midland,
     Thrivent) are in the exclusion set too. */
  var BV_DOMAIN_WORDS = "underwriter vendor invoice twice slip expired treadmill whatsapp change period letter rating plus preferred colonial columbian claiming strategy administration statement both file folder paperwork documents docs illustration both quick timed scheduled guardian renewals renewal interested looking lead acct ending ends social passport certificate cert tax tin ein ssn dob birth born zip postal routing claim member card bank photo add call move text email contact met meet named name update schedule remind rename delete remove close open send create log enter cosigner signer guarantor trustee payor payer poa executor annuitant grantor settlor insured referred referral introduced attorney power million dollar dollars thousand hundred birthday party one two three four five six seven eight nine ten fyc aps nigo as van von de der den la le di du alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada hampshire jersey mexico carolina dakota ohio oklahoma oregon pennsylvania rhode island tennessee texas utah vermont virginia washington wisconsin wyoming columbia midland thrivent principal penn mutual national life financial insurance term whole universal variable health dental vision disability annuity medicare supplement advantage final expense critical illness long care group benefits fidelity guaranty lincoln prudential corebridge northwestern massachusetts delta united healthcare allianz pacific delaware john hancock york north american summit peak harborlight cedarbrook pinecrest stonebridge willow beacon carrier company product plan policy premium quote application submitted pending approved issued delivered declined delivery awaiting funds received signature interview exam paramed labs records medical suitability underwriting underwriter review tasks task case cases prospect prospects client clients vera bookview google drive social security date birth monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december today tomorrow tonight yesterday the a an my your her his their this that it me us him them you i we they he she is are was were be been do does did have has had will would can could should not no yes ok okay sure just also still already now then here there all any some more most other another same first second last next weekly monthly daily annual total full half double single joint individual family spouse wife husband mother father sister brother daughter son friend neighbor doctor dentist agent advisor manager owner assistant office home work cell phone email address number account face amount form file document reminder meeting appointment license state states residents needs wants called texted emailed asked said lives works scheduled booked missed cancelled canceled signed sent good morning afternoon evening hello thanks thank please see look check show list find get set put make take give tell ask note save book what when who how why follow up out back in on to for with at by from about and or of per each every new old big small large high low best better less least very really again where which while during before after until since over under between into upon about against through per via etc mr mrs ms miss dr st ave rd blvd ln ct ce due commission commissions statement statements credits credit notice notices mailed mailing rider riders accidental guaranteed insurability option options exercised conversion privilege expires expiry incontestability contestability clause clauses absolute collateral assignment assignments person sell agreement agreements funding executive bonus deferred compensation charitable remainder trust trusts qualified longevity income fixed indexed index linked multi year years registered child western ohio security royal neighbors catholic united woodmen gleaner fraternal coworker guardian conservator bookkeeper contingent dependent emergency primary joint covered church golf buddy office manager witnessed waiting ping nudge visit speak talk chase awaiting docs paramed scheduled fraternal rate lock exercised expires soon agreement funding plan contract cap employee key bonus sell buy executive charitable qualified registered accidental guaranteed absolute collateral deferred fixed indexed multi annuity paperwork certificate illustration trust conversion option aunt uncle cousin grandmother grandfather stepmother stepfather stepson stepdaughter roommate landlord tenant employer supervisor mentor pastor rabbi priest imam coach teacher nurse pharmacist therapist counselor realtor mortgage broker loan escrow notary public signer authorized healthcare proxy advance directive trust protector tax preparer financial advisor insurance general upline downline recruiting agency assigned underwriter claims adjuster examiner tech translator interpreter driver witness successor estate amicable city bankers valley coast philadelphia pioneer polish falcons portuguese spanish swiss munich hannover partner everest renaissance arch assurant preneed funeral directors prearranged telesales direct mail vendor seminar marketing dinner podcast sponsorship appreciation audit campaign orphan policyholder succession chargeback reserve convention qualification leaders conference producer recognition chapter senior safe vulnerable investor diminished capacity optimization workshop seminar planning baltimore boston cincinnati columbus dayton empire grange illinois kansas lafayette liberty manhattan minnesota missouri guardian pekin falcons society reinsurance treaty retrocession collateral sidecar capital mortgage directors contract script lead event local top court table national association state ethics product specific regulation protection protocol trusted contact exploitation retirement medicare enrollment giving strategy cancer diabetes diabetic insulin metformin asthma hiv dialysis apnea cpap kidney liver stroke seizure dementia arthritis glaucoma cataract hypertension cirrhosis emphysema hepatitis leukemia lymphoma melanoma carcinoma chemotherapy screening heart attack sort sorted sorting order ordered rank ranking oldest newest youngest earliest latest ascending descending alphabetical grouped grouping filtered filtering collect chase upload verify confirm submit order request obtain gather prepare deliver issue renew convert exchange custodian deposited survivorship underwriter agent check premium draft receipt form forms document documents " + BV_WORK_ALWAYS + " " + BV_WORK_CONTEXT;
  if (!BV_DOMAIN_SET) BV_DOMAIN_SET = new Set(BV_DOMAIN_WORDS.split(" "));
  var NOT_DOM = BV_NOT_DOM || (BV_NOT_DOM = "(?!(?:" + BV_DOMAIN_WORDS.split(" ").sort(function(a,b){return b.length-a.length;}).join("|") + ")\\b)");
  var NT = "(?:[A-Za-zÀ-ÖØ-Þà-öø-ÿ]{2,30}(?:['’\\-][A-Za-zÀ-ÖØ-Þà-öø-ÿ]{1,30}){0,3}|[A-Za-zÀ-ÖØ-Þà-öø-ÿ]['’][A-Za-zÀ-ÖØ-Þà-öø-ÿ]{2,30}(?:[-'][A-Za-zÀ-ÖØ-Þà-öø-ÿ]{1,30}){0,3})";
  var NAME1 = NOT_DOM + "(" + NT + ")";
  function capTok(w){
    return w.split(/([-'])/).map(function(seg){
      if (seg === "-" || seg === "'") return seg;
      if (/^mc/i.test(seg) && seg.length > 2) return "Mc" + seg.charAt(2).toUpperCase() + seg.slice(3).toLowerCase();
      return seg.charAt(0).toUpperCase() + seg.slice(1).toLowerCase();
    }).join("");
  }
  var CTX = "(^|[.!?:;]\\s+|\\n\\s*|[\\[({\"“]\\s*|,\\s+|\\bBVallow\\d+\\s+|\\b(?:client|prospect|lead|applicant|customer|insured|name|case|beneficiary|spouse|wife|husband|partner|owner|add|call|move|text|email|contact|met|meet|with|for|about|named|update|schedule|remind|rename|delete|remove|close|open|send|create|log|enter|note|reminder|task|fyi|follow[\\s-]up(?:\\s+w/)?|co-?signer|guarantor|referred\\s+by|referral\\s+from|introduced\\s+by|trustee|payor|payer|poa|power\\s+of\\s+attorney|executor|annuitant|grantor|settlor|sister|brother|neighbor|co-?worker|cpa|attorney|guardian|conservator|bookkeeper|office\\s+manager|church\\s+member|golf\\s+buddy|contingent\\s+beneficiary|co-?signer|cosigner|primary\\s+insured|joint\\s+insured|covered\\s+spouse|dependent\\s+child|emergency\\s+contact|per|via|care\\s+of|attention|cc|signed\\s+by|witnessed\\s+by|waiting\\s+on|awaiting\\s+docs\\s+from|ping|nudge|visit|speak\\s+with|talk\\s+to|mother|father|daughter|son|aunt(?:\\s+is)?|uncle(?:\\s+is)?|cousin(?:\\s+is)?|grandmother(?:\\s+is)?|grandfather(?:\\s+is)?|stepmother|stepfather|stepson|stepdaughter|in-law|roommate(?:\\s+is)?|landlord(?:\\s+is)?|tenant(?:\\s+is)?|employer(?:\\s+is)?|supervisor(?:\\s+is)?|mentor(?:\\s+is)?|pastor(?:\\s+is)?|rabbi|priest|imam|coach(?:\\s+is)?|teacher(?:\\s+is)?|principal|nurse(?:\\s+is)?|pharmacist|therapist(?:\\s+is)?|counselor(?:\\s+is)?|realtor(?:\\s+is)?|mortgage\\s+broker|loan\\s+officer|escrow\\s+officer|notary\\s+public|signer(?:\\s+is)?|co-owner|co-borrower|authorized\\s+user|healthcare\\s+proxy(?:\\s+is)?|advance\\s+directive\\s+agent(?:\\s+is)?|trust\\s+protector|tax\\s+preparer|financial\\s+advisor|insurance\\s+agent|general\\s+agent|upline(?:\\s+is)?|downline\\s+agent|recruiting\\s+manager|agency\\s+owner|assigned\\s+underwriter(?:\\s+is)?|case\\s+manager(?:\\s+is)?|claims\\s+adjuster|examiner(?:\\s+is)?|paramed\\s+tech|lab\\s+tech|translator(?:\\s+is)?|interpreter(?:\\s+is)?|driver(?:\\s+is)?|witness(?:\\s+is)?|successor\\s+trustee|co-trustee|estate\\s+attorney|by|through|power\\s+of\\s+attorney\\s+agent|ask|thank|w/)\\b(?:\\s+(?:is|named))?\\s*(?:[-:]\\s*|\\s+))";
  var PERSON_VERB = "(?=\\s+(?:needs|wants|called|texted|emailed|asked|said|lives|works|scheduled|booked|missed|cancelled|canceled|signed|sent)\\b)";
  function bvExtraShapes(src, savedAllow){
    var o = src;
  /* Dec 28 evening stress name shapes: novel roles/verbs,
     initials, particles, surname-first, separators, camelCase,
     Unicode name tokens. Domain words guard every rule. */
  {
    var NTX = "(?:[A-Za-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u00ff\\u0100-\\u017f\\u0180-\\u024f]{2,30}(?:['\\u2019-][A-Za-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u00ff\\u0100-\\u017f\\u0180-\\u024f]{1,30}){0,3}|[A-Za-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u00ff\\u0100-\\u017f\\u0180-\\u024f]['\\u2019][A-Za-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u00ff\\u0100-\\u017f\\u0180-\\u024f]{2,30}(?:-[A-Za-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u00ff\\u0100-\\u017f\\u0180-\\u024f]{1,30}){0,3})";
    var DOMX = BV_DOMX || (BV_DOMX = new Set(("quick timed cosigner co-signer referred is as at the a an and or of to for with from about in on by per via fyc million dollar dollars thousand hundred interested referral whole term quote meeting her his their name father insured collateral assignment bank buy sell agreement funding charitable remainder trust preneed funeral prearranged contract telesales script podcast sponsorship read appreciation event audit campaign orphan policyholder agency succession producer amendment chargeback reserve hold production bonus tier leaders conference invitation top recognition state association chapter senior safe act vulnerable investor protection seminar estate planning workshop giving strategy change form request sent ask thank you license mexico new face amount advance rate percent incomeshield equity american expires soon incontestability clause refresher laundering anti money called twice vendor invoice year born birth date dob box certificate no number card ending ends member id account last four five six seven eight nine zero one two three policy pol claim passport tax social security phone email address zip postal routing iban visa mastercard amex discover medicare mbi license driver brother sister mother father daughter son law step half marie luc jean anne underwriter vendor invoice twice slip expired treadmill results lab labs paramed whatsapp godmother godfather friend girlfriend boyfriend translator interpreter escrow questioned rescheduled voicemail archive duplicate stepsister stepbrother fiancee fiance daughter son wife husband spouse partner founder owner payer joint contingent beneficiary premium application signed delivery requested results case client prospect lead add call text email contact met meet named name update schedule remind rename delete remove close open send create log enter note reminder task follow needs wants called texted emailed asked said lives works scheduled booked missed cancelled canceled sent today tomorrow tonight yesterday monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december term whole life health dental vision disability annuity medicare final expense critical illness long care group benefits national western ohio security royal neighbors catholic united guardian mutual financial insurance carrier policy quote submitted pending approved issued delivered declined awaiting funds received signature interview exam records medical suitability review tasks vera bookview google drive social security new york north american summit peak performance elite smartcare moneyguard yourlife classic choice swiftprotector trendsetter super opterm securecare agility flexguard perspective power series structured capital advantage plus accident premier secure wealth reinstatement authorization additions accelerated death benefit business pages missing records requested compliance approval replacement illustration appointment annual draft commission statement posted standard tobacco rating height weight chart build texas regulation enrollment webinar persistency report direct mail invoice open closed active inactive stuck waiting ready complete completed done finished prospect prospects clients cases carriers policies premiums quotes applications signatures meetings appointments callbacks paperwork documents verification license licenses renewal renewals ethics training onboarding funded discovery transfer rollover conversion surrender maturity dividend billing collections placement servicing retention marketing networking referral referrals intake processing closing deposit withdrawal contribution distribution allocation performance meeting callback followup documentation cancer diabetes diabetic insulin metformin asthma hiv dialysis apnea cpap kidney liver stroke seizure dementia arthritis glaucoma cataract hypertension cirrhosis emphysema hepatitis leukemia lymphoma melanoma carcinoma chemotherapy screening heart attack sort sorted sorting order ordered rank ranking oldest newest youngest earliest latest ascending descending alphabetical grouped grouping filtered filtering").split(" ")));
    var capX = function(w){ return (!/^(Mc|Mac)[A-Z]/.test(w)) ? w.split("-").map(function(seg){ return seg.charAt(0).toUpperCase() + seg.slice(1).toLowerCase(); }).join("-") : w.charAt(0).toUpperCase() + w.slice(1); };
    var NOTDOMX = BV_NOTDOMX || (BV_NOTDOMX = "(?!(?:" + Array.from(DOMX).join("|") + ")\\b)");
    var domX = function(w){ return DOMX.has(String(w).toLowerCase().replace(/['\u2019]s$/, "")); };
    var CTXX = "([.!?:;]\\s+|\\n\\s*|[,;]\\s+|[\\[({\"\\u201c]\\s*|\\bBVallow\\d+\\s+|\\b(?:godmother|godfather|goddaughter|godson|best\\s+friend|best\\s+man|maid\\s+of\\s+honor|landlord\\s+said|dentist\\s+referred|referred|texted\\s+back|called\\s+back|girlfriend|boyfriend|translator\\s+said|interpreter\\s+for|escrow\\s+contact|underwriter\\s+questioned|questioned|rescheduled|lab\\s+results\\s+for|results\\s+for|aps\\s+requested\\s+for|requested\\s+for|delivery\\s+to|signed\\s+application\\s+from|application\\s+from|premium\\s+payer|joint\\s+owner|whatsapp|pinged|nudged|ping|nudge|voicemail\\s+from|emailed\\s+back|email\\s+back|reschedule|archive|duplicate\\s+case\\s+for|stepsister|stepbrother|half-brother|half-sister|fianc\\u00e9e|fiancee|fianc\\u00e9|fiance|daughter-in-law|son-in-law|mother-in-law|father-in-law|sister-in-law|brother-in-law|ex-wife|ex-husband|former\\s+spouse|business\\s+partner|co-founder|silent\\s+partner|second\\s+wife|second\\s+husband|oldest\\s+daughter|oldest\\s+son|youngest\\s+daughter|youngest\\s+son|roommate['\\u2019]s\\s+girlfriend|roommate['\\u2019]s\\s+boyfriend|add|call|text|email|contact|prospect|lead|client|applicant|customer|insured|name|case|beneficiary|spouse|wife|husband|partner|owner|mother|father|daughter|son|sister|brother|neighbor|co-?worker|cpa|attorney|guardian|conservator|bookkeeper|office\\s+manager|contingent\\s+beneficiary|primary\\s+insured|joint\\s+insured|emergency\\s+contact|per|via|care\\s+of|signed\\s+by|waiting\\s+on|visit|speak\\s+with|talk\\s+to|met|meet|with|for|to|from|about|named|update|schedule|remind|rename|delete|remove|close|open|send|create|log|enter|note|reminder|task|fyi|follow[\\s-]up|referred\\s+by|referral\\s+from|introduced\\s+by|trustee|payor|payer|poa|executor|annuitant|grantor|settlor|ask|thank|new|by|through)\\b(?:\\s+is)?\\s*(?:[-:]\\s*|\\s+))";
    /* Surname-first (East/Southeast Asian order) in intake context:
       "add Zhang Wei" -> "add Wei Z", never keep the surname. */
    var SURNAME_FIRST = BV_SURNAME_FIRST || (BV_SURNAME_FIRST = new Set(("zhang wang li liu chen yang huang zhou wu xu sun hu zhu gao lin he guo ma luo liang song zheng xie han tang feng deng cao peng zeng xiao tian dong yuan pan jiang cai yu du ye su cheng ouyang sima zhuge situ pham nguyen tran hoang vu dang bui ngo duong ly kim park choi kang cho yoon shin jang lim han kwon hwang ahn yang song hong").split(" ")));
    o = o.replace(bvReAt(1, CTXX + NOTDOMX + "(" + NTX + ")\\s+(" + NTX + ")(?:\\s+(" + NTX + "))?\\b", "gi"),
      function(m, pre, a, b, c){
        if (!SURNAME_FIRST.has(a.toLowerCase()) || (domX(b) && !/^(van|thi|van|von|de)$/i.test(b)) || (c && domX(c))) return m;
        
        return pre + capX(c || b) + (c ? " " + b.charAt(0).toUpperCase() : "") + " " + a.charAt(0).toUpperCase();
      });
    /* Particles: bin/al/st/van/von/de/la/le/di/du/der/den */
    o = o.replace(bvReAt(2, CTXX + NOTDOMX + "(" + NTX + ")\\s+(?:(?:bin|ibn|al|st\\.?|saint|van|von|de|der|den|la|le|di|du|del|della|dos|das|do)\\s+){1,2}(" + NTX + ")\\b", "gi"),
      function(m, pre, a, d){
        if (domX(a) || domX(d)) return m;
        
        return pre + capX(a) + " " + d.charAt(0).toUpperCase();
      });
    /* Four-token and three-token names in context */
    o = o.replace(bvReAt(3, CTXX + NOTDOMX + "(" + NTX + ")\\s+(" + NTX + ")\\s+(" + NTX + ")\\s+(" + NTX + ")\\b", "gi"),
      function(m, pre, a, b, c, d){
        if (domX(a) || domX(b) || domX(c) || domX(d)) return m;
        
        return pre + capX(a) + " " + b.charAt(0).toUpperCase() + " " + c.charAt(0).toUpperCase() + " " + d.charAt(0).toUpperCase();
      });
    /* Coordinated shared surname with & or and */
    o = o.replace(bvReAt(4, "(^|" + CTXX.slice(1) + NOTDOMX + "(" + NTX + ")\\s+(?:&|and)\\s+(" + NTX + ")\\s+(" + NTX + ")\\b", "gi"),
      function(m, pre, a, b, d){
        if (domX(a) || domX(b) || domX(d)) return m;
        
        return pre + capX(a) + " and " + capX(b) + " " + d.charAt(0).toUpperCase();
      });
    /* Case-number prefixes: "case 12 - Name", "#12 Name", "12. Name" */
    o = o.replace(bvReAt(5, "(\\bcase\\s+\\d{1,5}\\s*[-\\u2013\\u2014:]\\s*|#\\d{1,5}\\s+|^\\d{1,5}\\.\\s+)(" + NTX + ")\\s+(" + NTX + ")\\s+(" + NTX + ")(?=\\s+(?:submitted|needs|wants|called|texted|emailed|asked|said|is|has)\\b|\\s*$|[,.;])", "gi"),
      function(m, pre, a, b, d){
        if (domX(a) || domX(b) || domX(d)) return m;
        
        return pre + capX(a) + " " + b.charAt(0).toUpperCase() + " " + d.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(6, "(\\bcase\\s+\\d{1,5}\\s*[-\\u2013\\u2014:]\\s*|#\\d{1,5}\\s+|^\\d{1,5}\\.\\s+)(" + NTX + ")\\s+(" + NTX + ")\\b", "gi"),
      function(m, pre, a, d){
        if (domX(a) || domX(d)) return m;
        
        return pre + capX(a) + " " + d.charAt(0).toUpperCase();
      });
    /* Initials: "Surname, T. R.", "T R Surname", "J.R. Surname" */
    o = o.replace(bvReAt(7, CTXX + NOTDOMX + "(" + NTX + "),\\s*([A-Za-z])\\.(?:\\s*([A-Za-z])\\.)?\\s*$", "gi"),
      function(m, pre, last, i1, i2){
        if (domX(last)) return m;
        
        return pre + i1.toUpperCase() + ". " + (i2 ? i2.toUpperCase() + ". " : "") + last.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(8, CTXX + "([A-Za-z])(?:\\.\\s*|\\s+)([A-Za-z])(?:\\.\\s*|\\s+)(" + NTX + ")\\b", "gi"),
      function(m, pre, i1, i2, last){
        if (domX(last)) return m;
        
        return pre + i1.toUpperCase() + ". " + i2.toUpperCase() + ". " + last.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(9, CTXX + "([A-Za-z])\\.([A-Za-z])\\.\\s*(" + NTX + ")\\b", "gi"),
      function(m, pre, i1, i2, last){
        if (domX(last)) return m;
        
        return pre + i1.toUpperCase() + ". " + i2.toUpperCase() + ". " + last.charAt(0).toUpperCase();
      });
    /* Apostrophe-hyphen surname as one token */
    o = o.replace(bvReAt(10, CTXX + NOTDOMX + "(" + NTX + ")\\s+([A-Za-z]['\\u2019][A-Za-z\\u00c0-\\u00ff\\u0100-\\u017f]+-[A-Za-z\\u00c0-\\u00ff\\u0100-\\u017f]+)\\b", "gi"),
      function(m, pre, a, d){
        if (domX(a)) return m;
        
        return pre + capX(a) + " " + d.charAt(0).toUpperCase();
      });
    /* Separator pair: ~ + | : em/en dash, spaced dash, underscore, dot, slash */
    o = o.replace(bvReAt(11, CTXX + NOTDOMX + "(" + NTX + ")\\s*[-\\u2013\\u2014~+|:._/]\\s*(" + NTX + ")(?:\\s+([A-Za-z]|" + NTX + "))?\\b", "gi"),
      function(m, pre, a, d, tail){
        if (tail && !domX(tail)) return m;
        if (domX(a) || domX(d)) return m;
        
        return pre + capX(a) + " " + d.charAt(0).toUpperCase() + (tail ? " " + tail : "");
      });
    /* CamelCase single token in intake context / before person verb */
    o = o.replace(bvReAt(12, CTXX + "([A-Z][a-z\\u00e0-\\u00ff]{2,})([A-Z][a-z\\u00e0-\\u00ff]{2,})\\b", "g"),
      function(m, pre, a, d){
        if (domX(a) || domX(d) || domX(a + d)) return m;
        
        return pre + a + " " + d.charAt(0);
      });
    o = o.replace(/(^|[.!?:;]\s+|\n\s*)([A-Z][a-z\u00e0-\u00ff]{2,29})([A-Z][a-z\u00e0-\u00ff]{2,29})(?=\s+(?:needs|wants|called|texted|emailed|asked|said)\b)/g,
      function(m, pre, a, d){
        if (domX(a) || domX(d) || domX(a + d)) return m;
        
        return pre + a + " " + d.charAt(0);
      });
    /* Pair/triple in the new contexts (Unicode tokens) */
    o = o.replace(bvReAt(13, CTXX + NOTDOMX + "(" + NTX + ")\\s+(" + NTX + ")\\s+(" + NTX + ")\\b", "gi"),
      function(m, pre, a, b, d){
        if (domX(a) || domX(b) || domX(d)) return m;
        
        return pre + capX(a) + " " + b.charAt(0).toUpperCase() + " " + d.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(14, CTXX + NOTDOMX + "(" + NTX + ")\\s+(" + NTX + ")\\b", "gi"),
      function(m, pre, a, d){
        if (domX(a) || domX(d)) return m;
        
        return pre + capX(a) + " " + d.charAt(0).toUpperCase();
      });
    /* Possessive surname subject: "Surname's wife/policy/labs" */
    o = o.replace(bvReAt(15, "(^|[.!?:;]\\s+|\\n\\s*)(" + NTX + ")['\\u2019]s(?=\\s+(?:wife|husband|spouse|partner|policy|case|file|application|account|quote|illustration|paperwork|folder|docs|documents|record|records|claim|renewal|premium|appointment|meeting|labs|paramed|beneficiary|daughter|son|mother|father)\\b)", "gi"),
      function(m, pre, last){
        if (domX(last)) return m;
        
        return pre + last.charAt(0).toUpperCase() + "'s";
      });
    /* Whole-string Unicode pair/triple (stored values) */
    o = o.replace(bvReAt(16, "^(\\s*)(" + NTX + ")\\s+(" + NTX + ")\\s+(" + NTX + ")(\\s*)$", "i"),
      function(m, pre, a, b, d, post){
        if (domX(a) || domX(b) || domX(d)) return m;
        
        return pre + capX(a) + " " + b.charAt(0).toUpperCase() + " " + d.charAt(0).toUpperCase() + post;
      });
    o = o.replace(bvReAt(17, "^(\\s*)(" + NTX + ")\\s+(" + NTX + ")(\\s*)$", "i"),
      function(m, pre, a, d, post){
        if (domX(a) || domX(d)) return m;
        
        return pre + capX(a) + " " + d.charAt(0).toUpperCase() + post;
      });
  }
    /* Reversed "Doe, Jane (Marie)" in label/bracket/comma context */
    o = o.replace(bvReAt(18, CTX + NAME1 + ",\\s*" + NAME1 + "(?:\\s+" + NAME1 + ")?\\b", "gi"),
      function(m, pre, last, first, mid){
        return pre + capTok(first) + " " + (mid ? mid.charAt(0).toUpperCase() + " " : "") + last.charAt(0).toUpperCase();
      });
    /* Initial + surname: "add J Doe", "Client-J. Doe", "[J Doe]" */
    o = o.replace(bvReAt(19, CTX + "([A-Za-z])\\.?\\s+" + NAME1 + "\\b", "gi"),
      function(m, pre, init, last){ return pre + init.toUpperCase() + ". " + last.charAt(0).toUpperCase(); });
    /* Separator pair: Jane-Doe / Jane/Doe / Jane.Doe / jane_doe.
       Skipped when a third name token follows (Mary-Jane Watson
       is handled by the pair rules, not truncated here). */
    o = o.replace(bvReAt(20, CTX + NAME1 + "[-/._]" + NAME1 + "(?:\\s+([A-Za-zÀ-ÖØ-Þà-öø-ÿ]+))?\\b", "gi"),
      function(m, pre, first, last, tail){
        if (tail && tail.length === 1) return m; /* already "Mary-Jane W" */
        if (tail && bvReAt(21, "^" + NOT_DOM, "i").test(tail) && !/^(needs|wants|called|texted|emailed|asked|said|lives|works|today|tomorrow|tonight|yesterday)$/i.test(tail)) return m;
        return pre + capTok(first) + " " + last.charAt(0).toUpperCase() + (tail ? " " + tail : "");
      });
    /* Any-case triple then pair in context (mixed case included) */
    o = o.replace(bvReAt(22, CTX + NAME1 + "\\s+" + NAME1 + "\\s+" + NAME1 + "\\b", "gi"),
      function(m, pre, first, mid, last){
        return pre + capTok(first) + " " + mid.charAt(0).toUpperCase() + " " + last.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(23, CTX + NAME1 + "\\s+" + NAME1 + "\\b", "gi"),
      function(m, pre, first, last){
        return pre + capTok(first) + " " + last.charAt(0).toUpperCase();
      });
    /* Sentence-start any-case pair/triple before a person verb */
    o = o.replace(bvReAt(24, "(^|[.!?:;]\\s+|\\n\\s*)" + NAME1 + "\\s+" + NAME1 + "\\s+" + NAME1 + PERSON_VERB, "gi"),
      function(m, pre, first, mid, last){
        return pre + capTok(first) + " " + mid.charAt(0).toUpperCase() + " " + last.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(25, "(^|[.!?:;]\\s+|\\n\\s*)" + NAME1 + "\\s+" + NAME1 + PERSON_VERB, "gi"),
      function(m, pre, first, last){
        return pre + capTok(first) + " " + last.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(26, "(^|[.!?:;]\\s+|\\n\\s*)" + NAME1 + "[-/]" + NAME1 + PERSON_VERB, "gi"),
      function(m, pre, first, last){
        return pre + capTok(first) + " " + last.charAt(0).toUpperCase();
      });
    o = o.replace(bvReAt(27, "(^|[.!?:;]\\s+|\\n\\s*)([A-Za-z])\\.?\\s+" + NAME1 + PERSON_VERB, "gi"),
      function(m, pre, init, last){ return pre + init.toUpperCase() + ". " + last.charAt(0).toUpperCase(); });
    /* Single apostrophe/hyphen surname as subject:
       "O'Callaghan needs…", "smith-jones called…" */
    o = o.replace(bvReAt(28, "(^|[.!?:;]\\s+|\\n\\s*)" + NOT_DOM + "([A-Za-zÀ-ÖØ-Þà-öø-ÿ]+['’\\-][A-Za-zÀ-ÖØ-Þà-öø-ÿ]+)" + PERSON_VERB, "gi"),
      function(m, pre, last){ return pre + last.charAt(0).toUpperCase(); });
    /* Month-name first names: "June Pemberton called", "add
       April Pemberton" — months are domain-excluded above, but
       followed by a non-domain surname they are people. */
    o = o.replace(bvReAt(29, CTX + "(April|May|June|August)\\s+" + NAME1 + "\\b", "gi"),
      function(m, pre, first, last){
        return pre + capTok(first) + " " + last.charAt(0).toUpperCase();
      });
    /* Lone surname: "the Pemberton file", "Pemberton file is
       ready", "Pemberton's policy", role + single token
       ("trustee Pemberton", "referred by Pemberton"). Domain
       nouns (carrier/policy/premium…) are NAME1-excluded. */
    var LONE_NOUN = "(?:file|case|policy|application|account|quote|illustration|paperwork|folder|docs|documents|record|records|claim|renewal|premium|appointment|meeting)";
    o = o.replace(bvReAt(30, "\\b([Tt]he)\\s+" + NAME1 + "(?=\\s+" + LONE_NOUN + "\\b)", "g"),
      function(m, the, last){ return the + " " + last.charAt(0).toUpperCase(); });
    o = o.replace(bvReAt(31, "(^|[.!?:;]\\s+|\\n\\s*)" + NAME1 + "(?=\\s+" + LONE_NOUN + "\\b)", "gi"),
      function(m, pre, last){ return pre + last.charAt(0).toUpperCase(); });
    o = o.replace(bvReAt(32, "\\b" + NAME1 + "['\u2019]s(?=\\s+" + LONE_NOUN + "\\b)", "gi"),
      function(m, last){ return last.charAt(0).toUpperCase() + "'s"; });
    o = o.replace(bvReAt(33, "\\b(trustee|payor|payer|poa|guardian|conservator|executor|annuitant|grantor|settlor|insured|beneficiary|spouse|wife|husband|owner|applicant|guarantor|co-?signer|referred\\s+by|referral\\s+from|introduced\\s+by)(\\s+is)?\\s+" + NAME1 + "(?=\\s+(?:needs|wants|called|texted|emailed|asked|said|is|has|today|tomorrow)\\b|\\s*$|[,.;:])", "gi"),
      function(m, role, isPart, last){
        return role + (isPart || "") + " " + last.charAt(0).toUpperCase();
      });
    /* Whole-string pair/triple (stored-field values): "jAnE dOe" */
    o = o.replace(bvReAt(34, "^(\\s*)" + NAME1 + "\\s+" + NAME1 + "\\s+" + NAME1 + "(\\s*)$", "i"),
      function(m, pre, first, mid, last, post){
        return pre + capTok(first) + " " + mid.charAt(0).toUpperCase() + " " + last.charAt(0).toUpperCase() + post;
      });
    o = o.replace(bvReAt(35, "^(\\s*)" + NAME1 + "\\s+" + NAME1 + "(\\s*)$", "i"),
      function(m, pre, first, last, post){
        return pre + capTok(first) + " " + last.charAt(0).toUpperCase() + post;
      });
    o = o.replace(bvReAt(36, "^(\\s*)" + NAME1 + "[-/]" + NAME1 + "(\\s*)$", "i"),
      function(m, pre, first, last, post){
        return pre + capTok(first) + " " + last.charAt(0).toUpperCase() + post;
      });
    /* Lone name after a person trigger (Dec 30, 2026): "Call
       Bethany", "add Bethany", "follow up with Bethany" kept the
       full token while whole-string "Bethany" initialled — a lone
       surname in trigger position leaked. Initial it unless it is
       a domain/carrier word. Pair rules above already converted
       "Bethany Smith" -> "Bethany S"; the tail lookahead (end /
       punctuation / time-or-domain word) keeps that label and
       "add prospect" / "call center" intact. */
    o = o.replace(/\b(BVallow\d+|call|text|email|contact|add|with|for|about|to|from|meet|met|remind|ask|thank|note|follow up with|check in with|reach out to|get back to|talk to|speak with|visit|ping|nudge|update|schedule|rename|delete|remove|close|open|send|create|log|enter|prospect|client|lead|applicant|customer|insured|beneficiary|spouse|wife|husband|partner|owner|mother|father|daughter|son|sister|brother|neighbor|trustee|payor|payer|executor|annuitant|grantor|settlor|guarantor|co-?signer|referred by|referral from|introduced by|named|name is)(?:\s+is)?(?:\s*[-:]\s*|\s+)([A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{3,30}(?:[-'][A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{1,30}){0,3})(?=\s+(?:today|tomorrow|tonight|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|about|re|for|at|on|in|to|with|the|a|an|needs|wants|called|texted|emailed|asked|said|is|has|back|again|please|thanks|asap|soon|later|first|next|weekly|monthly|daily)\b|\s+and(?!\s+[A-Za-zÀ-ÖØ-Þà-öø-ÿ]{2,}\s+[A-Za-zÀ-ÖØ-Þà-öø-ÿ]{1,}\.?(?:\s+(?:joint|policy|case|application|needs|wants|called|texted|emailed|asked)\b|\s*$|[,.;:]))\b|\s*$|[,.;:!?\])]|['\u2019]s\b|\s+-\s)/gi,
      function(m, trig, tok){
        var low = tok.toLowerCase();
        if (tok.length <= 5 && tok === tok.toUpperCase()) return m;
        if (/^BVallow\d+$/.test(trig)) {
          var phrase = (savedAllow || [])[Number(trig.slice(7))] || "";
          if (!/^(follow|check|reach|get|talk|speak|call|text|email|contact|meet|note|reminder|client|prospect|lead|applicant|customer|insured|beneficiary|spouse|wife|husband|partner|owner|mother|father|daughter|son|sister|brother|neighbor|trustee|payor|payer|executor|annuitant|grantor|settlor|guarantor|carrier|agent|underwriter|exam|add|move|update|schedule|rename|delete|remove|close|open|send|create|log|enter|named|name)/i.test(phrase)) return m;
        }
        if (/^(call|text|email|contact|meet|met|ask|thank|visit|ping|nudge|follow up with|check in with|reach out to|get back to|talk to|speak with)$/i.test(trig) &&
            (" " + BV_WORK_CONTEXT + " ").indexOf(" " + low + " ") >= 0)
          return trig + " " + tok.charAt(0).toUpperCase();
        if (domX(tok) || BV_SINGLE_KEEP.has(low) || BV_DOMAIN_SET.has(low) ||
            /^(generation|invitations|invitation|event|events|dinner|seminar|workshop|webinar|conference|appreciation|program|person|people|aps|left|summary|rep|plan|plans|rider|riders|mailed|exercised|elected|society|reinsurance|treaty|retrocession|capacity|mortgage|trip|protocol|team|center|centre|message|back|now|later|today|tomorrow|home|work|office|desk|line|number|address|link|form|file|folder|docs|quote|policy|premium|carrier|case|task|note|reminder|meeting|appointment|license|renewal|birthday|callback|review|update|follow|check|list|show|sort|order|group|filter|all|both|every|each|any|some|more|most|other|another|same|first|second|last|next|new|old|big|small|large|high|low|good|best|better|very|really|please|thanks|thank|again|out|up|in|on|to|for|with|at|by|from|about|after|before|during|until|since|per|yes|ok|okay|sure|just|also|still|already|then|here|there|where|when|what|who|how|why|you|me|us|him|her|them|it|this|that)$/.test(low)) return m;
        return trig + " " + tok.charAt(0).toUpperCase();
      });
    /* Dec 30 Claude surname leaks: bracket/dash subject,
       "last name X", "move X to <stage>", reversed "X, J." */
    o = o.replace(/(^|[.!?:;]\s+|\n\s*|[\[({]\s*)([A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{3,30}(?:[-'][A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{1,30}){0,3})(?=\s*\]?\s+(?:needs|wants|called|texted|emailed|asked|said)\b|\s+-\s+(?:needs|wants|called|texted|emailed|asked|said|paramed|labs|exam)\b)/g,
      function(m, pre, last){
        if (domX(last) || BV_SINGLE_KEEP.has(last.toLowerCase()) || BV_DOMAIN_SET.has(last.toLowerCase())) return m;
        return pre + last.charAt(0).toUpperCase();
      });
    o = o.replace(/\b(last\s+name|surname|family\s+name|move)(\s+is)?\s+([A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{3,30}(?:[-'][A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{1,30}){0,3})(?=\s+(?:to|for|today|tomorrow|needs|wants|called|is|has)\b|\s*$|[,.;:])/gi,
      function(m, trig, isPart, last){
        if (domX(last) || BV_SINGLE_KEEP.has(last.toLowerCase()) || BV_DOMAIN_SET.has(last.toLowerCase())) return m;
        return trig + (isPart || "") + " " + last.charAt(0).toUpperCase();
      });
    o = o.replace(/(^|[.!?:;]\s+|\n\s*|,\s+)([A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{3,30}(?:[-'][A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{1,30}){0,3}),\s*([A-Z])\.?(?=\s|$|[,.;:])/g,
      function(m, pre, last, init){
        if (domX(last) || BV_SINGLE_KEEP.has(last.toLowerCase()) || BV_DOMAIN_SET.has(last.toLowerCase())) return m;
        return pre + init.toUpperCase() + " " + last.charAt(0).toUpperCase();
      });
    /* Whole-string lone token (stored surname / one-word note):
       initial it unless it is a carrier/operational word. */
    o = o.replace(/^(\s*)([A-Za-zÀ-ÖØ-Þà-öø-ÿ]{3,30}(?:[-'][A-Za-zÀ-ÖØ-Þà-öø-ÿ]{1,30}){0,3})(\s*)$/,
      function(m, pre, tok, post){
        if (tok.length > 30 || BV_SINGLE_KEEP.has(tok.toLowerCase())) return m;
        return pre + tok.charAt(0).toUpperCase() + post;
      });
    return o;
  }
  out = bvExtraShapes(out, masked.saved);

  /* Coordinated names: "jane and john doe joint policy",
     "add jane and john doe", "Jane and John Doe" -> both first
     names kept, shared surname initialled. Runs before pair
     rules so the surname cannot leak as a middle name. */
  out = out.replace(bvReAt(37, "(^|[.!?:;]\\s+|\\n\\s*|\\bBVallow\\d+\\s+|\\b" + TRIG + "\\s+)(?!" + NOT_FIRST_C + "\\b)(" + W + ")\\s+and\\s+(?!" + NOT_FIRST_C + "\\b)(" + W + ")\\s+(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, f1, f2, last){ return pre + f1 + " and " + f2 + " " + last.charAt(0); });
  out = out.replace(bvReAt(38, "(^|[.!?:;]\\s+|\\n\\s*|\\bBVallow\\d+\\s+|\\b" + TRIG_L + "\\s+)(?!" + NOT_FIRST_LC + "\\b)(" + WL + ")\\s+and\\s+(?!" + NOT_FIRST_LC + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")(?=\\s+(?:joint|policy|case|application|needs|wants|called|texted|emailed|asked)\\b|\\s*$)", "g"),
    function(m, pre, f1, f2, last){ return pre + capName(f1) + " and " + capName(f2) + " " + last.charAt(0).toUpperCase(); });
  out = out.replace(bvReAt(39, "\\b(?!" + NOT_FIRST_LC + "\\b)(" + WL + ")\\s+and\\s+(?!" + NOT_FIRST_LC + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")(?=\\s+(?:joint|policy|case|application)\\b)", "g"),
    function(m, f1, f2, last){ return capName(f1) + " and " + capName(f2) + " " + last.charAt(0).toUpperCase(); });
  /* Plural surname: "the Smiths called" / "the smiths called"
     -> "the S called". Domain plurals excluded. */
  out = out.replace(/\b([Tt]he) ([A-Z][a-z]{2,29})s\b(?=\s+(?:called|texted|emailed|asked|said|want|wants|need|needs|family)\b|\s*$)/g,
    function(m, the, last){
      if (/^(Fund|Task|Case|Carrier|Client|Prospect|Requirement|License|Appointment|Detail|Stage|Option|Member|Agent|Owner|Beneficiar|Polic|Premium|Payment|Check|Lab|Record|Note|Reminder|Meeting|Dollar|Year|Month|Week|Day)$/.test(last)) return m;
      return the + " " + last.charAt(0);
    });
  out = out.replace(/\b(the) ([a-z]{2,30})s(?=\s+(?:called|texted|emailed|asked|said|want|wants|need|needs|family)\b)/g,
    function(m, the, last){
      if (/^(fund|task|case|carrier|client|prospect|requirement|license|appointment|detail|stage|option|member|agent|owner|polic|premium|payment|check|lab|record|note|reminder|meeting|dollar|year|month|week|day)$/.test(last)) return m;
      return the + " " + last.charAt(0).toUpperCase();
    });
  out = out.replace(/\b(call|text|email|contact|visit|meet|see) the ([A-Z][a-z]{2,29}|[a-z]{2,30})s\b/gi,
    function(m, verb, last){
      if (/^(fund|task|case|carrier|client|prospect|requirement|license|appointment|detail|stage|option|member|agent|owner|polic|premium|payment|check|lab|record|note|reminder|meeting|dollar|year|month|week|day)$/i.test(last)) return m;
      return verb + " the " + last.charAt(0).toUpperCase();
    });
  /* Title + single surname: "Mr. Smith" -> "Mr. S". */
  out = out.replace(/\b(Mr|Mrs|Ms|Miss|Dr)\.\s+(?!Paid\b|Mutual\b)([A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]{1,29})\b(?!\s+(?:[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]{1,29}|[A-Z])\b)/g,
    function(m, title, last){ return title + ". " + last.charAt(0); });
  /* "Doe, Jane" / "Doe,Jane" (+ optional middle) -> "Jane D" */
  out = out.replace(bvReAt(40, PRE + "(?!" + NOT_FIRST + "\\b)(" + W + "),\\s*(?!" + NOT_FIRST + "\\b)(" + W + ")(?:\\s+(?:(?!" + NOT_LAST + "\\b)(" + W + ")|([A-Z])\\.?))?\\b", "g"),
    function(m, pre, last, first, mid, midInit){
      var mi = mid ? mid.charAt(0) : (midInit || "");
      return pre + first + " " + (mi ? mi + " " : "") + last.charAt(0);
    });
  out = out.replace(bvReAt(41, PRE_L + "(?!" + NOT_FIRST_L + "\\b)(" + WL + "),\\s*(?!" + NOT_FIRST_L + "\\b)(" + WL + ")(?:\\s+(?:(?!" + NOT_LAST_L + "\\b)(" + WL + ")|([a-z])\\.?))?\\b", "g"),
    function(m, pre, last, first, mid, midInit){
      var mi = mid ? mid.charAt(0).toUpperCase() : (midInit ? midInit.toUpperCase() : "");
      return pre + capName(first) + " " + (mi ? mi + " " : "") + last.charAt(0).toUpperCase();
    });
  /* Particle surnames: "Jane van der Berg", "Jane De La Cruz" —
     the plain pair rule either misses these or leaves the final
     surname standing ("Jane D L Cruz"). */
  out = out.replace(bvReAt(42, PRE + "(?!" + NOT_FIRST + "\\b)(" + W + ")\\s+(?:(?:van|von|de|der|den|la|le|di|du|Van|Von|De|Der|Den|La|Le|Di|Du)\\s+){1,2}(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, first, last){ return pre + first + " " + last.charAt(0); });
  /* Capitalized full name, optional middle name/initial */
  out = out.replace(bvReAt(43, PRE + "(?!" + NOT_PAIR + "\\b)(?!" + NOT_FIRST + "\\b)(" + W + ")\\s+(?:(?:(?!" + NOT_LAST + "\\b)(" + W + ")|([A-Z])\\.?)\\s+)?(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, first, mid, midInit, last){
      var mi = mid ? mid.charAt(0) : (midInit || "");
      return pre + first + " " + (mi ? mi + " " : "") + last.charAt(0);
    });
  /* Lowercase full name, only right after a trigger word (or an
     allowlisted phrase: "Awaiting Funds jane doe" still redacts) */
  out = out.replace(bvReAt(44, "\\b((?:BVallow\\d+|" + TRIG_L + ")\\s+)(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?:(?:(?!" + NOT_LAST_L + "\\b)(" + WL + ")|([a-z])\\.?)\\s+)?(?!" + NOT_LAST_L + "\\b)(" + WL + ")\\b", "g"),
    function(m, pre, first, mid, midInit, last){
      var mi = mid ? mid.charAt(0).toUpperCase() : (midInit ? midInit.toUpperCase() : "");
      return pre + capName(first) + " " + (mi ? mi + " " : "") + last.charAt(0).toUpperCase();
    });
  /* ALL-CAPS names after a trigger / at sentence start:
     "Add JANE DOE" -> "Add Jane D". Carrier/product/stage phrases
     stay via the same exclusion lists, uppercased. */
  out = out.replace(bvReAt(45, PRE + "(?!" + NOT_PAIR.toUpperCase() + "\\b)(?!" + NOT_FIRST.toUpperCase() + "\\b)([A-Z]{2,})\\s+(?!" + NOT_LAST.toUpperCase() + "\\b)([A-Z]{2,})\\b", "g"),
    function(m, pre, first, last){
      return pre + first.charAt(0) + first.slice(1).toLowerCase() + " " + last.charAt(0);
    });
  /* Lowercase/accented pair at sentence start before a verb:
     "jane doe needs paramed", "josé garcía needs paramed".
     Also adverb+verb ("jane doe still needs…"), possessive
     ("jane doe's paramed…"), dash ("jane doe - needs…"), and a
     bare domain noun ("jane doe paramed"). Carrier/stage pairs
     ("penn mutual", "issued paid", "term life") stay excluded. */
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)(?!(?:healthcare|assigned|case|power|claims|advance|trust|tax|financial|insurance|general|downline|recruiting|agency|mortgage|loan|escrow|notary|authorized|the|a|an|my|your|her|his|name|wife|husband|client|prospect|this|that|it|about|for|with|from|and|also|note|reminder|task|ask|thank|trustee|payor|payer|insured|referred|referral|beneficiary|owner|applicant|penn|issued|term|whole|life|health|pending|delivery|new|north|national|mutual|follow|note|reminder|task)\b)([a-zà-öø-ÿ]{2,30}(?:[-'][a-zà-öø-ÿ]{1,30}){0,3})\s+(?!(?:is|the|a|an|about|for|with|both|all|policy|premium|carrier|file|form|quote|application|renewal|license|meeting|appointment|change|request|mutual|paid|life|insurance|case|pending|submitted|approved|issued|delivered|declined|carrier|tasks|today|tomorrow)\b)([a-zà-öø-ÿ]{2,30}(?:[-'][a-zà-öø-ÿ]{1,30}){0,3})(?=(?:'s|\u2019s)?\s+(?:(?:still|also|just)\s+)?(?:needs|wants|is|has|called|texted|emailed|asked|said|lives|works|scheduled|booked|missed|cancelled|canceled|signed|sent|paramed|exam|aps|quote|application|appointment|meeting)\b|\s+-\s+(?:needs|wants|is|has)\b|(?:'s|\u2019s)\b)/g,
    function(m, pre, first, last){ return pre + capName(first) + " " + last.charAt(0).toUpperCase(); });
  /* Lowercase pair anywhere before a person-verb, and after
     note-style prefixes / "w/": "note jane doe needs paramed",
     "follow up jane doe needs paramed", "new case jane doe",
     "follow up w/ jane doe". Exclusion lists keep harmless
     pairs ("penn mutual case", "issued paid case") intact. */
  out = out.replace(bvReAt(46, "\\b((?:note|reminder|task|fyi|update|follow[\\s-]up(?:\\s+w/)?|please\\s+note|new\\s+case|w/)\\s+)(?!(?:needs|wants|is|has|called|texted|emailed|asked|said|lives|works|scheduled|doing|review|check)\\b)(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")\\b", "gi"),
    function(m, pre, first, last){ return pre + capName(first.toLowerCase()) + " " + last.charAt(0).toUpperCase(); });
  out = out.replace(bvReAt(47, "\\b(?!" + NOT_FIRST_L + "\\b)(" + WL + ")\\s+(?!" + NOT_LAST_L + "\\b)(" + WL + ")(?=\\s+(?:needs|wants|called|texted|emailed|asked|lives|works)\\b)", "g"),
    function(m, first, last){ return capName(first) + " " + last.charAt(0).toUpperCase(); });
  /* Initial-first: "Add J. Doe" -> "Add J. D" (surname discarded). */
  out = out.replace(bvReAt(48, "\\b(" + TRIG + "\\s+)([A-Z])\\.\\s+(?!" + NOT_LAST + "\\b)(" + W + ")\\b", "g"),
    function(m, pre, init, last){ return pre + init + ". " + last.charAt(0); });
  /* Dec 27 review: single surname as subject ("Garcia needs a
     callback") and separator disguises ("Jane.Doe", "jane_doe").
     Pattern rules only — model-based server detection remains a
     launch blocker; this does not generalize to every name. */
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)(?!(?:Both|All|About|The|Underwriter|Vendor|Premium|Policy|Carrier|File|Form|Quote|Application|Renewal|License|Meeting|Appointment|Midland|Thrivent|Principal|Penn|Issued|Delivery|Pending|Submitted|Approved|Declined|Carrier|Policy|Premium|License|Renewal|Meeting|Birthday|Callback|Prospect|Client|Lead|Follow|Review|Update|Still|Also|Just|Note|What|When|Who|How|Why|This|That|There|Here|Today|Tomorrow|Vera|BookView|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)\b)([A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]{2,29})(?=\s+(?:needs|wants|called|texted|emailed|asked|said)\b)/g,
    function(m, pre, last){ return pre + last.charAt(0); });
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)(?!(?:both|all|about|the|underwriter|vendor|premium|policy|carrier|file|form|quote|application|renewal|license|meeting|appointment|midland|thrivent|principal|penn|issued|delivery|pending|submitted|approved|declined|carrier|policy|premium|license|renewal|meeting|birthday|callback|prospect|client|lead|follow|review|update|still|also|just|note|what|when|who|how|why|this|that|there|here|today|tomorrow|vera|bookview)\b)([a-zà-öø-ÿ]{3,30})(?=\s+(?:needs\s+a\s+callback|needs|wants|called|texted|emailed|asked)\b)/g,
    function(m, pre, last){ return pre + last.charAt(0).toUpperCase(); });
  out = out.replace(bvReAt(49, "\\b(" + TRIG + "\\s+)(?!"+NOT_FIRST+"\\b)(" + W + ")[._](?!"+NOT_LAST+"\\b)(" + W + ")\\b", "g"),
    function(m, pre, first, last){ return pre + first + " " + last.charAt(0); });
  out = out.replace(bvReAt(50, "\\b(" + TRIG_L + "\\s+)(?!"+NOT_FIRST_L+"\\b)(" + WL + ")[._](?!"+NOT_LAST_L+"\\b)(" + WL + ")\\b", "g"),
    function(m, pre, first, last){ return pre + capName(first) + " " + last.charAt(0).toUpperCase(); });
  out = out.replace(/(^|[.!?:;]\s+|\n\s*)([A-Z][a-z]+)[._]([A-Z][a-z]+)(?=\s+(?:needs|wants|called|texted|emailed|asked|is|has)\b)/g,
    function(m, pre, first, last){ return pre + first + " " + last.charAt(0); });
  out = bvExtraShapes(out, masked.saved);
  return bvUnmaskAllow(out, masked.saved);
}
function bvPIIHit(text){
  var x = bvNormalizeDigits(bvNormalizePiiText(text));
  /* SSN: dashed / spaced / dotted groups, or bare 9 digits */
  if (/\b\d{3}[-./\s]\d{2}[-./\s]\d{4}\b/.test(x)) return true; /* incl. SSN slashes 123/45/6789 */
  if (/\b\d{9}\b/.test(x)) return true;
  if (/\b\d{10}\b/.test(x)) return true;
  if (/\b1\d{10}\b/.test(x)) return true;
  /* Phone: separators optional, so bare 10-digit and
     "(555)5550123" match too; optional leading 1 / +1 */
  if (/(?:\+?1[\s.\-]?)?(?:\(\d{3}\)|\b\d{3})[\s.\-]?\d{3}[\s.\-]?\d{4}\b/.test(x)) return true;
  if (/\b[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}\b/.test(x)) return true;
  /* SSN variants: 3-3-3 groups, single-spaced digit runs */
  if (/\b\d{3} \d{3} \d{3}\b/.test(x)) return true;
  if (/(?:\b\d ){6,64}\d\b/.test(x)) return true;
  /* Spelled-out digit sequences (7+): "one two three four five
     six seven" — SSN/phone dictated as words */
  if (/\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?:[\s,-]+(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)){6,64}\b/i.test(x)) return true;
  /* Last-four references: "ssn ends in 6789", "last four 6789" */
  if (/\b(ssn|social security|last\s*(four|4))\b[^0-9]{0,16}\d{4}\b/i.test(x)) return true;
  /* "acct ending 4417", "social ending 6789", "card ends in 4417" */
  if (/\b(ssn|social(?:\s+security)?|acct|account|bank(?:\s+account)?|card|policy|member|claim|certificate|cert|passport|tax\s*id|tin)\b[^0-9]{0,20}?\b(?:ending|ends?\s+in|last\s*(?:four|4))\b[^0-9]{0,8}\d{4}\b/i.test(x)) return true;
  /* Separator-shaped keyed refs + bare separator tokens with 3+
     digits (mirror bvStripIdentifiers). */
  if (/\b(account|acct|policy|pol|member|claim|certificate|cert|passport|routing|card|tax\s*(?:id|identification)|tin|ein|medicare|mbi|driver'?s?\s+licen[cs]e|dl)\b\s*(?:no\.?|number|#|id|ref(?:erence)?)?\s*(?:is\s+)?[:#=]?\s*#?\s*(?=[A-Za-z0-9\/\u2014\u2013\-._#]*\d)[A-Za-z0-9]+(?:[\/\u2014\u2013\-._#][A-Za-z0-9]+)+\b/i.test(x)) return true;
  if (/\bref(?:erence)?\s*[:#]?\s*(?=[A-Za-z0-9\/\u2014\u2013\-._#]*\d)[A-Za-z0-9]+(?:[\/\u2014\u2013\-._#][A-Za-z0-9]+)+\b/i.test(x)) return true;
  var sepTok = x.match(/\b[A-Za-z]{2,}(?:[\/\u2014\u2013._][A-Za-z0-9]+)+\b/g) || [];
  for (var si = 0; si < sepTok.length; si++)
    if (sepTok[si].replace(/\D/g,"").length >= 3) return true;
  /* Keyed identifiers, bare or explicit: "policy AB12345678",
     "account 12345678", "acct #99887766", "claim number CLM-123456".
     Token must contain a digit, so "policy docs" stays clean. */
  if (/\b(account|acct|policy|member|claim|routing|card|certificate|cert|passport|tax\s*(?:id|identification(?:\s+number)?)|tin|ein)\s*(no\.?|number|#|id)?\s*[:#]?\s*(?=[A-Za-z0-9-]{4,}\b)[A-Za-z0-9-]{0,63}\d[A-Za-z0-9-]{0,63}/i.test(x)) return true;
  if (/\b\d{2}-\d{7}\b/.test(x)) return true; /* EIN shape */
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
  if (/\b(born|birth\s*year|year of birth)\b[^0-9]{0,16}(?:in\s+)?(?:19|20)\d{2}\b/i.test(x)) return true; /* born in 1980 */
  if (/\b(?:birthdate|birth\s*date|date of birth|dob|d\.o\.b\.|born|birthday)(?![a-z])[^0-9]{0,16}(?:\d{1,2}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{2,4}|\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}|\d{8})\b/i.test(x)) return true;
  if (/\b(?:dob|d\.o\.b\.|birthdate|birth\s*date|date of birth|birthday)(?![a-z])[^0-9]{0,16}(?:\d{1,2}[-./]\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?)\b/i.test(x)) return true;
  if (/\bturn(?:s|ing)\s+\d{1,3}\s+(?:on|in)\s+(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{1,2}[-./]\d{1,2})\b/i.test(x)) return true;
  if (/\bturn(?:s|ing)\s+\d{1,3}\s+in\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i.test(x)) return true;
  if (/\b\d{5}-\d{4}\b/.test(x)) return true; /* ZIP+4 */
  /* lowercase city/state/ZIP: "springfield il 62704" (state code
     validated, common non-city words excluded) */
  if (/\b(?!(?:due|submitted|case|term|life|pending|delivery|amount|total|face|premium|issued|approved|declined|carrier|policy|quote|follow|meeting|appointment|license|renewal|birthday|callback|review|update|still|also|just|note|today|tomorrow|vera|bookview)\b)[A-Za-z]+(?:\s+[A-Za-z]+)?,?\s+(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+\d{5}(?:-\d{4})?\b/i.test(x)) return true;
  /* Obfuscated / dotless email: "jane at example dot com", "jane@example" */
  if (/\b[A-Za-z0-9._%+-]{1,64}\s+at\s+[A-Za-z0-9-]{1,63}\s+dot\s+(com|net|org|io|co|edu|gov|info|biz|me)\b/i.test(x)) return true;
  /* [at]/(at)/spaced-@ obfuscation: "jane [at] example [dot] com",
     "jane(at)example(dot)com", "jane @ example . com", "jane at example.com" */
  if (/\b[A-Za-z0-9._%+-]{2,64}\s*(?:\[at\]|\(at\)|\{at\}|@|\bat\b)\s*(?!(?:the|a|an|this|that)\b)[A-Za-z0-9-]{1,63}\s*(?:\[dot\]|\(dot\)|\{dot\}|\bdot\b|\.)\s*(?:com|net|org|io|co|edu|gov|info|biz|me|us)\b/i.test(x)) return true;
  if (/\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{2,63}(?![\w.-])/.test(x)) return true;
  if (/\b[A-Za-z]{2}\d{6,10}\b/.test(x)) return true;
  if (/\b\d{3}[-.]\d{4}\b/.test(x)) return true;
  /* 7-digit phone only with a call/phone keyword ("call 555-0123") */
  if (/\b(call|phone|tel|cell|text)\b[^0-9]{0,12}(?:\d{3}[-. ]\d{4}|\d{7})\b/i.test(x)) return true; /* incl. call 5550123 */
  /* International phone: +44 20 7946 0958, +91 98765 43210, 0044 … */
  var intl = x.match(/\+\d[\d\s().-]{6,24}\d/g) || [];
  for (var ii = 0; ii < intl.length; ii++) {
    var dc = intl[ii].replace(/\D/g, "").length;
    if (dc >= 8 && dc <= 15) return true;
  }
  if (/\b00\d{1,3}(?:[\s.-]?\d{2,4}){2,4}\b/.test(x)) return true;
  if (/\b(ssn|social security(?!\s+(?:claiming|benefits|administration|statement|strategy|review|planning|optimization|workshop|seminar|enrollment)\b)|date of birth|dob|policy number|account number|phone number|email address|home address|passport number|certificate number|tax id|tax identification number)\b/i.test(x)) return true;
  /* Driver's license + Medicare/MBI (Dec 23 review): keyed forms
     and bare MBI shape. Bare "license" alone stays sendable —
     agent license/NPN is public. */
  if (/\b(driver'?s?\s+licen[cs]e|dl)\s*(no\.?|number|#|id)?\s*[:#]?\s*[A-Za-z0-9-]{0,63}\d[A-Za-z0-9-]{0,63}/i.test(x)) return true;
  if (/\b(medicare|mbi)\s*(no\.?|number|#|id)?\s*(is\s+)?[:#]?\s*(?=[A-Za-z0-9-]{4,}\b)[A-Za-z0-9-]{0,63}\d[A-Za-z0-9-]{0,63}/i.test(x)) return true;
  if (/\b[1-9][A-Za-z][A-Za-z0-9]-?\d-?[A-Za-z]-?[A-Za-z0-9]\d-?[A-Za-z]{2}\d{2}\b/.test(x)) return true;
  /* Full name: exactly what the redactor would shorten, so the
     gate and the redactor can never disagree. After redaction
     the label ("Jane D") no longer hits. */
  var stripped = bvStripIdentifiers(x).text;
  if (stripped !== x.replace(/\s+/g," ").trim()) return true;
  return bvRedactFullNames(x) !== x;
}

/* Sanitize-and-proceed (AJ Dec 27, 2026): PII may be entered; it
   must never be stored, synced, logged, shown in history, or
   retrieved. Strip identifiers, shorten names, proceed. */
function bvStripIdentifiers(text){
  var kinds=[]; var out=bvNormalizeDigits(bvNormalizePiiText(text));
  var workSaved=[]; out=bvMaskWork(out, workSaved);
  if (!/\d/.test(out) && !/@|%40|&#0*64;|\b(?:at|dot|gmail|yahoo|outlook|hotmail|icloud|ssn|social|dob|birth|born|birthday|turns|phone|policy|pol|account|acct|member|claim|certificate|cert|passport|tax|tin|ein|itin|routing|card|visa|iban|address|zip|postal|medicare|mbi|licen[cs]e|zero|one|two|three|four|five|six|seven|eight|nine|terrace|street|avenue|boulevard|diabet|metformin|insulin|cancer|carcinoma|melanoma|leukemia|lymphoma|chemotherapy|hiv|hepatitis|asthma|copd|emphysema|stroke|seizure|epilep|dementia|alzheimer|parkinson|dialysis|cirrhosis|hypertension|apnea|cpap|bipolar|schizophren|depression|ptsd|pregnan|arthritis|lupus|crohn|colitis|psoriasis|eczema|glaucoma|cataract|warfarin|eliquis|xarelto|statin|lisinopril|amlodipine|losartan|metoprolol|atenolol|levothyroxine|synthroid|gabapentin|prednisone|albuterol|inhaler|antidepressant|prozac|zoloft|lexapro|wellbutrin|adderall|ritalin|oxycodone|hydrocodone|tramadol|morphine|fentanyl|opioid|methadone|suboxone|ozempic|jardiance|januvia|glipizide|glyburide|trulicity|victoza|hashimoto|diagnosed|turning|heart|kidney|liver|blood|radiation|anxiety|macular|hydrochlorothiazide|multiple sclerosis)/i.test(out))
    return {text: bvUnmaskAllow(out, workSaved), kinds: kinds};
  function rep(re,kind,fn){ out=out.replace(re,function(m){ if(kinds.indexOf(kind)<0)kinds.push(kind); return fn?fn.apply(null,arguments):"[removed]"; }); }
  /* Dec 30 Claude leaks: 001-prefixed phone, keyed grouped
     digits ("account # 1234 5678"), birth month-day-'YY. */
  /* Separator-shaped keyed refs (Dec 31 held-out): "account ref
     KITE/5521", "Policy ID: ZETA\u20147A91", "claim #CLM\u201490210",
     "certificate no CERT.661209" leaked because keyed-token rules
     only allowed [A-Za-z0-9-]. After an identifier keyword (or a
     bare ref/reference), a token of alnum groups joined by
     / \u2014 \u2013 - . _ # containing a digit is an identifier,
     whatever the separator. Bare separator tokens with 3+ digits
     ("MOCK/ACCT/4831" with no keyword) strip too; "60/40" and
     "401(k)" have no leading letter group and stay. */
  rep(/\b(account|acct|policy|pol|member|claim|certificate|cert|passport|routing|card|tax\s*(?:id|identification)|tin|ein|medicare|mbi|driver'?s?\s+licen[cs]e|dl)\b\s*(?:no\.?|number|#|id|ref(?:erence)?)?\s*(?:is\s+)?[:#=]?\s*#?\s*(?=[A-Za-z0-9\/\u2014\u2013\-._#]*\d)[A-Za-z0-9]+(?:[\/\u2014\u2013\-._#][A-Za-z0-9]+)+\b/gi,"account/policy number");
  rep(/\bref(?:erence)?\s*[:#]?\s*(?=[A-Za-z0-9\/\u2014\u2013\-._#]*\d)[A-Za-z0-9]+(?:[\/\u2014\u2013\-._#][A-Za-z0-9]+)+\b/gi,"account/policy number");
  rep(/\b[A-Za-z]{2,}(?:[\/\u2014\u2013._][A-Za-z0-9]+)+\b/g,"account/policy number",function(m){
    return (m.replace(/\D/g,"").length >= 3) ? "[removed]" : m;
  });
  rep(/\b001[\s.\-]?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}\b/g,"phone");
  rep(/\b(account|acct|policy|pol|member|claim|certificate|cert|passport|routing|card)\b\s*(?:no\.?|number|#|id)?\s*(?:is\s+)?[:#=]\s*\d[\d\s\-]{3,}\d\b/gi,"account/policy number");
  rep(/\b(?:born|birthdate|birth\s*date|date of birth|dob|birthday)\b[^0-9']{0,16}(?:(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s*'\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s*,?\s*'\d{2}|'\d{2})\b/gi,"birth date");
  /* Dec 28 evening stress: separator/unicode/obfuscation forms */
  rep(/\bIBAN\s*:?\s*[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/gi,"account/policy number");
  rep(/\b(?:visa|mastercard|amex|discover|card)\b[^0-9]{0,12}(?:\*{2,}|x{2,}|•{2,})[\s*-]*\d{4}\b/gi,"card number");
  rep(/(?:\*{4}|x{4}|•{4})(?:[\s-](?:\*{4}|x{4}|•{4})){2}[\s-]\d{4}\b/gi,"card number");
  rep(/\b(?:ssn|social(?:\s+security)?|tax\s*id|itin|tin|ein)\b\s*(?:no\.?|number|#|id)?\s*[:#=]?\s*(?:is\s+)?(?:\(?\d[\d\s\-‐-―_:. ,\/()]{0,48}\d(?:[\s,-]+(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?:[\s,-]+(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|\d+)){0,24}[\s,-]+\d+)?|(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?:[\s,-]+(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|\d+)){1,32})/gi,"ssn");
  rep(/\(?\b\d{3}\)?\s*[-‐-―_:. ,\/]\s*\d{2}\s*[-‐-―_:. ,\/]\s*\d{4}\b/g,"ssn");
  /* Separator-soup tail left by the bounded keyed-SSN rule. */
  rep(/\[removed\](?:[-‐-―_:. ,\/()]\s*\d){2,}[\s\-‐-―_:. ,\/()]*/g,"ssn",function(){ return "[removed]"; });
  rep(/\b\d(?:\s+\d){2}\s*[-‐-―]\s*\d(?:\s+\d)\s*[-‐-―]\s*\d(?:\s+\d){3}\b/g,"ssn");
  rep(/\b\d{2}\s+\d{7}\b/g,"tax id");
  rep(/\b(?:final|last)\s*(?:four|4)\s+of\s+(?:the\s+)?(?:social(?:\s+security)?|ssn|account|acct|card|policy)\b[^0-9]{0,12}\d{4}\b/gi,"identifier");
  rep(/\b(?:social(?:\s+security)?|ssn)\s+(?:ends?|ending)\s+(?:with|in)?\s*\d{4}\b/gi,"ssn");
  rep(/\btail\s+\d{4}\s+on\s+(?:the\s+)?(?:social(?:\s+security)?|ssn|account|card)\b/gi,"identifier");
  rep(/\b[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}\b/g,"email");
  rep(/\b(?:[A-Za-z]\s+){2,64}[A-Za-z]\s*@\s*[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}\b/g,"email");
  rep(/\b[A-Za-z0-9._%+\-]{2,64}\s*(?:\[at\]|\(at\)|\{at\}|@|\bat\b)\s*[A-Za-z0-9\-]{1,63}(?:\s*(?:\[dot\]|\(dot\)|\{dot\}|\bdot\b|\.)\s*[A-Za-z]{2,24}){1,4}\b/gi,"email");
  rep(/\b(?:birthdate|birth\s*date|dob|d\.o\.b\.|born|birthday)\b[^0-9]{0,16}\d{1,2}(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s*,?\s*\d{4}\b/gi,"birth date");
  rep(/\b\d{1,2}[-./]\d{1,2}[-./]\d{2,4}\b[^0-9]{0,16}\b(?:birthday|birth\s*date|dob|born)\b/gi,"birth date");
  rep(/\bturns\s+\d{1,3}\s+on\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi,"birth date");
  /* Dec 30, 2026 DOB formats: dotted / spaced-separator / ISO /
     compact-8 / birthdate + D.O.B. keyword forms, month-day with
     no year, and "turns 45 on Jan 2". Birth keyword required, so
     operational dates (expiry/exam) stay clean; a birthday party
     is not a DOB. */
  rep(/\b(?:birthdate|birth\s*date|date of birth|dob|d\.o\.b\.|born|birthday)(?![a-z])[^0-9]{0,16}(?:\d{1,2}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{2,4}|\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}|\d{8})\b/gi,"birth date");
  rep(/\b(?:birthdate|birth\s*date|date of birth|dob|d\.o\.b\.|born|birthday)(?![a-z])[^0-9]{0,16}\d{1,2}(?:st|nd|rd|th)?\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s*,?\s*\d{4}\b/gi,"birth date");
  rep(/\b(?:dob|d\.o\.b\.|birthdate|birth\s*date|date of birth|birthday)(?![a-z])[^0-9]{0,16}(?:\d{1,2}[-./]\d{1,2}(?![-./]\d)|(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?!\s*,?\s*\d{4}\b))\b/gi,"birth date",function(m){ return /party|celebrat|card|gift/i.test(m) ? m : "[removed]"; });
  rep(/\bturn(?:s|ing)\s+\d{1,3}\s+(?:on|in)\s+(?:(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?|\d{1,2}[-./]\d{1,2})\b/gi,"birth date");
  rep(/\bturn(?:s|ing)\s+\d{1,3}\s+in\s+(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/gi,"birth date");
  /* Dec 30, 2026 health: conditions + medications are client
     health data ("diabetic on metformin" passed through). Strip
     the condition/medication (+ dosage); product contexts
     ("cancer policy", "diabetes screening") stay. */
  rep(/\b(?:diabet(?:es|ic)|metformin|insulin|glipizide|glyburide|januvia|jardiance|ozempic|trulicity|victoza|cancer|carcinoma|melanoma|leukemia|lymphoma|chemotherapy|radiation therapy|hiv(?:\s+positive)?|hepatitis(?:\s*[abc])?|asthma|copd|emphysema|heart\s+(?:attack|disease|failure)|stroke|seizure|epilep\w+|dementia|alzheimer\w*|parkinson\w*|dialysis|kidney\s+(?:disease|failure)|liver\s+(?:disease|failure)|cirrhosis|hypertension|high blood pressure|sleep apnea|cpap|bipolar|schizophren\w+|major depression|clinical depression|anxiety disorder|ptsd|pregnan\w+|hashimoto\w*|arthritis|multiple sclerosis|lupus|crohn\w*|colitis|psoriasis|eczema|glaucoma|cataract\w*|macular degeneration|blood thinners?|warfarin|eliquis|xarelto|statins?|lisinopril|amlodipine|losartan|metoprolol|atenolol|hydrochlorothiazide|levothyroxine|synthroid|gabapentin|prednisone|albuterol|inhaler|antidepressants?|prozac|zoloft|lexapro|wellbutrin|adderall|ritalin|oxycodone|hydrocodone|tramadol|morphine|fentanyl|opioids?|methadone|suboxone)(?:\s+\d+(?:\.\d+)?\s*(?:mg|mcg|ml|units?)\b)?(?!\s+(?:insurance|policy|policies|plan|coverage|rider|benefit|benefits|supplement|product|quote|application|claim|screening|test|testing|awareness|research|foundation|society|association|study|trial)\b)/gi,"health");
  rep(/\b(?:born|year\s+born|birth\s*year)\b[^0-9]{0,16}(?:in\s+)?(?:nineteen|twenty)[\s-]?(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]?(?:one|two|three|four|five|six|seven|eight|nine))?\b/gi,"birth date");
  rep(/\b(?:born|year\s+born|birth\s*year)\b[^0-9]{0,16}(?:in\s+)?(?:eighty|ninety|seventy|sixty|fifty|forty|thirty|twenty)[\s-]?(?:one|two|three|four|five|six|seven|eight|nine)?\b/gi,"birth date");
  rep(/\b\d{1,6}\s+(?:[A-Za-z]+\s+){0,3}(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|place|pl|way|highway|hwy|terrace|ter|trail|trl|circle|cir|parkway|pkwy|square|sq|alley|aly|cove|crossing|xing|extension|ext|heights|hts|hollow|landing|lndg|meadows|pass|path|point|pt|ridge|row|run|trace|track|view|village|walk)\b\.?(?:\s*,?\s*(?:apt|apartment|suite|ste|unit|#)\s*[A-Za-z0-9-]+)?/gi,"address");
  rep(/\b(?:apt|apartment|suite|ste|unit)\s*[A-Za-z0-9-]+\s*,\s*\d{1,6}\s+(?:[A-Za-z]+\s+){0,3}(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|place|pl|way|terrace|ter|trail|circle|parkway|square)\b\.?/gi,"address");
  rep(/\bp\.?\s?o\.?\s*box\s+\d+\b|\bpobox\s+\d+\b/gi,"address");
  rep(/\blives\s+(?:on|at)\s+(?:\d{1,6}\s+)?[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2}\s+(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|place|pl|way|terrace|ter|trail|circle|parkway|square)\b\.?/gi,"address");
  rep(/\b[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?,\s*(?:Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming)\s+\d{5}(?:-\d{4})?\b/g,"address");
  rep(/\b(?:policy|pol|account|acct|member|claim|certificate|cert|passport|tax\s*id|tin|ein)\b\s*(?:no\.?|number|#|id)?\s*(?:is\s+)?[:#=]?\s*(?:[A-Za-z]\s+){1,3}(?:\d\s*){4,}\d\b/gi,"account/policy number");
  rep(/\b(?:policy|pol|account|acct|member|claim|certificate|cert|passport)\b\s*(?:no\.?|number|#|id)?\s*(?:is\s+)?[:#=]\s*[A-Za-z0-9][A-Za-z0-9\-]*\d[A-Za-z0-9\-]*\b/gi,"account/policy number");
  rep(/\bpol\s*#\s*[A-Za-z0-9\-]*\d[A-Za-z0-9\-]*\b/gi,"account/policy number");
  rep(/\b\d{3}[-./\s]\d{2}[-./\s]\d{4}\b/g,"ssn");
  rep(/\b\d{2}-\d{7}\b/g,"tax id");
  rep(/\b\d{3} \d{3} \d{3}\b/g,"ssn");
  rep(/(?:\b\d ){6,64}\d\b/g,"identifier");
  rep(/\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)(?:[\s,-]+(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)){6,64}\b/gi,"identifier");
  rep(/\b(ssn|social(?:\s+security)?|acct|account|bank(?:\s+account)?|card|policy|member|claim|certificate|cert|passport|tax\s*id|tin)\b[^0-9]{0,24}?\b(?:ending|ends?\s+in|last\s*(?:four|4))\b[^0-9]{0,8}\d{4}\b/gi,"identifier");
  rep(/\b(ssn|social security|last\s*(four|4))\b[^0-9]{0,16}\d{4}\b/gi,"ssn");
  rep(/\b\d{4}[\s-]\d{4}[\s-]\d{4}[\s-]\d{4}\b|\b\d{4}[\s-]\d{6}[\s-]\d{5}\b/g,"card number");
  rep(/\b[A-Za-z0-9._%+-]{1,64}\s*(?:\[at\]|\(at\)|\{at\}|@|\bat\b)\s*(?!(?:the|a|an|this|that)\b)[A-Za-z0-9-]{1,63}\s*(?:\[dot\]|\(dot\)|\{dot\}|\bdot\b|\.)\s*(?:com|net|org|io|co|edu|gov|info|biz|me|us)\b/gi,"email");
  rep(/\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{2,63}(?![\w.-])/g,"email");
  rep(/\b(dob|d\.o\.b\.|date of birth|born|birth\s*date|birthday)\b[^0-9]{0,16}(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})/gi,"birth date");
  rep(/\b(dob|date of birth|born|birth\s*date|birthday)\b[^0-9]{0,16}(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(st|nd|rd|th)?,?\s+\d{4}\b/gi,"birth date");
  rep(/\b(born|birth\s*year|year of birth)\b[^0-9]{0,16}(?:in\s+)?(?:19|20)\d{2}\b/gi,"birth date");
  rep(/\b\d{1,6}\s+(?:[A-Za-z]+\s+){0,3}(street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|court|ct|place|pl|way|highway|hwy)\b\.?/gi,"address");
  rep(/\bp\.?\s?o\.?\s+box\s+\d+\b/gi,"address");
  rep(/,?\s*\b[A-Z][a-z]+,?\s+[A-Z]{2}\s+\d{5}(-\d{4})?\b/g,"address");
  rep(/\b(?!(?:due|submitted|case|term|life|pending|delivery|amount|total|face|premium|issued|approved|declined|carrier|policy|quote|follow|meeting|appointment|license|renewal|birthday|callback|review|update|still|also|just|note|today|tomorrow|vera|bookview)\b)[A-Za-z]+(?:\s+[A-Za-z]+)?,?\s+(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+\d{5}(?:-\d{4})?\b/gi,"address");
  rep(/\b(zip|zipcode|postal code)\b[^0-9]{0,8}\d{5}\b/gi,"address");
  rep(/\b\d{5}-\d{4}\b/g,"address");
  rep(/\b(account|acct|policy|pol|member|claim|routing|card|certificate|cert|passport|tax\s*(?:id|identification(?:\s+number)?)|tin|ein)\s*(no\.?|number|#|id)?\s*(?:is\s+)?[:#=]?\s*(?:[A-Z]{1,3}\s+)?(?!(?:BVallow\d+)\b)(?=[A-Za-z0-9-]{4,}\b)[A-Za-z0-9-]{0,63}\d[A-Za-z0-9-]{0,63}/gi,"account/policy number");
  rep(/\b(driver'?s?\s+licen[cs]e|dl)\s*(no\.?|number|#|id)?\s*[:#]?\s*[A-Za-z0-9-]{0,63}\d[A-Za-z0-9-]{0,63}/gi,"driver license");
  rep(/\b(medicare|mbi)\s*(no\.?|number|#|id)?\s*(is\s+)?[:#]?\s*(?=[A-Za-z0-9-]{4,}\b)[A-Za-z0-9-]{0,63}\d[A-Za-z0-9-]{0,63}/gi,"Medicare ID");
  rep(/\b[1-9][A-Za-z][A-Za-z0-9]-?\d-?[A-Za-z]-?[A-Za-z0-9]\d-?[A-Za-z]{2}\d{2}\b/g,"Medicare ID");
  rep(/\+\d[\d\s().-]{6,24}\d/g,"phone",function(m){var d=m.replace(/\D/g,"").length; return d>=8&&d<=15?"[removed]":m;});
  rep(/\b00\d{1,3}(?:[\s.-]?\d{2,4}){2,4}\b/g,"phone");
  rep(/(?:\+?1[\s.\-_–—]?)?(?:\(\d{3}\)|\b\d{3})[\s.\-_–—]?\d{3}[\s.\-_–—]?\d{4}\b/g,"phone");
  rep(/\b(call|phone|tel|cell|text)\b([^0-9]{0,12})(?:\d{3}[-. ]\d{4}|\d{7})\b/gi,"phone",function(m,v,mid){return v+mid+"[removed]";});
  rep(/\b[A-Za-z]{2}\d{6,10}\b/g,"identifier");
  rep(/\b[A-Z]\d{7,9}\b/g,"identifier");
  rep(/\b\d{3}[-.]\d{4}\b/g,"phone");
  rep(/\b\d{9,}\b/g,"identifier");
  rep(/\b(ssn|social security(?!\s+(?:claiming|benefits|administration|statement|strategy|review|planning|optimization|workshop|seminar|enrollment)\b)|date of birth|dob|policy number|account number|phone number|email address|home address|passport number|certificate number|tax id|tax identification number)\b/gi,"identifier label");
  rep(/\b\d{1,6}\s+(?!(?:January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b)(?!(?:Pay|Year|Years|Term|Life|Month|Months|Week|Weeks|Day|Days|Percent|Dollars?|Million|Thousand|Hundred)\b)[A-Z][a-z]+(?=\s*(?:,|$|\b(?:apt|apartment|suite|ste|unit)\b))/g,"address");
  out=out.replace(/\s+/g," ").replace(/\s+([,.;:!?])/g,"$1").trim();
  out=bvUnmaskAllow(out, workSaved);
  return {text:out,kinds:kinds};
}
function bvCleanFreeText(text){
  var raw=String(text==null?"":text);
  var a=bvStripIdentifiers(raw);
  var out=bvRedactFullNames(a.text);
  return {text:out,kinds:a.kinds,shortened:out!==a.text,changed:out!==raw};
}
window.bvStripIdentifiers=bvStripIdentifiers;
window.bvCleanFreeText=bvCleanFreeText;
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
  var c = bvCleanFreeText(raw);
  var meaningful = c.text.replace(/\[removed\]/g,"").replace(/[^A-Za-z0-9]/g,"");
  if (!meaningful) return { ok: false, text: c.text, shortened: c.shortened, stripped: c.kinds, reason: "identifier_only" };
  return { ok: true, text: c.text, shortened: c.shortened, stripped: c.kinds, changed: c.changed };
}
window.bvFilterTyped = bvFilterTyped;
/* Stored-field filter for other modules (import type/company/
   product and any free text that lands on a case): redact full
   names to first-name+initial, cap to max chars (default 120),
   and FAIL CLOSED on identifiers — returns "" rather than a
   partially-cleaned identifier. Over-long input (>8000) also
   returns "". Carriers/products on the allowlist (Midland
   National, Thrivent Financial, …) pass through unchanged. */
var BV_ALLOW_SET = null;
function bvFilterStored(value, max){
  var raw = String(value == null ? "" : value);
  var trimmed = raw.trim().replace(/\s+/g, " ");
  if (!BV_ALLOW_SET) BV_ALLOW_SET = new Set(BV_ALLOW_PHRASES.map(function(p){ return p.toLowerCase().replace(/[\s-]+/g, " "); }));
  var cap0 = (typeof max === "number" && isFinite(max) && max > 0) ? Math.floor(max) : 120;
  if (trimmed.length <= cap0 && bvWorkValue(trimmed)) return trimmed;
  if (trimmed.length <= cap0 && !/[\d@]/.test(trimmed) &&
      (BV_ALLOW_SET.has(trimmed.toLowerCase().replace(/[\s-]+/g, " ")) ||
       /^(?:Life|Annuity|Medicare|Health|Dental|Vision|Disability|Advisory|Securities|Other|Term|Whole|Universal|Variable|Final Expense|Long-Term Care|Group Benefits)$/i.test(trimmed) ||
       /^[A-Za-z][A-Za-z&.'-]*(?:\s+[A-Za-z][A-Za-z&.'-]*){0,3}\s+(?:Insurance|Life|Financial|Mutual|Health|Dental|Annuity|Capital|Securities|Healthcare|Benefits)$/.test(trimmed)))
    return trimmed;
  if (/^(?:Term|Whole Life|Universal Life|Variable Life|MYGA|FIA|IUL|GUL)\s+\d{1,3}$/i.test(trimmed) && trimmed.length <= cap0)
    return trimmed;
  /* Lone stored token: a surname alone must not be stored;
     carriers/operational words pass (BV_SINGLE_KEEP). */
  if (trimmed.length <= 30 && /^[A-Za-zÀ-ÖØ-Þà-öø-ÿ]{3,}(?:[-'][A-Za-zÀ-ÖØ-Þà-öø-ÿ]+)*$/.test(trimmed) &&
      !BV_SINGLE_KEEP.has(trimmed.toLowerCase()))
    return trimmed.charAt(0).toUpperCase();
  if (raw.length > BV_MAX_TEXT_CHARS) raw = raw.slice(0, BV_MAX_TEXT_CHARS);
  var cap = (typeof max === "number" && isFinite(max) && max > 0) ? Math.floor(max) : 120;
  var c = bvCleanFreeText(raw);
  var out = c.text.trim().replace(/\s+/g, " ");
  if (!out.replace(/\[removed\]/g,"").replace(/[^A-Za-z0-9]/g,"")) return "";
  return out.slice(0, cap).trim();
}
window.bvFilterStored = bvFilterStored;
window.BV_MAX_TEXT_CHARS = BV_MAX_TEXT_CHARS;
window.bvTextTooLong = bvTextTooLong;
/* Shared import/export utilities (Dec 27, 2026): app + demo load
   this module, so money/delimiter/CSV-formula rules cannot drift. */
/* Money cap: absurd magnitudes clamp to ±$1B rather than landing
   as-is (a fat-fingered extra zeros row must not poison totals). */
var BV_MONEY_MAX = 1000000000;
function bvClampMoney(v, precise){
  if (!isFinite(v)) return v > 0 ? BV_MONEY_MAX : (v < 0 ? -BV_MONEY_MAX : 0);
  v = Math.max(-BV_MONEY_MAX, Math.min(BV_MONEY_MAX, v));
  /* Half-up to cents, float-safe: 1.005*100 is 100.49999… in
     binary and used to round DOWN to $1.00. */
  return precise ? v : Math.round(v * 100 + (v < 0 ? -1e-7 : 1e-7)) / 100;
}
/* bvParseMoney(raw, opts?) — US and European formats.
   US: 2,500.50 / 100,000 / $1.2k / (1,250.75) / 1,000-
   European: 2.500,50 = 2500.5, 1 234,56 = 1234.56, 0,99 = 0.99.
   Both separators present: the LAST one is the decimal mark.
   Comma only: 1-2 (or 4+) digits after a single comma is a
   decimal comma; strict 3-digit groups are US thousands
   (2,500 = 2500), unless opts.european / opts.delimiter === ";"
   (semicolon-delimited files use comma decimals, so 2,500 there
   is 2.5 and 2.500 is 2500). Dot only mirrors that in European
   context. Garbage -> 0. Result clamped to ±BV_MONEY_MAX. */
function bvParseMoneyInfo(raw, opts){
  var european = !!(opts && (opts.european || opts.delimiter === ";"));
  var flags = [];
  function done(v){
    var c = bvClampMoney(v, opts && opts.precise);
    if (isFinite(v) && Math.abs(v) > BV_MONEY_MAX) flags.push("clamped");
    return { value: c, flags: flags };
  }
  if (typeof raw === "number") return done(raw);
  var s = String(raw == null ? "" : raw).trim();
  if (!s) return { value: 0, flags: flags };
  /* A live spreadsheet formula cannot be evaluated on import —
     flag it instead of silently landing $0. A leading = followed
     by a plain number is just a typed value. */
  if (/^=/.test(s) && !/^=[+-]?[\d.,]+\s*$/.test(s)) { flags.push("formula"); return { value: 0, flags: flags }; }
  s = s.replace(/^=+/, "").replace(/^[+@\t\r]+(?=[+@])/, ""); /* formula prefix junk */
  s = s.replace(/^\+\s*(?=[\d.$£€(])/, ""); /* explicit positive sign: +2,500 */
  var neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  s = s.replace(/\b(?:USD|US\$|dollars?)\b/gi, " ").trim();
  if (/^-/.test(s)) { neg = true; s = s.slice(1).trim(); }
  /* Sign after the currency symbol: $-1,250 = -1250. */
  s = s.replace(/^([$£€])\s*-\s*/, function(_, c){ neg = true; return c; });
  if (/-$/.test(s)) { neg = true; s = s.slice(0, -1).trim(); }
  var mult = 1, m = s.match(/([kKmM])\s*$/);
  if (m && /\d/.test(s.slice(0, m.index))) { mult = /k/i.test(m[1]) ? 1000 : 1000000; s = s.slice(0, m.index).trim(); }
  s = s.replace(/[$£€\s\u00a0\u202f']/g, "");
  /* Scientific notation from CRM exports: 1e6 = 1,000,000. */
  if (/^[\d.,]+[eE][+-]?\d+$/.test(s)) {
    var sci = parseFloat(s.replace(/,/g, ""));
    if (isFinite(sci)) return done((neg ? -sci : sci) * mult);
    flags.push("unrecognized"); return { value: 0, flags: flags };
  }
  /* Indian digit grouping: 1,00,000 = 100000 (last group 3,
     earlier groups 2). Only when it cannot be a decimal comma. */
  if (!european && /^\d{1,2}(,\d{2})+,\d{3}(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  if (!/^\d[\d.,]*$|^\.\d+$|^\d+,\d+$/.test(s)) { flags.push("unrecognized"); return { value: 0, flags: flags }; }
  var hasDot = s.indexOf(".") >= 0, hasComma = s.indexOf(",") >= 0, norm;
  if (hasDot && hasComma) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) norm = s.replace(/\./g, "").replace(",", ".");
    else norm = s.replace(/,/g, "");
    if ((norm.match(/\./g) || []).length > 1) { flags.push("unrecognized"); return { value: 0, flags: flags }; }
  } else if (hasComma) {
    if (!european && /^\d{1,3}(,\d{3})+$/.test(s)) norm = s.replace(/,/g, "");
    else if (/^\d+,\d+$/.test(s)) norm = s.replace(",", ".");
    else if (european && /^\d{1,3}(,\d{3})+,\d+$/.test(s)) norm = s.replace(/,(\d+)$/, ".$1").replace(/,/g, "");
    else { flags.push("unrecognized"); return { value: 0, flags: flags }; }
  } else if (hasDot) {
    if (european && /^\d{1,3}(\.\d{3})+$/.test(s)) norm = s.replace(/\./g, "");
    else if (/^\d+\.\d*$|^\.\d+$/.test(s)) norm = s;
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) norm = s.replace(/\./g, "");
    else { flags.push("unrecognized"); return { value: 0, flags: flags }; }
  } else norm = s;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(norm)) { flags.push("unrecognized"); return { value: 0, flags: flags }; }
  var v = parseFloat(norm) * mult;
  return done(neg ? -v : v);
}
function bvParseMoney(raw, opts){ return bvParseMoneyInfo(raw, opts).value; }
/* Share semantics (single source for app + demo import):
   missing/blank/garbage -> 1 (100%); "%" always divides by 100
   (0.5% = 0.005, 1% = 0.01); bare <= 1 is a fraction (0.005
   stays 0.005, 0.5 = 50%); bare > 1 is a percent (50 = 0.5).
   Clamped to 0..1 — negatives clamp to 0, over-100% to 1.
   Returns {share, adjusted, reason} so import preview can note
   rows whose share was defaulted or clamped. */
function bvParseShare(raw, opts){
  var s = String(raw == null ? "" : raw).trim();
  /* Missing share defaults to 100% ONLY as a disclosed default:
     adjusted+reason let the import preview/draft card say so
     instead of silently inventing a 100% share. */
  if (!s) return { share: 1, adjusted: true, reason: "missing" };
  /* Fraction splits: 50/50 = 100% of my half is still entered as
     the ratio itself (1/2 = 50%, 50/50 = 100%, 60/40 = 150% ->
     capped). Parenthesized percent (50%) = 50%. */
  var frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(?:\s*split)?$/i);
  if (frac && parseFloat(frac[2]) > 0) {
    var fv = parseFloat(frac[1]) / parseFloat(frac[2]);
    if (fv > 1) return { share: 1, adjusted: true, reason: "over" };
    return { share: Math.round(fv * 1000000) / 1000000, adjusted: false, reason: "" };
  }
  var paren = s.match(/^\(\s*([\d.,]+)\s*%\s*\)$/);
  if (paren) s = paren[1] + "%";
  var pct = /%\s*$/.test(s);
  var body = pct ? s.replace(/%\s*$/, "").trim() : s;
  if (!/^[+-]?[\d\s\u00a0\u202f.,]+$/.test(body) || !/\d/.test(body))
    return { share: 1, adjusted: true, reason: "garbage" };
  var neg = /^-/.test(body);
  var v = bvParseMoney(body, { european: opts && opts.european, delimiter: opts && opts.delimiter, precise: true });
  if (v === 0 && !/^0+(?:[.,]0+)?$/.test(body.replace(/[\s\u00a0\u202f]/g, "")) && !neg)
    return { share: 1, adjusted: true, reason: "garbage" };
  var share = pct ? v / 100 : (Math.abs(v) > 1 ? v / 100 : v);
  if (share < 0) return { share: 0, adjusted: true, reason: "negative" };
  if (share > 1) return { share: 1, adjusted: true, reason: "over" };
  return { share: Math.round(share * 1000000) / 1000000, adjusted: false, reason: "" };
}
/* Stored-share canonicalization (Dec 30 stress): share is stored
   as a fraction 0..1 (DB check, template "1 = 100%"), but legacy /
   hand-entered state can carry a whole percent (50 = 50%). Same
   semantics as bvParseShare and the va server: bare > 1 is a
   percent, so 50 -> 0.5 — never clamp it to 100%. Missing or
   garbage -> 1 (100%, the disclosed default); negative -> 0;
   over 100 -> 1. */
function bvShareFraction(v){
  if (v == null || v === "") return 1;
  var n = Number(v);
  if (!isFinite(n)) return 1;
  if (n > 1) n = n / 100;
  return Math.max(0, Math.min(1, n));
}
function bvParseDelimited(text){
  /* CRLF/CR normalize to LF (also inside quotes). Blank lines are
     NOT stripped up front: the old global blank-line collapse ate
     blank lines inside quoted fields ("line1\n\n\nline2" landed
     as "line1\nline2"). Empty rows are filtered after parsing. */
  var s = String(text == null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  /* Delimiter detection by consistency across sampled lines, not
     raw count on line 1: a TSV whose headers contain commas
     ("Name, First\tCompany, Inc\tFYC, Gross") has more commas
     than tabs on line 1 but tabs are consistent on every line
     while commas are not. Score = consistency, then mode count,
     then tab > semicolon > comma. */
  var sample = s.split("\n").filter(function(l){ return l.trim() !== ""; }).slice(0, 25);
  function countOutside(line, delim){
    var n = 0, q = false, fieldStart = true;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) { if (ch === '"') { if (line[i+1] === '"') i++; else q = false; } }
      else if (ch === '"' && fieldStart) { q = true; fieldStart = false; }
      else if (ch === delim) { n++; fieldStart = true; }
      else if (ch !== " " && ch !== "\t") fieldStart = false;
    }
    return n;
  }
  var delim = ",", bestScore = null;
  [",", ";", "\t"].forEach(function(cand){
    if (!sample.length) return;
    var counts = sample.map(function(l){ return countOutside(l, cand); });
    var freq = {};
    counts.forEach(function(c){ if (c > 0) freq[c] = (freq[c] || 0) + 1; });
    var mode = 0, modeHits = 0;
    Object.keys(freq).forEach(function(k){
      if (freq[k] > modeHits || (freq[k] === modeHits && +k > mode)) { mode = +k; modeHits = freq[k]; }
    });
    if (!mode) return;
    var consistency = modeHits / sample.length;
    var pref = cand === "\t" ? 2 : cand === ";" ? 1 : 0;
    var score = [consistency, mode, pref];
    if (!bestScore || score[0] > bestScore[0] ||
        (score[0] === bestScore[0] && (score[1] > bestScore[1] ||
        (score[1] === bestScore[1] && score[2] > bestScore[2])))) {
      bestScore = score; delim = cand;
    }
  });
  var rows = [], row = [], cur = "", q = false;
  /* A quote only opens a quoted field at field start (RFC 4180).
     A mid-field quote (5"10, say "hi) is literal text — toggling
     quote state there used to swallow delimiters and corrupt
     every following column silently. */
  var fieldStart = true;
  for (var j = 0; j < s.length; j++) {
    var c = s[j];
    if (q) {
      if (c === '"') { if (s[j+1] === '"') { cur += '"'; j++; } else q = false; }
      else cur += c;
    } else if (c === '"' && fieldStart) { q = true; fieldStart = false; }
    else if (c === delim) { row.push(cur); cur = ""; fieldStart = true; }
    else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; fieldStart = true; }
    else { cur += c; if (c !== " " && c !== "\t") fieldStart = false; }
  }
  /* Unterminated quote: the rest of the file was swallowed into
     one field. Fail loudly (no rows + error) instead of silently
     importing a truncated book. */
  if (q) return { rows: rows.slice(0, 1), delimiter: delim, error: "unterminated-quote" };
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return { rows: rows.filter(function(r){ return r.some(function(c){ return String(c).trim() !== ""; }); }), delimiter: delim };
}
function bvCsvCell(v){
  var s = String(v == null ? "" : v);
  /* Spreadsheet formula injection: neutralize a leading = + - @
     even after tab/CR/LF/space tricks, and a formula starting a
     later line inside the cell ("\r=2+2", "x\n=2+2") — unless it
     is a plain negative number. */
  var formula = /^[\t\r\n ]*[=+@]/.test(s)
    || (/^[\t\r\n ]*-/.test(s) && !/^-\d+(?:\.\d+)?$/.test(s.trim()))
    || /[\r\n][\t ]*[=+@]/.test(s)
    || /[\r\n][\t ]*-(?!\d+(?:\.\d+)?(?:[\r\n]|$))/.test(s);
  if (formula) s = "'" + s;
  /* Quote on comma, quote, CR or LF (CR alone used to slip out
     unquoted and split the row in some parsers). */
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function bvCapField(v, max){ return String(v == null ? "" : v).trim().slice(0, max || 120); }

/* Load-path cleaner (Dec 28 external review): saved data was
   already filtered when typed/imported, so loading must NOT
   re-run name shortening — it rewrote legitimate text
   ("National Western" -> "National W", "CE due March 15" ->
   "Ce D M 15") and cost ~11ms/case at startup. On load we only
   repair structure, cap length, and strip CLEAR identifiers
   (SSN/phone/email/policy/account/DOB/address). Names are
   shortened only when text is typed or imported. */
/* Cheap load-path check: every word token is common/work
   vocabulary, a number, or a lone initial, so no name rule could
   fire and the full filter can be skipped at startup. Anything
   else (a name-shaped token, a homoglyph disguise) goes through
   the full clean below. */
var BV_COMMON_EXTRA = null;
function bvCommonOnly(text){
  if (!BV_COMMON_EXTRA){
    bvWorkValue("x"); /* initializes BV_WORK_SET */
    BV_COMMON_EXTRA = new Set(BV_SINGLE_KEEP);
    BV_WORK_SET.forEach(function(w){ BV_COMMON_EXTRA.add(w); });
    (BV_WORK_ALWAYS + " " + BV_WORK_CONTEXT).split(" ").forEach(function(w){ BV_COMMON_EXTRA.add(w); });
    BV_WORK_ACRONYMS.split(" ").forEach(function(w){ BV_COMMON_EXTRA.add(w.toLowerCase()); });
  }
  var toks = String(text).match(/[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u0100-\u017f]+(?:[-'][A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u0100-\u017f]+)*/g) || [];
  var cache = {};
  for (var i = 0; i < toks.length; i++){
    var w = toks[i];
    if (w.length === 1) continue;
    var hit = cache[w];
    if (hit === undefined){
      var low = w.toLowerCase();
      hit = bvCommonTok(w) || BV_COMMON_EXTRA.has(low) || /^[A-Z]{2,6}$/.test(w);
      cache[w] = hit;
    }
    if (!hit) return false;
  }
  return true;
}
var BV_LOAD_CACHE = new Map();
function bvLoadClean(value, cap){
  var raw = String(value == null ? "" : value);
  var max = (typeof cap === "number" && isFinite(cap) && cap > 0) ? Math.floor(cap) : 120;
  if (raw.length > max + 512) raw = raw.slice(0, max + 512);
  var trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  /* Startup normalize re-cleans the same stored values thousands
     of times (company/status/product/task templates); memoize
     this pure function, bounded. */
  var cacheKey = max + "\n" + trimmed;
  var cached = BV_LOAD_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;
  var result = bvLoadCleanUncached(trimmed, max);
  if (BV_LOAD_CACHE.size > 2000) BV_LOAD_CACHE.clear();
  BV_LOAD_CACHE.set(cacheKey, result);
  return result;
}
function bvLoadCleanUncached(trimmed, max){
  var idKw = /@|%40|&#0*64;|\b(?:at|dot|gmail|yahoo|outlook|hotmail|icloud|ssn|social|dob|birth|born|birthday|turns|phone|policy|pol|account|acct|member|claim|certificate|cert|passport|tax|tin|ein|itin|routing|card|visa|iban|address|zip|postal|medicare|mbi|licen[cs]e)\b/i.test(trimmed);
  /* Dec 31 held-out: the load/history path stripped identifiers
     but never shortened names, so a legacy note/task carrying
     "Client: Firstname Surname" re-saved to cache/cloud verbatim.
     Stored text gets the same clean as typed text; the cheap
     common-only check keeps startup fast and legit stored values
     (carrier/product/status/state) byte-identical. */
  if (!idKw && !/\d/.test(trimmed) && bvCommonOnly(trimmed))
    return trimmed.slice(0, max).trim();
  /* Strip identifiers first (the old load cost); the expensive
     name pass only runs when a name-shaped token remains, so
     legit stored prose with dates/money stays fast at startup. */
  var out = bvStripIdentifiers(trimmed).text.trim().replace(/\s+/g, " ");
  if (!out.replace(/\[removed\]/g,"").replace(/[^A-Za-z0-9]/g,"")) return "";
  if (!bvCommonOnly(out)) out = bvRedactFullNames(out).trim().replace(/\s+/g, " ");
  if (!out.replace(/\[removed\]/g,"").replace(/[^A-Za-z0-9]/g,"")) return "";
  return out.slice(0, max).trim();
}
window.bvLoadClean = bvLoadClean;
/* Label field on load: label-shaped values pass untouched; a
   legacy full name is reduced to a derived label (never kept),
   without running the full name filter over every field. */
function bvLoadLabel(value, fallbackN){
  var raw = String(value == null ? "" : value).trim().replace(/\s+/g, " ");
  if (!raw) return "";
  if (/^\d{1,5}\.?\s+[A-Za-z]+(?:\s+[A-Za-z]\.?){0,2}$/.test(raw) ||
      /^[A-Za-z]+(?:\s+[A-Za-z]\.?){1,2}\s+\d{1,5}$/.test(raw) ||
      /^[A-Za-z]{2,4}\s+\d{1,5}$/.test(raw))
    return bvLabel(raw).slice(0, 60);
  return deriveLabel(bvStripIdentifiers(raw).text, fallbackN || 1).slice(0, 60);
}
/* Startup normalization (Dec 27 external review): old/damaged saved
   or offline state must never crash first render. Missing/wrong-type
   sections become defaults; item fields are coerced, unknown fields
   dropped, and clear identifiers stripped before re-storage. */
function bvNormalizeState(raw, seed){
  /* ALLOWLIST, not passthrough (Dec 28 fresh stress): unknown
     fields on the state, cases, tasks, splits, renewals,
     licenses, events or notebook entries used to survive raw —
     surname/SSN/phone/email included — and re-save to cache and
     cloud. Only known fields survive, each coerced/filtered;
     anything else is dropped, never carried. */
  var base = {};
  try { base = JSON.parse(JSON.stringify(seed || {})); } catch(e){ base = {}; }
  var src = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
  function arr(v){ return Array.isArray(v) ? v.filter(function(x){ return x && typeof x === "object" && !Array.isArray(x); }) : []; }
  function str(v, cap){ return bvLoadClean(v, cap || 120); }
  function num(v, d){ var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function dateStr(v){ return (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) ? v.slice(0, 10) : null; }
  function idStr(v){ return (typeof v === "string" && /^[A-Za-z0-9-]{1,64}$/.test(v)) ? v : undefined; }
  function task(t){
    var out = {t: str(t.t != null ? t.t : t.title, 500), done: !!t.done};
    var due = dateStr(t.due); if (due) out.due = due;
    if (typeof t.dueTime === "string" && /^\d{1,2}:\d{2}/.test(t.dueTime)) out.dueTime = t.dueTime.slice(0, 8);
    if (t.remind != null && isFinite(Number(t.remind))) out.remind = Math.max(0, Math.min(10080, Number(t.remind)));
    var label = str(t.label, 60); if (label) out.label = label;
    var id = idStr(t._id); if (id) out._id = id;
    if (typeof t._ua === "string") out._ua = t._ua.slice(0, 40);
    /* BV-20: stable reminder key for not-yet-synced tasks. */
    if (typeof t._rk === "string" && /^[A-Za-z0-9:_-]{1,80}$/.test(t._rk)) out._rk = t._rk;
    return out;
  }
  var seenIds = {};
  var out = {};
  out.cases = arr(src.cases).map(function(c, i){
    var id = num(c.id, i + 1); if (!id || seenIds[id]) id = Date.now() + i;
    seenIds[id] = 1;
    var o = {
      id: id, who: bvLoadLabel(c.who, i + 1) || ((i + 101) + ". Case"),
      type: str(c.type, 60), company: str(c.company, 120), product: str(c.product, 120),
      productCategory: str(c.productCategory, 120),
      status: str(c.status, 60) || "Prospect", detail: str(c.detail, 500),
      state: str(c.state, 30), funding: str(c.funding, 120), waitingOn: str(c.waitingOn, 120),
      age: Math.max(0, Math.min(3650, num(c.age))), fyc: bvClampMoney(num(c.fyc)),
      credits: bvClampMoney(num(c.credits)), size: bvClampMoney(num(c.size)),
      share: bvShareFraction(c.share),
      splits: arr(c.splits).map(function(sp){
        var so = {code: String(sp.code == null ? "" : sp.code).replace(/[^A-Za-z0-9-]/g, "").slice(0, 20),
          pct: Math.max(0, Math.min(100, num(sp.pct)))};
        var nm = str(sp.name, 60); if (nm) so.name = nm;
        return so;
      }),
      tasks: arr(c.tasks).map(task),
      docs: !!c.docs, postDocs: !!c.postDocs, recurring: !!c.recurring,
      stuck: !!c.stuck, sample: !!c.sample,
      commissionTiming: ["advance","delivery"].includes(c.commissionTiming) ? c.commissionTiming : "unknown",
      advanceReceived: c.commissionTiming === "advance" && typeof c.advanceReceived === "boolean" ? c.advanceReceived : null
    };
    var uuid = idStr(c._uuid); if (uuid) o._uuid = uuid;
    var exam = dateStr(c.exam); if (exam) o.exam = exam;
    var appDate = dateStr(c.appDate || c.app_date); if (appDate) o.appDate = appDate;
    ["archivedAt","deletedAt","updatedAt"].forEach(function(k){
      if (typeof c[k] === "string" && c[k]) o[k] = c[k].slice(0, 40);
    });
    return o;
  });
  out.renewals = arr(src.renewals).map(function(r){
    var o = {who: bvLoadLabel(r.who, 1), line: str(r.line, 60),
      carrier: str(r.carrier, 120), date: dateStr(r.date) || "",
      premium: bvClampMoney(num(r.premium))};
    var id = idStr(r._id); if (id) o._id = id;
    if (typeof r._ua === "string") o._ua = r._ua.slice(0, 40); /* Claude-B sync: persisted updated_at for renewals/licenses/events */
    return o;
  });
  out.licenses = arr(src.licenses).map(function(l){
    var appts = {};
    var apptSrc = (l.appts && typeof l.appts === "object" && !Array.isArray(l.appts)) ? l.appts
      : (l.appointments && typeof l.appointments === "object" && !Array.isArray(l.appointments)) ? l.appointments : null;
    if (apptSrc) {
      Object.keys(apptSrc).slice(0, 200).forEach(function(k){
        var carrier = str(k, 120); if (!carrier) return;
        var v = apptSrc[k];
        if (typeof v === "boolean" || typeof v === "number") { appts[carrier] = v ? 1 : 0; return; }
        if (!v || typeof v !== "object" || Array.isArray(v)) return;
        var ao = {
          status: str(v.status, 30) || "active",
          lines: (Array.isArray(v.lines) ? v.lines : []).map(function(x){ return str(x, 40); }).filter(Boolean).slice(0, 20),
          counties: (Array.isArray(v.counties) ? v.counties : []).map(function(x){ return str(x, 60); }).filter(Boolean).slice(0, 100),
          issued_on: dateStr(v.issued_on), expires_on: dateStr(v.expires_on),
          expiry_reason: str(v.expiry_reason, 40),
          training_status: str(v.training_status, 30) || "unknown",
          line_dates: {}
        };
        if (v.line_dates && typeof v.line_dates === "object" && !Array.isArray(v.line_dates))
          Object.keys(v.line_dates).slice(0, 20).forEach(function(lk){
            /* BV-09: line_dates values are {issued_on, expires_on,
               status} objects — the old code dateStr()'d the object
               itself and silently dropped every line expiration. */
            var raw = v.line_dates[lk];
            if (typeof raw === "string") { var ds = dateStr(raw); if (ds) ao.line_dates[str(lk, 40)] = {issued_on: null, expires_on: ds, status: "active"}; return; }
            if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
            ao.line_dates[str(lk, 40)] = {
              issued_on: dateStr(raw.issued_on || raw.issued),
              expires_on: dateStr(raw.expires_on || raw.expires),
              status: str(raw.status, 30) || "active"
            };
          });
        appts[carrier] = ao;
      });
    }
    var o = {state: str(l.state, 60),
      expires: dateStr(l.expires), perpetual: !!l.perpetual,
      issued: dateStr(l.issued),
      resident: ["resident","nonresident"].includes(String(l.resident || "").toLowerCase())
        ? String(l.resident).toLowerCase() : "unknown",
      licClass: str(l.licClass, 60),
      lines: (Array.isArray(l.lines) ? l.lines : []).map(function(x){ return str(x, 40); }).filter(Boolean).slice(0, 20),
      status: ["active","pending","expired","inactive","suspended","revoked"].includes(String(l.status || "").toLowerCase())
        ? String(l.status).toLowerCase() : "active",
      ce: str(l.ce, 300),
      ceHours: (l.ceHours == null || !isFinite(Number(l.ceHours))) ? null : Math.max(0, Math.min(999, Number(l.ceHours))),
      ceHoursCompleted: (l.ceHoursCompleted == null || !isFinite(Number(l.ceHoursCompleted))) ? null : Math.max(0, Math.min(999, Number(l.ceHoursCompleted))),
      ceDue: dateStr(l.ceDue), ceCompletedOn: dateStr(l.ceCompletedOn),
      ceEntries: arr(l.ceEntries).slice(-100).map(function(e){
        return {provider: str(e.provider, 120), course: str(e.course, 120),
          topic: str(e.topic, 120), status: str(e.status, 40),
          hours: (e.hours == null || !isFinite(Number(e.hours))) ? null : Math.max(0, Math.min(999, Number(e.hours))),
          completed_on: dateStr(e.completed_on), due: dateStr(e.due),
          recorded_on: dateStr(e.recorded_on)};
      }).filter(function(e){ return e.provider || e.course || e.topic; }),
      finra: l.finra === true,
      training: arr(l.training).map(function(t){
        return {name: str(t.name, 120), line: str(t.line, 40),
          carrier: str(t.carrier, 120), status: str(t.status, 30) || "outstanding",
          due: dateStr(t.due)};
      }).filter(function(t){ return t.name; }),
      checklist: (function(){
        var cl = (l.checklist && typeof l.checklist === "object" && !Array.isArray(l.checklist)) ? l.checklist : {};
        return {ce_done: !!cl.ce_done, ce_posted: !!cl.ce_posted,
          filed: !!cl.filed, new_date: !!cl.new_date};
      })(),
      appts: appts};
    var id = idStr(l._id); if (id) o._id = id;
    if (typeof l._ua === "string") o._ua = l._ua.slice(0, 40); /* Claude-B sync: persisted updated_at for renewals/licenses/events */
    return o;
  });
  out.events = arr(src.events).map(function(e){
    var o = {off: Math.max(-3650, Math.min(3650, num(e.off))), time: str(e.time, 30),
      kind: str(e.kind, 30), title: str(e.title, 300)};
    var evDate = dateStr(e.date || e.event_date); if (evDate) o.date = evDate;
    var id = idStr(e._id); if (id) o._id = id;
    if (typeof e._ua === "string") o._ua = e._ua.slice(0, 40); /* Claude-B sync: persisted updated_at for renewals/licenses/events */
    /* BV-20: which task this reminder belongs to (stable key). */
    if (typeof e.taskKey === "string" && /^[A-Za-z0-9:_-]{1,80}$/.test(e.taskKey)) o.taskKey = e.taskKey;
    if (e.cid != null && isFinite(Number(e.cid))) o.cid = Number(e.cid);
    return o;
  });
  out.otherTasks = arr(src.otherTasks).map(task);
  /* Notebook entries (if a legacy state carries them): text is
     filtered like any stored free text, unknown keys dropped. */
  if (Array.isArray(src.notebook)) {
    out.notebook = arr(src.notebook).slice(-500).map(function(n){
      var o = {text: str(n.text != null ? n.text : n.note, 1000)};
      var id = idStr(n._id || n.id); if (id) o._id = id;
      if (typeof n.createdAt === "string") o.createdAt = n.createdAt.slice(0, 40);
      return o;
    }).filter(function(n){ return n.text; });
  }
  out.onboarded = src.onboarded != null ? !!src.onboarded : !!base.onboarded;
  out.vaCredits = num(src.vaCredits, num(base.vaCredits, 1000));
  return out;
}
window.bvNormalizeState = bvNormalizeState;
window.bvParseMoney = bvParseMoney;
window.bvParseMoneyInfo = bvParseMoneyInfo;
window.BV_MONEY_MAX = BV_MONEY_MAX;
window.bvParseShare = bvParseShare;
window.bvShareFraction = bvShareFraction;
window.bvParseDelimited = bvParseDelimited;
window.bvCsvCell = bvCsvCell;
window.bvCapField = bvCapField;
window.BV_ALLOW_PHRASES = BV_ALLOW_PHRASES;
window.BV_WORK_PHRASES = BV_WORK_PHRASES;
window.bvWorkValue = bvWorkValue;
window.bvRedactFullNames = bvRedactFullNames;
window.bvPIIHit = bvPIIHit;
/* Back-compat aliases: cloud historically carried its own copies
   under these names; they now point at the one implementation. */
window.bvRedactFullNamesCloud = bvRedactFullNames;
window.bvPIIHitCloud = bvPIIHit;
window.BV_PII_READY = true;
