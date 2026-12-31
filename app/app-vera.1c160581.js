/* BookView app — Vera/support chat + voice. Classic script, load order in index.html; globals shared. */
/* ============ AI ASSISTANT (simulated command layer) ============ */
const chat = document.getElementById("chat");
let pending = null; // legacy mirror of the most recent draft's confirm fn
/* Phase 2: botMsg takes TRUSTED HTML only (fixed strings with a
   button, bvAnswerHTML's escaped output). Anything carrying book /
   user / Vera text goes through botText, which never parses markup.
   .msg is white-space:pre-wrap, so plain text renders identically. */
/* Transcript identity (AJ, Dec 16, 2026): Vera's first message in
   a run carries the orb + "Vera" label (grp-first); grouped
   follow-ups don't repeat it. Every message gets a subtle time. */
function chatStamp(d){
  const s = document.createElement("span"); s.className = "msg-time";
  s.textContent = new Date().toLocaleTimeString([],
    {hour: "numeric", minute: "2-digit"});
  d.appendChild(s);
}
function botGroup(d){
  const prev = chat.lastElementChild;
  if (!prev || !prev.classList || !prev.classList.contains("bot"))
    d.classList.add("grp-first");
}
function botMsg(html){
  const d = document.createElement("div"); d.className = "msg bot"; d.innerHTML = html;
  botGroup(d); chatStamp(d);
  chat.appendChild(d); chat.scrollTop = chat.scrollHeight; return d;
}
function botText(text){
  const d = document.createElement("div"); d.className = "msg bot";
  d.textContent = bvLabelText(text);
  botGroup(d); chatStamp(d);
  chat.appendChild(d); chat.scrollTop = chat.scrollHeight; return d;
}
function userMsg(text){
  const d = document.createElement("div"); d.className = "msg user"; d.textContent = text;
  chatStamp(d);
  chat.appendChild(d); chat.scrollTop = chat.scrollHeight;
}
/* Open-draft registry (FIX-002, Dec 10, 2026): one draft card per
   case at a time. Before this, every new fact produced a FRESH card
   and the stale one lingered — worse, Confirm ran whichever draft
   was newest (a single shared `pending`), so confirming the old
   card silently applied the new draft. Now drafts are keyed (case
   stem / license state / event), a new fact for the same key AMENDS
   the open card in place — summaries accumulate, confirm applies
   every step in arrival order — and Cancel discards the whole card
   cleanly. Cloud drafts carry their server draft_id so the cloud
   layer can send open ids with the next message (the server merges
   and supersedes) and can cancel server-side on Cancel. */
const openDrafts = new Map(); // key -> {el, summaries[], fns[], draftIds[], onCancels[]}
function draftKeyForLabel(who){
  const m = caseLabelMatch(who);
  if (!m) return "case:" + String(who || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return "case:" + (m[1][0] + m[2] + m[3]).toLowerCase() + (m[4] ? "-" + m[4] : "");
}
/* Phase 2: a draft summary is text, however it was composed (local
   facts, Vera's server summary). The one intentional markup is the
   leading <b>…:</b> prefix the callers add — keep that, escape the
   rest, so no caller can smuggle markup into the card. */
function draftSummaryHTML(summary){
  const m = String(summary == null ? "" : summary).match(/^\s*<b>([^<]*)<\/b>\s*([\s\S]*)$/);
  return m ? "<b>" + esc(m[1]) + "</b> " + esc(bvLabelText(m[2])) : esc(bvLabelText(summary));
}
/* Draft expiry on the chat card (Dec 16 stress fix): the server
   draft response carries no expires_at, so the cloud layer feeds
   the real value from the drafts-tray row via __bvSetDraftExpiry
   (or opts.expiresAt if the response ever grows one). Only a real
   server expiry is ever shown — never an assumed 30 minutes. The
   cloud layer's 30s tick calls __bvTickDraftExpiry to keep the
   countdown honest; an expired card disables Confirm rather than
   letting the agent tap into a certain failure. */
function draftExpiryText(iso){
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const ms = d - Date.now();
  if (ms <= 0) return "This draft expired \u2014 nothing was saved. Ask Vera again.";
  const mins = Math.max(0, Math.round(ms / 60000));
  return mins <= 1 ? "Draft expires in about a minute"
    : "Draft expires in " + mins + " min";
}
function draftExpiryRender(entry){
  if (!entry || !entry.el) return;
  const slot = entry.el.querySelector(".draft-expiry");
  if (!slot) return;
  const text = entry.expiresAt ? draftExpiryText(entry.expiresAt) : "";
  slot.textContent = text;
  slot.hidden = !text;
  const ok = entry.el.querySelector(".draft .ok");
  if (ok && entry.expiresAt)
    ok.disabled = new Date(entry.expiresAt) - Date.now() <= 0;
}
function draftCard(summary, onOk, opts){
  opts = opts || {};
  // Deploy 4: server also appends flags to the summary ("⚠ Check: …")
  // for older clients; when flags render in their own box, strip the
  // suffix so the agent doesn't read every flag twice.
  if (opts.flags && opts.flags.length)
    summary = String(summary).replace(/\s*\u26a0 Check:[\s\S]*$/, "");
  const key = opts.key || ("draft:" + Math.random().toString(36).slice(2));
  pending = onOk;
  const existing = openDrafts.get(key);
  if (existing && existing.el.isConnected) {
    // Amend the open draft: same card, fuller summary, one more
    // step for Confirm to apply. Identical summaries don't repeat.
    if (opts.label) existing.label = opts.label;
    if (!existing.summaries.includes(summary)) existing.summaries.push(summary);
    existing.fns.push(onOk);
    // draftIds/onCancels stay index-parallel with fns (nulls where a
    // step has none) so __bvDiscardDraft splices the right step —
    // a misaligned splice could leave a superseded step confirmable.
    existing.draftIds.push(opts.draftId || null);
    existing.onCancels.push(opts.onCancel || null);
    existing.flagSets.push(draftFlagsOf({flags: opts.flags || []}));
    const flagsEl = existing.el.querySelector(".draft-flags-slot");
    if (flagsEl) flagsEl.innerHTML = draftFlagsHTML(existing.flagSets.flat());
    existing.el.querySelector(".draft-intro").textContent =
      "Updated draft \u2014 nothing is saved until you confirm:";
    existing.el.querySelector(".dt").innerHTML = existing.summaries.map(draftSummaryHTML).join("<br>");
    if (opts.expiresAt) existing.expiresAt = opts.expiresAt;
    draftExpiryRender(existing);
    chat.appendChild(existing.el); // bring the amended card to the bottom
    chat.scrollTop = chat.scrollHeight;
    return existing;
  }
  const entry = { el: null, label: opts.label || "", summaries: [summary], fns: [onOk],
    draftIds: [opts.draftId || null],
    onCancels: [opts.onCancel || null],
    expiresAt: opts.expiresAt || null,
    flagSets: [draftFlagsOf({flags: opts.flags || []})] };
  const d = document.createElement("div"); d.className = "msg bot";
  botGroup(d);
  d.innerHTML = '<span class="draft-intro">Here\u2019s the draft \u2014 nothing is saved until you confirm:</span><div class="draft"><div class="dt">' + draftSummaryHTML(summary) + '</div>' +
    '<div class="draft-flags-slot">' + draftFlagsHTML(entry.flagSets.flat()) + '</div>' +
    '<div class="draft-expiry" hidden></div>' +
    '<div class="row"><button class="ok">Confirm</button><button class="no">Cancel</button></div></div>';
  entry.el = d;
  draftExpiryRender(entry);
  openDrafts.set(key, entry);
  d.querySelector(".ok").onclick = () => {
    if (openDrafts.get(key) !== entry) return; // already settled
    openDrafts.delete(key);
    if (pending === onOk) pending = null;
    const card = d.querySelector(".draft"); if (card) card.remove();
    // Apply every amended step in arrival order; cloud confirms are
    // async, so chain them rather than firing in parallel.
    entry.fns.reduce((chain, f) => chain.then(() => f()), Promise.resolve())
      .catch(() => { /* each step reports its own failure */ });
  };
  d.querySelector(".no").onclick = () => {
    if (openDrafts.get(key) !== entry) return;
    openDrafts.delete(key);
    if (pending === onOk) pending = null;
    const card = d.querySelector(".draft"); if (card) card.remove();
    entry.onCancels.forEach(fn => { try { if (fn) fn(); } catch (e) { /* best effort */ } });
    botText("Cancelled \u2014 nothing was saved.");
  };
  chat.appendChild(d); chat.scrollTop = chat.scrollHeight;
  return entry;
}
/* Cloud hooks (bookview-cloud.js): the server needs the open draft
   ids to merge a new fact into the open draft (FIX-002), and needs
   to drop a superseded card without applying it. */
window.__bvOpenDraftIds = function(){
  const ids = [];
  openDrafts.forEach(e => e.draftIds.forEach(id => { if (id) ids.push(id); }));
  return ids;
};
/* Dec 16 stress fix: the cloud layer learns a chat draft's real
   expires_at from the tray row and stamps it on the card; its
   30s tick re-renders every open card's countdown in place. */
window.__bvSetDraftExpiry = function(draftId, expiresAt){
  if (!draftId || !expiresAt) return false;
  let done = false;
  openDrafts.forEach(e => {
    if (e.draftIds.indexOf(draftId) < 0) return;
    e.expiresAt = expiresAt;
    draftExpiryRender(e);
    done = true;
  });
  return done;
};
window.__bvTickDraftExpiry = function(){
  openDrafts.forEach(e => { if (e.expiresAt) draftExpiryRender(e); });
};
window.__bvDiscardDraft = function(draftId){
  let done = false;
  openDrafts.forEach((e, key) => {
    const i = e.draftIds.indexOf(draftId);
    if (i < 0) return;
    e.draftIds.splice(i, 1);
    e.fns.splice(i, 1);
    e.summaries.splice(i, 1);
    e.onCancels.splice(i, 1);
    if (e.flagSets) e.flagSets.splice(i, 1);
    if (!e.fns.length) {
      openDrafts.delete(key);
      const card = e.el.querySelector(".draft"); if (card) card.remove();
    } else {
      e.el.querySelector(".dt").innerHTML = e.summaries.map(draftSummaryHTML).join("<br>");
      const flagsEl = e.el.querySelector(".draft-flags-slot");
      if (flagsEl) flagsEl.innerHTML = draftFlagsHTML((e.flagSets || []).flat());
    }
    done = true;
  });
  return done;
};
/* Rename support (vera-quality, Dec 8, 2026): the built-in assistant
   mirrors the cloud rename_case action — draft, confirm, then only
   the label stem changes; the system number is preserved. */
function caseLabelMatch(who){
  const s = String(who || "").trim();
  const f = s.match(/^(\d{1,5})\.?\s+([A-Za-z]+)\s+(?:([A-Za-z])\.?\s+)?([A-Za-z])\.?\s*$/);
  if (f) return [s, f[2], f[3] || "", f[4], f[1]];
  const b = s.match(/^([A-Za-z]+)\s+(?:([A-Za-z])\.?\s+)?([A-Za-z])\.?\s*(\d{1,5})?\s*$/);
  return b ? [s, b[1], b[2] || "", b[3], b[4]] : null;
}
function caseByLabelRef(text){
  const lm = (() => { const s = String(text || "");
    const f = s.match(/\b(\d{1,5})\.?\s+([A-Za-z]+)\s+([A-Za-z])\.?\s+([A-Za-z])\.?\b/);
    if (f) return [f[0], f[2], f[3], f[4], f[1]];
    return s.match(/([A-Za-z]+)\s+([A-Za-z])\.?\s+([A-Za-z])\.?\s*(\d{1,5})?\b/); })();
  if (lm) {
    const hit = S.cases.find(c => {
      const cm = caseLabelMatch(c.who);
      return cm && cm[1][0].toLowerCase() === lm[1][0].toLowerCase() &&
        cm[2].toLowerCase() === lm[2].toLowerCase() &&
        cm[3].toLowerCase() === lm[3].toLowerCase() &&
        (!lm[4] || cm[4] === lm[4]);
    });
    if (hit) return hit;
  }
  const compact = String(text || "").replace(/[^A-Za-z]/g, "");
  if (/^[A-Za-z]{3}$/.test(compact)) {
    return S.cases.find(c => {
      const cm = caseLabelMatch(c.who);
      return cm && (cm[1][0] + cm[2] + cm[3]).toLowerCase() === compact.toLowerCase();
    }) || null;
  }
  return null;
}
function renamedWho(c, first, mi, li){
  const num = (String(c.who).match(/(\d+)\s*$/) || [])[1];
  const stem = first + " " + String(mi).toUpperCase() + ". " + String(li).toUpperCase() + ".";
  return num ? stem + " " + num : stem;
}
/* Stated commission share as a PERCENT, or null when unstated
   (Dec 30 fix A). One parser for update_case and add-a-case: the
   create path used to ignore the share entirely and hardcode
   share: 1, so "$1,200 FYC, my share 50%" saved $1,200 mine
   instead of $600. Equal splits only ("50/50") — an unequal
   "60/40" does not say which side is mine. */
function mySharePctFromTextFB(text){
  const s = String(text || "");
  const m = s.match(/\b(?:my\s+|agent\s+|commission\s+)?share\b[^0-9%]{0,12}(\d+(?:\.\d+)?)\s*(?:%|percent\b)/i) ??
    s.match(/(\d+(?:\.\d+)?)\s*(?:%|percent\b)\s*(?:share|split|mine)\b/i) ??
    s.match(/\b(?:my\s+|agent\s+)?split\b[^0-9%]{0,12}(\d+(?:\.\d+)?)\s*(?:%|percent\b)/i);
  if (m) return parseFloat(m[1]);
  const frac = s.match(/\bshare\b[^0-9]{0,10}(0\.\d+)\b/i);
  if (frac) return Math.round(parseFloat(frac[1]) * 1000000) / 10000;
  const eq = s.match(/\b(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s+split\b/i);
  if (eq && parseFloat(eq[1]) === parseFloat(eq[2])) return parseFloat(eq[1]);
  if (/\b(?:my\s+)?share\b[^.,;]{0,12}\bhalf\b|\bhalf\s+(?:share|split)\b|\bsplit\s+(?:it\s+)?half\b/i.test(s))
    return 50;
  return null;
}
/* update_case parity (FIX-004, Dec 10, 2026): the built-in assistant
   mirrors cloud Vera's update_case — same field set, same strict
   validation, draft → confirm, never a duplicate create. Field keys
   match the va function's payload keys (my_share is a PERCENT). */
function parseUpdateFactsFB(text){
  const fields = {};
  const t = text.toLowerCase();
  let type = null;
  if (/financial plan/.test(t)) type = "Financial Plan";
  else if (/long[- ]term care|\bltc\b/.test(t)) type = "Long-Term Care";
  else if (/group benefits/.test(t)) type = "Group Benefits";
  else if (/\bdisability\b/.test(t)) type = "Disability";
  else if (/\bdental\b|\bvision\b/.test(t)) type = "Dental / Vision";
  else {
    const m = t.match(/\b(life|annuity|medicare|securities|advisory)\b/);
    if (m) type = m[1][0].toUpperCase() + m[1].slice(1);
    else if (/\b(health|medical|aca)\b/.test(t)) type = "Health";
  }
  if (type) fields.type = type;
  const money = re => {
    const m = text.match(re);
    if (!m) return null;
    const v = parseFloat(m[1].replace(/,/g, ""));
    return Number.isFinite(v) ? v : null;
  };
  const fyc = money(/\bfyc\b[^0-9$]{0,12}\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/i) ??
    money(/\$\s*([\d][\d,]*(?:\.\d{1,2})?)\s*(?:in\s+)?fyc\b/i);
  if (fyc !== null) fields.fyc = fyc;
  const size = money(/\bcase size\b[^0-9$]{0,12}\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/i) ??
    money(/\bpremium\b[^0-9$]{0,12}\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/i);
  if (size !== null) fields.case_size = size;
  const sharePct = mySharePctFromTextFB(text);
  if (sharePct !== null) fields.my_share = sharePct;
  const textField = re => {
    const m = text.match(re);
    if (!m) return null;
    const v = m[1].trim().replace(/\s+/g, " ");
    return v ? v.slice(0, 200) : null;
  };
  let company = textField(/\b(?:company|carrier)\s*(?:is|:|=)?\s*([A-Z][A-Za-z0-9&.'-]*(?:\s+(?:[A-Z][A-Za-z0-9&.'-]*|of|the)){0,3})/);
  if (!company) {
    const m = text.match(/\bwith\s+([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,2})/);
    if (m) {
      const stop = ["delivery","pending","prospect","submitted","underwriting",
        "awaiting","deposited","delivered","declined","life","annuity",
        "medicare","dental","medical","advisory","securities","the","a","an","new"];
      if (!stop.includes(m[1].split(/\s+/)[0].toLowerCase())) company = m[1].trim();
    }
  }
  if (company) fields.company = company;
  const product = textField(/\bproduct\s*(?:is|:|=)?\s*([^,.;]+)/i);
  if (product) fields.product = product;
  const exam = text.match(/\bexam\s*(?:date\s*)?(?:is|:|on)?\s*(\d{4}-\d{2}-\d{2})/i);
  if (exam) fields.exam_date = exam[1];
  const detail = textField(/\bdetail\s*(?:is|:|=)?\s*([^,.;]+)/i);
  if (detail) fields.detail = detail;
  const funding = textField(/\bfunding\s*(?:source\s*)?(?:is|:|=)?\s*([^,.;]+)/i);
  if (funding) fields.funding_source = funding;
  const waiting = textField(/\bwaiting on\s+([^,.;]+)/i);
  if (waiting) fields.waiting_on = waiting.replace(/^the\s+/i, "");
  const stateCode = parseCaseStatePhrase(text);
  if (stateCode) fields.state = stateCode;
  if (/\b(?:docs?|case files)\s+(?:are\s+)?(?:filed|uploaded|in the cloud)\b/i.test(text))
    fields.docs_in_cloud = true;
  if (/\bpost[- ]delivery\s+(?:docs|files)\s+(?:are\s+)?(?:stored|filed|uploaded)\b/i.test(text))
    fields.post_delivery_docs = true;
  if (/\b(?:advance(?:d)? commission|commission advance|advance at submission|paid at submission|pays? (?:an )?advance)\b/i.test(text))
    fields.commission_timing = "advance";
  else if (/\b(?:paid on delivery|commission on delivery|pays? on delivery|paid when delivered|commission timing (?:is )?delivery)\b/i.test(text))
    fields.commission_timing = "delivery";
  if (/\badvance (?:was |has been |is )?(?:received|paid)\b|\breceived (?:the )?advance\b/i.test(text)) {
    fields.commission_timing = "advance"; fields.advance_received = true;
  } else if (/\badvance (?:was |has )?(?:not|n't) (?:been )?(?:received|paid)\b|\bnot received (?:the )?advance\b/i.test(text)) {
    fields.commission_timing = "advance"; fields.advance_received = false;
  }
  return fields;
}
function normalizeUpdateFieldsFB(raw){
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const out = {};
  const num = v => {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "") {
      const x = parseFloat(v.replace(/[$,]/g, ""));
      return Number.isFinite(x) ? x : null;
    }
    return null;
  };
  for (const key of Object.keys(raw)) {
    const v = raw[key];
    switch (key) {
      case "type": {
        if (typeof v !== "string") return null;
        const canon = canonCaseType(v);
        if (!canon) return null;
        out.type = canon; break;
      }
      case "company": case "product": case "product_category": {
        if (typeof v !== "string" || v.trim().length > 120) return null;
        out[key] = v.trim(); break;
      }
      case "state": {
        if (typeof v !== "string") return null;
        const code = normCaseState(v);
        if (!code && v.trim() !== "") return null;
        out.state = code; break;
      }
      case "detail": case "funding_source": case "waiting_on": {
        if (typeof v !== "string" || v.trim().length > 200) return null;
        out[key] = v.trim(); break;
      }
      case "fyc": {
        const x = num(v);
        if (x === null || x < 0 || x > 99999999) return null;
        out.fyc = Math.round(x * 100) / 100; break;
      }
      case "case_size": {
        const x = num(v);
        if (x === null || x < 0 || x > 999999999999) return null;
        out.case_size = Math.round(x * 100) / 100; break;
      }
      case "my_share": {
        const x = num(v);
        if (x === null || x < 0 || x > 100) return null;
        out.my_share = x; break;
      }
      case "exam_date": {
        if (v === null) { out.exam_date = null; break; }
        if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
        const d = new Date(v.trim() + "T00:00:00Z");
        if (isNaN(d) || d.toISOString().slice(0, 10) !== v.trim()) return null;
        out.exam_date = v.trim(); break;
      }
      case "docs_in_cloud": case "post_delivery_docs": {
        if (typeof v !== "boolean") return null;
        out[key] = v; break;
      }
      case "commission_timing": {
        if (!["unknown","advance","delivery"].includes(v)) return null;
        out.commission_timing = v; break;
      }
      case "advance_received": {
        if (v !== null && typeof v !== "boolean") return null;
        out.advance_received = v; break;
      }
      default: return null; // unknown key rejects the whole action
    }
  }
  return Object.keys(out).length ? out : null;
}
/* Apply validated fields to a local case object; returns the
   human summary parts (old → new), mirroring the cloud wording. */
function applyUpdateFieldsFB(c, fields){
  const parts = [];
  const has = k => Object.prototype.hasOwnProperty.call(fields, k);
  const textMap = { type: ["type", "type"], company: ["company", "company"],
    product: ["product", "product name"],
    product_category: ["productCategory", "product category"],
    detail: ["detail", "stage detail"],
    funding_source: ["funding", "funding"], waiting_on: ["waitingOn", "waiting on"],
    state: ["state", "state"] };
  for (const key of Object.keys(textMap)) {
    if (!has(key)) continue;
    const [prop, name] = textMap[key];
    const next = String(fields[key] ?? ""), prev = String(c[prop] ?? "");
    if (next === prev) continue;
    c[prop] = next;
    parts.push(next === "" ? name + " cleared"
      : prev === "" ? name + " set to " + next
      : name + " " + prev + " \u2192 " + next);
  }
  for (const [key, prop, name] of [["fyc", "fyc", "FYC"], ["case_size", "size", "case size"]]) {
    if (!has(key)) continue;
    const next = Math.round(Number(fields[key]) * 100) / 100;
    const prev = Number(c[prop] ?? 0);
    if (next === prev) continue;
    c[prop] = next;
    parts.push(name + " $" + prev.toLocaleString("en-US") + " \u2192 $" + next.toLocaleString("en-US"));
  }
  if (has("my_share")) {
    const nextPct = Number(fields.my_share);
    const prevPct = Math.round((typeof shareFractionOf === "function" ? shareFractionOf(c) : Math.max(0, Math.min(1, Number(c.share ?? 1) > 1 ? Number(c.share) / 100 : Number(c.share ?? 1)))) * 1000000) / 10000; /* BV-08 */
    if (nextPct !== prevPct) {
      c.share = nextPct / 100;
      parts.push("my share " + prevPct + "% \u2192 " + nextPct + "%");
    }
  }
  if (has("exam_date")) {
    const next = fields.exam_date, prev = c.exam ?? null;
    if (next !== prev) {
      if (next === null) delete c.exam; else c.exam = next;
      parts.push(next === null ? "exam date cleared"
        : "exam date " + (prev ?? "\u2014") + " \u2192 " + next);
    }
  }
  if (has("docs_in_cloud")) {
    const next = fields.docs_in_cloud === true, prev = c.docs === true;
    if (next !== prev) {
      c.docs = next;
      parts.push(next ? "case files marked filed" : "case files marked not filed");
    }
  }
  if (has("post_delivery_docs")) {
    const next = fields.post_delivery_docs === true, prev = c.postDocs === true;
    if (next !== prev) {
      c.postDocs = next;
      parts.push(next ? "post-delivery files marked stored" : "post-delivery files marked not stored");
    }
  }
  if (has("commission_timing") || has("advance_received")) {
    const prevTiming = commissionTimingOf(c), prevReceived = advanceReceivedOf(c);
    const nextTiming = has("commission_timing") ? fields.commission_timing : prevTiming;
    const nextReceived = nextTiming === "advance"
      ? (has("advance_received") ? fields.advance_received : prevReceived) : null;
    if (nextTiming !== prevTiming || nextReceived !== prevReceived) {
      c.commissionTiming = nextTiming; c.advanceReceived = nextReceived;
      parts.push("commission timing " + commissionTimingLabel(c));
    }
  }
  return parts;
}
/* Suggestion chips removed (AJ Dec 16): conversation is natural —
   the agent writes freely, Vera understands. */

function stuckText(){
  const st = S.cases.filter(c => isStuck(c));
  if (!st.length) return "Nothing is stuck right now. Clean board.";
  return "You have " + st.length + " stuck cases:\n" + st.map(c => {
    const ot = openTasks(c).length;
    return "• " + bvLabel(c.who) + " — " + (c.company ? c.company + " " : "") + (c.product || c.type || "") + ", " + c.age + "d, " + money(myFyc(c)) + " mine" +
      (ot === 0 ? " — no open tasks: ball is in the carrier\u2019s court" : " — " + ot + " open task" + (ot>1?"s":"") + " on your side");
  }).join("\n");
}
function statusText(st){
  if (!st) return "Here\u2019s where everything stands:\n" + STATUSES.map(s => {
    const rows = S.cases.filter(c => statusOf(c) === s);
    const stk = rows.filter(c => isStuck(c)).length;
    return "\u2022 " + s + " \u2014 " + rows.length + " case" + (rows.length === 1 ? "" : "s") + (stk ? " (" + stk + " stuck)" : "");
  }).join("\n");
  const rows = S.cases.filter(c => statusOf(c) === st).slice().sort((a,b) => b.age - a.age);
  if (!rows.length) return "Nothing is " + st.toLowerCase() + " right now.";
  return rows.length + " case" + (rows.length === 1 ? "" : "s") + " " + st.toLowerCase() + ":\n" + rows.map(c =>
    "\u2022 " + bvLabel(c.who) + " \u2014 " + (c.company ? c.company + " " : "") + (c.product || c.type || "") + ", " + (c.detail || statusOf(c)).toLowerCase() + ", " + c.age + "d, " + money(myFyc(c)) + (c.recurring ? "/yr" : "") + (isStuck(c) ? " \u2014 stuck" : "")).join("\n");
}
function findDayEvents(name){
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (name === "today") { /* today */ }
  else if (name === "tomorrow") target.setDate(target.getDate() + 1);
  else {
    const days = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
    let diff = (days.indexOf(name) - target.getDay() + 7) % 7;
    target.setDate(target.getDate() + diff);
  }
  const iso = target.getFullYear()+"-"+String(target.getMonth()+1).padStart(2,"0")+"-"+String(target.getDate()).padStart(2,"0");
  const evs = S.events.filter(e => (typeof e.date==="string"&&/^\d{4}-\d{2}-\d{2}/.test(e.date)) ? e.date.slice(0,10)===iso : (()=>{const d=new Date();d.setDate(d.getDate()+(e.off||0));return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")===iso;})()); /* BV-03 */
  const label = target.toLocaleDateString("en-US",{weekday:"long", month:"short", day:"numeric"});
  if (!evs.length) return label + " is clear — nothing scheduled, nothing due.";
  return label + ":\n" + evs.map(e => "• " + (e.time ? e.time + " — " : "") + e.title).join("\n");
}

/* bvRedactFullNames/bvPIIHit: shared module app/bookview-pii.js. */
function handleAI(raw){
  const cleaned = typeof bvCleanFreeText === "function" ? bvCleanFreeText(raw.trim()) : {text:"",kinds:[]};
  const text = cleaned.text;
  const t = text.toLowerCase();
  /* --- Rule 1 guardrail: no client PII --- */
  if (!text.replace(/\[removed\]/g,"").replace(/[^A-Za-z0-9]/g,"")) {
    botText("I removed the identifier and there was no note left to save. Add the prospect details without the identifier itself.");
    return;
  }
  if (cleaned.kinds.length) botText("🔒 I removed " + cleaned.kinds.join(", ") + " before saving — BookView does not store client identifiers.");
  /* --- v4.0: import / move case / add license / schedule --- */
  if (/\b(import|csv|spreadsheet|upload)\b/.test(t)) {
    botMsg('You can load your existing book from a CSV — carrier exports work. BookView maps the status columns, and anything that looks like a client identifier (names, SSNs, policy numbers, free-text notes) is stripped on your device before anything is saved: names become first-name-and-initials labels.<br><button class="okbtn" onclick="openImport()">Open the importer</button>');
    return;
  }
  /* --- rename / correct a case label --- */
  const renameTo = text.match(/\brename\b(.+?)\bto\b\s+([A-Za-z]+)\s+([A-Za-z])\.?\s+([A-Za-z])\.?/i);
  const useFirst = text.match(/\buse\s+([A-Za-z]+)(?:'s)?\s+full first name\b/i);
  const justUse = text.match(/^\s*just use\s+([A-Za-z]+)\s+([A-Za-z])\.?\s+([A-Za-z])\.?\s*(\d{1,5})?\s*$/i);
  if (renameTo || useFirst || justUse) {
    let target = null, first = "", mi = "", li = "";
    if (renameTo) {
      target = caseByLabelRef(renameTo[1]) || caseByLabelRef(text);
      first = renameTo[2]; mi = renameTo[3]; li = renameTo[4];
    } else if (justUse) {
      target = caseByLabelRef(text);
      first = justUse[1]; mi = justUse[2]; li = justUse[3];
    } else if (useFirst) {
      first = useFirst[1];
      const cands = S.cases.filter(c => {
        const cm = caseLabelMatch(c.who);
        return cm && cm[1].length === 1 && cm[1].toLowerCase() === first[0].toLowerCase();
      });
      target = cands.length === 1 ? cands[0] : caseByLabelRef(text);
      if (target) { const cm = caseLabelMatch(target.who); mi = cm[2]; li = cm[3]; }
    }
    if (!target) { botText("I don't see that case on your board — tell me its current label and I'll draft the rename."); return; }
    first = first.charAt(0).toUpperCase() + first.slice(1);
    const next = renamedWho(target, first, mi, li);
    if (next === target.who) { botText("That case is already labeled " + bvLabel(target.who) + "."); return; }
    const c = target, old = target.who;
    draftCard("<b>Rename case:</b> " + old + " \u2192 " + next, () => {
      c.who = next;
      save(); renderCases(); renderKPIs(); renderTasks();
      botText("Renamed \u2014 " + old + " is now " + next + ".");
    }, { key: draftKeyForLabel(old) });
    return;
  }
  /* --- update_case parity (FIX-004): field facts about an existing
     case — or the case in an open draft (FIX-002 amendment) — set
     fields on that case, never a duplicate create. Guards mirror
     the cloud resolver. --- */
  {
    const rawFacts = parseUpdateFactsFB(text);
    const fields = Object.keys(rawFacts).length ? normalizeUpdateFieldsFB(rawFacts) : null;
    const explicitNew = /\b(create|add|set up|setup|start)\b[^.]*\b(new|another|second|separate)\b/i.test(text) ||
      /\b(new|another|second)\s+(case|one)\b/i.test(text) ||
      /\b(add|create)\b[^.]*\bcase\b/i.test(text);
    const isQuestion = /\?\s*$/.test(text) ||
      /^(is|are|does|did|do|what|which|when|who|how|can|could|should|would|why)\b/i.test(text);
    const otherAction = /\b(move|shift|advance)\b/i.test(text) ||
      /\b(add|create|schedule|book)\b[^.]*\b(task|event|license|appointment)\b/i.test(text) ||
      /\bcomplete\b[^.]*\btask\b/i.test(text);
    if (fields && !explicitNew && !isQuestion && !otherAction) {
      let target = caseByLabelRef(text);
      if (target && target.deletedAt) target = null;
      if (!target) {
        const words = new Set(t.replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean));
        const byFirst = S.cases.filter(c => {
          const cm = caseLabelMatch(c.who);
          return !c.deletedAt && cm && cm[1].length > 1 && words.has(cm[1].toLowerCase());
        });
        if (byFirst.length === 1) target = byFirst[0];
      }
      // The case in an open draft (not saved yet): facts amend it.
      let draftLabel = "";
      if (!target) {
        const caseDrafts = [...openDrafts.entries()].filter(([k]) => k.startsWith("case:"));
        const named = caseDrafts.find(([, e]) => e.label &&
          draftKeyForLabel(e.label) === draftKeyForLabel((text.match(/([A-Za-z]+)\s+([A-Za-z])\.?\s+([A-Za-z])\.?\s*(\d{1,5})?/) || [""])[0]));
        if (named) draftLabel = named[1].label;
        else if (caseDrafts.length === 1 && caseDrafts[0][1].label) draftLabel = caseDrafts[0][1].label;
      }
      if (!target && !draftLabel) {
        // Most recent board case named in the transcript.
        const nodes = [...chat.children].reverse();
        for (const node of nodes) {
          const hit = caseByLabelRef(node.textContent || "");
          if (hit && !hit.deletedAt) { target = hit; break; }
        }
      }
      const label = target ? target.who : draftLabel;
      if (label) {
        const preview = target
          ? applyUpdateFieldsFB(JSON.parse(JSON.stringify(target)), fields)
          : Object.keys(fields).map(k => k.replace(/_/g, " ") + ": " + fields[k]);
        if (!preview.length) {
          botText(label + " is already up to date \u2014 nothing to change.");
          return;
        }
        draftCard("<b>Update case:</b> " + label + " \u2014 " + preview.join(", "), () => {
          // Resolve at apply time: an amended create step ahead of
          // this one in the same card will have saved the case.
          const c = S.cases.find(x => draftKeyForLabel(x.who) === draftKeyForLabel(label));
          if (!c) { botText("I couldn\u2019t find " + label + " to update \u2014 nothing was saved."); return; }
          const parts = applyUpdateFieldsFB(c, fields);
          save(); renderCases(); renderKPIs(); renderTasks();
          botText(parts.length
            ? "Updated " + bvLabel(c.who) + " \u2014 " + parts.join(", ") + "."
            : bvLabel(c.who) + " is already up to date \u2014 nothing changed.");
        }, { key: draftKeyForLabel(label), label });
        return;
      }
    }
  }
  const mvLabel = text.match(/\b([A-Z]{3})\s+(\d{3})\b/);
  if (/\b(move|advance|update)\b/.test(t) && mvLabel) {
    const who = mvLabel[1] + " " + mvLabel[2];
    const c = S.cases.find(x => x.who === who);
    const stName = /prospect/.test(t) ? "Prospect" : /deposit/.test(t) ? "Deposited" : /delivered/.test(t) ? "Delivered" : /delivery/.test(t) ? "Delivery Pending" : /declin/.test(t) ? "Declined" : /underwrit/.test(t) ? "Underwriting" : /fund/.test(t) ? "Awaiting Funds" : /with carrier|pending/.test(t) ? "With Carrier" : /submitted/.test(t) ? "Submitted" : /app|application/.test(t) ? "With Carrier" : null;
    if (c && stName) {
      draftCard("<b>Move case:</b> " + who + " \u2192 " + stName, () => {
        c.status = stName; c.detail = ""; if (!INFLIGHT.includes(stName)) c.stuck = false;
        save(); renderCases(); renderKPIs();
        botText("Moved \u2014 " + who + " is now " + stName.toLowerCase() + ".");
      }, { key: draftKeyForLabel(who) });
      return;
    }
    if (!c) { botText("I don't see " + who + " on your board."); return; }
  }
  if (/\blicense\b/.test(t) && /\b(add|track|new)\b/.test(t)) {
    const st = STATES.find(s => t.includes(s.toLowerCase()));
    if (st) {
      const isoM = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
      let exp = null;
      if (isoM) exp = isoM[0];
      else { const mn = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(20\d{2})\b/); if (mn) { const mi = MONTHS.indexOf(mn[1]); exp = isoOf(new Date(+mn[2], mi + 1, 0)); } }
      const perpetual = st === "Florida" && !exp;
      if ((exp || perpetual) && !S.licenses.find(l => l.state === st)) {
        draftCard("<b>New license:</b> " + st + (perpetual
          ? " · perpetual license · tracked through appointments & CE"
          : " · renews " + fmtDate(exp)) + " · CE in progress · no appointments yet", () => {
          if (!S.licenses.find(l => l.state === st))
            S.licenses.push(licNormLicense({state: st, expires: exp, perpetual, ce: "CE in progress", appts: {}}));
          save(); renderLicenses(); renderCalendar();
          botText("Added — " + st + " is on your Licenses tab" + (perpetual ? ", tracked through its appointments and CE." : ", and its renewal is on the calendar."));
        }, { key: "license:" + st.toLowerCase() });
        return;
      }
      if (exp || perpetual) { const cur = licNormLicense(S.licenses.find(l => l.state === st));
        botText("You're already tracking " + st + (cur.perpetual ? " — perpetual license, tracked through appointments & CE." : " — it renews " + fmtDate(cur.expires) + ".")); return; }
      botText("I can add it — tell me the renewal month too, like “add my Texas license, expires Mar 2028”."); return;
    }
  }
  if (/^(schedule|book)\b/.test(t) || /\bschedule (a|an|the)\b/.test(t)) {
    const dayM = t.match(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
    let off = 1, dayWord = "tomorrow";
    if (dayM) { dayWord = dayM[1]; if (dayWord === "today") off = 0; else if (dayWord === "tomorrow") off = 1; else { const days = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"]; off = (days.indexOf(dayWord) - new Date().getDay() + 7) % 7; } }
    const timeM = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    const time = timeM ? (timeM[1] + (timeM[2] ? ":" + timeM[2] : ":00") + " " + timeM[3].toUpperCase()) : "";
    let title = text.replace(/^(schedule|book)\s+/i, "").replace(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i, "").replace(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i, "").replace(/\s+(at|on)\s*$/i, "").replace(/\s+/g, " ").trim();
    title = title ? title[0].toUpperCase() + title.slice(1) : "Appointment";
    draftCard("<b>New event:</b> " + title + " — " + dayWord + (time ? " at " + time : ""), () => {
      S.events.push({off, date: (()=>{const d=new Date();d.setDate(d.getDate()+off);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");})(), time, kind: "", title});
      save(); renderCalendar();
      botText("Booked — it's on your calendar for " + dayWord + ".");
    }, { key: "event:" + title.toLowerCase() + ":" + dayWord });
    return;
  }
  /* --- production --- */
  if (/production|produced/.test(t)) {
    const q = quarterOf({age: 0});
    const done = S.cases.filter(c => DONE.includes(statusOf(c)) && quarterOf(c) === q);
    const mine = done.reduce((a,c) => a + myFyc(c), 0);
    botText(done.length ? "Production " + q + ": " + money(mine) + " \u2014 your share of FYC across " + done.length + " deposited/delivered case" + (done.length > 1 ? "s" : "") + "."
      : "No deposited or delivered business yet this quarter (" + q + ").");
    return;
  }
  /* --- stuck --- */
  if (/\bstuck\b|\boverdue\b/.test(t)) { botText(stuckText()); return; }
  /* --- status: where cases stand --- */
  const stHit = STATUSES.find(s => t.includes(s.toLowerCase()));
  if (stHit || /\bstatus\b|\bpipeline\b/.test(t)) { botText(statusText(stHit)); return; }
  /* --- add a case --- */
  if (/add.*case|new case/.test(t)) {
    const type = /annuit|myga|fia/.test(t) ? "Annuity" : /medicare/.test(t) ? "Medicare" : /long[- ]term care|\bltc\b/.test(t) ? "Long-Term Care" : /group benefits/.test(t) ? "Group Benefits" : /dental|vision/.test(t) ? "Dental / Vision" : /financial plan/.test(t) ? "Financial Plan" : /disab/.test(t) ? "Disability" : /securit/.test(t) ? "Securities" : /health|aca|medical/.test(t) ? "Health" : /advisor|rollover|managed|401/.test(t) ? "Advisory" : "Life";
    const companies = [["New York Life", /nyl|new york life/], ["Northwestern Mutual", /northwestern/], ["MassMutual", /massmutual|mass mutual/], ["Allianz", /allianz/], ["Athene", /athene/], ["North American", /north american/], ["Foresters", /foresters/], ["Transamerica", /transamerica/], ["Protective", /protective/], ["Lincoln", /lincoln/], ["National Life", /national life/], ["Mutual of Omaha", /mutual of omaha/], ["Fidelity", /fidelity/], ["BlackRock", /blackrock/], ["Vanguard", /vanguard/], ["Schwab", /schwab/], ["UnitedHealthcare", /uhc|unitedhealthcare|united healthcare/], ["Humana", /humana/], ["Anthem", /anthem/], ["Aetna", /aetna/], ["Cigna", /cigna/], ["Delta Dental", /delta/]];
    const hit = companies.find(([n, r]) => r.test(t));
    const company = hit ? hit[0] : "";
    const name = /svul/.test(t) ? "SVUL" : /iul/.test(t) ? "IUL" : /myga/.test(t) ? "MYGA" : /\bfia\b/.test(t) ? "FIA" : /gul/.test(t) ? "GUL" : /whole life/.test(t) ? "Whole Life" : /term/.test(t) ? "Term" : "";
    const lm = text.match(/([A-Za-z]+)\s+([A-Za-z])\.\s+([A-Za-z])\.\s+(\d{1,5})/);
    const nextNum = S.cases.reduce((m, c) => { const mm = String(c.who).match(/(\d+)\s*$/); return mm ? Math.max(m, parseInt(mm[1], 10)) : m; }, 0) + 1;
    const who = lm ? lm[1].charAt(0).toUpperCase() + lm[1].slice(1).toLowerCase() + " " + lm[2].toUpperCase() + ". " + lm[3].toUpperCase() + ". " + lm[4] : "John M. S. " + nextNum;
    /* Stated share (Dec 30 fix A): gross FYC x share = mine. An
       impossible share stops the draft — never save at 100%. */
    const sharePct = mySharePctFromTextFB(text);
    if (sharePct !== null && (sharePct < 0 || sharePct > 100)) {
      botText("That share is " + sharePct + "% — a share has to be between 0% and 100%. Tell me the share again and I\u2019ll draft the case; nothing was saved.");
      return;
    }
    const share = sharePct === null ? 1 : sharePct / 100;
    /* Labeled FYC wins; the bare-number fallback must not eat a
       leading "100% share" as a $100 commission. */
    const labeledFyc = parseUpdateFactsFB(text).fyc;
    const commText = (lm ? text.replace(lm[0], " ") : text)
      .replace(/\d+(?:\.\d+)?\s*(?:%|percent\b)/gi, " ")
      .replace(/\b\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?\s+split\b/gi, " ");
    const comm = labeledFyc != null ? String(labeledFyc)
      : (commText.match(/\$?\s?([\d,]{3,})/) || [null,"1,500"])[1].replace(/,/g,"");
    const stateCode = parseCaseStatePhrase(text);
    const commissionTiming = /advance|paid at submission/.test(t) ? "advance" : /paid on delivery|commission on delivery/.test(t) ? "delivery" : "unknown";
    const advanceReceived = commissionTiming === "advance" && /advance (?:was |has been |is )?(?:received|paid)|received (?:the )?advance/.test(t) ? true : null;
    const bits = [type, company, name, stateCode ? caseStateName(stateCode) : "", commissionTiming === "advance" ? "advance at submission" : commissionTiming === "delivery" ? "paid on delivery" : ""].filter(Boolean).join(" \u00B7 ");
    draftCard("<b>New case:</b> " + who + " \u00B7 " + bits + " \u00B7 status: With Carrier \u00B7 FYC (gross) " + money(parseInt(comm,10)) +
      (sharePct !== null ? " \u00B7 my share " + sharePct + "% \u2192 " + money(myFyc({fyc: parseInt(comm,10), share})) + " mine" : ""),
      () => {
        // Amend-safe (FIX-002): if this card was amended by later
        // facts, or the case landed meanwhile, fold into the
        // existing case instead of creating a duplicate.
        const existing = S.cases.find(x => draftKeyForLabel(x.who) === draftKeyForLabel(who));
        if (existing) {
          if (type) existing.type = type;
          if (company) existing.company = company;
          if (name) existing.product = name;
          if (stateCode) existing.state = stateCode;
          if (parseInt(comm,10)) existing.fyc = parseInt(comm,10);
          if (sharePct !== null) existing.share = share;
          if (commissionTiming !== "unknown") { existing.commissionTiming = commissionTiming; existing.advanceReceived = advanceReceived; }
          save(); renderKPIs(); renderCases(); renderTasks();
          botText("Saved. " + existing.who + " is updated on the board.");
          return;
        }
        S.cases.push({id: Date.now(), who, type, company, product: name, state: stateCode, status: "With Carrier", detail: "Application taken", age: 0, appDate: appDateOf({age:0}), fyc: parseInt(comm,10), credits: 0, size: 0, share, commissionTiming, advanceReceived, splits: [], docs: false, funding: "", waitingOn: "", stuck: false, tasks: []});
        save(); renderKPIs(); renderCases(); renderTasks();
        botText("Saved. " + who + " is on the board \u2014 I\u2019ll start aging it from today. Add its first task any time: \u201Cadd a task to " + who + "\u201D.");
      }, { key: draftKeyForLabel(who), label: who });
    return;
  }
  /* --- complete a task --- */
  if (/\b(done|complete|finished|scheduled|sent|delivered)\b/.test(t)) {
    let best = null, bestCase = null;
    S.cases.forEach(c => openTasks(c).forEach(task => {
      const words = task.t.toLowerCase().split(/\W+/).filter(w => w.length > 3);
      const hits = words.filter(w => t.includes(w)).length;
      if (hits >= 2 && (!best || hits > best.hits)) { best = {task, hits}; bestCase = c; }
    }));
    if (best) {
      const task = best.task, c = bestCase;
      draftCard("<b>Close task:</b> \u201C" + task.t + "\u201D on case " + c.who + " (" + c.company + ")",
        () => { task.done = true; save(); renderCases(); renderKPIs(); renderTasks(); botText("Done — \u201C" + task.t + "\u201D is closed on " + c.who + ". " + openTasks(c).length + " open task(s) left on that case."); },
        { key: draftKeyForLabel(c.who) });
      return;
    }
    botText("I couldn\u2019t match that to an open task. Try naming the task, like \u201Cthe paramed exam is scheduled\u201D or \u201Cscope copy sent\u201D.");
    return;
  }
  /* --- add a task --- */
  if (/add a task|remind me/.test(t)) {
    botText("Open the case from the dashboard and use the task box at the bottom of its stack — or tell me the case label and the task, and I\u2019ll draft it. (Naming the case label lets me draft it from here.)");
    return;
  }
  /* --- calendar queries --- */
  const dayMatch = t.match(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
  if (/what/.test(t) && dayMatch) { botText(findDayEvents(dayMatch[1])); return; }
  /* --- license queries --- */
  if (/appoint/.test(t)) {
    const Lraw = S.licenses.find(l => t.includes(l.state.toLowerCase()));
    const carriers = [...new Set(S.licenses.flatMap(l => Object.keys(licNormLicense(l).appts))
      .concat(["North American","Foresters","Mutual of Omaha","Allianz","Transamerica","Protective","National Life","Athene","UnitedHealthcare","Humana"]))];
    const car = carriers.find(c => t.includes(c.toLowerCase()));
    if (Lraw && car) {
      const L = licNormLicense(Lraw);
      const cs = licCanSell(L, car, "", licToday());
      botText(cs.ok
        ? "Yes — you can sell with " + car + " in " + L.state + ": licensed, appointed, training current" +
          (L.perpetual ? " (perpetual license)." : ", license current until " + fmtDate(L.expires) + ".")
        : "Not yet with " + car + " in " + L.state + " — " + cs.reasons.join("; ") +
          ". Don't submit there until that's cleared.");
      return;
    }
  }
  if (/license|licence|renew/.test(t)) {
    const Lraw = S.licenses.find(l => t.includes(l.state.toLowerCase()));
    if (Lraw) { const L = licNormLicense(Lraw);
      botText(L.perpetual
        ? "Your " + L.state + " license is perpetual while appointed — the tracker watches its appointments and CE. " + L.ce + "."
        : "Your " + L.state + " license renews " + fmtDate(L.expires) + " — " + licDays(L.expires, licToday()) + " days left. " + L.ce + ".");
      return; }
    const next = licDueItems(S.licenses, licToday())[0];
    if (next) { botText("Next due: " + next.title + (next.date ? " — " + fmtDate(next.date) + " (" + licCountdown(next.days) + ")" : "") + "."); return; }
  }
  /* --- commissions --- */
  if (/commission|owed|pending money/.test(t)) {
    const pend = S.cases.filter(c => INFLIGHT.includes(statusOf(c)));
    const pending = pend.reduce((a,c) => a + myFyc(c), 0);
    const stuckM = pend.filter(c => isStuck(c)).reduce((a,c) => a + myFyc(c), 0);
    const phaseText = commissionPhaseSummary().map(ph => ph.name + " " + money(ph.total) + " (" + money(ph.advance) + " advance, " + money(ph.advanceReceived) + " received; " + money(ph.delivery) + " on delivery; " + money(ph.unknown) + " timing not set)").join("; ");
    botText("Your commissions pending: " + money(pending) + " (your share) across " + pend.length + " in-flight cases — " + money(stuckM) + " of it is stuck. " + phaseText + ".");
    return;
  }
  if (/help|what can you/.test(t)) {
    botText("I can:\n• Report what\u2019s stuck\n• Add a case (try \u201Cadd a case, Harborlight Mutual life, 24. Thomas J B, 1800\u201D)\n• Update a case (try \u201Cits a Life case, FYC is 5000, company is Summit Peak Life\u201D)\n• Close a task (\u201Cthe paramed exam is scheduled\u201D)\n• Answer license & appointment questions\n• Tell you what\u2019s on any day this week\nI draft first — nothing saves without your confirm.");
    return;
  }
  botText("I didn\u2019t catch that one. Try one of the suggestions below, or type \u201Chelp\u201D to see what I can do.");
}
/* ============ VERA VOICE (Dec 21, 2026) ============
   Tap-to-talk dictation, edit-before-send, never auto-send.
   Primary: Deepgram Nova-3 streaming. The browser never sees
   the Deepgram key: the `vera-voice` Edge Function (signed-in
   users only) mints a 60-second temporary token, and audio
   streams browser -> Deepgram with mip_opt_out=true (zero
   retention of audio/transcript at Deepgram). BookView stores
   no audio; the transcript lives in the composer until the
   agent edits and sends it like typed text.
   Fallback: browser Web Speech, fixed (continuous + restart,
   errors surfaced instead of silent). Used when the voice
   function/key is not configured or streaming fails to start.
   Why not Web Speech alone: silent failure in iOS standalone
   PWA, engine/quality varies by browser, no vocabulary
   control for insurance terms, no SLA. */
const BV_VOICE = {
  state: "idle", /* idle | starting | listening | stopping */
  mode: null,    /* "stream" | "browser" */
  ws: null, stream: null, ctx: null, node: null, src: null,
  recog: null, wantRecog: false,
  base: "", typedBase: "", finalText: "", interim: "", dictated: false,
  gen: 0, /* invalidates late async voice callbacks on send */
  startedAt: 0, timer: null, levelTimer: null,
  MAX_MS: 120000, target: "vera", /* vera | support */
};
function bvVoiceEls(){
  if (BV_VOICE.target === "support") return {
    inp: document.getElementById("bvSupportText"),
    btn: document.getElementById("supMicBtn"),
    bar: document.getElementById("supVoiceBar"),
    label: document.getElementById("supVoiceLabel"),
    time: document.getElementById("supVoiceTime"),
    del: document.getElementById("supVoiceDeleteBtn"),
    stop: document.getElementById("supVoiceStopBtn"),
    send: document.getElementById("supSendBtn") };
  return { inp: document.getElementById("aiText"),
           btn: document.getElementById("micBtn"),
           bar: document.getElementById("voiceBar"),
           label: document.getElementById("voiceLabel"),
           time: document.getElementById("voiceTime"),
           del: document.getElementById("voiceDeleteBtn"),
           stop: document.getElementById("voiceStopBtn"),
           send: document.getElementById("aiSendBtn") };
}
function bvVoiceGrow(){
  const { inp } = bvVoiceEls(); if (!inp) return;
  inp.style.height = "auto";
  inp.style.height = Math.min(inp.scrollHeight, 120) + "px";
}
function bvVoiceRender(){
  const { inp } = bvVoiceEls(); if (!inp) return;
  const parts = [BV_VOICE.base, BV_VOICE.finalText, BV_VOICE.interim]
    .map(s => (s || "").trim()).filter(Boolean);
  if (BV_VOICE.finalText || BV_VOICE.interim) BV_VOICE.dictated = true;
  inp.value = parts.join(" ");
  bvVoiceGrow();
  inp.scrollTop = inp.scrollHeight;
}
function bvVoiceStatus(text){
  const { bar, label } = bvVoiceEls();
  if (!bar) return;
  bar.classList.toggle("live", BV_VOICE.state !== "idle");
  if (text){ label.textContent = text; bar.hidden = false; }
  else bar.hidden = true;
}
function bvVoiceSetBtn(){
  const { btn, inp } = bvVoiceEls(); if (!btn) return;
  const on = BV_VOICE.state === "listening" || BV_VOICE.state === "starting" ||
             BV_VOICE.state === "stopping";
  btn.classList.toggle("rec", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.setAttribute("aria-label", on ? "Stop voice input" : "Voice input");
  const row = inp && inp.closest(".ai-input,.sup-composer");
  if (row){
    row.classList.toggle("dictating", on);
    const dictated = !on && !!(BV_VOICE.finalText || BV_VOICE.dictated);
    row.classList.toggle("has-dictation", dictated);
  }
}
function bvVoiceTick(){
  const { time } = bvVoiceEls(); if (!time) return;
  const s = Math.floor((Date.now() - BV_VOICE.startedAt) / 1000);
  time.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  if (Date.now() - BV_VOICE.startedAt >= BV_VOICE.MAX_MS) bvVoiceStop();
}
function bvVoiceCleanup(){
  clearInterval(BV_VOICE.timer); BV_VOICE.timer = null;
  if (BV_VOICE.node){ BV_VOICE.node.onaudioprocess = null;
    try { BV_VOICE.node.disconnect(); } catch (e) {} BV_VOICE.node = null; }
  if (BV_VOICE.src){ try { BV_VOICE.src.disconnect(); } catch (e) {} BV_VOICE.src = null; }
  if (BV_VOICE.ctx){ try { BV_VOICE.ctx.close(); } catch (e) {} BV_VOICE.ctx = null; }
  if (BV_VOICE.stream){ BV_VOICE.stream.getTracks().forEach(t => {
    t.enabled = false; t.stop(); }); BV_VOICE.stream = null; }
  if (BV_VOICE.ws){ const ws = BV_VOICE.ws; BV_VOICE.ws = null;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try { ws.close(); } catch (e) {} }
  BV_VOICE.wantRecog = false;
  if (BV_VOICE.recog){ const recog = BV_VOICE.recog; BV_VOICE.recog = null;
    recog.onresult = recog.onerror = recog.onend = null;
    try { if (recog.abort) recog.abort(); else recog.stop(); } catch (e) {} }
}
/* Muse behavior (AJ, Dec 21): Send ends dictation immediately.
   Snapshot is taken by sendAI first; this synchronously kills
   mic/socket/recognition, clears listening UI + transcript
   buffers, and invalidates every late callback so nothing can
   refill the composer or send a second time. */
function bvVoiceStopForSend(target){
  if (target && BV_VOICE.target !== target) return false;
  /* Always run, even when idle: dictation stopped via the mic
     leaves base/finalText buffers behind, and a late Deepgram
     final must never refill the composer after Send. The cloud
     sendAI override calls this too (window export below) \u2014
     the Dec 21 refill bug was cloud send bypassing it. */
  BV_VOICE.gen++;
  bvVoiceCleanup();
  BV_VOICE.state = "idle"; BV_VOICE.mode = null;
  BV_VOICE.base = ""; BV_VOICE.typedBase = ""; BV_VOICE.finalText = ""; BV_VOICE.interim = ""; BV_VOICE.dictated = false;
  bvVoiceStatus(null); bvVoiceSetBtn();
  const { inp } = bvVoiceEls();
  if (inp){ inp.value = ""; bvVoiceGrow(); }
  return true;
}
window.bvVoiceStopForSend = bvVoiceStopForSend;
function bvVoiceFinish(note){
  if (BV_VOICE.state === "idle") return;
  bvVoiceCleanup();
  BV_VOICE.state = "idle"; BV_VOICE.mode = null; BV_VOICE.interim = "";
  bvVoiceRender();
  const { inp } = bvVoiceEls();
  const has = inp && inp.value.trim();
  BV_VOICE.dictated = !!(has && BV_VOICE.dictated &&
    inp.value.trim() !== (BV_VOICE.typedBase || ""));
  bvVoiceSetBtn();
  bvVoiceStatus(note || (has ? "Edit anything, delete it, or tap send." : null));
  const gen = BV_VOICE.gen;
  if (has) setTimeout(() => {
    if (BV_VOICE.state === "idle" && BV_VOICE.gen === gen) bvVoiceStatus(null);
  }, 4000);
  if (inp) inp.focus();
}
function bvVoiceDelete(){
  /* Muse delete: cancel dictation and discard only what was
     dictated; text typed before the mic stays. Late finals are
     invalidated so deleted words cannot refill the composer. */
  const base = BV_VOICE.typedBase || "";
  BV_VOICE.gen++;
  bvVoiceCleanup();
  BV_VOICE.state = "idle"; BV_VOICE.mode = null;
  BV_VOICE.finalText = ""; BV_VOICE.interim = ""; BV_VOICE.dictated = false;
  const { inp } = bvVoiceEls();
  if (inp){ inp.value = base; bvVoiceGrow(); inp.focus(); }
  BV_VOICE.base = ""; BV_VOICE.typedBase = "";
  bvVoiceStatus(null); bvVoiceSetBtn();
}
window.bvVoiceDelete = bvVoiceDelete;
function bvVoiceManualEdit(){
  bvVoiceGrow();
  if (BV_VOICE.state !== "listening" && BV_VOICE.state !== "starting") return;
  const { inp } = bvVoiceEls(); if (!inp) return;
  /* Editing mid-dictation: adopt the edited text as the new base
     (minus the not-yet-final interim tail) so the next transcript
     appends to the correction instead of overwriting it. */
  let v = inp.value;
  const interim = (BV_VOICE.interim || "").trim();
  if (interim && v.trim().endsWith(interim))
    v = v.trim().slice(0, v.trim().length - interim.length).trim();
  BV_VOICE.base = v.trim();
  BV_VOICE.finalText = ""; BV_VOICE.dictated = true;
}
function bvVoiceStop(){
  if (BV_VOICE.state === "idle") return;
  BV_VOICE.state = "stopping";
  if (BV_VOICE.mode === "stream" && BV_VOICE.ws && BV_VOICE.ws.readyState === 1){
    /* Ask Deepgram to flush the final transcript, then finish
       on its Metadata/close or after a short grace period. */
    try { BV_VOICE.ws.send(JSON.stringify({ type: "CloseStream" })); } catch (e) {}
    if (BV_VOICE.stream) BV_VOICE.stream.getTracks().forEach(t => {
      t.enabled = false; t.stop(); });
    const gen = BV_VOICE.gen;
    setTimeout(() => {
      if (BV_VOICE.state === "stopping" && BV_VOICE.gen === gen) bvVoiceFinish();
    }, 1200);
  } else {
    bvVoiceFinish();
  }
}
async function bvVoiceToken(){
  if (!window.BV || !BV.sb || !BV.sb.functions) return null;
  try {
    const { data, error } = await BV.sb.functions.invoke("vera-voice",
      { body: { action: "token" } });
    if (error || !data || !data.token) return null;
    return data.token;
  } catch (e) { return null; }
}
const BV_VOICE_KEYTERMS = ["FYC","paramed","underwriting","term life",
  "whole life","IUL","annuity","MassMutual","Allianz","New York Life",
  "Lincoln","Prudential","Nationwide","Transamerica","Pacific Life",
  "North American","Athene","Fidelity and Guaranty","Delaware Life",
  "appointment","CE credits","delivery pending","with carrier",
  "stuck","renewal","illustration","1035 exchange","MEC","RMD"];
async function bvVoiceStream(token, gen){
  const stream = await navigator.mediaDevices.getUserMedia({ audio: {
    echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  if (gen !== BV_VOICE.gen || BV_VOICE.state === "idle"){
    stream.getTracks().forEach(t => { t.enabled = false; t.stop(); });
    throw new Error("voice cancelled");
  }
  BV_VOICE.stream = stream;
  const qs = new URLSearchParams({
    model: "nova-3", language: "en-US", smart_format: "true",
    punctuate: "true", interim_results: "true", endpointing: "300",
    utterance_end_ms: "1000", vad_events: "true",
    encoding: "linear16", sample_rate: "16000", channels: "1",
    mip_opt_out: "true" });
  BV_VOICE_KEYTERMS.forEach(k => qs.append("keyterm", k));
  const ws = new WebSocket("wss://api.deepgram.com/v1/listen?" + qs,
    ["bearer", token]);
  ws.binaryType = "arraybuffer";
  BV_VOICE.ws = ws;
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error("voice connect timeout")), 8000);
    ws.onopen = () => { clearTimeout(to); resolve(); };
    ws.onerror = () => { clearTimeout(to); reject(new Error("voice connect failed")); };
  });
  if (gen !== BV_VOICE.gen || BV_VOICE.state === "idle")
    throw new Error("voice cancelled");
  ws.onmessage = ev => {
    if (gen !== BV_VOICE.gen) return;
    let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.type === "Results" && m.channel && m.channel.alternatives){
      const t = (m.channel.alternatives[0].transcript || "").trim();
      if (m.is_final){
        if (t) BV_VOICE.finalText = (BV_VOICE.finalText + " " + t).trim();
        BV_VOICE.interim = "";
      } else BV_VOICE.interim = t;
      bvVoiceRender();
    } else if (m.type === "Metadata" && BV_VOICE.state === "stopping"){
      bvVoiceFinish();
    }
  };
  ws.onclose = () => {
    if (gen !== BV_VOICE.gen) return;
    if (BV_VOICE.state === "listening")
      bvVoiceFinish("Voice connection dropped — what I heard is in the box.");
    else if (BV_VOICE.state === "stopping") bvVoiceFinish();
  };
  /* PCM16 16kHz capture. ScriptProcessor is deprecated but is
     the one capture path that works in every target browser
     including iOS Safari/PWA; AudioWorklet blob modules are
     unreliable in Safari. Buffer 4096 = ~85ms at 48kHz. */
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC(); BV_VOICE.ctx = ctx;
  if (ctx.state === "suspended") await ctx.resume();
  const src = ctx.createMediaStreamSource(stream); BV_VOICE.src = src;
  const node = ctx.createScriptProcessor(4096, 1, 1); BV_VOICE.node = node;
  node.onaudioprocess = e => {
    if (gen !== BV_VOICE.gen || BV_VOICE.state !== "listening" ||
        ws.readyState !== 1) return;
    const input = e.inputBuffer.getChannelData(0);
    const ratio = ctx.sampleRate / 16000;
    const outLen = Math.floor(input.length / ratio);
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++){
      const v = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)]));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7FFF;
    }
    ws.send(pcm.buffer);
  };
  src.connect(node); node.connect(ctx.destination);
}
function bvVoiceBrowser(gen){
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return false;
  const recog = new SR();
  recog.lang = "en-US"; recog.interimResults = true; recog.continuous = true;
  BV_VOICE.recog = recog; BV_VOICE.wantRecog = true;
  recog.onresult = e => {
    if (gen !== BV_VOICE.gen) return;
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++){
      const t = e.results[i][0].transcript.trim();
      if (e.results[i].isFinal){
        if (t) BV_VOICE.finalText = (BV_VOICE.finalText + " " + t).trim();
      } else interim += t + " ";
    }
    BV_VOICE.interim = interim.trim();
    bvVoiceRender();
  };
  recog.onerror = e => {
    if (gen !== BV_VOICE.gen) return;
    if (e.error === "not-allowed" || e.error === "service-not-allowed"){
      BV_VOICE.wantRecog = false;
      bvVoiceFinish("Microphone is blocked for this site. Allow it in browser settings, or type instead.");
    } else if (e.error === "network"){
      BV_VOICE.wantRecog = false;
      bvVoiceFinish("Voice needs a connection and could not reach the speech service. Typing works.");
    }
    /* no-speech / aborted: onend restart handles it */
  };
  recog.onend = () => {
    if (gen !== BV_VOICE.gen) return;
    /* Browsers end sessions on silence; restart while the
       agent still wants dictation (the old code stopped). */
    if (BV_VOICE.wantRecog && BV_VOICE.state === "listening"){
      try { recog.start(); return; } catch (e) {}
    }
    if (BV_VOICE.state === "listening") bvVoiceFinish();
  };
  recog.start();
  return true;
}
async function toggleMic(target){
  if (BV_VOICE.state === "idle") BV_VOICE.target = target === "support" ? "support" : "vera";
  else if (target && target !== BV_VOICE.target) return;
  if (BV_VOICE.state === "listening" || BV_VOICE.state === "starting"){
    bvVoiceStop(); return;
  }
  if (BV_VOICE.state !== "idle") return;
  const { inp } = bvVoiceEls();
  BV_VOICE.base = inp && inp.value.trim() ? inp.value.trim() : "";
  BV_VOICE.typedBase = BV_VOICE.base;
  BV_VOICE.finalText = ""; BV_VOICE.interim = ""; BV_VOICE.dictated = false;
  BV_VOICE.state = "starting"; bvVoiceSetBtn();
  const gen = ++BV_VOICE.gen;
  bvVoiceStatus("Starting voice…");
  let streamed = false;
  try {
    const token = await bvVoiceToken();
    if (gen !== BV_VOICE.gen || BV_VOICE.state === "idle") return;
    if (token && navigator.mediaDevices && navigator.mediaDevices.getUserMedia){
      await bvVoiceStream(token, gen);
      BV_VOICE.mode = "stream"; streamed = true;
    }
  } catch (e) {
    if (gen !== BV_VOICE.gen || BV_VOICE.state === "idle"){
      bvVoiceCleanup(); return;
    }
    bvVoiceCleanup();
    if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")){
      BV_VOICE.state = "idle"; bvVoiceSetBtn();
      bvVoiceStatus("Microphone is blocked for this site. Allow it in browser settings, or type instead.");
      return;
    }
    /* fall through to browser speech */
  }
  if (!streamed){
    try {
      if (!bvVoiceBrowser(gen)){
        BV_VOICE.state = "idle"; bvVoiceSetBtn();
        bvVoiceStatus("Voice input is not available in this browser. Typing works everywhere.");
        return;
      }
      BV_VOICE.mode = "browser";
    } catch (e) {
      BV_VOICE.state = "idle"; bvVoiceSetBtn();
      bvVoiceStatus("Voice could not start here. Typing works everywhere.");
      return;
    }
  }
  if (gen !== BV_VOICE.gen || BV_VOICE.state === "idle"){
    bvVoiceCleanup(); return;
  }
  BV_VOICE.state = "listening";
  BV_VOICE.startedAt = Date.now();
  bvVoiceSetBtn(); bvVoiceTick();
  BV_VOICE.timer = setInterval(bvVoiceTick, 250);
  bvVoiceStatus(streamed ? "Listening — stop to edit, delete to discard, or send." : "Listening — stop to edit, delete to discard, or send.");
}
function creditsLeft(){ return S.vaCredits == null ? 1000 : S.vaCredits; }
function renderCredits(){
  const el = document.getElementById("vaCredits"); if (!el) return;
  const n = creditsLeft();
  el.className = "va-credits" + (n <= 0 ? " out" : n < 100 ? " low" : "");
  el.innerHTML = "<span>" + esc(n) + " Vera tasks left</span>" + (n < 100 ? '<button onclick="demoTopUp()">Top up 500 \u00B7 $10</button>' : "");
}
function demoTopUp(){
  S.vaCredits = creditsLeft() + 500; save(); renderCredits();
  botText("500 tasks added. Your balance is " + creditsLeft() + ".");
}
function sendAI(){
  if (window.__bvVeraInFlight) return;
  const inp = document.getElementById("aiText");
  if (typeof bvTextTooLong === "function" && bvTextTooLong(inp.value.trim())){
    botText("That message is too long for Vera (8,000 characters max) — shorten it or split it into parts. Nothing was sent.");
    return;
  }
  const v = typeof bvCleanFreeText === "function" ? bvCleanFreeText(inp.value.trim()).text : "";
  /* Send while listening = send once + mic off now (Muse
     behavior), including interim text already in composer. */
  bvVoiceStopForSend("vera");
  if (!v.replace(/\[removed\]/g,"").replace(/[^A-Za-z0-9]/g,"")) return;
  window.__bvVeraInFlight = true;
  try {
    if (creditsLeft() <= 0){
      inp.value = "";
      botText("You\u2019re out of Vera tasks. Your board works as normal \u2014 tasks only cover Vera. Top up to keep going, or wait for next month\u2019s refill to your plan allowance.");
      renderCredits();
      return;
    }
    S.vaCredits = creditsLeft() - 1; save();
    inp.value = ""; userMsg(v); handleAI(v);
    renderCredits();
  } finally { window.__bvVeraInFlight = false; }
}
document.getElementById("aiText").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey){ e.preventDefault(); sendAI(); }
});
document.getElementById("aiText").addEventListener("input", bvVoiceManualEdit);
const supInp=document.getElementById("bvSupportText"); if(supInp) supInp.addEventListener("input", bvVoiceManualEdit);

/* ============ VA POP-UP ============ */
/* Vera greeting (AJ, Dec 16): time-aware in the agent's own
   timezone — new Date() is client-local, so morning in one
   place is never "Afternoon" from somewhere else. Late night
   and any clock failure fall back to a neutral line. Variants
   rotate by day, stable within a day so reopening never
   flickers. */
function veraGreeting(now){
  try {
    const d = now instanceof Date ? now : new Date(now == null ? Date.now() : now);
    if (isNaN(d.getTime())) return "What are we doing?";
    const hr = d.getHours();
    const seed = d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate();
    const pick = list => list[seed % list.length];
    if (hr >= 5 && hr < 12) return pick([
      "Morning. What are we doing?",
      "Good morning. What\u2019s first?",
      "Morning. Where do we start?"]);
    if (hr >= 12 && hr < 17) return pick([
      "Afternoon. What are we doing?",
      "Good afternoon. What\u2019s next?",
      "Afternoon. Where do we start?"]);
    if (hr >= 17 && hr < 22) return pick([
      "Evening. What are we doing?",
      "Good evening. What\u2019s left today?",
      "Evening. Where do we start?"]);
    return pick([
      "What are we doing?",
      "What needs doing?",
      "Where do we start?"]);
  } catch (e) { return "What are we doing?"; }
}
window.bvVeraGreeting = veraGreeting;
function openVA(){
  document.getElementById("vaPanel").classList.add("open");
  /* Greeting when chat is empty; while the greeting is still
     the only line, refresh it on each open so a panel first
     opened in the afternoon doesn't keep saying so at night.
     Once a real conversation exists, history stays as-is. */
  const chatEl = document.getElementById("chat");
  if (chatEl && !chatEl.children.length) {
    const g = document.createElement("div");
    g.className = "msg bot va-greeting grp-first";
    g.textContent = veraGreeting();
    chatEl.appendChild(g);
  } else if (chatEl && chatEl.children.length === 1 &&
             chatEl.children[0].classList.contains("va-greeting")) {
    chatEl.children[0].textContent = veraGreeting();
  }
  document.getElementById("tab-va").classList.add("active");
  /* Phase 2 Batch 1 (audit #1): opening Vera lands on chat ready
     to type — the notebook starts collapsed (the digest strip
     likewise, in bookview-cloud.js); the badge already alerted. */
  const nbBody = document.getElementById("vaNotebookBody");
  if (nbBody && !nbBody.hidden) {
    nbBody.hidden = true;
    document.getElementById("vaNotebook").classList.remove("open");
    document.getElementById("vaNotebookToggle").setAttribute("aria-expanded", "false");
  }
  const inp = document.getElementById("aiText"); if (inp && window.innerWidth > 900) setTimeout(() => inp.focus(), 120);
}
/* Phase 2 Batch 1 (audit #1): keyboard-safe panel height. dvh
   tracks browser chrome but not the iOS keyboard; visualViewport
   does. Publish its height as --bv-vvh for the phone panel rule;
   pinch-zoom resizes are ignored so the panel never jumps. */
if (window.visualViewport) {
  const setVVH = () => {
    if (visualViewport.scale && Math.abs(visualViewport.scale - 1) > 0.01) return;
    document.documentElement.style.setProperty("--bv-vvh", visualViewport.height + "px");
  };
  visualViewport.addEventListener("resize", setVVH);
  setVVH();
}
function closeVA(){
  document.getElementById("vaPanel").classList.remove("open");
  document.getElementById("tab-va").classList.remove("active");
}
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  /* A sheet above Vera owns Escape; Vera closes only when no
     sheet is open. Dropdown menus own Escape first of all. */
  if (document.querySelector(".bv-dd-menu,.lic-lines-menu")) return;
  /* Menu handler may already have closed+detached the menu during
     this same keydown bubble; the target still sits inside it. */
  if (e.target && e.target.closest && e.target.closest(".bv-dd-menu,.lic-lines-menu")) return;
  const backs = [["vocabBack","closeVocabManage"],["bvTaskBack","closeTaskEditor"],
    ["sheetBack","closeSheet"],["bvLabelBack","closeOtherTaskLabel"],
    ["bvHistoryBack","bvHistoryClose"],["bvShareBack","bvShareClose"],
    ["bvWelcomeBack","bvWelcomeClose"],["importBack","closeImport"]];
  for (const [id, fn] of backs){
    const el = document.getElementById(id);
    if (el && el.classList.contains("open")){
      e.preventDefault();
      if (typeof window[fn] === "function") window[fn]();
      return;
    }
  }
  closeVA();
});
