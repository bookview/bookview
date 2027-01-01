/* BookView Stage 2 — cloud wiring layer.
 *
 * Loaded AFTER the app script in app.html. In demo mode (no anon
 * key in config.js) it does nothing and the built-in assistant
 * behaves exactly as before. In cloud mode it:
 *   1. Gates the app behind Google sign-in (Supabase Auth).
 *   2. Enforces invite-only in the UI: the database already enforces
 *      it (no profiles row -> RLS denies everything); here an
 *      uninvited account simply gets the "invite only" screen.
 *   3. Replaces localStorage persistence with Supabase: the board is
 *      loaded from Postgres on sign-in and every save() syncs back.
 *   4. Routes Vera messages to the `va` Edge Function (draft ->
 *      confirm -> write, server-side). If the function reports it
 *      is not configured, the built-in assistant answers and says
 *      so; a cloud failure/timeout says so plainly and offers a
 *      retry (FIX-017) instead of pretending not to understand.
 *
 * No-PII note: this layer moves exactly the fields the app
 * already had — labels, statuses, amounts, agent codes, and the
 * case's state code (FIX-011; geography, never an address). There is no
 * client-identifier field anywhere in the payload shapes below,
 * mirroring the database schema.
 */
(function () {
  "use strict";

  var CFG = window.BOOKVIEW_CONFIG || {};
  var gate = document.getElementById("authGate");

  // Pre-auth a11y (stress Dec 28 evening): while the gate shows,
  // everything else in <body> (sample board, tab bar, sheets,
  // sync pill) is inert + aria-hidden, so keyboard/AT users
  // cannot tab from sign-in into the board behind the gate and
  // "Sign out" is unreachable while signed out. Removed the
  // moment the gate hides. Inert (not display:none) so layout
  // measurements during board load stay valid.
  function setAppInert(on) {
    if (!document.body) return;
    Array.prototype.forEach.call(document.body.children, function (el) {
      if (el === gate || el.tagName === "SCRIPT") return;
      if (on) {
        el.setAttribute("inert", "");
        if ("inert" in el) el.inert = true;
        el.setAttribute("aria-hidden", "true");
      } else {
        el.removeAttribute("inert");
        if ("inert" in el) el.inert = false;
        el.removeAttribute("aria-hidden");
      }
    });
    document.body.style.overflow = on ? "hidden" : "";
    if (on && document.activeElement && gate &&
        !gate.contains(document.activeElement) &&
        document.activeElement !== document.body) {
      var first = gate.querySelector(
        "button:not([disabled]), input, a[href]");
      if (first && first.offsetParent !== null) first.focus();
      else if (document.activeElement.blur) document.activeElement.blur();
    }
  }
  function gateShow(which) {
    if (!gate) return;
    gate.style.display = "flex";
    ["gateLoading", "gateSignIn", "gateInvite", "gateError"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.style.display = id === which ? "" : "none";
    });
    setAppInert(true);
  }
  function gateHide() {
    if (isolationLocked) return;
    if (gate) gate.style.display = "none";
    setAppInert(false);
  }

  // ------------------------------------------------------------ demo mode
  if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) {
    gateHide();
    console.info("[BookView] Demo mode — add SUPABASE_ANON_KEY to config.js to enable cloud.");
    return;
  }
  if (!window.supabase) {
    /* Configured build but the (now self-hosted) Supabase library
       failed to load: never silently drop into editable demo data
       that would not sync. Show the error gate with Refresh. */
    gateShow("gateError");
    console.error("[BookView] Supabase library failed to load.");
    return;
  }

  // ------------------------------------------------------------ cloud mode
  var rawSb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  var isolationEpoch = 0, isolationLocked = false, signingOut = false, blockedExit = null;
  var isolationSession = null, unsavedMemory = false, deferredAuth = undefined;
  function assertEpoch(epoch) {
    if (epoch !== isolationEpoch) throw new Error("Session changed");
  }
  // Fence both dispatch and resolution of database/function requests from an old session.
  function guardedRequest(target, epoch) {
    if (!target || typeof target !== "object") return target;
    return new Proxy(target, {
      get: function (obj, key) {
        if (key === "then" && typeof obj.then === "function") return function (ok, fail) {
          return Promise.resolve().then(function () { assertEpoch(epoch); return obj; })
            .then(function (v) { assertEpoch(epoch); return v; }, function (e) { assertEpoch(epoch); throw e; })
            .then(ok, fail);
        };
        if (key === "catch" || key === "finally") return function (fn) {
          return Promise.resolve(guardedRequest(obj, epoch))[key](fn);
        };
        var value = obj[key];
        return typeof value === "function" ? function () {
          assertEpoch(epoch);
          return guardedRequest(value.apply(obj, arguments), epoch);
        } : value;
      }
    });
  }
  var sb = new Proxy(rawSb, {get:function(obj,key){
    if (key === "from" || key === "rpc") return function(){
      if (isolationLocked) throw Error("Account isolation locked");
      return guardedRequest(obj[key].apply(obj,arguments),isolationEpoch);
    };
    if (key === "functions") return {invoke:function(){
      if (isolationLocked) return Promise.reject(Error("Account isolation locked"));
      return guardedRequest(obj.functions.invoke.apply(obj.functions,arguments),isolationEpoch);
    }};
    return typeof obj[key] === "function" ? obj[key].bind(obj) : obj[key];
  }});
  var BV = {
    sb: sb,
    user: null,
    boardId: null,
    // Sharing (migration 0007): the book this session works in.
    // bookOwnerId is the book owner's user id (== user.id when solo);
    // role is MY role in that book: 'owner' | 'editor' | 'viewer'.
    // Every load/save below addresses rows by bookOwnerId, which is
    // what makes one shared board (and one shared Vera pool) work.
    bookOwnerId: null,
    role: "owner",
    bookOwnerLabel: "",
    members: [],
    syncTimer: null,
    syncError: false,
    // Sync hardening (migration 0008): the base snapshot this session
    // last agreed with the server — per-case payloads + updated_at
    // guards, per-task rows, and the reconcile cursor. Built by
    // buildBase() on every loadBoard; null until the first load.
    base: null,
    // Human-readable notes from the most recent sync (conflicts
    // resolved, remote deletes adopted). Surfaced on the pill and
    // kept on BV for inspection.
    lastSyncNotes: [],
    // Access policy (see config.js): invite-only until AJ opens
    // sign-up. Read once here; boot() is the only consumer.
    INVITE_ONLY: CFG.INVITE_ONLY !== false
  };
  window.BV = BV;

  gateShow("gateLoading");

  // Phase 2 (audit Top 10 #2/#5): one shared esc() from index.html
  // (fallback identical), scoped cache keys from index.html, and
  // botPlain for any message carrying book/user/Vera text — botMsg
  // is trusted HTML only (fixed strings, bvAnswerHTML output).
  var esc = (typeof window.esc === "function") ? window.esc : function (v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;",
        '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  function cacheKey(base) {
    return (typeof bvCacheKey === "function") ? bvCacheKey(base) : base + ":local";
  }
  function botPlain(text) {
    if (typeof botText === "function") botText(text);
    else botMsg(esc(text));
  }

  // Small sync status pill, bottom-left.
  var pill = document.createElement("button");
  pill.type = "button";
  pill.disabled = true; /* status only until an error makes it a retry button */
  pill.id = "bvSyncPill";
  pill.textContent = "Connecting…";
  document.body.appendChild(pill);
  if (gate && gate.style.display === "flex") setAppInert(true);
  // Phase 2 Batch 1 (audit Top 10 #1 sibling): success notes
  // auto-dismiss so the pill stops overlaying chat/composer;
  // errors stay sticky until a later state replaces them, and
  // tapping an error pill retries the sync (syncNow is a hoisted
  // declaration below; its guards make the tap harmless when
  // there is nothing to retry). Progress states ("Syncing…",
  // "Connecting…") stay up until they resolve.
  var pillTimer = null;
  function setPill(text, isErr) {
    pill.textContent = text;
    pill.className = isErr ? "err" : "";
    pill.title = isErr ? "Tap to retry" : "";
    pill.disabled = !isErr;
    pill.setAttribute("aria-label", isErr ? text + " — tap to retry" : text);
    pill.style.display = "";
    pill.style.opacity = "";
    clearTimeout(pillTimer);
    pillTimer = null;
    if (!isErr && text.indexOf("✓") !== -1) {
      pillTimer = setTimeout(function () {
        pill.style.opacity = "0";
        pillTimer = setTimeout(function () {
          pill.style.display = "none";
          pill.style.opacity = "";
        }, 220);
      }, text.length > 30 ? 4500 : 2500);
    }
  }
  pill.addEventListener("click", function () {
    if (BV.syncError) syncNow();
  });

  window.bvSignIn = function () {
    sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.href.split("#")[0] }
    }).then(function (res) {
      if (res && res.error) {
        console.error("[BookView] Google sign-in failed", res.error);
        otpErr("otpEmailErr", "Google sign-in didn't start. Try again, or use the email link below with the exact address your invitation was sent to.");
      }
    }).catch(function (e) {
      console.error("[BookView] Google sign-in failed", e);
      otpErr("otpEmailErr", "Google sign-in didn't start. Try again, or use the email link below.");
    });
  };

  // -------------------------------------------------- email sign-in
  // Beside Google (checklist §5, AJ Dec 4 2026): email sign-in to ANY
  // inbox, via Supabase Auth OTP. signInWithOtp can put both a magic
  // link and a 6-digit code in the same email; the LINK is the primary
  // path (it lands back here with a session and boot() takes over),
  // and the gate keeps a demoted code entry as the secondary path.
  // The invite allowlist still decides who gets a board: the signup
  // trigger creates a profile only for allowlisted emails, so an
  // uninvited address can authenticate and still lands on the
  // invite-only screen — exactly the Google behavior.
  // TEMPLATE STATUS (Dec 5 2026): the email currently carries ONLY
  // the link — a code appears only if the Supabase "Magic Link"
  // template includes {{ .Token }}, and template edits are blocked
  // on the free tier until custom SMTP (Resend) is configured (see
  // BUILD-STATUS.md). The gate copy therefore leads with the link;
  // when the template gains the token, the code entry below already
  // works — only the copy emphasis would change back.
  var otpEmail = "";
  function otpErr(id, msg) {
    var e = document.getElementById(id);
    if (!e) return;
    e.textContent = msg || "";
    e.style.display = msg ? "" : "none";
  }
  window.bvEmailOtpSend = function () {
    var inp = document.getElementById("otpEmail");
    var email = (inp.value || "").trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      otpErr("otpEmailErr", "Enter the email address your invitation was sent to.");
      return;
    }
    otpErr("otpEmailErr", "");
    otpEmail = email;
    sb.auth.signInWithOtp({
      email: email,
      options: { emailRedirectTo: window.location.href.split("#")[0] }
    }).then(function (res) {
      if (res.error) throw res.error;
      document.getElementById("otpStepEmail").style.display = "none";
      document.getElementById("otpStepCode").style.display = "";
      document.getElementById("otpCodeMsg").textContent =
        "Check your inbox — tap the link in the email we sent to " + email +
        " to finish signing in. It expires in an hour.";
    }).catch(function (e) {
      console.error("[BookView] OTP send failed", e);
      otpErr("otpEmailErr", "Couldn't send the sign-in email. Wait a minute and try again, and check the address is exactly the one your invitation was sent to.");
    });
  };
  window.bvEmailOtpVerify = function () {
    var inp = document.getElementById("otpCode");
    var token = (inp.value || "").replace(/\s/g, "");
    if (!/^\d{6}$/.test(token)) {
      otpErr("otpCodeErr", "Enter the 6-digit code from the email.");
      return;
    }
    otpErr("otpCodeErr", "");
    sb.auth.verifyOtp({ email: otpEmail, token: token, type: "email" })
      .then(function (res) {
        if (res.error) throw res.error;
        // Success: onAuthStateChange fires with the new session and
        // boot() takes it from here (profile check -> board or the
        // invite-only screen).
      })
      .catch(function (e) {
        console.error("[BookView] OTP verify failed", e);
        otpErr("otpCodeErr", "That code didn't work — codes expire after an hour and only the newest one counts. Check the latest email, or go back and request a fresh sign-in link.");
      });
  };
  window.bvOtpBack = function () {
    document.getElementById("otpStepCode").style.display = "none";
    document.getElementById("otpStepEmail").style.display = "";
    otpErr("otpCodeErr", "");
  };
  function isolationFence() {
    isolationEpoch++; membershipCheckInFlight=false; clearTimeout(BV.syncTimer); BV.syncTimer = null;
    BV.syncInFlight = null; BV.syncQueued = false;
    gateShow("gateLoading");
  }
  function isolationScrub() {
    BV.boardId = null; BV.base = null; BV.pendingGen = 0; BV.pendingNotes = [];
    BV.lastSyncNotes = []; BV.offline = false; BV.syncError = false;
    bvCacheSetScope("local");
    if (typeof bvVocabReloadScoped === "function") bvVocabReloadScoped();
    S = bvNormalizeState({cases:[],otherTasks:[],renewals:[],licenses:[],events:[],vaCredits:0}, {});
    supportReset(); shareReset();
    // Close/clear existing sensitive panels while the entire application is inert.
    ["chat","aiText","bvSupportMsgs","bvSupportText","supInboxList","supThreadMsgs",
      "supThreadTitle","supThreadMeta","supReplyText","vaNotebookInput","bvHistoryBody",
      "sheet","excelSheetPicker","bvPendingInvites"].forEach(function(id){
      var el=document.getElementById(id); if(el){el.textContent="";el.value="";}
    });
    if(typeof closeSheet === "function") closeSheet();
    if(typeof bvImportResetForSession === "function")bvImportResetForSession();
    if(typeof closeTaskEditor==="function")closeTaskEditor();
    if(typeof bvTaskEdit !== "undefined")bvTaskEdit=null;
    if(typeof bvLabelEditIndex !== "undefined")bvLabelEditIndex=null;
    ["importBack","bvTaskBack","bvLabelBack","vocabBack","bvWelcomeBack"].forEach(function(id){
      var el=document.getElementById(id);if(el)el.classList.remove("open");
    });
    if(typeof window.bvVoiceDelete==="function")window.bvVoiceDelete();
    renderAll();
  }
  function isolationNotice(message) {
    isolationLocked = true; gateShow("gateError");
    var host=document.getElementById("gateError");
    if(host){
      var notice=document.getElementById("bvIsolationNotice");
      if(!notice){notice=document.createElement("p");notice.id="bvIsolationNotice";host.appendChild(notice);}
      notice.textContent=message;
      var back=document.getElementById("bvIsolationBack");
      if(!back){back=document.createElement("button");back.id="bvIsolationBack";back.textContent="Sign in as original account";back.onclick=window.bvIsolationReturn;host.appendChild(back);}
      var retry=document.getElementById("bvIsolationRetry");
      if(!retry){retry=document.createElement("button");retry.id="bvIsolationRetry";retry.textContent="Retry cleanup / sign in";retry.onclick=window.bvRetryIsolation;host.appendChild(retry);}
    }
    setPill(message,true);
  }
  function isolationConfirm() {
    return window.confirm("Unresolved local edits or conflict review copies exist. Discard them permanently? Cancel to retain them and stop the account/book transition.");
  }
  function isolatePrevious(userId, bookId) {
    var dirty = unsavedMemory || bvCacheHasPending(userId,bookId);
    if(dirty && !isolationConfirm()) return false;
    bvCacheProbeRemoval();
    bvCacheClearUser(userId,bookId);
    unsavedMemory=false;
    return true;
  }
  function finishTransition(session, previous, bookId) {
    isolationSession=session;
    isolationFence();
    // Capture an unsaved in-memory edit privately before scrubbing the visible board.
    if(previous && unsavedMemory && !blockedExit) blockedExit={user:previous,book:bookId,
      scope:cacheKey("bookviewV8"),state:JSON.stringify(S)};
    isolationScrub(); BV.user=null; isolationLocked=true;
    try {
      if(previous && !isolatePrevious(previous,bookId)){
        blockedExit=blockedExit||{user:previous,book:bookId};
        isolationNotice("Account/book change paused: unresolved work retained. Retry to explicitly discard, or sign in as the original account.");
        return;
      }
      blockedExit=null;
      if(session){
        var foreign = bvCacheUsers().filter(function(id){return id!==session.user.id;});
        for(var i=0;i<foreign.length;i++){
          if(!isolatePrevious(foreign[i],null)){blockedExit={user:foreign[i],book:null};isolationNotice("Previous account work retained. Account switch blocked.");return;}
        }
      }
      isolationLocked=false; boot.__claimTried=false;
      if(session) setTimeout(function(){if(!isolationLocked && isolationSession===session)boot(session);},0);
      else {gateShow("gateSignIn");setPill("Signed out",false);}
    } catch(e) {
      blockedExit=blockedExit||{user:previous,book:bookId};
      isolationNotice("Local storage cleanup failed. Account/book access blocked; retry cleanup before continuing.");
    }
  }
  window.bvIsolationReturn=function(){
    signingOut=true;
    return Promise.resolve().then(function(){return rawSb.auth.signOut();}).then(function(r){
      if(!r||r.error)throw Error("Sign-out failed");
      isolationSession=null;gateShow("gateSignIn");
    }).catch(function(){isolationNotice("Sign-out failed; local work remains locked.");})
      .finally(function(){signingOut=false;deferredAuth=undefined;});
  };
  if(typeof window.addEventListener==="function")window.addEventListener("beforeunload",function(e){
    if(unsavedMemory){e.preventDefault();e.returnValue="";}
  });
  function resumeOriginal(session) {
    if(!blockedExit || !session || session.user.id!==blockedExit.user || blockedExit.book)return false;
    try {
      if(blockedExit.state){
        localStorage.setItem(blockedExit.scope.replace(/^bookviewV8:/,"bvPendingSync:"),"1");
        localStorage.setItem(blockedExit.scope,blockedExit.state);
        unsavedMemory=false;
      }
      blockedExit=null;isolationLocked=false;
      setTimeout(function(){if(!isolationLocked && isolationSession===session)boot(session);},0);
      return true;
    }catch(e){return false;}
  }
  function isolationUnverified(){
    if(BV.user)blockedExit={user:BV.user.id,book:null,unverified:true,
      scope:cacheKey("bookviewV8"),state:unsavedMemory?JSON.stringify(S):null};
    isolationFence();isolationScrub();BV.user=null;
    isolationNotice("Book access could not be verified. Local work retained; retry verification.");
  }
  window.bvRetryIsolation=function(){
    var old=blockedExit;
    if(old && old.unverified && resumeOriginal(isolationSession))return;
    finishTransition(isolationSession,old&&old.user,old&&old.book);
  };
  window.bvSignOut = function () {
    if(signingOut || isolationLocked || !BV.user) return Promise.resolve();
    var user=BV.user.id, session=isolationSession;
    try {
      if((unsavedMemory||bvCacheHasPending(user))&&!isolationConfirm())return Promise.resolve();
      bvCacheProbeRemoval();
    } catch(e){setPill("Sign-out stopped — local storage unavailable; edits retained",true);return Promise.resolve();}
    signingOut=true; deferredAuth=undefined; isolationFence(); isolationLocked=true;
    return Promise.resolve().then(function(){return rawSb.auth.signOut();}).then(function(res){
      if(!res || res.error)throw Error("Sign-out failed");
      // The user already gave explicit consent; do not prompt twice.
      isolationScrub(); BV.user=null; isolationSession=null;
      try{bvCacheClearUser(user);unsavedMemory=false;blockedExit=null;isolationLocked=false;gateShow("gateSignIn");setPill("Signed out",false);}
      catch(e){blockedExit={user:user,book:null};isolationNotice("Signed out, but local cleanup failed. Retry before another account can open.");}
    }).catch(function(){
      if(deferredAuth!==undefined && (!deferredAuth || deferredAuth.user.id!==user)){
        finishTransition(deferredAuth,user,null);return;
      }
      isolationLocked=false;isolationSession=session;gateHide();
      setPill("Sign-out failed — local work retained; retry sign-out",true);
    }).finally(function(){
      signingOut=false;
      if(deferredAuth && !BV.user && !isolationLocked)finishTransition(deferredAuth,null,null);
      deferredAuth=undefined;
    });
  };

  // ------------------------------------------------------------ mapping
  function daysBetween(a, b) { return Math.round((b - a) / 86400000); }
  function todayMidnight() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function isoOf(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") +
      "-" + String(d.getDate()).padStart(2, "0");
  }

  // Per-row converters (server row -> app state object). rowsToState
  // uses them for the full board; the sync engine (below) uses them
  // to adopt a single remotely-changed row mid-session. Task /
  // renewal / license / event state objects carry their server id
  // (_id, and _ua = updated_at for tasks) so the per-row sync can
  // address them; the prototype ignores the extra fields.
  function taskRowToState(t) {
    return { t: t.title, done: !!t.done, due: t.due_date || undefined, dueTime: t.due_time ? String(t.due_time).slice(0, 5) : undefined, remind: t.reminder_offset_minutes == null ? undefined : Number(t.reminder_offset_minutes), label: t.custom_label || undefined, _id: t.id, _ua: t.updated_at || null };
  }
  // Stored-field defense on sync (Dec 27): legacy/raw free text is
  // filtered+capped on read and write; identifiers blank out.
  function storedSync(v, max) {
    if (typeof window.bvStoredField === "function") return window.bvStoredField(v, max) || "";
    return String(v == null ? "" : v).trim().slice(0, max || 120);
  }
  function caseRowToState(r, taskRows, today) {
    return {
      _uuid: r.id,
      who: r.label,
      type: storedSync(r.type, 60),
      company: storedSync(r.company, 120),
      product: storedSync(r.product, 120),
      productCategory: storedSync(r.product_category, 120),
      // FIX-011: absent pre-migration -> blank, never guessed.
      state: (typeof normCaseState === "function" ? normCaseState(r.state) : (r.state || "")),
      // FIX-018: last recorded movement, for last-touch stall basis.
      updatedAt: r.updated_at || undefined,
      // Taxonomy (Dec 16, 2026): legacy "Pending" rows read as
      // With Carrier (canonStage lives in app/index.html).
      status: (typeof canonStage === "function" ? canonStage(r.status) : r.status),
      detail: storedSync(r.detail, 240),
      age: Math.max(0, daysBetween(new Date(r.app_date + "T12:00:00"), today)),
      appDate: typeof r.app_date === "string" ? r.app_date.slice(0, 10) : undefined, /* BV-03 fixed date */
      fyc: Number(r.fyc) || 0,
      credits: Number(r.carrier_credits) || 0,
      size: Number(r.case_size) || 0,
      share: typeof bvShareFraction === "function" ? bvShareFraction(r.my_share) : (r.my_share == null ? 1 : Number(r.my_share)),
      splits: Array.isArray(r.splits) ? r.splits : [],
      exam: r.exam_date || undefined,
      docs: !!r.docs_in_cloud,
      postDocs: !!r.post_delivery_docs,
      funding: storedSync(r.funding_source, 120),
      waitingOn: storedSync(r.waiting_on, 120),
      commissionTiming: ["advance","delivery"].includes(r.commission_timing) ? r.commission_timing : "unknown",
      advanceReceived: r.advance_received == null ? null : !!r.advance_received,
      recurring: !!r.recurring,
      stuck: !!r.stuck,
      archivedAt: r.archived_at || undefined,
      deletedAt: r.deleted_at || undefined,
      tasks: (taskRows || [])
        .slice()
        .sort(function (a, b) { return a.position - b.position; })
        .map(taskRowToState)
    };
  }
  function renewalRowToState(r) {
    return { who: r.label, line: r.line || "", carrier: r.carrier || "", date: r.renewal_date, premium: Number(r.premium) || 0, _id: r.id, _ua: r.updated_at || null };
  }
  // FIX-009 tracker: appointments are structured entries; legacy
  // boolean rows normalize losslessly (true = active, false =
  // inactive, no dates invented). New columns may be absent on a
  // pre-migration backend — every read defaults safely.
  function licenseRowToState(r) {
    var lic = licNormLicense({
      state: r.state, expires: r.expires_on, perpetual: !!r.perpetual,
      issued: r.issued_on, resident: r.resident_status,
      licClass: r.license_class, lines: r.lines, status: r.status,
      ce: r.ce_status || "", ceHours: r.ce_hours_remaining, ceHoursCompleted: r.ce_hours_completed, ceDue: r.ce_due_on, ceCompletedOn: r.ce_completed_on,
      ceEntries: r.ce_entries,
      finra: r.finra_registered, training: r.training,
      checklist: r.renewal_checklist, appts: r.appointments || {}
    });
    lic._id = r.id; lic._ua = r.updated_at || null;
    return lic;
  }
  function eventRowToState(r, today) {
    return {
      date: typeof r.event_date === "string" ? r.event_date.slice(0, 10) : undefined, /* BV-03 */
      off: daysBetween(today, new Date(r.event_date + "T12:00:00")),
      time: r.time_text || "",
      kind: r.kind || "",
      title: r.title,
      _id: r.id, _ua: r.updated_at || null
    };
  }

  function rowsToState(board, cases, tasks, renewals, licenses, events, tasksLeft) {
    var byCase = {};
    tasks.forEach(function (t) {
      if (t.case_id) (byCase[t.case_id] = byCase[t.case_id] || []).push(t);
    });
    var today = todayMidnight();
    var state = {
      cases: cases.map(function (r, i) {
        BV.caseUuid = BV.caseUuid || {};
        BV.caseUuid[i + 1] = r.id;
        var c = caseRowToState(r, byCase[r.id] || [], today);
        c.id = i + 1;
        return c;
      }),
      renewals: renewals.map(renewalRowToState),
      licenses: licenses.map(licenseRowToState),
      events: events.map(function (r) { return eventRowToState(r, today); }),
      otherTasks: tasks.filter(function (t) { return !t.case_id; }).map(taskRowToState),
      onboarded: true,
      vaCredits: tasksLeft == null ? 1000 : tasksLeft
    };
    return state;
  }

  function labelNumberOf(who) {
    var m = String(who || "").match(/^\s*(\d{1,5})\.?\s/) || String(who || "").match(/(\d+)\s*$/); /* BV-05 number-first */
    return m ? parseInt(m[1], 10) : null;
  }

  // ------------------------------------------------------------ loading
  function renderAll() {
    renderKPIs(); renderFilters(); renderCases(); renderTasks();
    renderRenewals(); renderLicenses(); renderCalendar(); renderCredits();
    /* BV-12: a refresh may have replaced the open case's object;
       rebind the sheet to the live record (or close it if the
       record is gone) so sheet actions never mutate a stale copy. */
    if (typeof bvRebindSheet === "function") bvRebindSheet();
  }

  // Sharing: decide which book this session works in. If I belong
  // to someone else's book (book_members), THAT book wins — it is
  // the one I was invited to work in — even though signup also gave
  // me my own empty book (which stays as my fallback if access is
  // ever revoked). With no membership I work in my own book as its
  // owner, exactly as before 0007. Pre-0007 backends have no
  // book_members table: the query errors and we take the solo path,
  // so this app keeps working against a backend that has not
  // applied the migration yet.
  function resolveBook() {
    return sb.from("book_members")
      .select("book_id, role")
      .eq("member_user_id", BV.user.id)
      .order("created_at", { ascending: true })
      .limit(1)
      .then(function (res) {
        if (res.error) {
          throw Error("Membership verification unavailable");
        }
        return (res.data && res.data[0]) || null;
      });
  }

  /* BV-02 pending-sync journal + SYNC CONFLICT (Dec 30, Claude
     blocker B): every cloud save marks the scoped cache dirty
     until a sync fully succeeds. On reload the dirty cache is
     THREE-WAY merged against the fresh server state using the
     persisted base snapshot (what this device last agreed with
     the server — payload + updated_at per row, bvSyncBase):
       * server unchanged since base -> the unsynced edit applies;
       * both changed different fields -> merged, both survive;
       * both changed the same field -> the SAVED (server) value
         wins and the dropped edit is named in a sync note;
       * tombstoned / remotely deleted -> never resurrected;
       * legacy cache with no base: the cached row's updated_at
         must equal the server's, else the server wins + note.
     The old merge overwrote fresh server rows with the stale
     cache wholesale, and because buildBase then re-based on the
     fresh server rows the updated_at guard passed — a second
     device reopening with an unsaved edit silently reversed a
     day of saved work, and deleted cases came back. */
  /* Preserve the local candidate before any destructive reconcile. This
     is device-local review material, not a cloud backup. Storage failure
     stops the sync rather than silently dropping a conflicting edit. */
  function bvPersistCandidate(){ localStorage.setItem(cacheKey("bookviewV8"),JSON.stringify(S)); }
  function bvRecoveryEntries(key) {
    return JSON.parse(localStorage.getItem(key || cacheKey("bvConflictRecovery")) || "[]");
  }
  function bvRecoveryStart(state) {
    var key = cacheKey("bvConflictRecovery"), entries = bvRecoveryEntries(key);
    var candidate = JSON.stringify({state:state, base:bvReadPersistedBase(),
      deleted:JSON.parse(localStorage.getItem(cacheKey("bvDeletedSnapshots")) || "{}")});
    var existing=entries.find(function(e){return e.candidate===candidate&&e.notes.length===1&&e.notes[0]==="Sync interrupted or awaiting confirmation";});
    if(existing)return {key:key,id:existing.id,epoch:isolationEpoch};
    var entry = {id:crypto.randomUUID(), at:new Date().toISOString(),
      candidate:candidate, notes:["Sync interrupted or awaiting confirmation"]};
    entries.push(entry);
    localStorage.setItem(key, JSON.stringify(entries));
    return {key:key,id:entry.id,epoch:isolationEpoch};
  }
  function bvRecoveryFinish(ticket, notes) {
    if (!ticket || ticket.epoch!==isolationEpoch) return;
    var entries=bvRecoveryEntries(ticket.key);
    if(!entries.some(function(e){return e.id===ticket.id;}))return;
    if(notes.length) entries.forEach(function(e){if(e.id===ticket.id)e.notes=notes.slice();});
    else entries=entries.filter(function(e){return e.id!==ticket.id;});
    localStorage.setItem(ticket.key,JSON.stringify(entries));
  }
  window.bvSyncReviewDownload=function(){
    if(BV.role==="viewer")return;
    var entries=bvRecoveryEntries();
    var a=document.createElement("a");
    a.href=URL.createObjectURL(new Blob([JSON.stringify(entries,null,2)],{type:"application/json"}));
    a.download="bookview-local-conflict-review.json";document.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){URL.revokeObjectURL(a.href);},2000);
  };
  window.bvSyncReviewClear=function(){
    if(BV.role==="viewer" || !window.confirm("Discard all local conflict review copies? Download and review them first. This cannot be undone."))return;
    localStorage.removeItem(cacheKey("bvConflictRecovery"));window.bvHistoryOpen();
  };
  function bvPendingKey() { return cacheKey("bvPendingSync"); }
  function bvMarkPending() {
    BV.pendingGen = (BV.pendingGen || 0) + 1;
    localStorage.setItem(bvPendingKey(), String(BV.pendingGen));
  }
  function bvClearPending(gen) {
    if ((BV.pendingGen || 0) !== gen) return; /* newer save during sync stays dirty */
    try { localStorage.removeItem(bvPendingKey()); } catch (e) {}
  }
  function bvReadPersistedBase() {
    try {
      var b = JSON.parse(localStorage.getItem(cacheKey("bvSyncBase")) || "null");
      return (b && b.v === 1) ? b : null;
    } catch (e) { return null; }
  }
  function bvPersistBase() {
    if (!BV.base) return;
    try {
      localStorage.setItem(cacheKey("bvSyncBase"), JSON.stringify({
        v: 1, cases: BV.base.cases, renewals: BV.base.renewals,
        licenses: BV.base.licenses, events: BV.base.events,
        otherTasks: BV.base.otherTasks,
        tombstones: BV.base.tombstones || {}
      }));
    } catch (e) { throw new Error("Cannot persist sync base; pending state retained"); }
  }
  /* Three-way field merge. Returns {payload, conflicts:[keys]} —
     a field both sides changed differently keeps the server
     (saved) value; the caller notes it, never silently. */
  function bvMergeFields(base, local, server) {
    var out = {}, conflicts = [], keys = {};
    [base, local, server].forEach(function (o) {
      Object.keys(o || {}).forEach(function (k) { keys[k] = true; });
    });
    Object.keys(keys).forEach(function (k) {
      var bv = base ? base[k] : undefined;
      var lv = local ? local[k] : undefined;
      var sv = server ? server[k] : undefined;
      if (payloadEq(lv, bv)) out[k] = sv;
      else if (payloadEq(sv, bv) || payloadEq(lv, sv)) out[k] = lv;
      else { out[k] = sv; conflicts.push(k); }
    });
    return { payload: out, conflicts: conflicts };
  }
  function bvTaskShape(t) {
    return { title: t.t, done: !!t.done, due: t.due || null,
      dueTime: t.dueTime || null,
      remind: t.remind == null ? null : Number(t.remind),
      label: t.label || null };
  }
  function bvApplyTaskShape(t, shape) {
    t.t = shape.title; t.done = !!shape.done;
    if (shape.due) t.due = shape.due; else delete t.due;
    if (shape.dueTime) t.dueTime = shape.dueTime; else delete t.dueTime;
    if (shape.remind != null) t.remind = shape.remind; else delete t.remind;
    if (shape.label) t.label = shape.label; else delete t.label;
    return t;
  }
  /* Pending task stack vs fresh server stack for one case. */
  function bvMergePendingTasks(cc, sc, ob, notes) {
    var baseById = {};
    ((ob && ob.tasks) || []).forEach(function (bt) { baseById[bt.id] = bt; });
    var cachedById = {};
    (cc.tasks || []).forEach(function (t) { if (t._id) cachedById[t._id] = t; });
    var serverIds = {};
    (sc.tasks || []).forEach(function (t) { if (t._id) serverIds[t._id] = true; });
    /* Nothing moved on the server since base: the cached stack
       (order included) is the pending truth. */
    var serverMoved = (sc.tasks || []).some(function (st) {
      var bt = st._id && baseById[st._id];
      return !bt || bt.ua !== st._ua;
    }) || ((ob && ob.tasks) || []).some(function (bt) { return !serverIds[bt.id]; });
    if (ob && !serverMoved) return cc.tasks || [];
    var out = [];
    (sc.tasks || []).forEach(function (st) {
      var ct = st._id && cachedById[st._id];
      var bt = st._id && baseById[st._id];
      if (!ct) {
        if (bt && bt.ua === st._ua) return; /* pending local delete, server untouched */
        if (bt) notes.push("A task on " + (sc.who || "a case") +
          " had a newer saved change — it was kept instead of your pending delete.");
        out.push(st); return;
      }
      var ls = bvTaskShape(ct), ss = bvTaskShape(st);
      if (payloadEq(ls, ss)) { out.push(st); return; }
      if (bt) {
        var m = bvMergeFields(
          { title: bt.title, done: !!bt.done, due: bt.due || null,
            dueTime: bt.dueTime || null,
            remind: bt.remind == null ? null : bt.remind,
            label: bt.label || null }, ls, ss);
        if (m.conflicts.length) notes.push("A task on " + (sc.who || "a case") +
          " had a newer saved change — the saved version was kept over your unsaved edit.");
        out.push(bvApplyTaskShape(Object.assign({}, st), m.payload));
        return;
      }
      if (ct._ua && ct._ua === st._ua) { out.push(ct); return; }
      notes.push("A task on " + (sc.who || "a case") +
        " had a newer saved change — the saved version was kept over your unsaved edit.");
      out.push(st);
    });
    (cc.tasks || []).forEach(function (ct) {
      if (ct._id && serverIds[ct._id]) return;
      if (ct._id && (ct._ua || baseById[ct._id])) {
        notes.push("A task on " + (sc.who || "a case") +
          " was deleted on another device — your unsaved edit to it was dropped.");
        return;
      }
      out.push(ct); /* genuinely new unsynced task */
    });
    return out;
  }
  function bvMergePending(serverState, ctx) {
    var notes = [], applied = false, dirty = null, raw = null;
    try {
      dirty = localStorage.getItem(bvPendingKey());
      if (!dirty) return { applied: false, notes: notes, hadPending: false };
      raw = JSON.parse(localStorage.getItem(cacheKey("bookviewV8")) || "null");
    } catch (e) { return { applied: false, notes: notes, hadPending: false }; }
    if (!raw || typeof raw !== "object")
      return { applied: false, notes: notes, hadPending: true };
    var cached = bvNormalizeState(raw, serverState);
    var oldBase = ctx.oldBase || null;
    var tombs = ctx.tombstones || {};
    var today = todayMidnight(), board = BV.boardId, owner = BV.bookOwnerId;
    function rowById(rows) {
      var m = {}; (rows || []).forEach(function (r) { m[r.id] = r; }); return m;
    }
    var caseRows = rowById(ctx.caseRows);
    if (Array.isArray(raw.cases)) {
      var cachedByUuid = {};
      (cached.cases || []).forEach(function (c) {
        if (c._uuid) cachedByUuid[c._uuid] = c;
      });
      var outCases = [];
      (serverState.cases || []).forEach(function (sc) {
        var cc = cachedByUuid[sc._uuid];
        var row = caseRows[sc._uuid];
        var ob = oldBase && oldBase.cases && oldBase.cases[sc._uuid];
        if (!cc) {
          var freshTasks=(ctx.taskRows||[]).filter(function(t){return t.case_id===sc._uuid;});
          var sameTasks=ob&&Array.isArray(ob.tasks)&&ob.tasks.length===freshTasks.length&&
            freshTasks.every(function(t){return ob.tasks.some(function(bt){return bt.id===t.id&&bt.ua===t.updated_at;});});
          if (ob && row && ob.ua && ob.ua === row.updated_at && sameTasks) {
            applied = true; return; /* pending delete, server and tasks untouched */
          }
          if (ob && row)
            notes.push((sc.who || "A case") +
              " had a newer saved change — it was kept instead of your pending delete.");
          outCases.push(sc); return;
        }
        cc.id = sc.id; /* client_ref is device-local numbering */
        var serverPayload = casePayload(sc, board, owner, today);
        var cachedPayload = casePayload(cc, board, owner, today);
        var fields = sc;
        if (!payloadEq(cachedPayload, serverPayload)) {
          if (ob && ob.payload && row && ob.ua === row.updated_at) {
            fields = cc; applied = true;
          } else if (ob && ob.payload) {
            var m = bvMergeFields(ob.payload, cachedPayload, serverPayload);
            if (m.conflicts.length)
              notes.push((sc.who || "A case") +
                " had a newer saved change — the saved version was kept over your unsaved edit.");
            if (!payloadEq(m.payload, serverPayload)) applied = true;
            fields = caseRowToState(
              Object.assign({}, row, m.payload), [], today);
          } else if (cc.updatedAt && row && cc.updatedAt === row.updated_at) {
            fields = cc; applied = true;
          } else {
            notes.push((sc.who || "A case") +
              " had a newer saved change — the saved version was kept over your unsaved edit.");
          }
        }
        var tasks = bvMergePendingTasks(cc, sc, ob, notes);
        if (!payloadEq(tasks, sc.tasks)) applied = true;
        fields = Object.assign({}, fields);
        fields.id = sc.id; fields._uuid = sc._uuid;
        fields.updatedAt = sc.updatedAt; fields.tasks = tasks;
        outCases.push(fields);
      });
      (cached.cases || []).forEach(function (cc) {
        if (cc._uuid && caseRows[cc._uuid]) return;
        if (cc._uuid && tombs[cc._uuid]) {
          notes.push((cc.who || "A case") +
            " was deleted on another device — your unsaved edit to it was dropped.");
          return;
        }
        if (cc._uuid && (cc.updatedAt ||
            (oldBase && oldBase.cases && oldBase.cases[cc._uuid]))) {
          notes.push((cc.who || "A case") +
            " was deleted on another device — your unsaved edit to it was dropped.");
          return;
        }
        outCases.push(cc); applied = true; /* new unsynced case */
      });
      serverState.cases = outCases;
    }
    /* Renewals / licenses / events: same three-way rule per row. */
    function mergeSet(name, serverList, cachedList, rows, payloadOf, stateOf, label) {
      if (!Array.isArray(raw[name])) return serverList;
      var rowsById = rowById(rows), cachedById = {};
      (cachedList || []).forEach(function (x) { if (x._id) cachedById[x._id] = x; });
      var out = [];
      (serverList || []).forEach(function (si) {
        var ci = cachedById[si._id], row = rowsById[si._id];
        var ob = oldBase && oldBase[name] && oldBase[name][si._id];
        if (!ci) {
          if (ob && row && ob.ua && ob.ua === row.updated_at) {
            applied = true; return;
          }
          if (ob && row && ob.ua !== row.updated_at)
            notes.push("A " + label +
              " entry had a newer saved change — it was kept instead of your pending delete.");
          out.push(si); return;
        }
        var sp = payloadOf(si), cp = payloadOf(ci);
        if (payloadEq(cp, sp)) { out.push(si); return; }
        if (ob && ob.payload && row && ob.ua === row.updated_at) {
          out.push(ci); applied = true; return;
        }
        if (ob && ob.payload) {
          var m = bvMergeFields(ob.payload, cp, sp);
          if (m.conflicts.length)
            notes.push("A " + label +
              " entry had a newer saved change — the saved version was kept over your unsaved edit.");
          if (!payloadEq(m.payload, sp)) applied = true;
          out.push(stateOf(Object.assign({}, row, m.payload)));
          return;
        }
        if (ci._ua && row && ci._ua === row.updated_at) {
          out.push(ci); applied = true; return;
        }
        notes.push("A " + label +
          " entry had a newer saved change — the saved version was kept over your unsaved edit.");
        out.push(si);
      });
      (cachedList || []).forEach(function (ci) {
        if (ci._id && rowsById[ci._id]) return;
        if (ci._id && (ci._ua ||
            (oldBase && oldBase[name] && oldBase[name][ci._id]))) {
          notes.push("A " + label +
            " entry was deleted on another device — your unsaved edit to it was dropped.");
          return;
        }
        out.push(ci); applied = true;
      });
      return out;
    }
    serverState.renewals = mergeSet("renewals", serverState.renewals,
      cached.renewals, ctx.renewalRows,
      function (s) { return renewalPayload(s, board, owner); },
      renewalRowToState, "renewal");
    serverState.licenses = mergeSet("licenses", serverState.licenses,
      cached.licenses, ctx.licenseRows,
      function (s) { return licensePayload(s, board, owner); },
      licenseRowToState, "license");
    serverState.events = mergeSet("events", serverState.events,
      cached.events, ctx.eventRows,
      function (s) { return eventPayload(s, board, owner, today); },
      function (r) { return eventRowToState(r, today); }, "event");
    if (Array.isArray(raw.otherTasks)) {
      var taskRowsById = rowById((ctx.taskRows || []).filter(function (t) {
        return !t.case_id;
      }));
      var cachedTaskById = {};
      (cached.otherTasks || []).forEach(function (t) {
        if (t._id) cachedTaskById[t._id] = t;
      });
      var outTasks = [];
      (serverState.otherTasks || []).forEach(function (st) {
        var ct = cachedTaskById[st._id], row = taskRowsById[st._id];
        var ob = oldBase && oldBase.otherTasks && oldBase.otherTasks[st._id];
        if (!ct) {
          if (ob && row && ob.ua && ob.ua === row.updated_at) {
            applied = true; return;
          }
          if (ob && row && ob.ua !== row.updated_at)
            notes.push("A task had a newer saved change — it was kept instead of your pending delete.");
          outTasks.push(st); return;
        }
        var ls = bvTaskShape(ct), ss = bvTaskShape(st);
        if (payloadEq(ls, ss)) { outTasks.push(st); return; }
        if (ob && row && ob.ua === row.updated_at) {
          outTasks.push(ct); applied = true; return;
        }
        if (ob) {
          var m = bvMergeFields(
            { title: ob.title, done: !!ob.done, due: ob.due || null,
              dueTime: ob.dueTime || null,
              remind: ob.remind == null ? null : ob.remind,
              label: ob.label || null }, ls, ss);
          if (m.conflicts.length)
            notes.push("A task had a newer saved change — the saved version was kept over your unsaved edit.");
          if (!payloadEq(m.payload, ss)) applied = true;
          outTasks.push(bvApplyTaskShape(Object.assign({}, st), m.payload));
          return;
        }
        if (ct._ua && row && ct._ua === row.updated_at) {
          outTasks.push(ct); applied = true; return;
        }
        notes.push("A task had a newer saved change — the saved version was kept over your unsaved edit.");
        outTasks.push(st);
      });
      (cached.otherTasks || []).forEach(function (ct) {
        if (ct._id && taskRowsById[ct._id]) return;
        if (ct._id && (ct._ua ||
            (oldBase && oldBase.otherTasks && oldBase.otherTasks[ct._id]))) {
          notes.push("A task was deleted on another device — your unsaved edit to it was dropped.");
          return;
        }
        outTasks.push(ct); applied = true;
      });
      serverState.otherTasks = outTasks;
    }
    if (notes.length) bvRecoveryFinish(bvRecoveryStart(raw), notes);
    return { applied: applied, notes: notes, hadPending: true };
  }

  function loadBoard() {
    var epoch=isolationEpoch;
    if(isolationLocked || !BV.user)return Promise.resolve();
    return resolveBook()
      .then(function (membership) {
        assertEpoch(epoch);
        var nextOwner=membership?membership.book_id:BV.user.id;
        var nextRole=membership?(membership.role||"viewer"):"owner";
        if(BV.boardId && (nextOwner!==BV.bookOwnerId || nextRole!==BV.role)){
          var user=BV.user.id, oldBoard=BV.boardId;
          // Same-account revocation also fences all old-book responses.
          finishTransition(isolationSession,user,oldBoard);
          return null;
        }
        if (membership) {
          BV.bookOwnerId = membership.book_id;
          BV.role = membership.role || "viewer";
        } else {
          BV.bookOwnerId = BV.user.id;
          BV.role = "owner";
        }
        return sb.from("boards").select("*")
          .eq("owner_id", BV.bookOwnerId).eq("is_default", true).maybeSingle();
      })
      .then(function (res) {
        assertEpoch(epoch);
        if (res.error) throw res.error;
        if (!res.data) throw new Error("no_board");
        var nextBoard=res.data.id;
        var oldBooks=bvCacheUserKeys(BV.user.id).map(function(k){
          var m=k.match(/:b:([^:]+)$/);return m&&m[1];
        }).filter(function(id,i,all){return id&&id!==nextBoard&&all.indexOf(id)===i;});
        if(oldBooks.length){
          for(var i=0;i<oldBooks.length;i++){
            if(!isolatePrevious(BV.user.id,oldBooks[i])){
              blockedExit={user:BV.user.id,book:oldBooks[i]};
              isolationFence();isolationScrub();BV.user=null;
              isolationNotice("Previous book work retained. Retry cleanup before opening the current book.");
              return;
            }
          }
        }
        BV.boardId = nextBoard;
        // Phase 2 (audit Top 10 #5): from here every local cache
        // write (book, snapshots, vocab) is scoped to this
        // user+book, and the dropdown vocabulary reloads from that
        // scope — never the previous book's words.
        if (typeof bvCacheSetScope === "function" &&
            typeof bvCacheScopeFor === "function" && BV.user)
          bvCacheSetScope(bvCacheScopeFor(BV.user.id, BV.boardId));
        if (typeof bvVocabReloadScoped === "function") bvVocabReloadScoped();
        var b = BV.boardId;
        return Promise.all([
          sb.from("cases").select("*").eq("board_id", b).order("created_at", { ascending: true }),
          sb.from("case_tasks").select("*").eq("owner_id", BV.bookOwnerId),
          sb.from("renewals").select("*").eq("board_id", b),
          sb.from("licenses").select("*").eq("board_id", b),
          sb.from("events").select("*").eq("board_id", b),
          sb.rpc("va_balance", { p_owner: BV.bookOwnerId }),
          /* SYNC CONFLICT: tombstones ride the load so a stale
             pending cache can never resurrect a deleted case.
             Pre-0008 backends error here; that one result is
             tolerated below, the rest still throw. */
          sb.from("case_tombstones")
            .select("case_id, deleted_at, recovered_at, case_label")
            .eq("board_id", b)
        ]);
      })
      .then(function (rs) {
        assertEpoch(epoch);
        rs.slice(0, 6).forEach(function (r) { if (r.error) throw r.error; });
        if (!rs[6] || rs[6].error) throw new Error("Tombstone read unavailable; refusing stale board load");
        var tombRows = rs[6].data || [];
        var bal = rs[5].data || {};
        S = bvNormalizeState(rowsToState(BV.boardId, rs[0].data, rs[1].data, rs[2].data, rs[3].data, rs[4].data, bal.tasks_left), S);
        /* BV-20: the events table has no task link column, so the
           task<->reminder key lives in the scoped local cache.
           Re-stamp it onto the server rows by row id before the
           cache is rewritten below; without this a reload would
           orphan every linked reminder. */
        try {
          var cachedKeys = JSON.parse(localStorage.getItem(cacheKey("bookviewV8")) || "null");
          if (cachedKeys) {
            var evKeyById = {}, rkById = {};
            (cachedKeys.events || []).forEach(function (e) { if (e._id && e.taskKey) evKeyById[e._id] = e.taskKey; });
            (cachedKeys.otherTasks || []).forEach(function (t) { if (t._id && t._rk) rkById[t._id] = t._rk; });
            (cachedKeys.cases || []).forEach(function (c) { (c.tasks || []).forEach(function (t) { if (t._id && t._rk) rkById[t._id] = t._rk; }); });
            (S.cases || []).forEach(function (c) { (c.tasks || []).forEach(function (t) { if (t._id && rkById[t._id]) t._rk = rkById[t._id]; }); });
            (S.otherTasks || []).forEach(function (t) { if (t._id && rkById[t._id]) t._rk = rkById[t._id]; });
            (S.events || []).forEach(function (e) { if (e._id && evKeyById[e._id]) e.taskKey = evKeyById[e._id]; });
          }
        } catch (e) { /* link restore is best-effort; reminders themselves are server rows */ }
        var oldBase = bvReadPersistedBase();
        buildBase(rs[0].data, rs[1].data, rs[2].data, rs[3].data, rs[4].data, tombRows);
        var tombMap = {};
        tombRows.forEach(function (tb) {
          tombMap[tb.case_id] = tb;
        });
        var pending = bvMergePending(S, { oldBase: oldBase,
          tombstones: tombMap, caseRows: rs[0].data,
          taskRows: rs[1].data, renewalRows: rs[2].data,
          licenseRows: rs[3].data, eventRows: rs[4].data }); /* BV-02 + conflict */
        bvPersistBase();
        if (pending.notes.length) {
          BV.lastSyncNotes = pending.notes;
          BV.pendingNotes = pending.notes;
          pending.notes.forEach(function (n) {
            console.warn("[BookView] sync note:", n);
          });
        }
        renderAll();
        localStorage.setItem("bvLastScope:" + BV.user.id, bvCacheKey("bookviewV8"));
        bvPersistCandidate();
        if (pending.applied && BV.role !== "viewer") {
          BV.pendingGen = (BV.pendingGen || 0) + 1;
          clearTimeout(BV.syncTimer);
          BV.syncTimer = setTimeout(syncNow, 900);
        } else if (pending.hadPending) {
          /* Nothing left to push (kept-server conflicts or an
             already-landed edit): the journal is spent, or every
             reload would re-report the same conflict. */
          try { localStorage.removeItem(bvPendingKey()); } catch (e) {}
        }
        setPill(bvRecoveryEntries().length?"Sync review needed — open History":"Cloud board loaded ✓",false);
        // Batch 1: Vera's notebook rides the board load (fire and
        // forget — nbLoad never rejects and hides its section if
        // the notes table is not there yet), so the count is right
        // before the panel opens. nbLoad is hoisted; NB itself is
        // initialized during the initial script run, before boot's
        // async session callbacks can reach loadBoard.
        nbLoad();
        // Deploy 5: Vera's patrol digest rides the board load too
        // (fire and forget; hidden pre-migration), so the Vera nav
        // badge is right before the panel is ever opened.
        dgLoad();
        // Drafts tray (Dec 16, 2026): drafts still waiting on the
        // agent ride the board load the same way (fire and forget;
        // hidden when none are waiting or the table is absent).
        drLoad();
        // FIX-008: the book's customized dropdown options ride the
        // board load the same way (fire and forget; seeds apply
        // until/unless a customized row exists).
        bvVocabLoad();
        // The member list feeds the book bar only — fire and
        // forget, so first-run/sample timing never waits on it.
        bvLoadMembers().then(function () {
          bvBookBarRender();
          bvInstallViewerGuards();
        });
      }).catch(function(e){
        if(epoch!==isolationEpoch)return;
        // An unverifiable membership/board cannot expose the previous cache.
        isolationUnverified();
        throw e;
      });
  }

  // ------------------------------------------------------------ syncing
  // SYNC HARDENING (Dec 5, 2026; migration 0008; design in
  // SYNC-BUILD.md). Phase 1 sync was whole-board write-through:
  // every save rewrote every row, last-writer-wins — under sharing
  // (0007) two editors could silently clobber each other (the
  // clobber map in SHARING-BUILD.md). This engine replaces it:
  //
  //   * THE CASE IS THE UNIT. A sync writes only the cases whose
  //     payload differs from the base snapshot (what this session
  //     last agreed with the server), and only the task rows that
  //     differ within them. Untouched cases are never written, so
  //     a stale editor's save can no longer snap a teammate's fresh
  //     fields back or rewrite their task stacks.
  //   * GUARDED WRITES. Every update/delete of an existing row is
  //     conditional on the row's updated_at still equalling the
  //     base value (optimistic concurrency). A guard miss means a
  //     newer saved write landed first (teammate, assistant, or my
  //     other device): the row is re-read and THREE-WAY merged
  //     against base — fields only I changed apply, fields only
  //     they changed survive, a same-field clash keeps the SAVED
  //     value. Stale local state NEVER overwrites newer saved
  //     work; every conflict lands in BV.lastSyncNotes + the pill.
  //     The base snapshot persists (bvSyncBase) so a device
  //     reopening with an unsaved edit merges the same way instead
  //     of reversing saved work (bvMergePending).
  //   * DELETES LEAVE TOMBSTONES. Deleting a case also inserts a
  //     case_tombstones row (0008). Every sync starts with a
  //     reconcile pull (rows + tombstones newer than the cursor):
  //     a tombstoned case is dropped locally even if this session
  //     had a pending edit to it — delete wins over edit, the edit
  //     is dropped WITH a sync note, and the case can never be
  //     resurrected by a stale upsert, because the stale session
  //     removes it before its write phase runs.
  //   * RENEWALS / LICENSES / EVENTS sync per row the same way
  //     (0008 gave them updated_at). Task stacks refresh from the
  //     server during reconcile for cases this session has not
  //     touched; the small sets refresh on board reload — their
  //     WRITES are fully guarded regardless.
  //   * SOLO = ZERO CHANGE. One editor, no remote rows, no
  //     tombstones: reconcile is a no-op and the diff writes
  //     exactly the rows that changed — the same end state the
  //     write-through produced, with fewer writes.
  //   * DEPLOY-ORDER SAFETY. Against a pre-0008 backend the
  //     tombstone/updated_at queries fail; reconcile then skips
  //     (per-case diffing still applies) and a guarded write that
  //     errors falls back to an unguarded one — the app keeps
  //     working, exactly like resolveBook's pre-0007 fallback.
  //   * OFFLINE-FIRST IS UNCHANGED: save() still writes the local
  //     cache first; this engine only decides what reaches the
  //     server, and a failed sync keeps the pill's retry promise.
  //
  // Known residue (documented, accepted): updated_at equality is
  // the guard, so two writes inside the same server timestamp tick
  // can slip past it (the history trail still records both); and
  // app_date is derived from the case's age in days, so a case left
  // open across midnight re-syncs once with the same app_date —
  // the history trigger ignores app_date, so it stays invisible.

  /* BV-11: the reconcile cursor is REMOTE READ progress, per table.
     It advances only over rows a reconcile actually returned (and
     did not defer — see reconcile), never on a local write ack:
     my own updated_at jumping the cursor past a teammate row I
     have not read yet is exactly how their edit disappeared.
     Own-write echoes are re-read next reconcile and recognised
     by ua/base, which is harmless. BV.base.cursor mirrors the
     cases cursor for inspection/back-compat. */
  function cursorOf(table) {
    var c = BV.base && BV.base.cursors;
    if (c) return c[table] || "1970-01-01T00:00:00Z";
    return (BV.base && BV.base.cursor) || "1970-01-01T00:00:00Z";
  }
  function commitCursor(table, ts) {
    if (!ts || !BV.base) return;
    BV.base.cursors = BV.base.cursors || {};
    if (!BV.base.cursors[table] || ts > BV.base.cursors[table])
      BV.base.cursors[table] = ts;
    BV.base.cursor = BV.base.cursors.cases || BV.base.cursor;
  }

  // -- payload builders: local state object -> server row shape.
  //    The same builders produce the base snapshot's payloads (from
  //    server rows, via the row->state converters), so a diff is
  //    always apples-to-apples.
  // FIX-011 degradation: against a backend that has not applied
  // migration 0013 yet, writes carrying cases.state error. The
  // first such error flips BV.caseStateUnsupported and the write
  // retries without the column (the licensePayloadLegacy pattern);
  // the local case keeps its state for the session, and the next
  // session after the migration syncs it normally.
  function isMissingStateColumn(err) {
    if (!err) return false;
    var msg = String(err.message || err.details || err.hint || "");
    return err.code === "PGRST204" || err.code === "42703" ||
      /(state|commission_timing|advance_received)/.test(msg) && /column|schema cache|does not exist/i.test(msg);
  }
  function stripStatePayload(payload) {
    var out = Object.assign({}, payload);
    delete out.state;
    delete out.commission_timing;
    delete out.advance_received;
    return out;
  }
  function casePayload(c, board, owner, today) {
    /* BV-03: explicit appDate wins; age-derived only for legacy
       cases that never stamped one. */
    var app = new Date(today); app.setDate(app.getDate() - (c.age || 0));
    var appDate = (typeof (c.appDate || c.app_date) === "string" && /^\d{4}-\d{2}-\d{2}/.test(c.appDate || c.app_date))
      ? (c.appDate || c.app_date).slice(0, 10) : isoOf(app);
    var payload = {
      id: c._uuid,
      board_id: board,
      owner_id: owner,
      client_ref: String(c.id),
      label: c.who,
      label_number: labelNumberOf(c.who),
      type: storedSync(c.type, 60),
      company: storedSync(c.company, 120),
      product: storedSync(c.product, 120),
      product_category: storedSync(c.productCategory, 120),
      status: (typeof canonStage === "function" ? canonStage(c.status) : (c.status || "With Carrier")),
      detail: storedSync(c.detail, 240),
      app_date: appDate,
      fyc: c.fyc || 0,
      carrier_credits: c.credits || 0,
      case_size: c.size || 0,
      my_share: typeof bvShareFraction === "function" ? bvShareFraction(c.share) : (c.share == null ? 1 : c.share), /* fraction 0..1; stored 50 syncs as 0.5, never rejected by the DB check */
      splits: c.splits || [],
      exam_date: c.exam || null,
      docs_in_cloud: !!c.docs,
      post_delivery_docs: !!c.postDocs,
      funding_source: storedSync(c.funding, 120),
      waiting_on: storedSync(c.waitingOn, 120),
      recurring: !!c.recurring,
      stuck: !!c.stuck,
      archived_at: c.archivedAt || null,
      deleted_at: c.deletedAt || null
    };
    if (!BV.caseStateUnsupported) {
      payload.state = (typeof normCaseState === "function"
        ? normCaseState(c.state) : (c.state || "")) || null;
      payload.commission_timing = ["advance","delivery"].includes(c.commissionTiming) ? c.commissionTiming : "unknown";
      payload.advance_received = c.commissionTiming === "advance"
        ? (c.advanceReceived == null ? null : !!c.advanceReceived) : null;
    }
    return payload;
  }
  // Insert a case row, retrying without state on a pre-0013
  // backend. Resolves {data, payload} — payload is what actually
  // landed, so the base snapshot stays apples-to-apples.
  function insertCaseRow(payload) {
    return sb.from("cases").insert(payload).select("id, updated_at")
      .then(function (r) {
        if (!r.error) return { data: r.data, payload: payload };
        if (("state" in payload || "commission_timing" in payload) && isMissingStateColumn(r.error)) {
          BV.caseStateUnsupported = true;
          var stripped = stripStatePayload(payload);
          return sb.from("cases").insert(stripped).select("id, updated_at")
            .then(function (r2) {
              if (r2.error) throw r2.error;
              return { data: r2.data, payload: stripped };
            });
        }
        /* Duplicate id (Dec 30): the row already exists — my own
           insert landed but the response was lost, or this is a
           stale copy of a saved case. ADOPT the saved row; the
           old upsert fallback overwrote newer saved work. */
        if (r.error.code === "23505" && payload.id) {
          return sb.from("cases").select("*").eq("id", payload.id)
            .then(function (chk) {
              var row = chk.data && chk.data[0];
              if (!row) throw r.error;
              return sb.from("case_tasks").select("*").eq("case_id", payload.id)
                .then(function (tk) {
                  return { data: [{ id: row.id, updated_at: row.updated_at }],
                    payload: payload, adoptedRow: row,
                    adoptedTasks: (tk && tk.data) || [] };
                });
            });
        }
        throw r.error;
      });
  }
  /* BV-24 batch case inserts: new cases land in chunks of 100
     rows per insert call (200 cases = 2 calls, 5,000 = 50), not
     one call per case. Interrupt-safety is client-side:
       * every case carries a stable client-generated uuid (assigned
         at import, or here before the first chunk, and persisted
         to the local cache before any insert), so a retry after a
         lost response or reload re-presents the SAME ids — the
         per-row fallback upserts on id instead of duplicating;
       * a multi-row insert is one statement server-side, so a
         chunk lands whole or not at all;
       * each confirmed chunk seeds the base snapshot immediately,
         so a later failure never re-inserts confirmed rows, and
         the BV-02 pending journal stays dirty until the whole
         sync succeeds, so an interrupted import resumes on the
         next sync/reload with only the unconfirmed rows;
       * a chunk that errors (one poison row must not block the
         other 99) falls back to per-row inserts for that chunk
         only, collects row-level failures by label, and then
         throws so the sync reports failure and retries — progress
         already seeded is kept. */
  var BV_CASE_INSERT_CHUNK = 100;
  function seedInsertedCase(entry, ua, payload) {
    BV.base.cases[entry.c._uuid] = BV.base.cases[entry.c._uuid] ||
      { ua: null, payload: null, tasks: [] };
    BV.base.cases[entry.c._uuid].ua = ua;
    BV.base.cases[entry.c._uuid].payload = payload;
    /* BV-11: no write-ack cursor bump — own echoes re-read. */
  }
  function insertCaseChunk(entries, notes) {
    var payloads = entries.map(function (e) { return e.payload; });
    function settle(rows, landedPayloads) {
      var byId = {};
      (rows || []).forEach(function (row) { if (row && row.id) byId[row.id] = row; });
      var missing = [];
      entries.forEach(function (e, i) {
        var row = byId[e.c._uuid];
        if (row) seedInsertedCase(e, row.updated_at || null, landedPayloads[i]);
        else missing.push(e);
      });
      return missing;
    }
    function perRow(list) {
      var failures = [];
      var chain = Promise.resolve();
      list.forEach(function (e) {
        chain = chain.then(function () {
          return insertCaseRow(e.payload).then(function (r) {
            var ua = (r.data && r.data[0] && r.data[0].updated_at) || null;
            if (r.adoptedRow) {
              var st = caseRowToState(r.adoptedRow, r.adoptedTasks || [],
                todayMidnight());
              var serverPayload = casePayload(
                Object.assign({}, st, { id: e.c.id }),
                r.adoptedRow.board_id, r.adoptedRow.owner_id, todayMidnight());
              adoptRemoteCase(r.adoptedRow, r.adoptedTasks || []);
              if (!payloadEq(serverPayload, e.payload))
                notes.push((e.c.who || "A case") +
                  " already had a newer saved version — the saved version was kept.");
              return;
            }
            seedInsertedCase(e, ua, r.payload);
            e.c.updatedAt = ua || e.c.updatedAt;
          }).catch(function (err) {
            failures.push({ who: e.c.who || "A case", error: err });
          });
        });
      });
      return chain.then(function () {
        if (failures.length) {
          failures.forEach(function (f) {
            notes.push(f.who + " could not be saved yet — it stays pending and will retry on the next sync.");
          });
          var err = failures[0].error || new Error("case insert failed");
          err.bvFailedLabels = failures.map(function (f) { return f.who; });
          throw err;
        }
      });
    }
    if (entries.length === 1) return perRow(entries);
    return sb.from("cases").insert(payloads).select("id, updated_at")
      .then(function (r) {
        if (!r.error) {
          var missing = settle(r.data, payloads);
          /* Insert reported success but the readback is short:
             re-present only the unconfirmed rows (upsert-on-id
             makes this safe if they actually landed). */
          return missing.length ? perRow(missing) : null;
        }
        if (("state" in payloads[0] || "commission_timing" in payloads[0]) &&
            isMissingStateColumn(r.error)) {
          BV.caseStateUnsupported = true;
          var stripped = payloads.map(stripStatePayload);
          return sb.from("cases").insert(stripped).select("id, updated_at")
            .then(function (r2) {
              if (r2.error) return perRow(entries);
              var missing = settle(r2.data, stripped);
              return missing.length ? perRow(missing) : null;
            });
        }
        return perRow(entries);
      });
  }
  function insertCaseRowsBatch(entries, notes) {
    var chain = Promise.resolve();
    for (var i = 0; i < entries.length; i += BV_CASE_INSERT_CHUNK) {
      (function (chunk) {
        chain = chain.then(function () { return insertCaseChunk(chunk, notes); });
      })(entries.slice(i, i + BV_CASE_INSERT_CHUNK));
    }
    return chain;
  }
  // Unguarded case update with the same pre-0013 retry. Resolves
  // {ua, payload}.
  function unguardedCaseUpdate(id, payload) {
    return unguardedUpdate("cases", id, payload)
      .then(function (ua) { return { ua: ua, payload: payload }; })
      .catch(function (err) {
        if (("state" in payload || "commission_timing" in payload) && isMissingStateColumn(err)) {
          BV.caseStateUnsupported = true;
          var stripped = stripStatePayload(payload);
          return unguardedUpdate("cases", id, stripped)
            .then(function (ua) { return { ua: ua, payload: stripped }; });
        }
        throw err;
      });
  }
  function taskPayload(t, caseUuid, owner, pos) {
    return { case_id: caseUuid, owner_id: owner, title: t.t, done: !!t.done, due_date: t.due || null, due_time: t.due && t.dueTime ? t.dueTime : null, reminder_offset_minutes: t.due && t.remind != null ? Number(t.remind) : null, position: pos };
  }
  function taskBaseOf(row) {
    return { id: row.id, ua: row.updated_at || null, title: row.title, done: !!row.done, due: row.due_date || null, dueTime: row.due_time ? String(row.due_time).slice(0, 5) : null, remind: row.reminder_offset_minutes == null ? null : Number(row.reminder_offset_minutes), pos: row.position || 0, label: row.custom_label || null };
  }
  // Base form of a whole task stack. pos is the row's index in the
  // DISPLAYED stack (the position-sorted order rowsToState shows),
  // not the raw server position: two editors inserting at the same
  // index can leave duplicate server positions, and the base must
  // describe "what the server holds for the display to be
  // unchanged" — otherwise the next save would fire phantom
  // position-fix writes for a stack nobody touched. A real reorder
  // changes the indexes and normalizes the server positions then.
  function stackBase(rows) {
    return (rows || []).slice()
      .sort(function (a, b) { return (a.position || 0) - (b.position || 0); })
      .map(function (r, i) { var b = taskBaseOf(r); b.pos = i; return b; });
  }
  function renewalPayload(r, board, owner) {
    return { board_id: board, owner_id: owner, label: r.who, line: r.line || "", carrier: r.carrier || "", renewal_date: r.date, premium: r.premium || 0 };
  }
  function licensePayload(r, board, owner) {
    var lic = licNormLicense(r);
    return { board_id: board, owner_id: owner, state: lic.state,
      expires_on: lic.expires, perpetual: lic.perpetual,
      issued_on: lic.issued, resident_status: lic.resident,
      license_class: lic.licClass, lines: lic.lines, status: lic.status,
      ce_status: lic.ce || "", ce_hours_remaining: lic.ceHours, ce_hours_completed: lic.ceHoursCompleted, ce_due_on: lic.ceDue, ce_completed_on: lic.ceCompletedOn,
      ce_entries: lic.ceEntries,
      finra_registered: lic.finra, training: lic.training,
      renewal_checklist: lic.checklist, appointments: lic.appts };
  }
  // Pre-FIX-009 backend shape, for the sync retry below.
  function licensePayloadLegacy(r, board, owner) {
    var lic = licNormLicense(r);
    var appts = {};
    Object.keys(lic.appts).forEach(function (k) {
      appts[k] = lic.appts[k].status === "active";
    });
    return { board_id: board, owner_id: owner, state: lic.state,
      expires_on: lic.expires, ce_status: lic.ce || "", appointments: appts };
  }
  function eventPayload(e, board, owner, today) {
    var d = new Date(today); d.setDate(d.getDate() + (e.off || 0));
    var date = (typeof e.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(e.date)) ? e.date.slice(0, 10) : isoOf(d);
    return { board_id: board, owner_id: owner, event_date: date, time_text: e.time || "", kind: e.kind || "", title: e.title };
  }
  function payloadEq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  // Build the base snapshot from the rows loadBoard just fetched.
  function buildBase(caseRows, taskRows, renewalRows, licenseRows, eventRows, tombRows) {
    var today = todayMidnight();
    var tasksByCase = {};
    (taskRows || []).forEach(function (t) {
      (tasksByCase[t.case_id] = tasksByCase[t.case_id] || []).push(t);
    });
    var localCases = {};
    (S.cases || []).forEach(function (c) { if (c._uuid) localCases[c._uuid] = c; });
    var base = { cursor: null, cursors: { cases: null, tasks: null, tombs: null },
      cases: {}, renewals: {}, licenses: {}, events: {}, otherTasks: {},
      tombstones: {} };
    (tombRows || []).forEach(function (tb) {
      base.tombstones[tb.case_id] = tb.deleted_at || null;
      if (tb.deleted_at && (!base.cursors.tombs || tb.deleted_at > base.cursors.tombs))
        base.cursors.tombs = tb.deleted_at;
    });
    (caseRows || []).forEach(function (r) {
      var lc = localCases[r.id];
      var stack = stackBase(tasksByCase[r.id] || []);
      base.cases[r.id] = {
        ua: r.updated_at || null,
        payload: lc ? casePayload(lc, r.board_id, r.owner_id, today) : null,
        tasks: stack
      };
      if (r.updated_at) base.cursors.cases = !base.cursors.cases || r.updated_at > base.cursors.cases ? r.updated_at : base.cursors.cases;
    });
    function fill(rows, stateList, keyOf, payloadOf) {
      var byId = {};
      (stateList || []).forEach(function (s) { if (s._id) byId[s._id] = s; });
      (rows || []).forEach(function (r) {
        var ls = byId[r.id];
        base[keyOf][r.id] = { ua: r.updated_at || null, payload: ls ? payloadOf(ls) : null };
      });
    }
    fill(renewalRows, S.renewals, "renewals", function (s) { return renewalPayload(s, BV.boardId, BV.bookOwnerId); });
    fill(licenseRows, S.licenses, "licenses", function (s) { return licensePayload(s, BV.boardId, BV.bookOwnerId); });
    fill(eventRows, S.events, "events", function (s) { return eventPayload(s, BV.boardId, BV.bookOwnerId, today); });
    (taskRows || []).filter(function (t) { return !t.case_id; }).forEach(function (r) {
      base.otherTasks[r.id] = taskBaseOf(r); base.otherTasks[r.id].label = r.custom_label || "Other";
    });
    (taskRows || []).forEach(function (r) {
      if (r.updated_at) base.cursors.tasks = !base.cursors.tasks || r.updated_at > base.cursors.tasks ? r.updated_at : base.cursors.tasks;
    });
    /* Tombstone cursor: newest tombstone seen at load (above);
       pre-0008 fallback is the newest row we did see. */
    if (!base.cursors.tombs)
      base.cursors.tombs = [base.cursors.cases, base.cursors.tasks]
        .filter(Boolean).sort().pop() || null;
    base.cursor = base.cursors.cases;
    BV.base = base;
  }

  function localCase(uuid) {
    return (S.cases || []).find(function (c) { return c._uuid === uuid; }) || null;
  }
  // Match local tasks to base tasks: by server id when the state
  // object kept it, else by (title, position) among the unmatched —
  // the prototype rebuilds task objects in a few flows, and losing
  // the id must degrade to a re-match, never to a duplicate.
  function matchTasks(c, baseTasks) {
    var used = {}, pairs = [], fresh = [];
    var baseById = {};
    (baseTasks || []).forEach(function (bt) { baseById[bt.id] = bt; });
    (c.tasks || []).forEach(function (t, i) {
      var bt = (t._id && baseById[t._id] && !used[t._id]) ? baseById[t._id] : null;
      if (!bt && !t._id) {
        /* Title/position re-match is only for tasks that lost
           their id. A task carrying an id the base does not know
           is a fresh (client-id'd, BV-10) insert, never a rename
           of whatever base row happens to share title+position. */
        bt = (baseTasks || []).find(function (x) {
          return !used[x.id] && x.title === t.t && x.pos === i;
        }) || null;
      }
      if (bt) { used[bt.id] = true; pairs.push({ local: t, base: bt, pos: i }); }
      else fresh.push({ local: t, pos: i });
    });
    var gone = (baseTasks || []).filter(function (bt) { return !used[bt.id]; });
    return { pairs: pairs, fresh: fresh, gone: gone };
  }
  function caseFieldsDirty(c) {
    var b = BV.base && BV.base.cases[c._uuid];
    if (!b) return true;
    return !payloadEq(casePayload(c, BV.boardId, BV.bookOwnerId, todayMidnight()), b.payload);
  }
  function caseTasksDirty(c) {
    var b = BV.base && BV.base.cases[c._uuid];
    if (!b) return true;
    var m = matchTasks(c, b.tasks);
    if (m.fresh.length || m.gone.length) return true;
    return m.pairs.some(function (p) {
      var want = taskPayload(p.local, c._uuid, BV.bookOwnerId, p.pos);
      return want.title !== p.base.title || want.done !== p.base.done ||
             want.due_date !== p.base.due || want.due_time !== (p.base.dueTime || null) || want.reminder_offset_minutes !== (p.base.remind == null ? null : p.base.remind) || want.position !== p.base.pos;
    });
  }
  function caseDirty(c) { return caseFieldsDirty(c) || caseTasksDirty(c); }

  // Adopt a server case row into local state (reconcile): replace
  // the local copy wholesale and re-base it. The caller guarantees
  // the case is not locally dirty.
  function adoptRemoteCase(row, taskRows) {
    var today = todayMidnight();
    var st = caseRowToState(row, taskRows || [], today);
    var existing = localCase(row.id);
    if (existing) {
      st.id = existing.id;
      S.cases[S.cases.indexOf(existing)] = st;
    } else {
      var maxId = (S.cases || []).reduce(function (m, c) { return Math.max(m, c.id || 0); }, 0);
      st.id = maxId + 1;
      S.cases.push(st);
      BV.caseUuid = BV.caseUuid || {};
      BV.caseUuid[st.id] = row.id;
    }
    var stack = stackBase(taskRows || []);
    BV.base.cases[row.id] = {
      ua: row.updated_at || null,
      payload: casePayload(st, BV.boardId, BV.bookOwnerId, today),
      tasks: stack
    };
  }
  function removeLocalCase(uuid) {
    var i = (S.cases || []).findIndex(function (c) { return c._uuid === uuid; });
    if (i >= 0) S.cases.splice(i, 1);
  }

  // Reconcile pull: everything the server has that this session has
  // not seen (rows + tombstones newer than the cursor). Returns
  // {changed, notes} — changed=true means local state moved and the
  // caller should persist + re-render. Any query error (pre-0008
  // backend) skips reconcile for this cycle: the guarded write
  // phase below still protects what it can.
  function reconcile(owner, board) {
    var notes = [];
    var changed = false;
    /* BV-11: one read cursor per table, committed only after the
       rows it covers were adopted/processed (below). A table with
       a deferred row (locally dirty case) does not advance at
       all this cycle, so the next pull re-reads that row instead
       of the cursor having jumped past an unseen teammate edit. */
    return Promise.all([
      sb.from("cases").select("*").eq("board_id", board).gt("updated_at", cursorOf("cases")),
      sb.from("case_tasks").select("*").eq("owner_id", owner).gt("updated_at", cursorOf("tasks")),
      sb.from("case_tombstones").select("*").eq("board_id", board).gt("deleted_at", cursorOf("tombs"))
    ]).then(function (rs) {
      if (rs[0].error || rs[1].error || rs[2].error) throw new Error("reconcile_unavailable");
      var tombs = rs[2].data || [];
      var remoteCases = rs[0].data || [];
      var remoteTasks = rs[1].data || [];

      // 1) Tombstones first: a delete beats any local state.
      // FIX-006: a tombstone whose case was recovered from History
      // is spent — it must never delete the recovered case.
      var seen = { cases: null, tasks: null, tombs: null };
      var deferred = { cases: false, tasks: false };
      function saw(table, ts) {
        if (ts && (!seen[table] || ts > seen[table])) seen[table] = ts;
      }
      tombs.forEach(function (tb) {
        saw("tombs", tb.deleted_at);
        BV.base.tombstones = BV.base.tombstones || {};
        BV.base.tombstones[tb.case_id] = tb.deleted_at || null;
        var lc = localCase(tb.case_id);
        if (lc && caseDirty(lc)) {
          notes.push((tb.case_label || "A case") + " was deleted by " +
            (tb.deleted_by_label || "a teammate") +
            " — your pending edit to it was dropped (deletes win; the deletion is in History).");
        }
        if (lc) { removeLocalCase(tb.case_id); changed = true; }
        delete BV.base.cases[tb.case_id];
      });

      // 2) Remote case rows.
      var adopt = [];
      remoteCases.forEach(function (r) {
        saw("cases", r.updated_at);
        var b = BV.base.cases[r.id];
        if (b && r.updated_at === b.ua) return;      // my own echo
        var lc = localCase(r.id);
        if (b && !lc) return;                        // my pending delete wins (write phase)
        if (lc && caseDirty(lc)) {                   // deferred, not seen-and-dropped:
          deferred.cases = true;                     // next pull adopts it once my
          return;                                    // write lands (BV-11)
        }
        adopt.push(r);
      });

      // 3) Task stacks that moved under cases I have not touched.
      //    Cases I HAVE touched keep their pending diff (it protects
      //    the teammate's rows); their stacks are refreshed AFTER
      //    my writes land (stackRefresh, applied by syncNow).
      var taskCaseIds = {};
      remoteTasks.forEach(function (t) { saw("tasks", t.updated_at); taskCaseIds[t.case_id] = true; });
      var stackRefresh = Object.keys(taskCaseIds).filter(function (cid) {
        if (!BV.base.cases[cid]) return false;
        if (adopt.some(function (r) { return r.id === cid; })) return false;
        var lc = localCase(cid);
        return lc && caseDirty(lc);
      });
      /* Task rows under a locally dirty case are only partly
         adopted post-write (additions); edits/deletes of existing
         rows must be re-read next pull, so hold the tasks cursor. */
      if (stackRefresh.length) deferred.tasks = true;
      var stackFetches = Object.keys(taskCaseIds).filter(function (cid) {
        if (!BV.base.cases[cid]) return false;
        if (adopt.some(function (r) { return r.id === cid; })) return false; // adopted wholesale below
        var lc = localCase(cid);
        return lc && !caseDirty(lc);
      }).map(function (cid) {
        return sb.from("case_tasks").select("*").eq("case_id", cid)
          .then(function (res) { if(res.error)throw res.error; return { cid: cid, rows: res.data || [] }; });
      });

      var adoptFetches = adopt.map(function (r) {
        return sb.from("case_tasks").select("*").eq("case_id", r.id)
          .then(function (res) { if(res.error)throw res.error; return { row: r, rows: res.data || [] }; });
      });

      return Promise.all(adoptFetches.concat(stackFetches)).then(function (got) {
        got.forEach(function (g) {
          if (g.row) { adoptRemoteCase(g.row, g.rows); changed = true; return; }
          var fresh = stackBase(g.rows);
          var lc = localCase(g.cid);
          if (lc && !payloadEq(fresh, BV.base.cases[g.cid].tasks)) {
            lc.tasks = g.rows.slice()
              .sort(function (a, b) { return a.position - b.position; }).map(taskRowToState);
            BV.base.cases[g.cid].tasks = fresh;
            changed = true;
          }
        });
        /* Commit read progress only now that adoption succeeded,
           and never past a deferred row (BV-11). */
        if (!deferred.cases) commitCursor("cases", seen.cases);
        if (!deferred.tasks) commitCursor("tasks", seen.tasks);
        commitCursor("tombs", seen.tombs);
        return { changed: changed, notes: notes, stackRefresh: stackRefresh };
      });
    });
  }

  // Post-write stack refresh for cases that were dirty during
  // reconcile: adopt ONLY the server task rows this session has
  // never seen (a teammate's additions). Existing rows are left
  // exactly as the write phase left them — content refresh for
  // those waits for a board reload, and their guards stay honest.
  function refreshStacks(caseIds) {
    return Promise.all((caseIds || []).map(function (cid) {
      return sb.from("case_tasks").select("*").eq("case_id", cid).then(function (res) {
        if (res.error || !res.data) return;
        var lc = localCase(cid);
        var b = BV.base.cases[cid];
        if (!lc || !b) return;
        var known = {};
        b.tasks.forEach(function (bt) { known[bt.id] = true; });
        var fresh = stackBase(res.data);
        fresh.forEach(function (fb) {
          if (known[fb.id]) return;
          var row = res.data.find(function (r) { return r.id === fb.id; });
          lc.tasks.push(taskRowToState(row));
          fb.pos = lc.tasks.length - 1; // base pos = display index (stackBase doctrine)
          b.tasks.push(fb);
          /* No cursor commit here (BV-11): this partial read must
             not jump the tasks cursor past rows it did not adopt. */
        });
      });
    })).then(function () { return null; });
  }

  // Guarded update of one existing row. Resolves 'ok' (with the new
  // updated_at), 'conflict' (guard missed — someone wrote first),
  // or 'error' (the guard itself failed, e.g. pre-0008 backend).
  function guardedUpdate(table, id, ua, payload) {
    if (!ua) return Promise.resolve({status:"error",error:new Error("missing row version")});
    var q = sb.from(table).update(payload).eq("id", id).eq("updated_at", ua);
    return q.select("id, updated_at").then(function (r) {
      if (r.error) return { status: "error", error: r.error };
      if (r.data && r.data.length === 1) return { status: "ok", ua: r.data[0].updated_at || null };
      return { status: "conflict" };
    });
  }
  function unguardedUpdate(table, id, payload) {
    return Promise.reject(new Error("Guarded write failed; refusing unversioned overwrite"));
  }
  /* BV-10: client-generated task ids. A new task gets its server
     id BEFORE the insert, so a slow/failed/repeated save retries
     the same row identity instead of inserting a twin. */
  function bvNewTaskId() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) { /* fall through: serialization still protects */ }
    return null;
  }
  /* Insert task rows (ids already assigned where possible).
     A duplicate-key error means a prior attempt actually landed
     (lost response): adopt the rows that exist, insert only the
     missing ones, and verify every row landed — zero-row or
     short inserts throw instead of being marked saved (BV-13). */
  function insertTaskRows(rows, owner) {
    return sb.from("case_tasks").insert(rows).select("*").then(function (r) {
      if (!r.error) {
        if (!r.data || r.data.length < rows.length) {
          var e = new Error("short task insert: " +
            ((r.data || []).length) + " of " + rows.length);
          e.code = "BV_ZERO_ROW";
          throw e;
        }
        return r.data;
      }
      if (r.error.code !== "23505") throw r.error;
      return sb.from("case_tasks").select("*").eq("owner_id", owner)
        .then(function (chk) {
          if (chk.error) throw chk.error;
          var have = {};
          (chk.data || []).forEach(function (row) { have[row.id] = row; });
          var missing = rows.filter(function (row) { return !row.id || !have[row.id]; });
          var landed = rows.filter(function (row) { return row.id && have[row.id]; })
            .map(function (row) { return have[row.id]; });
          if (!missing.length) return landed;
          return sb.from("case_tasks").insert(missing).select("*")
            .then(function (r2) {
              if (r2.error) throw r2.error;
              if (!r2.data || r2.data.length < missing.length) {
                var e2 = new Error("short task insert on retry");
                e2.code = "BV_ZERO_ROW";
                throw e2;
              }
              return landed.concat(r2.data);
            });
        });
    });
  }

  // Per-case task sync: only this case's differing task rows are
  // written — inserts for new tasks, guarded updates for changed
  // ones, deletes for removed ones. A teammate's tasks on OTHER
  // cases (or other rows of this one) are never touched.
  function syncCaseTasks(c, owner, notes) {
    var b = BV.base.cases[c._uuid];
    if (!b) return Promise.resolve();
    if (!caseTasksDirty(c)) return Promise.resolve();
    var m = matchTasks(c, b.tasks);
    var chain = Promise.resolve();
    m.gone.forEach(function (bt) {
      chain = chain.then(function () {
        /* Guarded delete (Dec 30): only delete the version this
           session saw. A teammate edit since base keeps the task. */
        var q = sb.from("case_tasks").delete().eq("id", bt.id);
        if (bt.ua) q = q.eq("updated_at", bt.ua);
        return q.select("id").then(function (r) {
          if (r.error) throw r.error;
          if (r.data && r.data.length) return;
          return sb.from("case_tasks").select("*").eq("id", bt.id)
            .then(function (chk) {
              var row = chk.data && chk.data[0];
              if (!row) return; /* already gone */
              bt.restored = true;
              bt.ua = row.updated_at || null;
              Object.assign(bt, taskBaseOf(row), { pos: c.tasks.length });
              c.tasks.push(taskRowToState(row));
              notes.push("A task on " + (c.who || "a case") +
                " had a newer saved change — it was kept instead of your delete.");
              renderAll();
            });
        });
      });
    });
    m.pairs.forEach(function (p) {
      var want = taskPayload(p.local, c._uuid, owner, p.pos);
      if (want.title === p.base.title && want.done === p.base.done &&
          want.due_date === p.base.due && want.due_time === (p.base.dueTime || null) && want.reminder_offset_minutes === (p.base.remind == null ? null : p.base.remind) && want.position === p.base.pos) return;
      chain = chain.then(function () {
        return guardedUpdate("case_tasks", p.base.id, p.base.ua, want).then(function (g) {
          if (g.status === "conflict") {
            /* BV-13 + conflict (Dec 30): a guard miss is either a
               teammate edit (row exists — three-way merge, saved
               value wins a same-field clash, with a note) or a
               teammate delete (zero rows — reconcile locally). */
            return sb.from("case_tasks").select("*").eq("id", p.base.id)
              .then(function (chk) {
                if (chk.error) throw chk.error;
                if (!chk.data || chk.data.length === 0) {
                  var li = (c.tasks || []).indexOf(p.local);
                  if (li >= 0) c.tasks.splice(li, 1);
                  var bi = b.tasks.indexOf(p.base);
                  if (bi >= 0) b.tasks.splice(bi, 1);
                  p.reconciledGone = true;
                  notes.push("A task on " + (c.who || "a case") +
                    " was deleted by a teammate — your pending edit to it was dropped.");
                  try { localSave(); } catch (e) { /* cache best-effort */ }
                  renderAll();
                  return;
                }
                var row = chk.data[0];
                var serverWant = { case_id: c._uuid, owner_id: owner,
                  title: row.title, done: !!row.done,
                  due_date: row.due_date || null,
                  due_time: row.due_time ? String(row.due_time).slice(0, 5) : null,
                  reminder_offset_minutes: row.reminder_offset_minutes == null
                    ? null : Number(row.reminder_offset_minutes),
                  position: row.position || 0 };
                var baseWant = { case_id: c._uuid, owner_id: owner,
                  title: p.base.title, done: !!p.base.done,
                  due_date: p.base.due || null,
                  due_time: p.base.dueTime || null,
                  reminder_offset_minutes: p.base.remind == null ? null : p.base.remind,
                  position: p.base.pos };
                var m = bvMergeFields(baseWant, want, serverWant);
                /* Mutate want in place: the settle step below
                   re-bases from it. */
                Object.assign(want, m.payload);
                bvApplyTaskShape(p.local, { title: want.title,
                  done: want.done, due: want.due_date,
                  dueTime: want.due_time,
                  remind: want.reminder_offset_minutes,
                  label: p.local.label || null });
                notes.push("A task on " + (c.who || "a case") +
                  (m.conflicts.length
                    ? " had a newer saved change — the saved version was kept over your edit to the same field."
                    : " had a newer saved change — your edit was merged with it."));
                if (payloadEq(m.payload, serverWant)) {
                  p.base.ua = row.updated_at || null;
                  p.local._ua = p.base.ua;
                  renderAll();
                  return;
                }
                return guardedUpdate("case_tasks", p.base.id,
                    row.updated_at, m.payload).then(function (g2) {
                  if (g2.status === "ok") { p.base.ua = g2.ua; p.local._ua = g2.ua; return; }
                  if (g2.status === "error")
                    return unguardedUpdate("case_tasks", p.base.id, m.payload)
                      .then(function (ua) { p.base.ua = ua; p.local._ua = ua; });
                  p.reconciledGone = true; /* raced again: re-read next sync */
                  notes.push("A task on " + (c.who || "a case") +
                    " changed again while saving — the newest saved version will be kept.");
                });
              });
          }
          if (g.status === "error") {
            return unguardedUpdate("case_tasks", p.base.id, want)
              .then(function (ua) { p.base.ua = ua; });
          }
          p.base.ua = g.ua; /* BV-11: no read-cursor bump on write ack */
        }).then(function () {
          if (p.reconciledGone) return;
          p.base.title = want.title; p.base.done = want.done;
          p.base.due = want.due_date; p.base.dueTime = want.due_time; p.base.remind = want.reminder_offset_minutes; p.base.pos = want.position;
        });
      });
    });
    if (m.fresh.length) {
      chain = chain.then(function () {
        /* BV-10: stamp the server id on the local task BEFORE
           inserting, and persist it, so any overlapping/repeated
           save (or a reload mid-insert) retries this same row
           instead of creating a duplicate. Rows are matched back
           by id, not title — same-title tasks stay distinct. */
        var rows = m.fresh.map(function (f) {
          if (!f.local._id) f.local._id = bvNewTaskId();
          var row = taskPayload(f.local, c._uuid, owner, f.pos);
          if (f.local._id) row.id = f.local._id;
          return row;
        });
        bvPersistCandidate();
        return insertTaskRows(rows, owner).then(function (landed) {
          landed.forEach(function (row) {
            if (!b.tasks.some(function (bt) { return bt.id === row.id; }))
              b.tasks.push(taskBaseOf(row));
            var lc = (c.tasks || []).find(function (t) { return t._id === row.id; }) ||
              (c.tasks || []).find(function (t) { return !t._id && t.t === row.title; });
            if (lc) { lc._id = row.id; lc._ua = row.updated_at || null; }
          });
        });
      });
    }
    return chain.then(function () {
      if (m.gone.length) {
        var goneIds = {};
        m.gone.forEach(function (bt) { if (!bt.restored) goneIds[bt.id] = true; });
        b.tasks = b.tasks.filter(function (bt) { return !goneIds[bt.id]; });
      }
    });
  }

  /* BV-10: ONE active sync at a time. A save that lands while a
     sync is in flight (its insert still pending, _id not yet
     stamped back) must not start a second sync that re-diffs the
     same fresh task and inserts a twin. Extra requests coalesce
     into exactly one rerun after the active sync settles, which
     picks up whatever changed during it (pendingGen/BV-02 keeps
     the journal dirty until a rerun actually succeeds). */
  function syncNow() {
    if(isolationLocked || !BV.user || !BV.boardId)return Promise.resolve();
    var epoch=isolationEpoch;
    if (BV.syncInFlight) {
      BV.syncQueued = true;
      return BV.syncInFlight;
    }
    var run = syncNowOnce();
    BV.syncInFlight = run.then(function () {
      if(epoch!==isolationEpoch)return;
      BV.syncInFlight = null;
      if (BV.syncQueued) {
        BV.syncQueued = false;
        return syncNow();
      }
    }, function () {
      if(epoch!==isolationEpoch)return;
      BV.syncInFlight = null;
      if (BV.syncQueued) {
        BV.syncQueued = false;
        return syncNow();
      }
    });
    return BV.syncInFlight;
  }
  function syncNowOnce() {
    var epoch=isolationEpoch;
    if (isolationLocked || !BV.boardId || !BV.user) return Promise.resolve();
    if (BV.role === "viewer") return Promise.resolve(); // read-only; RLS refuses too
    if (!BV.base) return Promise.resolve();              // no load yet — nothing to diff against
    setPill("Syncing…", false);
    // Rows are written under the BOOK OWNER's id (sharing, 0007):
    // an editor's saves land in the owner's book, and the RLS
    // WITH CHECK (book_role(owner_id) in owner/editor) validates
    // exactly that.
    var owner = BV.bookOwnerId, board = BV.boardId, today = todayMidnight();
    var syncGen = BV.pendingGen || 0;
    var notes = BV.pendingNotes || [];
    BV.pendingNotes = [];
    var pendingRefresh = [], recovery;
    try { recovery=bvRecoveryStart(S); }
    catch(e){BV.syncError=true;setPill("Local recovery storage full — sync stopped",true);return Promise.resolve();}
    return resolveBook().then(function(member){ assertEpoch(epoch);
      assertEpoch(epoch);
      var actualOwner=member?member.book_id:BV.user.id, actualRole=member?(member.role||"viewer"):"owner";
      if(actualOwner!==owner || actualRole!==BV.role){
        finishTransition(isolationSession,BV.user.id,board);
        throw Error("Book access changed");
      }
      return reconcile(owner,board);
    },function(e){
      if(epoch===isolationEpoch)isolationUnverified();
      throw e;
    }).then(function (rec) { assertEpoch(epoch);
      notes = notes.concat(rec.notes);
      pendingRefresh = rec.stackRefresh || [];
      if (rec.changed) {
        try { localSave(); } catch (e) { /* cache is best-effort */ }
        renderAll();
      }
      var chain = Promise.resolve();

      // ------------------------------------------ case field writes
      var labelNums = [];
      var newCaseEntries = [];   /* BV-24: batched below */
      var assignedUuid = false;
      (S.cases || []).forEach(function (c) {
        if (!c._uuid) { c._uuid = crypto.randomUUID(); assignedUuid = true; }
        var payload = casePayload(c, board, owner, today);
        if (payload.label_number != null) labelNums.push(payload.label_number);
        var b = BV.base.cases[c._uuid];
        if (b && payloadEq(payload, b.payload)) return;   // untouched — never written
        if (!b) {
          if (BV.base.tombstones && BV.base.tombstones[c._uuid]) {
            removeLocalCase(c._uuid);
            notes.push((c.who || "A case") + " was deleted by a teammate — it was not brought back.");
            renderAll();
            return;
          }
          newCaseEntries.push({ c: c, payload: payload }); return;
        }
        chain = chain.then(function () { assertEpoch(epoch);
          return guardedUpdate("cases", c._uuid, b.ua, payload).then(function (g) { assertEpoch(epoch);
            if (g.status === "ok") {
              b.ua = g.ua; b.payload = payload;
              c.updatedAt = g.ua || c.updatedAt;
              return;
            }
            if (g.status === "error") {
              // Guard unusable (pre-0008 backend) or pre-0013
              // state column: write plainly, retrying without
              // state when that is what the backend rejected.
              return unguardedCaseUpdate(c._uuid, payload).then(function (r) { assertEpoch(epoch);
                b.ua = r.ua; b.payload = r.payload;
              });
            }
            /* Conflict (Dec 30): a newer saved write landed first.
               THREE-WAY merge against base — fields only I changed
               still apply, fields only they changed survive, a
               field both changed keeps the SAVED value with a
               note. Never an unguarded overwrite: that reversed a
               teammate's (or my other device's) saved work. */
            return sb.from("cases").select("*").eq("id", c._uuid).then(function (chk) { assertEpoch(epoch);
              if (chk.error) throw chk.error;
              if (!chk.data || chk.data.length === 0) {
                // Deleted remotely without a tombstone we saw
                // (pre-0008 delete): drop the local copy.
                removeLocalCase(c._uuid);
                delete BV.base.cases[c._uuid];
                notes.push((c.who || "A case") + " was deleted by a teammate — your pending edit to it was dropped.");
                renderAll();
                return;
              }
              var row = chk.data[0];
              var serverState = caseRowToState(row, [], today);
              serverState.id = c.id;
              var serverPayload = casePayload(serverState, board, owner, today);
              var m = bvMergeFields(b.payload, payload, serverPayload);
              function adopt(payloadToAdopt, ua) {
                var st = caseRowToState(
                  Object.assign({}, row, payloadToAdopt), [], today);
                var keepTasks = c.tasks, keepId = c.id;
                Object.assign(c, st);
                c.id = keepId; c._uuid = row.id; c.tasks = keepTasks;
                c.updatedAt = ua || row.updated_at || undefined;
                b.ua = ua || row.updated_at || null;
                b.payload = payloadToAdopt;
                renderAll();
              }
              if (m.conflicts.length)
                notes.push((c.who || "A case") + " had a newer saved change — the saved version was kept over your edit to the same field.");
              else
                notes.push((c.who || "A case") + " had a newer saved change — your edit was merged with it.");
              if (payloadEq(m.payload, serverPayload)) {
                adopt(serverPayload, row.updated_at);
                return;
              }
              return guardedUpdate("cases", c._uuid, row.updated_at, m.payload)
                .then(function (g2) { assertEpoch(epoch);
                  if (g2.status === "ok") { adopt(m.payload, g2.ua); return; }
                  if (g2.status === "error")
                    return unguardedCaseUpdate(c._uuid, m.payload)
                      .then(function (r) { assertEpoch(epoch); adopt(r.payload, r.ua); });
                  /* Raced again: keep the newest saved version. */
                  return sb.from("cases").select("*").eq("id", c._uuid)
                    .then(function (chk2) { assertEpoch(epoch);
                      var row2 = chk2.data && chk2.data[0];
                      if (chk2.error) throw chk2.error;
                      if (!row2) { notes.push("Case disappeared during a second concurrent save — local candidate retained for review."); removeLocalCase(c._uuid); delete BV.base.cases[c._uuid]; renderAll(); return; }
                      var st2 = caseRowToState(row2, [], today);
                      st2.id = c.id;
                      adopt(casePayload(st2, board, owner, today), row2.updated_at);
                      notes.push((c.who || "A case") + " changed again while saving — the newest saved version was kept.");
                    });
                });
            });
          });
        });
      });

      // BV-24: persist freshly assigned uuids BEFORE inserting, so
      // a reload mid-import re-presents the same ids (no duplicate
      // rows), then insert new cases in chunks. Enqueued after the
      // existing-case updates above and before task writes, whose
      // steps read the base entries the inserts seed.
      if (assignedUuid) bvPersistCandidate();
      if (newCaseEntries.length) {
        chain = chain.then(function () { assertEpoch(epoch);
          return insertCaseRowsBatch(newCaseEntries, notes);
        });
      }

      // Other/custom-label tasks (outside pipeline): case_id null.
      (function () {
        var baseOther = BV.base.otherTasks || (BV.base.otherTasks = {});
        var seen = {};
        (S.otherTasks || []).forEach(function (t, i) {
          var want = { case_id: null, owner_id: owner, title: t.t, done: !!t.done,
            due_date: t.due || null, due_time: t.due && t.dueTime ? t.dueTime : null, reminder_offset_minutes: t.due && t.remind != null ? Number(t.remind) : null, position: i, custom_label: t.label || "Other" };
          if (t._id && baseOther[t._id]) {
            seen[t._id] = true;
            var b = baseOther[t._id];
            if (b.title === want.title && b.done === want.done && b.due === want.due_date && (b.dueTime || null) === want.due_time && (b.remind == null ? null : b.remind) === want.reminder_offset_minutes && (b.label || "Other") === want.custom_label) return;
            chain = chain.then(function () { assertEpoch(epoch);
              /* Guarded (Dec 30): this path was unguarded, so a
                 stale device overwrote newer saved tasks. */
              return guardedUpdate("case_tasks", t._id, b.ua, want).then(function (g) { assertEpoch(epoch);
                function settle(row, label) {
                  baseOther[t._id] = taskBaseOf(row); t._ua = row.updated_at;
                  baseOther[t._id].label = row.custom_label || label;
                }
                if (g.status === "ok") {
                  settle(Object.assign({}, want,
                    { id: t._id, updated_at: g.ua }), want.custom_label);
                  return;
                }
                if (g.status === "error")
                  return unguardedUpdate("case_tasks", t._id, want)
                    .then(function (ua) { assertEpoch(epoch);
                      settle(Object.assign({}, want,
                        { id: t._id, updated_at: ua }), want.custom_label);
                    });
                return sb.from("case_tasks").select("*").eq("id", t._id)
                  .then(function (chk) { assertEpoch(epoch);
                    if (chk.error) throw chk.error;
                    var row = chk.data && chk.data[0];
                    if (!row) {
                      /* BV-13: deleted remotely; reconcile locally. */
                      var li = (S.otherTasks || []).indexOf(t);
                      if (li >= 0) S.otherTasks.splice(li, 1);
                      delete baseOther[t._id];
                      notes.push("A task was deleted by a teammate — your pending edit to it was dropped.");
                      try { localSave(); } catch (e) { /* cache best-effort */ }
                      renderAll();
                      return;
                    }
                    var serverWant = { case_id: null, owner_id: owner,
                      title: row.title, done: !!row.done,
                      due_date: row.due_date || null,
                      due_time: row.due_time ? String(row.due_time).slice(0, 5) : null,
                      reminder_offset_minutes: row.reminder_offset_minutes == null
                        ? null : Number(row.reminder_offset_minutes),
                      position: row.position || 0,
                      custom_label: row.custom_label || "Other" };
                    var baseWant = { case_id: null, owner_id: owner,
                      title: b.title, done: !!b.done, due_date: b.due || null,
                      due_time: b.dueTime || null,
                      reminder_offset_minutes: b.remind == null ? null : b.remind,
                      position: b.pos || 0,
                      custom_label: b.label || "Other" };
                    var m = bvMergeFields(baseWant, want, serverWant);
                    notes.push(m.conflicts.length
                      ? "A task had a newer saved change — the saved version was kept over your edit to the same field."
                      : "A task had a newer saved change — your edit was merged with it.");
                    function adoptMerged(ua) {
                      bvApplyTaskShape(t, { title: m.payload.title,
                        done: m.payload.done, due: m.payload.due_date,
                        dueTime: m.payload.due_time,
                        remind: m.payload.reminder_offset_minutes,
                        label: m.payload.custom_label });
                      settle(Object.assign({}, m.payload,
                        { id: t._id, updated_at: ua }), m.payload.custom_label);
                      renderAll();
                    }
                    if (payloadEq(m.payload, serverWant)) {
                      adoptMerged(row.updated_at); return;
                    }
                    return guardedUpdate("case_tasks", t._id,
                        row.updated_at, m.payload).then(function (g2) { assertEpoch(epoch);
                      if (g2.status === "ok") { adoptMerged(g2.ua); return; }
                      if (g2.status === "error")
                        return unguardedUpdate("case_tasks", t._id, m.payload)
                          .then(adoptMerged);
                      notes.push("A task changed again while saving — the newest saved version will be kept.");
                    });
                  });
              });
            });
          } else {
            /* BV-10: fresh other-task (or one whose client id was
               stamped by an earlier failed/overlapping attempt but
               never landed in base) — insert under that same id. */
            chain = chain.then(function () { assertEpoch(epoch);
              if (!t._id) t._id = bvNewTaskId();
              var row = Object.assign({}, want);
              if (t._id) row.id = t._id;
              bvPersistCandidate();
              return insertTaskRows([row], owner).then(function (landed) { assertEpoch(epoch);
                var r0 = landed[0];
                t._id = r0.id; t._ua = r0.updated_at;
                baseOther[t._id] = taskBaseOf(r0);
                baseOther[t._id].label = r0.custom_label || want.custom_label;
                /* Duplicate-id adopt (Dec 30): if the row that
                   already existed differs, it is the saved truth —
                   adopt it instead of diffing against it next sync
                   and overwriting it. */
                if (r0.title !== want.title || !!r0.done !== want.done) {
                  bvApplyTaskShape(t, { title: r0.title, done: r0.done,
                    due: r0.due_date,
                    dueTime: r0.due_time ? String(r0.due_time).slice(0, 5) : null,
                    remind: r0.reminder_offset_minutes,
                    label: r0.custom_label || want.custom_label });
                  notes.push("A task already had a newer saved version — the saved version was kept.");
                  renderAll();
                }
              });
            });
          }
        });
        Object.keys(baseOther).forEach(function (id) {
          if (seen[id] || (S.otherTasks || []).some(function (t) { return t._id === id; })) return;
          chain = chain.then(function () { assertEpoch(epoch);
            var bt = baseOther[id];
            var q = sb.from("case_tasks").delete().eq("id", id);
            if (bt && bt.ua) q = q.eq("updated_at", bt.ua);
            return q.select("id").then(function (r) { assertEpoch(epoch);
              if (r.error) throw r.error;
              if (r.data && r.data.length) { delete baseOther[id]; return; }
              return sb.from("case_tasks").select("*").eq("id", id)
                .then(function (chk) { assertEpoch(epoch);
                  var row = chk.data && chk.data[0];
                  if (!row) { delete baseOther[id]; return; }
                  baseOther[id] = taskBaseOf(row);
                  baseOther[id].label = row.custom_label || "Other";
                  S.otherTasks.push(taskRowToState(row));
                  notes.push("A task had a newer saved change — it was kept instead of your delete.");
                  renderAll();
                });
            });
          });
        });
      })();

      // ------------------------------------------ case deletions
      var localIds = {};
      (S.cases || []).forEach(function (c) { localIds[c._uuid] = true; });
      Object.keys(BV.base.cases).forEach(function (uuid) {
        if (localIds[uuid]) return;
        var gone = BV.base.cases[uuid];
        chain = chain.then(function () { assertEpoch(epoch);
          if(!gone.ua) throw new Error("Missing case version; delete stopped");
          return sb.rpc("bv_delete_case_atomic",{
            p_board:board,p_case:uuid,p_expected:gone.ua,
            p_tasks:(gone.tasks||[]).map(function(t){return {id:t.id,ua:t.ua};})
          }).then(function(r){ assertEpoch(epoch);
            if(r.error)throw r.error;
            if(r.data==="conflict"){
              return sb.from("cases").select("*").eq("id",uuid).then(function(chk){ assertEpoch(epoch);
                if(chk.error||!chk.data||!chk.data[0])throw new Error("Delete conflict requires reload");
                return sb.from("case_tasks").select("*").eq("case_id",uuid).then(function(tk){ assertEpoch(epoch);
                  if(tk.error)throw tk.error;
                  adoptRemoteCase(chk.data[0],tk.data||[]);
                  notes.push("Case or tasks changed since delete decision — saved case kept; local delete retained for review.");
                  renderAll();
                });
              });
            }
            if(r.data!=="deleted"&&r.data!=="already_deleted")throw new Error("Delete not acknowledged");
            BV.base.tombstones[uuid]=new Date().toISOString();
            delete BV.base.cases[uuid];
            // Keep the local deletion stash until journal completion; it can
            // include edits not yet synced, unlike the canonical tombstone.
            var stash=JSON.parse(localStorage.getItem(cacheKey("bvDeletedSnapshots"))||"{}");
            if(stash[uuid] && !payloadEq(casePayload(stash[uuid],board,owner,today),gone.payload))
              notes.push("Deleted case had local-only fields; review copy retained.");
            if(stash[uuid] && !payloadEq((stash[uuid].tasks||[]).map(bvTaskShape),
                (gone.tasks||[]).map(function(t){return {title:t.title,done:!!t.done,due:t.due||null,dueTime:t.dueTime||null,remind:t.remind==null?null:Number(t.remind),label:t.label||null};})))
              notes.push("Deleted case had local-only tasks; review copy retained.");
            delete stash[uuid];if(gone.payload)delete stash[gone.payload.label];
            localStorage.setItem(cacheKey("bvDeletedSnapshots"),JSON.stringify(stash));
          });
        });
      });

      // ------------------------------------------ task row writes
      // One chain step per case, and the step reads the base at
      // EXECUTION time — a brand-new case's base entry is seeded by
      // its insert step earlier in this same chain.
      (S.cases || []).forEach(function (c) {
        chain = chain.then(function () { assertEpoch(epoch); return syncCaseTasks(c, owner, notes); });
      });

      // --------------------------- renewals / licenses / events
      function syncSet(stateList, baseMap, table, payloadOf, stateOf) {
        var label = table.slice(0, -1);
        (stateList || []).forEach(function (s) {
          var payload = payloadOf(s);
          var b = s._id ? baseMap[s._id] : null;
          if (b && payloadEq(payload, b.payload)) return;
          if (!b) {
            chain = chain.then(function () { assertEpoch(epoch);
              /* Existed on the server (_ua stamped) but not in
                 base: it was deleted remotely — never resurrect. */
              if (s._id && s._ua) {
                var li = stateList.indexOf(s);
                if (li >= 0) stateList.splice(li, 1);
                notes.push("A " + label + " entry was deleted by a teammate — your pending edit to it was dropped.");
                renderAll();
                return;
              }
              var insertPayload = s._id
                ? Object.assign({}, payload, { id: s._id }) : payload;
              return sb.from(table).insert(insertPayload).select("id, updated_at")
                .then(function (r) { assertEpoch(epoch);
                  if (r.error && r.error.code === "23505" && s._id) {
                    /* Already landed (lost response) or a teammate
                       row: adopt the saved row, never overwrite. */
                    return sb.from(table).select("*").eq("id", s._id)
                      .then(function (chk) { assertEpoch(epoch);
                        var row = chk.data && chk.data[0];
                        if (!row) throw r.error;
                        var serverPayload = payloadOf(stateOf(row));
                        Object.assign(s, stateOf(row));
                        baseMap[row.id] = { ua: row.updated_at || null,
                          payload: serverPayload };
                        if (!payloadEq(serverPayload, payload))
                          notes.push("A " + label + " entry already had a newer saved version — the saved version was kept.");
                        renderAll();
                        return { data: [], error: null, adopted: true };
                      });
                  }
                  if (r.error && table === "licenses") {
                    return sb.from(table)
                      .insert(licensePayloadLegacy(s, board, owner))
                      .select("id, updated_at");
                  }
                  return r;
                })
                .then(function (r) { assertEpoch(epoch);
                  if (r.adopted) return;
                  if (r.error) throw r.error;
                  var row = r.data && r.data[0];
                  if (row) {
                    s._id = row.id; s._ua = row.updated_at || null;
                    baseMap[row.id] = { ua: row.updated_at || null, payload: payload };
                  }
                });
            });
            return;
          }
          chain = chain.then(function () { assertEpoch(epoch);
            return guardedUpdate(table, s._id, b.ua, payload).then(function (g) { assertEpoch(epoch);
              if (g.status === "ok") {
                b.ua = g.ua; b.payload = payload; s._ua = g.ua; return;
              }
              if (g.status === "error" && table === "licenses") {
                return unguardedUpdate(table, s._id,
                  licensePayloadLegacy(s, board, owner)).then(function (ua) { assertEpoch(epoch);
                  b.ua = ua; b.payload = payload; s._ua = ua;
                });
              }
              if (g.status === "error")
                return unguardedUpdate(table, s._id, payload).then(function (ua) { assertEpoch(epoch);
                  b.ua = ua; b.payload = payload; s._ua = ua;
                });
              /* Conflict: three-way merge, saved wins same-field. */
              return sb.from(table).select("*").eq("id", s._id)
                .then(function (chk) { assertEpoch(epoch);
                  if (chk.error) throw chk.error;
                  var row = chk.data && chk.data[0];
                  if (!row) {
                    var li = stateList.indexOf(s);
                    if (li >= 0) stateList.splice(li, 1);
                    delete baseMap[s._id];
                    notes.push("A " + label + " entry was deleted by a teammate — your pending edit to it was dropped.");
                    renderAll();
                    return;
                  }
                  var serverPayload = payloadOf(stateOf(row));
                  var m = bvMergeFields(b.payload, payload, serverPayload);
                  notes.push(m.conflicts.length
                    ? "A " + label + " entry had a newer saved change — the saved version was kept over your edit to the same field."
                    : "A " + label + " entry had a newer saved change — your edit was merged with it.");
                  function adoptMerged(ua) {
                    Object.assign(s, stateOf(
                      Object.assign({}, row, m.payload)));
                    s._ua = ua;
                    b.ua = ua; b.payload = m.payload;
                    renderAll();
                  }
                  if (payloadEq(m.payload, serverPayload)) {
                    adoptMerged(row.updated_at || null); return;
                  }
                  return guardedUpdate(table, s._id, row.updated_at, m.payload)
                    .then(function (g2) { assertEpoch(epoch);
                      if (g2.status === "ok") { adoptMerged(g2.ua); return; }
                      if (g2.status === "error")
                        return unguardedUpdate(table, s._id, m.payload)
                          .then(adoptMerged);
                      notes.push("A " + label + " entry changed again while saving — the newest saved version will be kept.");
                    });
                });
            });
          });
        });
        var keep = {};
        (stateList || []).forEach(function (s) { if (s._id) keep[s._id] = true; });
        Object.keys(baseMap).forEach(function (id) {
          if (keep[id]) return;
          chain = chain.then(function () { assertEpoch(epoch);
            var bt = baseMap[id];
            var q = sb.from(table).delete().eq("id", id);
            if (bt && bt.ua) q = q.eq("updated_at", bt.ua);
            return q.select("id").then(function (r) { assertEpoch(epoch);
              if (r.error) throw r.error;
              if (r.data && r.data.length) { delete baseMap[id]; return; }
              return sb.from(table).select("*").eq("id", id)
                .then(function (chk) { assertEpoch(epoch);
                  var row = chk.data && chk.data[0];
                  if (!row) { delete baseMap[id]; return; }
                  baseMap[id] = { ua: row.updated_at || null,
                    payload: payloadOf(stateOf(row)) };
                  stateList.push(stateOf(row));
                  notes.push("A " + label + " entry had a newer saved change — it was kept instead of your delete.");
                  renderAll();
                });
            });
          });
        });
      }
      syncSet(S.renewals, BV.base.renewals, "renewals",
        function (s) { return renewalPayload(s, board, owner); },
        renewalRowToState);
      syncSet(S.licenses, BV.base.licenses, "licenses",
        function (s) { return licensePayload(s, board, owner); },
        licenseRowToState);
      syncSet(S.events, BV.base.events, "events",
        function (s) { return eventPayload(s, board, owner, today); },
        function (r) { return eventRowToState(r, today); });
      // Keep the server-side label counter ahead of anything
      // created here, so VA-created cases never collide on numbers
      // (forward-only — the one guarded spot Phase 1 already had).
      var maxLabel = labelNums.reduce(function (m, n) { return Math.max(m, n); }, 0);
      if (maxLabel > 0) {
        chain = chain.then(function () { assertEpoch(epoch);
          return sb.from("boards")
            .update({ label_counter: maxLabel })
            .eq("id", board).lt("label_counter", maxLabel)
            .then(function () { assertEpoch(epoch); /* best effort */ });
        });
      }
      return chain;
    }).then(function () { assertEpoch(epoch);
      // Stacks that were dirty during reconcile get their
      // post-write refresh (teammates' added tasks appear now).
      if (pendingRefresh.length) {
        return refreshStacks(pendingRefresh).then(function () { assertEpoch(epoch);
          try { localSave(); } catch (e) { /* best-effort */ }
          renderAll();
        });
      }
    }).then(function () { assertEpoch(epoch);
      bvPersistCandidate(); /* Do not clear pending if cache write fails. */
      bvPersistBase(); /* conflict base for the next reopen */
      bvRecoveryFinish(recovery, notes);
      if((BV.pendingGen||0)!==syncGen){
        // A newer edit may have hit storage failure while this run awaited I/O.
        // Its now-persisted candidate must have a durable dirty marker too.
        localStorage.setItem(bvPendingKey(),String(BV.pendingGen));
        BV.syncQueued=true;
      }
      unsavedMemory=false;
      bvClearPending(syncGen); /* BV-02 */
      BV.syncError = false;
      BV.lastSyncNotes = notes;
      notes.forEach(function (n) { console.warn("[BookView] sync note:", n); });
      var hasReview=bvRecoveryEntries().length>0;
      setPill(hasReview ? "Sync review needed — open History" : "Saved to cloud ✓", false);
      var history=document.getElementById("bvHistoryBack");
      if(history&&history.classList.contains&&history.classList.contains("open"))window.bvHistoryOpen();
    }).catch(function (e) {
      if(epoch!==isolationEpoch)return;
      BV.syncError = true;
      BV.lastSyncNotes = notes;
      setPill("Sync error — working locally, will retry", true);
      console.error("[BookView] sync failed");
    });
  }

  // ------------------------------------------------------------ overrides
  var localSave = window.save;
  window.save = function () {
    /* BV-14: read-only sessions never persist local state — not
       to the cloud and not to the scoped cache either. (loadBoard
       caches the server board via localSave directly; that path
       is untouched.) A mutator that slips past the guards still
       cannot corrupt the cached counts. */
    if (isolationLocked || !BV.user || !BV.boardId || BV.role === "viewer" || BV.offline) return;
    unsavedMemory=true;
    try { bvMarkPending(); bvPersistCandidate(); unsavedMemory=false; }
    catch(e){setPill("Local edits not saved — storage unavailable; keep this tab open and retry",true);return;}
    bvSampleRefresh(); // keep the sample-book bar honest as cases change
    clearTimeout(BV.syncTimer);
    BV.syncTimer = setTimeout(syncNow, 900);
  };

  var localHandleAI = window.handleAI;
  // FIX-017 + BV-22: EVERY failed Vera message keeps its own
  // retry entry (text + idempotency key), addressed by a numeric
  // id baked into its Try again / Use built-in help buttons.
  // The old single lastCloudMiss meant the first button resent
  // whichever message failed LAST. Entries are one-shot (a retry
  // that fails again registers a fresh entry), are not consumed
  // while another send is in flight, and clear on sign-out
  // (supportReset) so a different account never inherits them.
  var veraMisses = {};
  var veraMissSeq = 0;
  var pendingSendKey = "";
  function bvIdemKey() {
    return (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : "k-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }
  function bvVeraMiss(v, key) {
    var id = ++veraMissSeq;
    veraMisses[id] = { text: v, key: key || "" };
    return id;
  }
  function bvVeraMissTake(id) {
    if (id == null) { /* legacy no-arg button: most recent entry */
      var ids = Object.keys(veraMisses);
      if (!ids.length) return null;
      id = ids[ids.length - 1];
    }
    var miss = veraMisses[id] || null;
    if (miss) delete veraMisses[id];
    return miss ? { id: id, text: miss.text, key: miss.key } : null;
  }
  window.bvRetryVera = function (id) {
    if (window.__bvVeraInFlight) return; /* entry stays for later */
    var miss = bvVeraMissTake(id);
    if (!miss) return;
    var inp = document.getElementById("aiText");
    var draft = inp ? inp.value : "";
    if (inp) inp.value = miss.text;
    pendingSendKey = miss.key;
    try { window.sendAI(); } catch (e) { /* sendAI surfaces its own errors */ }
    if (inp && draft && draft !== miss.text) {
      if (!inp.value) inp.value = draft; /* newer composer draft survives */
      else if (inp.value === miss.text) {
        /* Send was not consumed (early return): keep the retry
           entry and give the composer back to the draft. */
        veraMisses[miss.id] = { text: miss.text, key: miss.key };
        pendingSendKey = "";
        inp.value = draft;
      }
    }
  };
  window.bvBuiltInHelp = function (id) {
    var miss = bvVeraMissTake(id);
    if (!miss) return;
    botPlain("Answering with the built-in assistant:");
    localHandleAI(miss.text);
  };
  window.demoTopUp = function () {
    botPlain("Top-ups are 500 Vera tasks for $10 and open when billing switches on — for now, Vera tasks refill each month to your plan\u2019s allowance (Solo 1,000, Office 2,500 pooled, Enterprise 1,000 per seat pooled) and unused ones bank.");
  };

  // FIX-019 (Phase 2, Dec 12 2026): a stale session is not Vera
  // being unreachable. Pure classifier — HTTP 401, or an
  // unauthorized / session_not_found error, means the sign-in
  // expired and the honest next step is signing in again, not
  // "try again in a moment" forever. jwt-expired spellings ride
  // along because PostgREST (support send) reports expiry that
  // way (PGRST301) instead of with a status. Everything else —
  // 403, 5xx, timeouts, invoke_failed — is NOT an auth expiry and
  // keeps the existing honest copy.
  function bvAuthExpired(status, err, code) {
    if (status === 401) return true;
    return [err, code].some(function (v) {
      var s = String(v || "").toLowerCase();
      return s === "unauthorized" ||
        s.indexOf("session_not_found") >= 0 ||
        s.indexOf("jwt expired") >= 0 ||
        s === "pgrst301";
    });
  }
  // The plain re-sign-in prompt, in Vera's panel where the user is
  // already looking. bvSignOut() signs out and reloads to the gate.
  function bvAuthExpiredMsg(extra) {
    botMsg("Your sign-in expired — sign in again to keep using Vera." +
      (extra ? " " + extra : "") +
      '<br><button class="okbtn" onclick="bvSignOut()">Sign in again</button>');
  }

  function invokeVA(body, timeoutMs) {
    var invoked;
    try { invoked = sb.functions.invoke(CFG.VA_FUNCTION || "va", { body: body }); }
    catch (e) { invoked = Promise.reject(e); }
    var call = Promise.resolve(invoked)
      .then(function (res) {
        if (!res.error) return res.data;
        var ctx = res.error && res.error.context;
        if (ctx && typeof ctx.json === "function") {
          return ctx.json().then(function (body) {
            // Log status + code: handler errors carry {error},
            // platform gateway rejections carry {code,message}
            // (Deploy 5 fix2: ES256 user JWT vs verify_jwt — the
            // gateway code is the diagnosis, never swallow it).
            console.warn("[BookView] Vera call failed:",
              (ctx.status || "?") + " " +
              ((body && (body.error || body.code)) || "invoke_failed"));
            // FIX-019: carry status/code through (error string
            // unchanged for existing consumers) so callers can
            // tell a 401 stale session from a cloud failure.
            return body && body.error
              ? Object.assign({}, body,
                  { status: ctx.status || null, code: body.code || null })
              : { error: "invoke_failed", status: ctx.status || null,
                  code: (body && body.code) || null };
          }).catch(function () {
            return { error: "invoke_failed",
              status: (ctx && ctx.status) || null, code: null };
          });
        }
        return { error: "invoke_failed",
          status: (res.error && res.error.status) || null,
          code: (res.error && res.error.code) || null };
      })
      .catch(function () { return { error: "invoke_failed" }; });
    if (!timeoutMs) return call;
    // A hung cloud call must surface as an honest, retryable
    // failure (FIX-017), not an eternal "…".
    return Promise.race([call, new Promise(function (resolve) {
      setTimeout(function () { resolve({ error: "invoke_timeout" }); }, timeoutMs);
    })]);
  }

  // Deploy 5 (FIX-015): research answers carry citations. Render
  // answer text escaped (model/source text is never trusted HTML),
  // line breaks preserved, and https URLs linkified so sources are
  // one tap away. Non-research answers render identically to before,
  // minus the old raw-HTML passthrough.
  function bvAnswerHTML(text) {
    return esc(text)
      .replace(/https:\/\/[^\s<]+/g, function (url) {
        var trail = "";
        while (/[.,;:!?)]$/.test(url)) {
          trail = url.slice(-1) + trail;
          url = url.slice(0, -1);
        }
        return '<a href="' + url + '" target="_blank" ' +
          'rel="noopener noreferrer">' + url + "</a>" + trail;
      })
      .replace(/\n/g, "<br>");
  }

  function applyBalance(bal) {
    if (bal && typeof bal.tasks_left === "number") {
      S.vaCredits = bal.tasks_left;
      renderCredits();
    }
  }

  // Vera-quality (Dec 8, 2026): capture the recent transcript BEFORE
  // the new message is appended, and send it with the draft request.
  // The va function used to receive only the latest message, so Vera
  // never saw her own previous questions and one-word answers to them
  // ("yes", "new one", a bare label) arrived context-free. The server
  // re-redacts every history turn before the model sees it, so sending
  // the raw on-screen text here does not weaken the no-PII pass.
  function collectVAHistory() {
    var el = document.getElementById("chat");
    if (!el) return [];
    return Array.prototype.slice.call(el.children)
      .filter(function (node) {
        return node.classList && node.classList.contains("msg");
      })
      .map(function (node) {
        return {
          role: node.classList.contains("user") ? "user" : "assistant",
          text: (typeof window.bvCleanFreeText === "function" ? window.bvCleanFreeText((node.textContent || "").replace(/\s+/g, " ").trim()).text : "")
        };
      })
      .filter(function (t) { return t.text && t.text !== "…"; })
      .slice(-12);
  }


  /* PII/label logic: shared module app/bookview-pii.js, loaded by
     app/index.html before this file. The *Cloud duplicates that
     lived here are deleted; window.bvRedactFullNames/bvPIIHit are
     the one implementation. Fail closed if it did not load. */
  window.sendAI = function () {
    // In-flight guard: a chip double-tap or a second Enter/send
    // while Vera is still answering must not fire a second cloud
    // call (double charge / duplicate draft). The flag is set
    // before the viewer/guardrail early returns (which reset it)
    // and cleared in a finally once the cloud call settles, so
    // Try again after a failure is never blocked. chipSend in
    // index.html checks the same flag before touching the composer.
    if (window.__bvVeraInFlight) return;
    var inp = document.getElementById("aiText");
    var rawV = (inp.value || "").trim();
    if (!window.BV_PII_READY || typeof window.bvRedactFullNames !== "function"
        || typeof window.bvCleanFreeText !== "function") {
      botPlain("⛔ I can't take that right now — BookView's privacy check didn't load. Reload the page and try again.");
      return;
    }
    if (typeof window.bvTextTooLong === "function" && window.bvTextTooLong(rawV)) {
      botPlain("That message is too long for Vera (8,000 characters max) — shorten it or split it into parts. Nothing was sent.");
      return;
    }
    var cleaned = window.bvCleanFreeText(rawV);
    var v = cleaned.text;
    var nameShortened = cleaned.shortened;
    // Send ends dictation immediately (Muse behavior), cloud
    // path included: snapshot is taken above, now kill mic/
    // socket/buffers so late Deepgram final+interim callbacks
    // cannot refill the composer after send or draft confirm.
    if (typeof window.bvVoiceStopForSend === "function")
      window.bvVoiceStopForSend("vera");
    if (!v) return;
    window.__bvVeraInFlight = true;
    var thinking = null, sendKey = "";
    try {
    var history = collectVAHistory();
    inp.value = "";
    // Sanitize BEFORE bubble/history/storage: identifiers are
    // stripped, names shortened, ordinary note proceeds.
    if (!v.replace(/\[removed\]/g,"").replace(/[^A-Za-z0-9]/g,"")) {
      botPlain("I removed the identifier and there was no note left to save. Add the prospect details without the identifier itself.");
      window.__bvVeraInFlight = false;
      return;
    }
    userMsg(v);
    if (cleaned.kinds.length)
      botPlain("🔒 I removed " + cleaned.kinds.join(", ") + " before saving — BookView does not store client identifiers.");
    else if (nameShortened)
      botPlain("🔒 I shortened that full name to a label — BookView only keeps first name and initials.");

    // Sharing: a viewer is read-only — Vera makes no changes and
    // spends no tasks for them (the va function refuses server-side
    // too; this is the friendly front door of the same rule).
    if (BV.role === "viewer") {
      botPlain("You have view-only access to this book, so I can't change it for you. If you need to make changes, ask the book's owner for editor access.");
      window.__bvVeraInFlight = false;
      return;
    }

    botPlain("…");
    thinking = chat.lastChild;
    // FIX-002: tell the server which drafts are on screen so a new
    // fact about the same case amends the open draft (one card per
    // case) instead of leaving a stale card behind.
    var openDraftIds = (window.__bvOpenDraftIds && window.__bvOpenDraftIds()) || [];
    sendKey = pendingSendKey || bvIdemKey();
    pendingSendKey = "";
    return invokeVA({ action: "draft", message: v, history: history, open_draft_ids: openDraftIds, idempotency_key: sendKey }, 60000).then(function (data) {
      if (thinking && thinking.parentNode) thinking.remove();
      if (!data || data.error) {
        // FIX-019: stale session first — retrying can never fix a
        // 401, so don't offer Try again / built-in help for it.
        if (data && bvAuthExpired(data.status, data.error, data.code)) {
          bvAuthExpiredMsg();
          return;
        }
        if (data && data.error === "out_of_tasks") {
          applyBalance(data.balance);
          botPlain("You're out of Vera tasks. Your board works as normal — tasks only cover Vera. They refill next month to your plan\u2019s allowance (Solo 1,000, Office 2,500 pooled, Enterprise 1,000 per seat pooled); unused ones bank.");
          return;
        }
        // Genuinely not configured: the built-in assistant answers,
        // and says that is what is happening.
        if (data && data.error === "va_not_configured") {
          botPlain("Cloud Vera isn't switched on yet — answering with the built-in assistant.");
          localHandleAI(v);
          return;
        }
        // FIX-017: a cloud failure/timeout is NOT Vera failing to
        // understand. Say so plainly, offer a retry, and only use
        // the built-in assistant if the agent asks for it.
        if (/^(vera_busy|rate_limited|daily_limit|vera_cost_cap|draft_in_progress)$/.test(data.error)) {
          var busyMiss = bvVeraMiss(v, sendKey); /* BV-22 */
          botMsg(bvAnswerHTML(data.message || "Vera is busy right now — nothing was charged.") +
            '<br><button class="okbtn" onclick="bvRetryVera(' + busyMiss + ')">Try again</button>');
          return;
        }
        var missId = bvVeraMiss(v, sendKey); /* BV-22 */
        botMsg("I couldn't reach Vera just now — try again in a moment." +
          '<br><button class="okbtn" onclick="bvRetryVera(' + missId + ')">Try again</button> ' +
          '<button class="okbtn" onclick="bvBuiltInHelp(' + missId + ')">Use built-in help</button>');
        return;
      }
      if (data.idempotent_replay && data.status && /^(cancelled|expired|superseded)$/.test(data.status)) {
        botPlain("That draft is no longer open — send the message again.");
        return;
      }
      applyBalance(data.balance);
      if (data.redactions && data.redactions.length) {
        var kinds = data.redactions.map(function (f) { return f.kind.replace(/_/g, " "); }).join(", ");
        botPlain("🔒 Before anything was sent, I stripped: " + kinds + ". BookView is built not to store or send client identifiers.");
      }
      var act = data.action || {};
      // Batch 1: a clarification is Vera asking a question back —
      // no draft exists (draft_id is null), nothing to confirm.
      // It renders exactly like an answer.
      if (act.type === "answer" || data.clarification) {
        botMsg(bvAnswerHTML((act.payload && act.payload.text) || "Done."));
        return;
      }
      // FIX-002: the server amended this fact into an open draft and
      // superseded the old one — drop its card without applying it;
      // the merged draft below is the one card for the case.
      if (data.superseded_draft_id && window.__bvDiscardDraft) {
        window.__bvDiscardDraft(data.superseded_draft_id);
      }
      if (!data.draft_id) {
        // Defensive (Batch 1): a non-answer with no draft must never
        // reach the confirm path. Show whatever text came back.
        botMsg(bvAnswerHTML((act.payload && act.payload.text) || act.summary || "Done."));
        return;
      }
      var payload = act.payload || {};
      // A merged (compound) draft carries its steps in
      // payload.actions; key the card by the first step's case so
      // the registry still treats it as that case's one open card.
      var labelSource = (act.type === "compound" &&
          Array.isArray(payload.actions) && payload.actions.length)
        ? (payload.actions[0].payload || {})
        : payload;
      var draftLabel = labelSource.label ||
        (labelSource.first
          ? labelSource.first + " " + (labelSource.middle_initial ? labelSource.middle_initial + ". " : "") +
            (labelSource.last_initial || "") + "."
          : "");
      // Dec 16 stress fix: a Confirm that fails on the wire
      // (502/offline/timeout) or on a stale session used to strand
      // the still-pending server draft — card consumed, tray never
      // refreshed, nothing to tap until reload. The card is now
      // re-rendered as the retry surface and the tray refreshed
      // either way. Retries reuse one idempotency key, so a
      // confirm that actually landed before the failure replays
      // instead of applying twice. A server-side refusal (expired
      // / already settled) does NOT restore the card — the tray
      // refresh is the truth there.
      var draftSummary = "<b>Vera draft:</b> " + bvPlainDraftSummary(act);
      // Deploy 4 verify flags: wherever the server attached them
      // (response / action / payload), they render on the card.
      var draftFlags = (typeof draftFlagsOf === "function")
        ? draftFlagsOf(data, act, payload) : [];
      var confirmKey = bvIdemKey();
      var showDraftCard = function () {
        draftCard(draftSummary, confirmDraft, {
          flags: draftFlags,
          key: draftLabel && window.draftKeyForLabel ? draftKeyForLabel(draftLabel) : undefined,
          label: draftLabel || undefined,
          draftId: data.draft_id,
          expiresAt: data.expires_at || data.draft_expires_at || undefined,
          onCancel: function () {
            invokeVA({ action: "cancel", draft_id: data.draft_id })
              .then(function () { drLoad(); });
          }
        });
      };
      var restoreDraftCard = function () {
        showDraftCard();
        drRefreshCardExpiry(data.draft_id);
      };
      var confirmDraft = function () {
        return invokeVA({ action: "confirm", draft_id: data.draft_id, idempotency_key: confirmKey }, 60000).then(function (res) {
          if (res && res.ok) {
            // Read-back (Deploy 4): show the server's old -> new
            // confirmation in full; never truncate it.
            var applied = res.applied || res.readback || res.summary || "Saved.";
            if (res.applied && res.readback &&
                String(res.applied).indexOf(String(res.readback)) < 0) {
              applied += "\n" + res.readback;
            }
            if (Array.isArray(res.changes) && res.changes.length) {
              applied += "\n" + res.changes.map(function (ch) {
                return typeof ch === "string" ? ch
                  : (ch && (ch.text || ch.summary)) || "";
              }).filter(Boolean).join("\n");
            }
            botPlain(applied);
            applyBalance(res.balance);
            loadBoard();
            drLoad();
            // A confirmed draft may have written a notebook note
            // ("remember…") — refresh the list behind the chat.
            window.bvRefreshNotebook();
          } else if (res && bvAuthExpired(res.status, res.error, res.code)) {
            // FIX-019: confirm hit a stale session — nothing saved.
            bvAuthExpiredMsg("Nothing was saved.");
            restoreDraftCard();
          } else if (res && /^invoke_/.test(res.error || "")) {
            botPlain("I couldn't reach Vera just now — try again in a moment. " +
              "Your draft is still here; tap Confirm to retry.");
            restoreDraftCard();
          } else {
            botPlain(res && res.error === "owner_only"
              ? "Only the book owner can change who has access. Nothing was written."
              : res && (res.error === "draft_expired" || res.error === "draft_not_pending")
              ? "That draft is no longer open, so nothing was written. Ask Vera again and confirm the new draft."
              : "Couldn't save that. Nothing was written — try again in a moment.");
            drLoad();
          }
        });
      };
      showDraftCard();
      // A new draft refreshes the tray (and stamps the card with
      // the row's real expiry) instead of waiting for a reload.
      drRefreshCardExpiry(data.draft_id);
    }).catch(function (e) {
      // Never leave Vera stuck on "…" (AJ, Dec 14 2026): any
      // client-side failure surfaces honestly with a retry.
      console.error("[BookView] Vera send failed client-side", e);
      if (thinking && thinking.parentNode) thinking.remove();
      var glitchMiss = bvVeraMiss(v, sendKey); /* BV-22 */
      botMsg("Something glitched on this device before Vera could answer — nothing was charged." +
        '<br><button class="okbtn" onclick="bvRetryVera(' + glitchMiss + ')">Try again</button>');
    }).finally(function () {
      window.__bvVeraInFlight = false;
    });
    } catch (e) {
      // A synchronous failure before the cloud call must not
      // wedge the guard shut for the rest of the session.
      window.__bvVeraInFlight = false;
      throw e;
    }
  };


  // Plain-language draft summary (Dec 16, 2026): the card shows
  // what Vera will do in words an agent uses — never an internal
  // action slug (a summary-less restore_case used to read exactly
  // that). Server summaries are already plain; this is the
  // fallback when one is missing, built from the payload label.
  function bvPlainDraftSummary(act) {
    act = act || {};
    var s = String(act.summary || "").trim();
    if (s) return s;
    var payload = act.payload || {};
    var label = payload.label ||
      (payload.first ? payload.first + " " +
        (payload.middle_initial ? payload.middle_initial + ". " : "") +
        (payload.last_initial || "") + "." : "");
    var verbs = {
      create_case: "Add a case", move_case: "Move a case",
      rename_case: "Rename a case", update_case: "Update a case",
      archive_case: "Archive a case", delete_case: "Delete a case (recoverable)",
      restore_case: "Bring a case back", recover_case: "Recover a removed case",
      add_task: "Add a task", complete_task: "Complete a task",
      update_task: "Update a task", delete_task: "Delete a task",
      add_license: "Add a license", update_license: "Update a license",
      delete_license: "Remove a license",
      add_appointment: "Add an appointment",
      update_appointment: "Update an appointment",
      delete_appointment: "Remove an appointment",
      set_renewal_checklist: "Update a renewal checklist",
      schedule_event: "Add a calendar event",
      update_event: "Update a calendar event",
      delete_event: "Delete a calendar event",
      add_note: "Save a notebook note", edit_note: "Edit a notebook note",
      remove_note: "Remove a notebook note",
      add_renewal: "Add a renewal", update_renewal: "Update a renewal",
      delete_renewal: "Delete a renewal",
      manage_options: "Change a dropdown list",
      support_draft: "Message BookView Support",
      invite_member: "Invite a member",
      set_member_role: "Change a member's role",
      revoke_member: "Remove a member's access",
      import_cases: "Import cases", compound: "Make these changes"
    };
    var verb = verbs[act.type] || "Make this change";
    return label ? verb + ": " + (window.bvLabel ? bvLabel(label) : label) : verb;
  }
  window.bvPlainDraftSummary = bvPlainDraftSummary;

  // ------------------------------------------------- dropdown options
  // FIX-008 (Deploy 2): per-book customized dropdown lists in
  // public.book_options (owner_id pk, options jsonb). Only lists the
  // agent actually customized are stored; everything else resolves
  // to the canonical seeds in app.html. Members read, owner/editor
  // write, viewer read-only (RLS backstops all three). Graceful
  // absence: pre-migration the query errors and seeds simply apply.
  window.bvVocabReadOnly = function () { return BV.role === "viewer"; };
  function bvVocabLoad() {
    if (!BV.bookOwnerId) return Promise.resolve(false);
    return sb.from("book_options").select("options")
      .eq("owner_id", BV.bookOwnerId).maybeSingle()
      .then(function (res) {
        if (res.error) return false; // table not there yet: seeds
        if (res.data && typeof vocabCleanCustom === "function") {
          vocabCustom = vocabCleanCustom(res.data.options || {});
          try { localStorage.setItem(cacheKey("bvVocabOptions"), JSON.stringify(vocabCustom)); } catch (e) {}
          if (typeof sheetEditing !== "undefined" && sheetEditing) renderSheet();
        }
        return true;
      })
      .catch(function () { return false; });
  }
  window.bvVocabPersist = function (custom) {
    if (!BV.bookOwnerId || BV.role === "viewer") return Promise.resolve(false);
    return sb.from("book_options")
      .upsert({ owner_id: BV.bookOwnerId, options: custom || {} },
              { onConflict: "owner_id" })
      .then(function (res) {
        if (res.error) console.warn("[BookView] options save failed", res.error);
        return !res.error;
      })
      .catch(function (e) {
        console.warn("[BookView] options save failed", e);
        return false;
      });
  };

  // ------------------------------------------------- drafts tray
  // Dec 16, 2026 (live-test FIX): drafts awaiting the agent were
  // only visible as cards in the chat stream — scroll away or
  // reload and they were effectively lost (and Vera's context
  // could not read most of them). The tray lists every pending,
  // unexpired draft for this book with its full summary and
  // Confirm / Cancel, reusing the exact va confirm/cancel flow
  // the chat card uses. Summaries only — the action payload (which
  // can carry a member-invite email) is never selected. Viewers
  // see no tray (drafts are writes). Expired drafts never list:
  // expiry is 30 minutes and stale rows stay 'pending' in the
  // table, so the expires_at filter is the truth.
  var DR = { rows: [], open: false, bound: false, busy: false, seq: 0 };
  function drEl(id) { return document.getElementById(id); }
  function drBind() {
    if (DR.bound) return;
    var toggle = drEl("vaDraftsToggle");
    if (!toggle) return;
    DR.bound = true;
    toggle.addEventListener("click", function () {
      DR.open = !DR.open;
      drApplyOpen();
    });
  }
  function drApplyOpen() {
    var section = drEl("vaDrafts");
    var body = drEl("vaDraftsBody");
    var toggle = drEl("vaDraftsToggle");
    if (body) body.hidden = !DR.open;
    if (section) section.classList.toggle("open", DR.open);
    if (toggle) toggle.setAttribute("aria-expanded",
      DR.open ? "true" : "false");
  }
  function drWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "";
    var mins = Math.max(0, Math.round((d - Date.now()) / 60000));
    return mins <= 1 ? "expires in about a minute"
      : "expires in " + mins + " min";
  }
  function drMetaText(row) {
    return (row.source === "patrol" ? "From Vera's patrol · " : "") +
      drWhen(row.expires_at);
  }
  function drRender() {
    var section = drEl("vaDrafts");
    var body = drEl("vaDraftsBody");
    var count = drEl("vaDraftsCount");
    if (!section || !body) return;
    drBind();
    if (!DR.rows.length || BV.role === "viewer") {
      // Clear stale rows too: a hidden tray must not keep settled
      // drafts' Confirm buttons sitting in the DOM.
      section.hidden = true;
      body.textContent = "";
      if (count) count.textContent = "";
      return;
    }
    section.hidden = false;
    drApplyOpen();
    if (count) count.textContent = "· " + DR.rows.length + " waiting";
    body.textContent = "";
    DR.rows.forEach(function (row) {
      var wrap = document.createElement("div");
      wrap.className = "va-draft-row";
      wrap.setAttribute("data-draft-id", row.id);
      var text = document.createElement("div");
      text.className = "va-draft-text";
      text.textContent = String(row.summary || "Draft waiting for your review")
        .replace(/\s*⚠ Check:[\s\S]*$/, "");
      wrap.appendChild(text);
      var meta = document.createElement("div");
      meta.className = "va-draft-meta";
      meta.textContent = drMetaText(row);
      wrap.appendChild(meta);
      var acts = document.createElement("div");
      acts.className = "va-draft-acts";
      var ok = document.createElement("button");
      ok.type = "button"; ok.className = "ok"; ok.textContent = "Confirm";
      ok.disabled = DR.busy;
      ok.addEventListener("click", function () { drConfirm(row); });
      var no = document.createElement("button");
      no.type = "button"; no.className = "quiet"; no.textContent = "Cancel";
      no.disabled = DR.busy;
      no.addEventListener("click", function () { drCancel(row); });
      acts.appendChild(ok); acts.appendChild(no);
      wrap.appendChild(acts);
      body.appendChild(wrap);
    });
  }
  function drLoad() {
    if (!BV.bookOwnerId || BV.role === "viewer") {
      DR.rows = []; drRender(); return Promise.resolve(false);
    }
    // Refreshes now fire from several places (panel open, new
    // draft, confirm failure, expiry tick) — only the latest
    // load may render, so a slow stale response can't resurrect
    // a settled draft or drop a fresh one.
    var seq = ++DR.seq;
    return sb.from("va_drafts")
      .select("id,summary,source,created_at,expires_at,typ:action->>type")
      .eq("owner_id", BV.bookOwnerId)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: true })
      .limit(20)
      .then(function (res) {
        if (seq !== DR.seq) return false;
        DR.rows = (!res.error && Array.isArray(res.data)) ? res.data.filter(function (r) { return r.typ !== "answer" && String(r.summary || "").trim(); }) : [];
        drRender();
        return !res.error;
      })
      .catch(function () {
        if (seq !== DR.seq) return false;
        DR.rows = []; drRender(); return false;
      });
  }
  window.bvRefreshDrafts = function () { return drLoad(); };
  // Refresh the tray and stamp the chat card for this draft with
  // the row's real expires_at (the draft response has none).
  function drRefreshCardExpiry(draftId) {
    return drLoad().then(function () {
      if (!window.__bvSetDraftExpiry) return;
      var row = DR.rows.filter(function (r) { return r.id === draftId; })[0];
      if (row) window.__bvSetDraftExpiry(draftId, row.expires_at);
    });
  }
  // Dec 16 stress fix: expiry copy used to be computed once at
  // load and never tick — "expires in 25 min" sat frozen and a
  // draft expiring under an open panel stayed listed and
  // confirmable. Every 30s (visible tab only): chat-card
  // countdowns re-render, tray meta updates in place (buttons
  // are NOT rebuilt, so a tap in flight is never disturbed),
  // and any row past expiry triggers a reload that drops it.
  function drTick() {
    if (document.hidden) return;
    if (window.__bvTickDraftExpiry) window.__bvTickDraftExpiry();
    if (!DR.rows.length) return;
    var now = Date.now();
    var expired = DR.rows.some(function (r) {
      return new Date(r.expires_at) - now <= 0;
    });
    if (expired) { drLoad(); return; }
    var body = drEl("vaDraftsBody");
    if (!body) return;
    DR.rows.forEach(function (row) {
      var wrap = body.querySelector(
        '[data-draft-id="' + String(row.id).replace(/"/g, "") + '"]');
      var meta = wrap && wrap.querySelector(".va-draft-meta");
      if (meta) meta.textContent = drMetaText(row);
    });
  }
  window.__bvDraftTick = drTick;
  setInterval(drTick, 30000);
  // Sign-out / book switch: one book's waiting drafts never
  // linger into the next session (same rule as nbReset/dgReset).
  function drReset() {
    DR.seq++;
    DR.rows = [];
    DR.busy = false;
    drRender();
  }
  function drConfirm(row) {
    if (DR.busy) return;
    DR.busy = true; drRender();
    invokeVA({ action: "confirm", draft_id: row.id,
               idempotency_key: bvIdemKey() }, 60000)
      .then(function (res) {
        DR.busy = false;
        if (res && res.ok) {
          if (window.__bvDiscardDraft) window.__bvDiscardDraft(row.id);
          botPlain(res.applied || res.readback || res.summary || "Saved.");
          applyBalance(res.balance);
          loadBoard();
        } else if (res && bvAuthExpired(res.status, res.error, res.code)) {
          bvAuthExpiredMsg("Nothing was saved.");
        } else if (res && /^invoke_/.test(res.error || "")) {
          // Dec 16 stress fix: a wire failure is not an expiry —
          // say so, and the refreshed row below stays confirmable.
          botPlain("I couldn't reach Vera just now — try again in a moment. " +
            "Nothing was written; the draft is still waiting in Drafts above.");
        } else {
          botPlain("Couldn't save that draft — it may have expired. " +
            "Nothing was written.");
        }
        drLoad();
      })
      .catch(function () {
        DR.busy = false;
        botPlain("I couldn't reach Vera just now — try again in a moment.");
        drLoad();
      });
  }
  function drCancel(row) {
    if (DR.busy) return;
    DR.busy = true; drRender();
    invokeVA({ action: "cancel", draft_id: row.id })
      .then(function () {
        DR.busy = false;
        if (window.__bvDiscardDraft) window.__bvDiscardDraft(row.id);
        botPlain("Cancelled — nothing was saved.");
        drLoad();
      })
      .catch(function () { DR.busy = false; drLoad(); });
  }

  // ------------------------------------------------- Vera's patrol digest
  // Deploy 5 (FIX-016 B5): background Vera patrols the book daily
  // and stores a "needs you" digest (vera_digests + vera_digest_items
  // snapshots over persistent vera_attention_items). This layer only
  // renders the latest digest and routes the agent's decisions:
  //   * Confirm on a pre-drafted task -> existing va confirm flow
  //     (draft -> confirm; the patrol never wrote the task itself).
  //   * Dismiss / Snooze -> va digest_state (owner/editor server-side).
  //   * Opening the panel marks headline items seen (va digest_seen),
  //     which clears the nav badge. Carried items never badge.
  // Viewers read the digest; no controls render for them and the va
  // function refuses their writes server-side too.
  // Graceful absence: pre-migration the query errors, the card and
  // badge stay hidden, and Vera chat is unaffected. All digest text
  // reaches the DOM via textContent — never innerHTML.
  var DG = {
    digest: null,     // latest vera_digests row
    items: [],        // [{rank, disposition, severity, text, item}]
    loading: null,
    busy: false,
    open: false,      // Phase 2 Batch 1: strip expanded? (default no)
    bound: false,
    seenSentFor: null // digest id already marked seen this session
  };

  function dgEl(id) { return document.getElementById(id); }
  function dgReadOnly() { return BV.role === "viewer"; }
  function dgErr(msg) {
    var e = dgEl("vaDigestErr");
    if (!e) return;
    e.textContent = msg || "";
    e.className = "va-digest-err" + (msg ? " show" : "");
  }
  function dgUnseenCount() {
    return DG.items.filter(function (row) {
      return row.disposition === "headline" && row.item &&
        row.item.status === "active" && !row.item.seen_at;
    }).length;
  }
  function dgBadgeRender() {
    var tab = dgEl("tab-tasks");
    if (!tab) return;
    var badge = tab.querySelector(".va-badge");
    var n = 0;
    try { (S.cases || []).forEach(function (c) { if (!c.archivedAt && !c.deletedAt) (c.tasks || []).forEach(function (t) { if (!t.done) n++; }); }); (S.otherTasks || []).forEach(function (t) { if (!t.done) n++; }); } catch (e) {}
    if (!n) {
      if (badge) badge.remove();
      tab.setAttribute("aria-label", "Tasks");
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "va-badge";
      tab.appendChild(badge);
    }
    badge.textContent = n > 9 ? "9+" : String(n);
    tab.setAttribute("aria-label",
      "Tasks — " + n + " pending task" + (n === 1 ? "" : "s"));
  }
  function dgBtn(label, cls, fn) {
    var b = document.createElement("button");
    b.type = "button";
    if (cls) b.className = cls;
    b.textContent = label;
    b.disabled = DG.busy;
    b.addEventListener("click", fn);
    return b;
  }
  // Phase 2 Batch 1 (audit Top 10 #1): the digest is a collapsed
  // one-line strip ("Needs you · N") expanding on tap, so opening
  // Vera lands on chat ready to type — the badge already did the
  // alerting. DG.open survives re-renders (busy/action refreshes)
  // and resets to collapsed on every panel open (wrapper below).
  // Seen/snooze/dismiss/confirm behavior is unchanged.
  function dgApplyOpen() {
    var section = dgEl("vaDigest");
    var body = dgEl("vaDigestBody");
    var toggle = dgEl("vaDigestToggle");
    if (body) body.hidden = !DG.open;
    if (section) section.classList.toggle("open", DG.open);
    if (toggle) toggle.setAttribute("aria-expanded",
      DG.open ? "true" : "false");
  }
  function dgBind() {
    if (DG.bound) return;
    var toggle = dgEl("vaDigestToggle");
    if (!toggle) return;
    DG.bound = true;
    toggle.addEventListener("click", function () {
      DG.open = !DG.open;
      dgApplyOpen();
    });
  }
  function dgRender() {
    var section = dgEl("vaDigest");
    var body = dgEl("vaDigestBody");
    var date = dgEl("vaDigestDate");
    var title = dgEl("vaDigestTitle");
    if (!section || !body) return;
    dgBind();
    if (!DG.digest) { section.hidden = true; dgBadgeRender(); return; }
    section.hidden = false;
    dgApplyOpen();
    if (date) {
      date.textContent = ""; /* fidelity: no raw ISO date in strip */
    }
    body.textContent = "";
    var visible = DG.items.filter(function (row) {
      return row.item && row.item.status === "active";
    });
    if (title) title.innerHTML = "Attention items · <b>" + visible.length + "</b>";
    if (!visible.length) {
      var empty = document.createElement("div");
      empty.className = "va-digest-empty";
      empty.textContent = "Nothing needs attention.";
      body.appendChild(empty);
      dgBadgeRender();
      return;
    }
    if (DG.digest.summary) {
      var sum = document.createElement("div");
      sum.className = "va-digest-summary";
      sum.textContent = DG.digest.summary;
      body.appendChild(sum);
    }
    var list = document.createElement("ul");
    list.className = "va-digest-list";
    visible.forEach(function (row) {
      var item = row.item;
      var li = document.createElement("li");
      li.className = "va-digest-item" +
        (row.disposition === "carried" ? " carried" : "");
      var meta = document.createElement("div");
      meta.className = "va-digest-meta";
      var sev = document.createElement("span");
      var severity = row.severity_snapshot || item.severity || "watch";
      sev.className = "va-digest-sev " + severity;
      sev.textContent = severity;
      meta.appendChild(sev);
      if (row.disposition === "headline") {
        var tag = document.createElement("span");
        tag.className = "va-digest-new";
        tag.textContent = "New";
        meta.appendChild(tag);
      } else {
        var still = document.createElement("span");
        still.className = "va-digest-new";
        still.textContent = "Still open";
        meta.appendChild(still);
      }
      li.appendChild(meta);
      var text = document.createElement("div");
      text.className = "va-digest-text";
      text.textContent = (item.case_label ? item.case_label + " — " : "") +
        (row.text_snapshot || item.text || "");
      li.appendChild(text);
      if (item.suggested_task) {
        var task = document.createElement("div");
        task.className = "va-digest-task";
        task.textContent = "Drafted task: “" + item.suggested_task + "”";
        li.appendChild(task);
      }
      if (!dgReadOnly()) {
        var acts = document.createElement("div");
        acts.className = "va-digest-acts";
        if (item.draft_id && item.suggested_task) {
          acts.appendChild(dgBtn("Confirm task", "ok", function () {
            dgConfirm(item);
          }));
        }
        acts.appendChild(dgBtn("Snooze 3 days", "quiet", function () {
          dgState(item, "snoozed", 3);
        }));
        acts.appendChild(dgBtn("Dismiss", "quiet", function () {
          dgState(item, "dismissed", null);
        }));
        li.appendChild(acts);
      }
      list.appendChild(li);
    });
    body.appendChild(list);
    dgBadgeRender();
  }
  function dgLoad() {
    var section = dgEl("vaDigest");
    if (!section || !BV.bookOwnerId) return Promise.resolve(false);
    if (DG.loading) return DG.loading;
    DG.loading = sb.from("vera_digests")
      .select("id,patrol_date,generated_at,summary,item_count,new_count,escalated_count,unchanged_count")
      .eq("owner_id", BV.bookOwnerId)
      .order("patrol_date", { ascending: false })
      .limit(1)
      .then(function (res) {
        if (res.error) throw res.error;
        DG.digest = (res.data && res.data[0]) || null;
        if (!DG.digest) { DG.items = []; return null; }
        return sb.from("vera_digest_items")
          .select("rank,disposition,severity_snapshot,text_snapshot," +
            "item:vera_attention_items(id,rule_id,severity,case_label,text," +
            "suggested_task,draft_id,status,seen_at,snoozed_until)")
          .eq("digest_id", DG.digest.id)
          .eq("owner_id", BV.bookOwnerId)
          .order("rank", { ascending: true });
      })
      .then(function (res) {
        DG.loading = null;
        if (res && res.error) throw res.error;
        DG.items = (res && res.data) || [];
        dgErr("");
        dgRender();
        return true;
      })
      .catch(function (e) {
        DG.loading = null;
        DG.digest = null;
        DG.items = [];
        section.hidden = true;
        dgBadgeRender();
        console.warn("[BookView] patrol digest unavailable — card hidden", e);
        return false;
      });
    return DG.loading;
  }
  window.bvRefreshDigest = function () { return dgLoad(); };
  function dgBusyRun(op, failMsg) {
    if (dgReadOnly() || DG.busy) return Promise.resolve(false);
    DG.busy = true;
    dgErr("");
    dgRender();
    return op().then(function (res) {
      DG.busy = false;
      if (!res || res.error) throw new Error((res && res.error) || "failed");
      return res;
    }).catch(function (e) {
      DG.busy = false;
      console.warn("[BookView] digest action failed", e);
      dgErr(failMsg);
      dgRender();
      return null;
    });
  }
  function dgConfirm(item) {
    return dgBusyRun(function () {
      return invokeVA({ action: "confirm", draft_id: item.draft_id, idempotency_key: bvIdemKey() }, 60000);
    }, "Couldn’t confirm that task — please try again.").then(function (res) {
      if (!res) return;
      botPlain(res.applied || "Saved.");
      applyBalance(res.balance);
      loadBoard();
    });
  }
  // Deploy 5 fix (Dec 10, 2026 smoke): snooze/dismiss/seen all
  // failed live through the va invoke path while digest reads
  // (direct PostgREST under RLS) worked. The migration already
  // fences authenticated UPDATE to exactly the state columns
  // (status/snoozed_until/dismissed_at/seen_at/updated_at) with an
  // owner/editor policy, so when va is unreachable the app writes
  // the transition directly — same columns, same guardrails, no
  // Vera task either way. Dismiss also cancels the patrol draft
  // directly (va_drafts cancel policy: owner/editor, pending ->
  // cancelled). draft_id itself is outside the column fence and
  // stays for the next patrol/va pass to clear.
  function dgDirectState(item, state, snoozeDays) {
    var now = new Date().toISOString();
    var patch = state === "snoozed"
      ? { status: "snoozed",
          snoozed_until: new Date(Date.now() +
            Math.min(90, Math.max(1, snoozeDays || 3)) * 86400000)
            .toISOString().slice(0, 10),
          dismissed_at: null, updated_at: now }
      : { status: "dismissed", dismissed_at: now,
          snoozed_until: null, updated_at: now };
    return sb.from("vera_attention_items").update(patch)
      .eq("id", item.id).eq("owner_id", BV.bookOwnerId)
      .select("id")
      .then(function (res) {
        if (res.error || !res.data || !res.data.length) {
          return { error: (res.error && res.error.message) ||
            "digest_direct_update_no_row" };
        }
        if (state === "dismissed" && item.draft_id) {
          return sb.from("va_drafts").update({ status: "cancelled" })
            .eq("id", item.draft_id).eq("owner_id", BV.bookOwnerId)
            .eq("status", "pending")
            .then(function () { return { ok: true, via: "direct" }; })
            .catch(function () { return { ok: true, via: "direct" }; });
        }
        return { ok: true, via: "direct" };
      })
      .catch(function (e) {
        return { error: String((e && e.message) || e) };
      });
  }
  function dgState(item, state, snoozeDays) {
    return dgBusyRun(function () {
      return invokeVA({
        action: "digest_state", item_id: item.id, state: state,
        snooze_days: snoozeDays
      }, 30000).then(function (res) {
        if (res && !res.error) return res;
        console.warn("[BookView] digest_state via Vera failed (" +
          ((res && res.error) || "no response") +
          ") — writing the transition directly");
        return dgDirectState(item, state, snoozeDays);
      });
    }, "Couldn’t update that item — please try again.").then(function (res) {
      if (res) dgLoad();
    });
  }
  // Opening Vera = seeing the digest: mark headline items seen once
  // per digest per session so the badge clears and stays cleared.
  function dgMarkSeen() {
    if (!DG.digest || dgReadOnly()) return;
    if (DG.seenSentFor === DG.digest.id) return;
    if (!dgUnseenCount()) return;
    DG.seenSentFor = DG.digest.id;
    invokeVA({ action: "digest_seen", digest_id: DG.digest.id }, 30000)
      .then(function (res) {
        if (res && !res.error) return res;
        // Deploy 5 fix: same direct-write fallback as dgState, so
        // the badge clears on open even if the va invoke path is
        // down. seen_at/updated_at are inside the column fence.
        console.warn("[BookView] digest_seen via Vera failed (" +
          ((res && res.error) || "no response") +
          ") — marking seen directly");
        var ids = DG.items.filter(function (row) {
          return row.item && row.disposition === "headline" &&
            !row.item.seen_at;
        }).map(function (row) { return row.item.id; });
        if (!ids.length) return { ok: true, via: "direct" };
        var now = new Date().toISOString();
        return sb.from("vera_attention_items")
          .update({ seen_at: now, updated_at: now })
          .eq("owner_id", BV.bookOwnerId).in("id", ids)
          .select("id")
          .then(function (r) {
            return (r.error || !r.data || !r.data.length)
              ? { error: (r.error && r.error.message) ||
                  "digest_direct_seen_no_row" }
              : { ok: true, via: "direct" };
          })
          .catch(function (e) {
            return { error: String((e && e.message) || e) };
          });
      })
      .then(function (res) {
        if (res && !res.error) {
          DG.items.forEach(function (row) {
            if (row.item && row.disposition === "headline" &&
                !row.item.seen_at) {
              row.item.seen_at = new Date().toISOString();
            }
          });
          dgBadgeRender();
        } else {
          DG.seenSentFor = null;
        }
      })
      .catch(function () { DG.seenSentFor = null; });
  }
  function dgReset() {
    DG.digest = null;
    DG.items = [];
    DG.open = false;
    DG.seenSentFor = null;
    var section = dgEl("vaDigest");
    if (section) section.hidden = true;
    dgBadgeRender();
  }

  // ------------------------------------------------------------ Vera's notebook
  // Batch 1 (context + memory): the durable notes Vera carries for
  // this book, in public.va_notes (id, owner_id, note, created_at;
  // the Batch 1 migration adds category/source/updated_at). The
  // quiet "Notebook" section under the Vera chat lists them; the
  // agent can add, edit inline, and delete. Notes belong to the
  // BOOK, so owner_id is BV.bookOwnerId — the same resolution every
  // load/save uses — and an editor's notes land in the owner's
  // notebook. Viewers read the list only: no controls render, the
  // write functions refuse, and RLS is the backstop.
  //
  // Graceful absence is the contract: the section starts hidden in
  // the markup and is revealed only after a successful query. If
  // the full column set errors (migration not applied yet), we
  // retry with the original columns; if that errors too (no table,
  // no access), the section stays hidden and the app never breaks.
  // A later refresh retries, so the notebook appears on its own
  // once the backend catches up. Note text is only ever written to
  // the DOM via textContent/value — never innerHTML.
  var NB = {
    notes: [],
    hasMeta: true,     // category/source/updated_at columns present
    loading: null,     // in-flight load promise (dedupe)
    busy: false,       // a write is in flight
    editingId: null,   // note being edited inline
    editDraft: null,   // in-progress edit text (survives a failed save)
    editFocusedId: null,
    confirmDeleteId: null,
    bound: false
  };

  function nbEl(id) { return document.getElementById(id); }
  function nbReadOnly() { return BV.role === "viewer"; }

  function nbErr(msg) {
    var e = nbEl("vaNotebookErr");
    if (!e) return;
    e.textContent = msg || "";
    e.className = "va-nb-err" + (msg ? " show" : "");
  }

  function nbRender() {
    var section = nbEl("vaNotebook");
    var list = nbEl("vaNotebookList");
    var count = nbEl("vaNotebookCount");
    if (!section || !list) return;
    if (count) count.textContent = NB.notes.length ? String(NB.notes.length) : "";
    var toggle = nbEl("vaNotebookToggle");
    if (toggle) toggle.disabled = NB.busy;
    var addBtn = nbEl("vaNotebookAddBtn");
    if (addBtn) addBtn.disabled = NB.busy;
    var add = nbEl("vaNotebookAdd");
    if (add) add.style.display = nbReadOnly() ? "none" : "";
    list.textContent = "";
    if (!NB.notes.length) {
      var empty = document.createElement("li");
      empty.className = "va-nb-empty";
      empty.textContent = "Nothing here yet — tell Vera “remember…” and she’ll keep it here.";
      list.appendChild(empty);
      return;
    }
    NB.notes.forEach(function (n) {
      var li = document.createElement("li");
      li.className = "va-nb-note";
      if (!nbReadOnly() && NB.editingId === n.id) {
        var ta = document.createElement("textarea");
        ta.className = "va-nb-edit";
        ta.rows = 2;
        ta.value = NB.editDraft != null ? NB.editDraft : (n.note || "");
        ta.setAttribute("aria-label", "Edit notebook note"); ta.maxLength = 1000;
        li.appendChild(ta);
        li.appendChild(nbActions([
          { label: "Save", fn: function () { nbSaveEdit(n.id, ta.value); } },
          { label: "Cancel", fn: function () { NB.editingId = null; NB.editDraft = null; nbErr(""); nbRender(); } }
        ]));
        list.appendChild(li);
        if (NB.editFocusedId !== n.id) {
          NB.editFocusedId = n.id;
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
        return;
      }
      var text = document.createElement("div");
      text.className = "va-nb-text";
      text.textContent = n.note || "";
      li.appendChild(text);
      var meta = document.createElement("div");
      meta.className = "va-nb-meta";
      if (n.category && n.category !== "general") {
        var chip = document.createElement("span");
        chip.className = "va-nb-chip";
        chip.textContent = n.category;
        meta.appendChild(chip);
      }
      if (n.source === "vera") {
        var mark = document.createElement("span");
        mark.className = "va-nb-vera";
        var ring = document.createElement("i");
        ring.setAttribute("aria-hidden", "true");
        mark.appendChild(ring);
        mark.appendChild(document.createTextNode("Vera"));
        meta.appendChild(mark);
      }
      if (!nbReadOnly()) {
        if (NB.confirmDeleteId === n.id) {
          var ask = document.createElement("span");
          ask.className = "va-nb-acts";
          var q = document.createElement("span");
          q.className = "va-nb-ask";
          q.textContent = "Delete this note?";
          ask.appendChild(q);
          ask.appendChild(nbBtn("Delete", "va-nb-del", function () { nbDelete(n.id); }));
          ask.appendChild(nbBtn("Keep", "", function () { NB.confirmDeleteId = null; nbRender(); }));
          meta.appendChild(ask);
        } else {
          meta.appendChild(nbActions([
            { label: "Edit", fn: function () { NB.editingId = n.id; NB.editDraft = null; NB.editFocusedId = null; NB.confirmDeleteId = null; nbErr(""); nbRender(); } },
            { label: "Delete", cls: "va-nb-del", fn: function () { NB.confirmDeleteId = n.id; nbErr(""); nbRender(); } }
          ]));
        }
      }
      if (meta.childNodes.length) li.appendChild(meta);
      list.appendChild(li);
    });
  }

  function nbBtn(label, cls, fn) {
    var b = document.createElement("button");
    b.type = "button";
    if (cls) b.className = cls;
    b.textContent = label;
    b.disabled = NB.busy;
    b.addEventListener("click", fn);
    return b;
  }
  function nbActions(items) {
    var wrap = document.createElement("span");
    wrap.className = "va-nb-acts";
    items.forEach(function (it) { wrap.appendChild(nbBtn(it.label, it.cls || "", it.fn)); });
    return wrap;
  }

  function nbQuery(cols) {
    return sb.from("va_notes").select(cols)
      .eq("owner_id", BV.bookOwnerId)
      .order("created_at", { ascending: false });
  }

  // Load (or reload) the notebook. Resolves true when the section
  // is live, false when it stays hidden. Never rejects.
  function nbLoad() {
    var section = nbEl("vaNotebook");
    if (!section || !BV.bookOwnerId) return Promise.resolve(false);
    if (NB.loading) return NB.loading;
    NB.loading = nbQuery("id,note,category,source,created_at,updated_at")
      .then(function (res) {
        if (!res.error) { NB.hasMeta = true; return res; }
        // Pre-migration backend: fall back to the original columns.
        return nbQuery("id,note,created_at").then(function (res2) {
          if (!res2.error) NB.hasMeta = false;
          return res2;
        });
      })
      .then(function (res) {
        NB.loading = null;
        if (res.error) {
          section.hidden = true;
          console.warn("[BookView] notebook unavailable — section hidden", res.error);
          return false;
        }
        NB.notes = res.data || [];
        section.hidden = false;
        nbRender();
        return true;
      })
      .catch(function (e) {
        NB.loading = null;
        section.hidden = true;
        console.warn("[BookView] notebook unavailable — section hidden", e);
        return false;
      });
    return NB.loading;
  }
  // Parent builds / draft-confirm flows call this after Vera writes
  // a note so the list behind the chat is already current.
  window.bvRefreshNotebook = function () { return nbLoad(); };

  function nbWrite(op, failMsg) {
    if (nbReadOnly() || NB.busy || !BV.bookOwnerId) return Promise.resolve(false);
    NB.busy = true;
    nbErr("");
    // Freeze the controls in place — no re-render, so an in-progress
    // edit keeps its text while the write is in flight.
    var section = nbEl("vaNotebook");
    if (section) {
      Array.prototype.forEach.call(section.querySelectorAll("button"), function (b) {
        b.disabled = true;
      });
    }
    return op().then(function (res) {
      NB.busy = false;
      if (res && res.error) throw res.error;
      return nbLoad();
    }).catch(function (e) {
      NB.busy = false;
      console.warn("[BookView] notebook write failed", e);
      nbErr(failMsg);
      nbRender();
      return false;
    });
  }

  function nbFilter(v) {
    if (typeof window.bvStoredField === "function") return window.bvStoredField(v, 1000);
    if (typeof window.bvFilterTyped !== "function") return null;
    var f = window.bvFilterTyped(String(v || "").slice(0, 8000));
    return f.ok ? f.text.trim().slice(0, 1000) : null;
  }
  function nbAdd() {
    var inp = nbEl("vaNotebookInput");
    var raw = inp ? (inp.value || "").trim() : "";
    if (!raw) return;
    var v = nbFilter(raw);
    if (v === null) { nbErr("That was only an identifier, so there was no note left to save."); return; }
    // category/source take their column defaults ('general' /
    // 'agent') — and are simply absent pre-migration, so the
    // insert shape works against either backend.
    nbWrite(function () {
      return sb.from("va_notes").insert({ owner_id: BV.bookOwnerId, note: v });
    }, "Couldn’t add that note — please try again.").then(function (ok) {
      if (ok && inp) inp.value = "";
    });
  }

  function nbSaveEdit(id, raw) {
    var v0 = (raw || "").trim();
    if (!v0) { nbErr("A note can’t be empty — delete it instead."); return; }
    var v = nbFilter(v0);
    if (v === null) { nbErr("That was only an identifier, so there was no note left to save."); return; }
    NB.editDraft = raw;
    var patch = { note: v };
    if (NB.hasMeta) patch.updated_at = new Date().toISOString();
    nbWrite(function () {
      return sb.from("va_notes").update(patch)
        .eq("id", id).eq("owner_id", BV.bookOwnerId);
    }, "Couldn’t save that note — please try again.").then(function (ok) {
      if (ok) { NB.editingId = null; NB.editDraft = null; nbRender(); }
    });
  }

  function nbDelete(id) {
    nbWrite(function () {
      return sb.from("va_notes").delete()
        .eq("id", id).eq("owner_id", BV.bookOwnerId);
    }, "Couldn’t delete that note — please try again.").then(function (ok) {
      if (ok) { NB.confirmDeleteId = null; nbRender(); }
    });
  }

  function nbBind() {
    if (NB.bound) return;
    var toggle = nbEl("vaNotebookToggle");
    var body = nbEl("vaNotebookBody");
    var section = nbEl("vaNotebook");
    var inp = nbEl("vaNotebookInput");
    var addBtn = nbEl("vaNotebookAddBtn");
    if (!toggle || !body || !section) return;
    NB.bound = true;
    toggle.addEventListener("click", function () {
      var open = body.hidden;
      body.hidden = !open;
      section.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) nbLoad();
    });
    if (addBtn) addBtn.addEventListener("click", nbAdd);
    if (inp) inp.addEventListener("keydown", function (e) {
      if (e.key === "Enter") nbAdd();
    });
  }
  nbBind();

  // Sign-out / book identity gone: clear and hide, so one book's
  // notes never linger into the next session. Called from
  // shareReset (function declaration — hoisted, and NB is
  // initialized long before any sign-out can fire).
  function nbReset() {
    NB.notes = [];
    NB.editingId = null;
    NB.editDraft = null;
    NB.confirmDeleteId = null;
    var section = nbEl("vaNotebook");
    if (section) section.hidden = true;
    nbErr("");
  }

  // Load when the Vera panel opens. openVA is the app script's
  // global; wrap it rather than editing app.html's handler. The
  // first load also rides loadBoard (below), so the count is
  // already right before the panel is ever opened.
  if (typeof window.openVA === "function") {
    var localOpenVA = window.openVA;
    window.openVA = function () {
      localOpenVA();
      nbLoad();
      // Dec 16 stress fix: drafts waiting (incl. patrol drafts
      // and any whose Confirm failed earlier) refresh on every
      // panel open, not just on board load.
      drLoad();
      // Phase 2 Batch 1: every open starts from the collapsed
      // strip (applied now, before the async load re-renders).
      DG.open = false;
      dgApplyOpen();
      dgLoad().then(function () { dgMarkSeen(); });
    };
  }

  // ------------------------------------------------------------ support chat
  // Human support, in-app (AJ, Dec 4 2026): a user must be able to
  // reach a human from inside the app. One thread per user
  // (support_threads), messages in support_messages; RLS does the
  // guarding — this layer only renders what the database allows.
  // Vera's seat exists in the schema (sender 'vera', ai_enabled flag).
  // The support-ai wiring (AJ approved Dec 5 2026, built not
  // deployed) only ASKS the support-ai function to consider a reply
  // when this thread's ai_enabled is true; the function re-checks
  // everything server-side and stays silent unless a model provider
  // is live. With ai_enabled false (the default) nothing here changes
  // and Vera never posts — no fake AI, ever.
  // Refresh is polling — the app has no realtime channel anywhere
  // (board sync is debounced write-through), so the chat polls its
  // thread every 15s (messages when open, badge state when closed).
  var SUP = {
    ready: false, isSupport: false, email: "",
    thread: null, messages: [],
    inboxThreads: [], inboxMsgs: {}, openThreadId: null,
    timers: []
  };

  // FIX-001 (AJ, Dec 12 2026): Support is ONE ongoing chat for
  // every signed-in user, from the bottom-bar tab (always rendered,
  // so Vera stays dead-center in a 7-slot bar). The schema already
  // is one-thread-per-user (support_threads_one_per_user unique
  // index; supLoadThread maybeSingle by user_id, supEnsureThread
  // creates THE thread on first send) — no tickets UI, no schema
  // change. Routing is by role only: staff (is_support RPC true)
  // get the inbox; everyone else — owner, editor, and viewer
  // alike, since support is about their own account — gets their
  // single persistent thread panel. Pure, so tests can pin it.
  function supRoute(isSupport) { return "panel"; }
  window.bvSupportTab = function () {
    if (!supPanelOpen()) window.bvSupportToggle();
    window.bvHelpShow("chat");
  };
  // Combined Help & support (AJ Dec 23): one header bubble keeps
  // the three equal bubbles; Help is default, chat one tap away.
  // Unread support replies open straight to chat.
  window.bvHelpTab = function () {
    var badge = document.getElementById("bvSupportTabBadge");
    var unread = badge && badge.style.display !== "none" && badge.textContent.trim();
    if (!supPanelOpen()) window.bvSupportToggle();
    window.bvHelpShow(unread ? "chat" : "help");
  };

  var BV_GUIDES = [
    ["Import your book","45 sec",["Tap Import my book.","Paste the CSV with its header row.","Preview labels and stripped identifier columns.","Confirm import, then open Pipeline."],"Paste your export. Names become labels on your device. Preview, confirm — your whole pipeline is on one screen."],
    ["Ask Vera","40 sec",["Open Vera.","Type or dictate what changed, using labels only.","Edit the transcript if needed, then send.","Review Vera's draft and confirm or cancel."],"Tell Vera what changed. She drafts it first. Nothing saves until you confirm."],
    ["Tasks & calendar","35 sec",["Open Tasks or a case.","Tap the due chip.","Pick date, time, and reminder.","Tap Add to calendar."],"The due chip is the button. Set the time, add the reminder, and it lands on your calendar."],
    ["Licenses & continuing education (CE)","50 sec",["Open Licenses.","Add a license, appointment, or continuing education (CE).","For CE, enter provider, course, topic, hours, and completion date.","Save and check it under the state."],"Record what CE you actually completed — Kaplan, Annuity Suitability, Annuity — attached to the right state license."],
    ["Move a case to Delivered","30 sec",["Open the case.","Open Stage detail.","Choose Delivery Pending when signatures are pending.","Choose Delivered to complete the sales cycle."],"Delivery Pending means signatures are out. Delivered completes the cycle."],
    ["Share & recover","40 sec",["Use Share to invite an editor or viewer.","Editors work the book; viewers look and ask Vera.","Deleted or archived cases live in History.","Tap Bring back to recover."],"Share the book without sharing client identifiers. Deleted something? History brings it back."]
  ];
  var BV_HELP = [
    ["Start here: your first five minutes","Import your book or add one case. BookView puts the whole pipeline on one screen, flags what is stuck, and Vera can draft the next tasks for your approval."],
    ["Import cases without client identifiers","Paste a CSV export from a carrier or CRM. Names become first-name-and-initials labels on your device, and columns that look like SSNs, policy numbers, or notes are stripped before saving. Preview first, then confirm."],
    ["Use labels, not full client names","BookView is your pipeline layer, not your CRM. Use labels like \u201c33. Jade A A\u201d. Do not enter SSNs, account or policy numbers, birth dates, addresses, or full client names."],
    ["Ask Vera to update your book","Tell Vera what changed in plain words. She drafts the change first; nothing is saved until you confirm. You can type or dictate, edit the transcript, then send."],
    ["Tasks, due dates, and calendar reminders","Tap a task's due chip to change its date, time, and reminder. Use \u201cAdd to calendar\u201d to place the reminder on your BookView calendar."],
    ["Licenses, appointments, and continuing education (CE)","In Licenses, add a state license, a carrier appointment, or continuing education (CE). For CE, record the provider, course, topic, hours, and completion date so the record says what was completed."],
    ["Share your book with your office","Owners can invite editors or viewers. Editors can work the book; viewers can look and ask Vera questions without changing cases."],
    ["Vera tasks and top-ups","Typed or sent voice requests use Vera tasks. Dictation itself does not. Top-ups are 500 Vera tasks for $10 when billing is enabled for your account."],
    ["Something looks wrong or stale","Refresh once. If it still looks wrong, sign out and back in, then message us with what you tapped, what you expected, and a screenshot with client identifiers hidden."],
    ["Delete or recover a case","Deleted and archived cases you can bring back live in History, newest first. Delete forever is permanent and only you can do it — Vera cannot."]
  ];
  function bvRenderHelp() {
    var g = document.getElementById("bvGuideList");
    var h = document.getElementById("bvHelpList");
    if (!g || !h || g.children.length) return;
    g.innerHTML = BV_GUIDES.map(function (x) {
      return '<article class="guide-card"><div class="guide-top"><h4>' + esc(x[0]) + '</h4><span>' + esc(x[1]) + '</span></div><ol>' +
        x[2].map(function (step) { return "<li>" + esc(step) + "</li>"; }).join("") +
        '</ol><details class="guide-video"><summary>\u25b6 Watch guide</summary><p><b>Video placeholder.</b> Script: \u201c' + esc(x[3]) + '\u201d</p></details></article>';
    }).join("");
    h.innerHTML = BV_HELP.map(function (x) {
      return '<details class="help-item"><summary>' + esc(x[0]) + "</summary><p>" + esc(x[1]) + "</p></details>";
    }).join("");
  }
  window.bvHelpShow = function (which) {
    bvRenderHelp();
    var help = document.getElementById("bvHelpPane");
    var chat = document.getElementById("bvChatPane");
    var hb = document.getElementById("helpTabBtn");
    var cb = document.getElementById("helpChatBtn");
    if (!help || !chat) return;
    var isHelp = which !== "chat";
    help.style.display = isHelp ? "" : "none";
    chat.style.display = isHelp ? "none" : "flex";
    if (hb) { hb.classList.toggle("active", isHelp); hb.setAttribute("aria-selected", isHelp ? "true" : "false"); }
    if (cb) { cb.classList.toggle("active", !isHelp); cb.setAttribute("aria-selected", !isHelp ? "true" : "false"); }
    if (!isHelp) {
      supLoadThread().then(function () { supMarkSeen(); });
      var inp = document.getElementById("bvSupportText");
      if (inp && window.innerWidth > 900) setTimeout(function () { inp.focus(); }, 80);
    }
  };
  window.bvHelpFilter = function (q) {
    q = String(q || "").trim().toLowerCase();
    var shown = 0;
    document.querySelectorAll("#bvHelpList .help-item, #bvGuideList .guide-card").forEach(function (item) {
      var hit = !q || item.textContent.toLowerCase().indexOf(q) !== -1;
      item.style.display = hit ? "" : "none";
      if (hit) shown++;
      if (q && hit && item.tagName === "DETAILS") item.open = true;
    });
    var none = document.getElementById("bvHelpNone");
    if (none) none.style.display = shown ? "none" : "";
  };
  window.bvHelpAction = function (where) {
    if (supPanelOpen()) window.bvSupportToggle();
    if (where === "import" && window.openImport) openImport();
    else if (where === "vera" && window.openVA) openVA();
    else if (window.showTab) showTab(where);
  };
  var BV_SAVED_REPLIES = {
    thanks: "Thanks for flagging this — I'm looking into it now and will reply here.",
    screenshot: "Can you send a screenshot of what you see, with any client names or numbers hidden? Also tell me what you tapped right before it happened.",
    refresh: "Please refresh BookView once. If it still looks wrong, sign out and back in, then tell me if it changed.",
    labels: "Quick privacy note: please use case labels only here — no full client names, policy/account numbers, SSNs, or birth dates.",
    import: "For import, paste the CSV with its header row, preview it, and check the labels before confirming. Names are converted to first-name-and-initials on your device and identifier columns are stripped.",
    vera: "Vera drafts first and saves nothing until you confirm. If a draft looks wrong, cancel it and tell me the exact words you sent her (labels only).",
    billing: "Top-ups are 500 Vera tasks for $10. If billing is not enabled on your account yet, tell me and I'll check your plan.",
    fixed: "That's fixed now — please refresh BookView and try again. Tell me here if it still happens.",
    resolved: "Marking this resolved. Message here anytime and it reopens — no new ticket needed."
  };
  window.bvSavedReply = function (sel) {
    var text = BV_SAVED_REPLIES[sel.value];
    sel.value = "";
    if (!text) return;
    var inp = document.getElementById("supReplyText");
    if (!inp) return;
    inp.value = inp.value.trim() ? inp.value.trim() + " " + text : text;
    inp.focus();
  };
  // Staff are agents too: their own ongoing chat stays one tap away
  // from the inbox, and the panel links back to the inbox.
  window.bvSupportMyChat = function () {
    if (!supPanelOpen()) window.bvSupportToggle();
  };
  window.bvSupportShowInbox = function () {
    var p = document.getElementById("bvSupportPanel");
    if (p) p.style.display = "none";
    window.bvShowSupport();
  };
  function supWhen(iso) {
    var d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ", " +
      d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  function supSeenKey() { return SUP.thread ? "bvSupSeen:" + (BV.user?BV.user.id:"anon") + ":" + SUP.thread.id : ""; }
  function supInboxSeenKey(id) { return "bvSupInboxSeen:" + (BV.user?BV.user.id:"anon") + ":" + id; }
  function supMarkSeen() {
    if (!SUP.thread) return;
    try { localStorage.setItem(supSeenKey(), new Date().toISOString()); } catch (e) { /* private mode */ }
    supBadge();
  }
  function supBadge() {
    // FIX-001: the unread badge now lives on the bottom-bar tab;
    // the retired pill's badge is updated too (harmless — the pill
    // is display:none!important and stays retired).
    var badges = ["bvSupportTabBadge", "bvSupportBadge"]
      .map(function (id) { return document.getElementById(id); })
      .filter(Boolean);
    if (!SUP.thread) {
      badges.forEach(function (b) { b.style.display = "none"; });
      return;
    }
    var seen = "";
    try { seen = localStorage.getItem(supSeenKey()) || ""; } catch (e) { /* ignore */ }
    var n = SUP.messages.filter(function (m) {
      return m.sender !== "user" && (!seen || m.created_at > seen);
    }).length;
    badges.forEach(function (b) {
      b.textContent = n > 9 ? "9+" : String(n);
      b.style.display = n > 0 && !supPanelOpen() ? "" : "none";
    });
  }
  // FIX-001 / audit Top 10 #7: support failures surface inline,
  // where the user is looking — never console-only. `auth` adds
  // the FIX-019 re-sign-in button (bvSignOut reloads to the gate).
  function supErr(id, msg, auth) {
    var e = document.getElementById(id);
    if (!e) return;
    if (!msg) { e.textContent = ""; e.style.display = "none"; return; }
    if (auth) {
      e.innerHTML = "";
      e.appendChild(document.createTextNode(msg));
      e.insertAdjacentHTML("beforeend",
        '<br><button class="okbtn" onclick="bvSignOut()">Sign in again</button>');
    } else {
      e.textContent = msg;
    }
    e.style.display = "";
  }
  function supPanelOpen() {
    var p = document.getElementById("bvSupportPanel");
    return !!p && p.style.display !== "none";
  }

  // One ongoing chat rendering (AJ Dec 16, 2026): date separators,
  // grouped bubbles, sender label only when the other side starts
  // talking, time only under the last bubble of a group. No ticket
  // chrome — this is a conversation, not a case file.
  function supDayLabel(iso) {
    var d = new Date(iso), now = new Date();
    var day = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()); };
    var diff = Math.round((day(now) - day(d)) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    var opts = { weekday: "short", month: "short", day: "numeric" };
    if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString("en-US", opts);
  }
  function supTime(iso) {
    return new Date(iso).toLocaleTimeString("en-US",
      { hour: "numeric", minute: "2-digit" });
  }
  function supRenderMessages(el, messages, opts) {
    if (!el) return;
    opts = opts || {};
    if (!messages.length) {
      el.innerHTML = opts.hello === false ? "" :
        '<div class="sup-hello"><div class="sup-who them">Support</div>' +
        '<div class="sup-msg support tail-them">Hi \u2014 this is BookView Support. ' +
        "Ask me basic BookView questions and I\u2019ll answer here first. " +
        "Billing, account access, missing data, or anything complex " +
        'goes straight to a human on the BookView team.</div></div>';
      el.scrollTop = el.scrollHeight;
      return;
    }
    var html = "", lastDay = "";
    messages.forEach(function (m, i) {
      var day = supDayLabel(m.created_at);
      var prev = messages[i - 1], next = messages[i + 1];
      var side = m.sender === "user" ? "me" : "them";
      var firstOfGroup = !prev || prev.sender !== m.sender || day !== lastDay;
      var lastOfGroup = !next || next.sender !== m.sender ||
        supDayLabel(next.created_at) !== day;
      if (day !== lastDay) {
        html += '<div class="sup-day">' + esc(day) + "</div>";
        lastDay = day;
      }
      if (firstOfGroup && side === "them") {
        html += '<div class="sup-who them">' +
          (m.sender === "vera" ? "Support" : "BookView") + "</div>";
      }
      html += '<div class="sup-msg ' + esc(m.sender) +
        (firstOfGroup ? " grp-first" : "") +
        (lastOfGroup ? " tail-" + side : "") + '">' +
        esc(m.body) + "</div>";
      if (lastOfGroup) {
        html += '<div class="sup-when ' + side + '">' +
          esc(supTime(m.created_at)) + "</div>";
      }
    });
    el.innerHTML = html;
    el.scrollTop = el.scrollHeight;
  }

  function supLoadThread() {
    if (!BV.user) return Promise.resolve(null);
    return sb.from("support_threads").select("*")
      .eq("user_id", BV.user.id).maybeSingle()
      .then(function (res) {
        if (res.error) throw res.error;
        SUP.thread = res.data || null;
        if (!SUP.thread) {
          SUP.messages = [];
          supRenderMessages(document.getElementById("bvSupportMsgs"), []);
          return null;
        }
        return supLoadMessages();
      })
      .catch(function (e) { console.error("[BookView] support load failed", e); return null; });
  }
  function supLoadMessages() {
    if (!SUP.thread) return Promise.resolve();
    return sb.from("support_messages").select("*")
      .eq("thread_id", SUP.thread.id)
      .order("created_at", { ascending: true })
      .then(function (res) {
        if (res.error) throw res.error;
        SUP.messages = res.data || [];
        var list = document.getElementById("bvSupportMsgs");
        supRenderMessages(list, SUP.messages);
        var empty = document.getElementById("bvSupportEmpty");
        if (empty) empty.style.display = "none";
        if (list) list.style.display = "";
        supBadge();
      });
  }
  function supEnsureThread() {
    if (SUP.thread) return Promise.resolve(SUP.thread);
    return sb.from("support_threads")
      .upsert({ user_id: BV.user.id, user_email: SUP.email, ai_enabled: true, needs_human: false, status: "open" },
        { onConflict: "user_id" })
      .select().single()
      .then(function (res) {
        if (res.error) throw res.error;
        SUP.thread = res.data;
        return SUP.thread;
      });
  }
  function supNotify(threadId, messageId) {
    // Fire-and-forget: the notification email is a courtesy copy for
    // the support inbox; the chat never waits on it (and the function
    // no-ops gracefully until RESEND_API_KEY is set).
    try {
      sb.functions.invoke("support-notify", {
        body: { thread_id: threadId, message_id: messageId }
      }).catch(function () { /* notifications are best-effort */ });
    } catch (e) { /* ignore */ }
  }

  function supAiStatus(msg) {
    var e = document.getElementById("bvSupportAiStatus");
    if (!e) return;
    e.textContent = msg || "";
    e.style.display = msg ? "" : "none";
  }
  function supSupportAi(threadId, messageId) {
    // AI-first: every user message asks Support first. The server is
    // the gate (ai_enabled opt-out, needs_human, kill switch). We
    // await the verdict so basic answers do not also email a human;
    // escalation / no-answer / failure notifies the human inbox.
    supAiStatus("Support is checking\u2026");
    var timeout = new Promise(function (resolve) {
      setTimeout(function () { resolve({ data: null, error: new Error("timeout") }); }, 35000);
    });
    return Promise.race([
      sb.functions.invoke("support-ai", { body: { thread_id: threadId, message_id: messageId } }),
      timeout
    ]).then(function (res) {
      if (res && res.error) throw res.error;
      return (res && res.data) || {};
    });
  }

  window.bvSupportToggle = function () {
    var p = document.getElementById("bvSupportPanel");
    if (!p) return;
    // FIX-001: the bar tab carries the active state while the
    // agent's one thread panel is open (staff inbox does the same
    // in bvShowSupport; showTab clears it either way).
    var tab = document.getElementById("tab-support");
    if (supPanelOpen()) {
      p.style.display = "none";
      if (tab) tab.classList.remove("active");
      supMarkSeen();
    } else {
      p.style.display = "flex";
      if (tab) tab.classList.add("active");
      supErr("bvSupportErr", "");
      supLoadThread();
      if (window.bvHelpShow) window.bvHelpShow("help");
    }
    supBadge();
  };

  /* BV-23: delivery and thread refresh are separate outcomes.
     Once the insert lands, the message IS sent: a failed readback
     (or AI verdict, or final refresh) must never restore the
     composer or prompt a resend — that duplicates a stored
     message. Refresh failures show a sent-plus-refresh-warning
     and the stored message is appended locally so it is visible.
     Only a failure BEFORE delivery restores the text, and even
     then a newer draft typed meanwhile is never overwritten:
     the failed text waits behind a deliberate Retry button. */
  function supSafeRefresh(deliveredMsg) {
    return supLoadMessages().then(function () { return true; })
      .catch(function () {
        if (deliveredMsg && !SUP.messages.some(function (m) { return m.id === deliveredMsg.id; })) {
          SUP.messages = SUP.messages.concat([deliveredMsg]);
          supRenderMessages(document.getElementById("bvSupportMsgs"), SUP.messages);
          var empty = document.getElementById("bvSupportEmpty");
          if (empty) empty.style.display = "none";
          var list = document.getElementById("bvSupportMsgs");
          if (list) list.style.display = "";
        }
        return false;
      });
  }
  window.bvSupportRetryFailed = function () {
    var inp = document.getElementById("bvSupportText");
    if (!SUP.failedText || !inp) return;
    if ((inp.value || "").trim()) {
      supErr("bvSupportErr",
        "Your draft below is untouched. Clear it first, then tap " +
        "Retry to bring back the message that didn't send.");
      return;
    }
    inp.value = SUP.failedText;
    SUP.failedText = "";
    supErr("bvSupportErr", "");
    inp.focus();
  };
  window.bvSupportSend = function () {
    var inp = document.getElementById("bvSupportText");
    var v = (inp.value || "").trim();
    if (!v || !BV.user) return;
    /* Typed-field privacy filter (Dec 23 review): support chat is
       stored, so names shorten and identifiers strip before insert. */
    if (typeof window.bvFilterTyped !== "function"){ supErr("bvSupportErr", "Privacy check didn't load — message not sent."); return; }
    var fv = window.bvFilterTyped(v);
    if (!fv.ok){ supErr("bvSupportErr", fv.reason === "too_long" ? "That message is too long (8,000 characters max) — shorten it and try again." : "That was only an identifier, so there was no message left to send."); return; }
    v = fv.text;
    if (typeof window.bvVoiceStopForSend === "function") window.bvVoiceStopForSend("support");
    inp.value = "";
    if (fv.stripped && fv.stripped.length) supAiStatus("Removed " + fv.stripped.join(", ") + " before saving — BookView does not store client identifiers.");
    supErr("bvSupportErr", "");
    var delivered = null; /* BV-23: set the moment the insert lands */
    supEnsureThread().then(function (thread) {
      return sb.from("support_messages")
        .insert({ thread_id: thread.id, sender: "user", body: v })
        .select().single()
        .then(function (res) {
          if (res.error) throw res.error;
          delivered = res.data;
          var msg = delivered;
          if (thread.status === "closed") {
            // A new message from the user reopens their thread.
            sb.from("support_threads").update({ status: "open", needs_human: false, ai_enabled: true })
              .eq("id", thread.id)
              .then(function () { SUP.thread.status = "open"; SUP.thread.needs_human = false; SUP.thread.ai_enabled = true; });
          }
          return supSafeRefresh(msg).then(function (refreshed) {
            if (!refreshed)
              supAiStatus("Sent — couldn't refresh the thread just now. No need to resend; it will sync on the next refresh.");
            return supSupportAi(thread.id, msg.id);
          }).then(function (ai) {
            if (ai && ai.mode === "answer") {
              supAiStatus("");
            } else if (ai && ai.mode === "escalated") {
              supAiStatus("Sent to a human on the BookView team.");
              supNotify(thread.id, msg.id);
              if (SUP.thread) SUP.thread.needs_human = true;
            } else {
              // AI off / human already owns it / no verdict: human path.
              supAiStatus(thread.needs_human
                ? "A human on the BookView team has this thread."
                : "Sent to the BookView team.");
              supNotify(thread.id, msg.id);
            }
            return supSafeRefresh(msg);
          }).catch(function () {
            /* AI verdict failed after delivery: human path, and
               delivery state does not reverse (BV-23). */
            supAiStatus("Sent to a human on the BookView team.");
            supNotify(thread.id, msg.id);
            return supSafeRefresh(msg);
          });
        });
    }).catch(function (e) {
      if (delivered) {
        /* BV-23: stored already — refresh warning only, composer
           (and any newer draft in it) stays exactly as-is. */
        console.error("[BookView] support refresh after send failed", e);
        supAiStatus("Sent — couldn't refresh the thread just now. No need to resend; it will sync on the next refresh.");
        return;
      }
      console.error("[BookView] support send failed", e);
      // FIX-001 / audit #7: inline, not console-only. FIX-019: an
      // expired session gets the re-sign-in prompt, same classifier
      // as Vera (PostgREST reports it as JWT-expired/PGRST301).
      var draftNow = (inp.value || "").trim();
      if (draftNow && draftNow !== v) {
        /* A newer draft was typed while this send was in flight:
           never overwrite it. The failed message stays available
           for a deliberate retry. */
        SUP.failedText = v;
        var errEl = document.getElementById("bvSupportErr");
        supErr("bvSupportErr",
          "Couldn't send that earlier message — your draft below " +
          "is untouched.");
        if (errEl && errEl.insertAdjacentHTML) errEl.insertAdjacentHTML("beforeend",
          '<br><button class="okbtn" onclick="bvSupportRetryFailed()">Retry the earlier message</button>');
        return;
      }
      inp.value = v;
      if (bvAuthExpired(e && e.status, e && e.message, e && e.code)) {
        supErr("bvSupportErr",
          "Your sign-in expired — sign in again to send this. " +
          "Your message is back in the box below.", true);
      } else {
        supErr("bvSupportErr",
          "Couldn't send that — your message is back in the box " +
          "below. Check your connection and try again.");
      }
    });
  };

  // ---------------------------------------------------------- support inbox
  // Rendered only for support accounts (public.is_support() RPC; RLS
  // independently limits every row, so a hidden tab is chrome, not
  // the security boundary).
  window.bvShowSupport = function () {
    // FIX-001: staff route — if the agent panel was opened before
    // the is_support check resolved, close it behind the inbox.
    var panel = document.getElementById("bvSupportPanel");
    if (panel) panel.style.display = "none";
    ["dash", "tasks", "lic", "cal"].forEach(function (t) {
      document.getElementById("view-" + t).style.display = "none";
      document.getElementById("tab-" + t).classList.remove("active");
    });
    document.getElementById("view-support").style.display = "";
    document.getElementById("tab-support").classList.add("active");
    document.getElementById("supThreadView").style.display = "none";
    document.getElementById("supInboxList").style.display = "";
    supLoadInbox();
  };

  function supLoadInbox() {
    sb.from("support_threads").select("*")
      .order("last_message_at", { ascending: false })
      .then(function (res) {
        if (res.error) throw res.error;
        SUP.inboxThreads = res.data || [];
        if (!SUP.inboxThreads.length) { supRenderInbox(); return null; }
        var ids = SUP.inboxThreads.map(function (t) { return t.id; });
        return sb.from("support_messages").select("*")
          .in("thread_id", ids)
          .order("created_at", { ascending: false })
          .then(function (mres) {
            if (mres.error) throw mres.error;
            SUP.inboxMsgs = {};
            (mres.data || []).forEach(function (m) {
              (SUP.inboxMsgs[m.thread_id] = SUP.inboxMsgs[m.thread_id] || []).push(m);
            });
            supRenderInbox();
          });
      })
      .catch(function (e) { console.error("[BookView] inbox load failed", e); });
  }

  function supRenderInbox() {
    var el = document.getElementById("supInboxList");
    var active = SUP.inboxThreads.filter(function (t) { return !t.archived_at; });
    var archived = SUP.inboxThreads.filter(function (t) { return !!t.archived_at; });
    var row = function (t) {
      var ti = SUP.inboxThreads.indexOf(t);
      var msgs = SUP.inboxMsgs[t.id] || [];
      var last = msgs[0];
      var seen = "";
      try { seen = localStorage.getItem(supInboxSeenKey(t.id)) || ""; } catch (e) { /* ignore */ }
      var unread = msgs.filter(function (m) {
        return m.sender === "user" && (!seen || m.created_at > seen);
      }).length;
      return '<button class="sup-thread-row" onclick="bvSupportOpenThreadIdx(' + ti + ')">' +
        '<span><span class="sup-t-email">' + esc(t.user_email) + "</span>" +
        (t.needs_human ? '<span class="sup-needs-human">Needs human</span>' : (last && last.sender === "vera" ? '<span class="sup-ai-handled">Support answered</span>' : "")) +
        '<span class="sup-t-prev">' + (last ? esc(last.body) : "No messages yet") + "</span></span>" +
        '<span class="sup-t-meta"><span class="sup-t-when">' +
        esc(supDayLabel(t.last_message_at) === "Today"
          ? supTime(t.last_message_at) : supDayLabel(t.last_message_at)) +
        "</span>" +
        (unread ? '<br><span class="sup-unread">' + unread + "</span>" : "") +
        "</span></button>";
    };
    el.innerHTML =
      (active.length ? active.map(row).join("")
        : '<p class="card-sub">No conversations yet. When an agent messages BookView, it lands here.</p>') +
      (archived.length
        ? '<p class="card-sub" style="margin-top:18px">Archived</p>' +
          archived.map(row).join("")
        : "");
  }

  // Staff archive/restore (AJ Dec 16): soft delete, recoverable.
  // A new message from the agent revives the same conversation.
  window.bvSupportArchive = function () {
    var id = SUP.openThreadId;
    var t = SUP.inboxThreads.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    var archiving = !t.archived_at;
    if (archiving && !window.confirm(
      "Archive this conversation? It leaves the inbox. History is kept, and a new message from the agent brings it back.")) return;
    sb.rpc("support_set_archived", { p_thread: id, p_archived: archiving })
      .then(function (res) {
        if (res.error) throw res.error;
        t.archived_at = archiving ? new Date().toISOString() : null;
        supRenderThreadMeta(t);
        supRenderInbox();
      })
      .catch(function (e) {
        console.error("[BookView] archive failed", e);
        supErr("supReplyErr", "Couldn't " + (archiving ? "archive" : "restore") +
          " that conversation — try again.");
      });
  };

  // Phase 2: inbox rows pass an index, never an interpolated id.
  window.bvSupportOpenThreadIdx = function (i) {
    var t = SUP.inboxThreads[i];
    if (t) window.bvSupportOpenThread(t.id);
  };
  window.bvSupportOpenThread = function (id) {
    SUP.openThreadId = id;
    var t = SUP.inboxThreads.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    document.getElementById("supInboxList").style.display = "none";
    document.getElementById("supThreadView").style.display = "";
    document.getElementById("supThreadTitle").textContent = t.user_email;
    supRenderThreadMeta(t);
    var msgs = (SUP.inboxMsgs[id] || []).slice().reverse();
    supRenderMessages(document.getElementById("supThreadMsgs"), msgs, { hello: false });
    try { localStorage.setItem(supInboxSeenKey(id), new Date().toISOString()); } catch (e) { /* ignore */ }
  };

  function supRenderThreadMeta(t) {
    document.getElementById("supThreadMeta").textContent =
      "One ongoing conversation since " + supDayLabel(t.created_at) +
      (t.needs_human ? " · needs human" : t.ai_enabled === false ? " · AI off" : " · Vera first") +
      (t.archived_at ? " · archived (a new message brings it back)"
        : t.status === "closed" ? " · resolved (a new message reopens it)" : "");
    document.getElementById("supCloseBtn").textContent =
      t.status === "open" ? "Mark resolved" : "Reopen conversation";
    var ab = document.getElementById("supArchiveBtn");
    if (ab) ab.textContent = t.archived_at
      ? "Restore conversation" : "Archive conversation";
  }

  window.bvSupportInboxBack = function () {
    SUP.openThreadId = null;
    document.getElementById("supThreadView").style.display = "none";
    document.getElementById("supInboxList").style.display = "";
    supLoadInbox();
  };

  window.bvSupportSendReply = function () {
    var inp = document.getElementById("supReplyText");
    var v = (inp.value || "").trim();
    if (!v || !SUP.openThreadId) return;
    if (typeof window.bvFilterTyped !== "function"){ supErr("supReplyErr", "Privacy check didn't load — reply not sent."); return; }
    var fv2 = window.bvFilterTyped(v);
    if (!fv2.ok){ supErr("supReplyErr", fv2.reason === "too_long" ? "That reply is too long (8,000 characters max) — shorten it and try again." : "That was only an identifier, so there was no reply left to send."); return; }
    v = fv2.text;
    inp.value = "";
    supErr("supReplyErr", "");
    var id = SUP.openThreadId;
    sb.from("support_messages")
      .insert({ thread_id: id, sender: "support", body: v })
      .select().single()
      .then(function (res) {
        if (res.error) throw res.error;
        (SUP.inboxMsgs[id] = SUP.inboxMsgs[id] || []).unshift(res.data);
        var msgs = SUP.inboxMsgs[id].slice().reverse();
        supRenderMessages(document.getElementById("supThreadMsgs"), msgs, { hello: false });
      })
      .catch(function (e) {
        console.error("[BookView] support reply failed", e);
        if (!(inp.value || "").trim()) inp.value = v; /* BV-23: never overwrite a newer draft */
        // Audit #7 sibling of the agent send failure: inline here too.
        if (bvAuthExpired(e && e.status, e && e.message, e && e.code)) {
          supErr("supReplyErr",
            "Your sign-in expired — sign in again to send this reply. " +
            "Your message is back in the box below.", true);
        } else {
          supErr("supReplyErr",
            "Couldn't send that reply — it's back in the box below. " +
            "Check your connection and try again.");
        }
      });
  };

  window.bvSupportToggleClose = function () {
    var id = SUP.openThreadId;
    var t = SUP.inboxThreads.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    var next = t.status === "open" ? "closed" : "open";
    sb.from("support_threads").update({ status: next, needs_human: false, ai_enabled: true }).eq("id", id)
      .then(function (res) {
        if (res.error) throw res.error;
        t.status = next; t.needs_human = false; t.ai_enabled = true;
        supRenderThreadMeta(t); supRenderInbox();
      })
      .catch(function (e) { console.error("[BookView] thread status failed", e); });
  };

  function supportBoot(profile) {
    SUP.email = (profile && profile.email) || (BV.user && BV.user.email) || "";
    SUP.ready = true;
    var btn = document.getElementById("bvSupportBtn");
    if (btn) btn.style.display = "inline-flex";
    // FIX-001: the bar tab is for every signed-in user (markup
    // renders it always; this un-hides it if a prior reset hid it).
    // is_support below now only decides ROUTING (inbox vs own
    // thread panel), never visibility.
    var tab = document.getElementById("tab-support");
    if (tab) tab.style.display = "";
    supLoadThread();
    // One steady 15s poll: an open panel reloads its messages; a
    // closed one reloads the thread so the unread badge stays honest.
    SUP.timers.push(setInterval(function () {
      if (!BV.user) return;
      if (supPanelOpen()) supLoadMessages();
      else supLoadThread();
    }, 15000));
    sb.rpc("is_support").then(function (res) {
      // FIX-001: staff flag for bvSupportTab routing only. A failed
      // check leaves the user on their own thread panel — RLS is
      // the boundary either way.
      SUP.isSupport = !res.error && res.data === true;
      var link = document.getElementById("supInboxLink");
      if (link) link.style.display = SUP.isSupport ? "" : "none";
    }).catch(function () { /* own-thread panel; RLS is the boundary */ });
  }

  function supportReset() {
    veraMisses = {}; pendingSendKey = ""; /* BV-22: no retry crosses accounts */
    SUP.failedText = "";
    SUP.timers.forEach(clearInterval);
    SUP.timers = [];
    SUP.ready = false; SUP.isSupport = false;
    SUP.thread = null; SUP.messages = []; SUP.openThreadId = null;
    var btn = document.getElementById("bvSupportBtn");
    if (btn) btn.style.display = "none";
    var p = document.getElementById("bvSupportPanel");
    if (p) p.style.display = "none";
    supErr("bvSupportErr", "");
    supErr("supReplyErr", "");
    // FIX-001: the tab itself stays rendered (7-slot bar, Vera
    // dead-center; the sign-in gate covers it while signed out) —
    // only its active state and badge clear.
    var tab = document.getElementById("tab-support");
    if (tab) tab.classList.remove("active");
    supBadge();
  }

  // ------------------------------------------- first run + sample book
  // Product build (Dec 5 2026): a brand-new account should land on a
  // board that explains itself. Two pieces, both per-account and both
  // stored the way this codebase already stores per-user UI state —
  // localStorage keys scoped by user id (the support module's
  // bvSupSeen pattern):
  //   bvWelcomeV1:<uid>        — the 3-step welcome has been seen
  //   bvSample:<uid>:choice    — offer answered: loaded|empty|removed
  //   bvSample:<uid>:uuids     — the seeded cases' ids, so the Sample
  //                              flag (and one-tap removal) survives
  //                              reloads even though the cases table
  //                              has no sample column.
  function sampleKey(suffix) { return "bvSample:" + (BV.user ? BV.user.id : "anon") + ":" + suffix; }
  function lsGet(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function sampleChoice() { return lsGet(sampleKey("choice")); }
  function sampleUuids() {
    try { return JSON.parse(lsGet(sampleKey("uuids")) || "[]"); } catch (e) { return []; }
  }
  function boardIsEmpty() {
    return !S.cases.length && !S.renewals.length && !S.licenses.length && !S.events.length;
  }

  window.bvSampleLoad = function () {
    if (typeof SEED === "undefined" || !SEED.cases) return;
    var seedCases = structuredClone(SEED.cases);
    var uuids = [];
    seedCases.forEach(function (c) {
      c.sample = true;              // the clearly-marked flag
      c._uuid = crypto.randomUUID();
      uuids.push(c._uuid);
    });
    S.cases = seedCases;
    lsSet(sampleKey("uuids"), JSON.stringify(uuids));
    lsSet(sampleKey("choice"), "loaded");
    save(); renderAll(); bvSampleRefresh();
  };
  window.bvSampleDismiss = function () {
    lsSet(sampleKey("choice"), "empty");
    bvSampleRefresh();
  };
  window.bvSampleRemove = function () {
    S.cases = S.cases.filter(function (c) { return !c.sample; });
    lsSet(sampleKey("uuids"), "[]");
    lsSet(sampleKey("choice"), "removed");
    save(); renderAll(); bvSampleRefresh();
  };

  function bvSampleRefresh() {
    if (!BV.user || typeof S === "undefined" || !S || !S.cases) return;
    if (BV.bookOwnerId && BV.bookOwnerId !== BV.user.id) {
      // A member on a shared book: the sample offer is the owner's
      // first-run business, never theirs — and it must never offer
      // to seed or strip someone else's real book.
      var sbar0 = document.getElementById("bvSampleBar");
      if (sbar0) sbar0.remove();
      return;
    }
    var dash = document.getElementById("view-dash");
    if (!dash) return;
    var bar = document.getElementById("bvSampleBar");
    var samples = S.cases.filter(function (c) { return c.sample; }).length;
    var mode = samples > 0 ? "loaded"
      : (boardIsEmpty() && !sampleChoice() ? "offer" : "");
    if (!mode) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "bvSampleBar";
      dash.insertBefore(bar, dash.querySelector(".casescard") || null);
    }
    if (mode === "loaded") {
      bar.className = "bv-sample-bar loaded";
      bar.innerHTML = "<span><b>Sample book.</b> You're exploring " + samples +
        " sample case" + (samples === 1 ? "" : "s") + ", labeled <b>Sample</b> — not your real book.</span>" +
        '<button class="btn plain" onclick="bvSampleRemove()">Remove sample book</button>';
    } else {
      bar.className = "bv-sample-bar";
      bar.innerHTML = "<span><b>New here?</b> Load the sample book — the demo's cases, labeled as samples — and look around. One tap removes them when you're done.</span>" +
        '<span class="bv-sample-btns"><button class="btn" onclick="bvSampleLoad()">Load the sample book</button>' +
        '<button class="btn plain" onclick="bvSampleDismiss()">Start empty</button></span>';
    }
  }

  // The 3-step welcome: 1 Your board, 2 Meet Vera, 3 Import your
  // cases. Once per account; any exit (Done, Skip, ×, backdrop)
  // records it as seen. Cloud Vera is live (FIX-017 retired the
  // "isn't switched on yet" welcome copy).
  var welcomeStep = 1;
  function welcomeKey() { return "bvWelcomeV1:" + (BV.user ? BV.user.id : "anon"); }
  function welcomeRender() {
    document.querySelectorAll("#bvWelcomeBack .bv-wstep").forEach(function (el) {
      el.style.display = Number(el.getAttribute("data-step")) === welcomeStep ? "" : "none";
    });
    document.querySelectorAll("#bvWelcomeBack .bv-wdot").forEach(function (el, i) {
      el.classList.toggle("on", i === welcomeStep - 1);
    });
    var back = document.getElementById("bvWelcomeBackBtn");
    if (back) back.style.visibility = welcomeStep === 1 ? "hidden" : "";
    var next = document.getElementById("bvWelcomeNextBtn");
    if (next) next.textContent = welcomeStep === 3 ? "Done" : "Next";
  }
  window.bvWelcomeNav = function (dir) {
    welcomeStep += dir;
    if (welcomeStep > 3) { window.bvWelcomeClose(); return; }
    if (welcomeStep < 1) welcomeStep = 1;
    welcomeRender();
  };
  window.bvWelcomeClose = function () {
    lsSet(welcomeKey(), new Date().toISOString());
    var b = document.getElementById("bvWelcomeBack");
    if (b) b.classList.remove("open");
  };
  function maybeShowWelcome() {
    if (lsGet(welcomeKey())) return;
    welcomeStep = 1;
    welcomeRender();
    var b = document.getElementById("bvWelcomeBack");
    if (b) b.classList.add("open");
  }

  // Runs once, right after the board loads at sign-in: re-apply the
  // Sample flag to any seeded cases (their uuids are the record),
  // prune uuids of cases deleted by hand, then offer/welcome.
  function bvAfterBoardLoad() {
    if (BV.bookOwnerId && BV.bookOwnerId !== BV.user.id) {
      // Members land on the shared book: no sample offer, no
      // first-run welcome — both belong to an owner's own first run.
      return;
    }
    var stored = sampleUuids();
    if (stored.length) {
      var hit = false;
      S.cases.forEach(function (c) {
        if (c._uuid && stored.indexOf(c._uuid) >= 0) { c.sample = true; hit = true; }
      });
      var alive = S.cases.map(function (c) { return c._uuid; });
      lsSet(sampleKey("uuids"), JSON.stringify(stored.filter(function (u) {
        return alive.indexOf(u) >= 0;
      })));
      if (hit) renderAll();
    }
    bvSampleRefresh();
    maybeShowWelcome();
  }

  // ------------------------------------------------------------ sharing
  // Sharing mode (migration 0007, Dec 5 2026): one book, several
  // logins. The database model lives in the migration; this layer
  // only renders what RLS allows and routes every write through the
  // book owner's id (loadBoard/syncNow above). Member management
  // goes through the book_invite / book_revoke / book_set_role RPCs
  // — there is no client write path to book_members at all.
  //
  // Role gating here is CHROME, per the codebase doctrine: the
  // viewer freeze (body.bv-ro CSS + the function guards below) and
  // the owner-only invite controls make the UI honest, while
  // migration 0007's RLS refuses out-of-role writes at the database
  // even if this layer is bypassed entirely.
  function bvLoadMembers() {
    if (!BV.bookOwnerId) return Promise.resolve([]);
    return sb.from("book_members").select("*")
      .eq("book_id", BV.bookOwnerId)
      .order("created_at", { ascending: true })
      .then(function (res) {
        if (res.error) { BV.members = []; return []; } // pre-0007 backend: nobody
        var rows = res.data || [];
        var ids = rows.map(function (r) { return r.member_user_id; })
          .filter(function (x) { return !!x; });
        if (BV.bookOwnerId !== BV.user.id) ids.push(BV.bookOwnerId);
        if (!ids.length) { BV.members = rows; return rows; }
        return sb.from("profiles").select("id, email, display_name")
          .in("id", ids)
          .then(function (pres) {
            var byId = {};
            (pres.data || []).forEach(function (p) { byId[p.id] = p; });
            rows.forEach(function (r) {
              r._profile = r.member_user_id ? (byId[r.member_user_id] || null) : null;
            });
            var op = byId[BV.bookOwnerId];
            if (op) {
              BV.bookOwnerLabel = (op.display_name || op.email || "The owner") + "’s book";
            }
            BV.members = rows;
            return rows;
          });
      })
      .catch(function () { BV.members = BV.members || []; return BV.members; });
  }

  function bvBookBarRender() {
    var bar = document.getElementById("bvBookBar");
    var ctx = document.getElementById("bvBookCtx");
    if (!bar || !ctx || !BV.user) return;
    var shared = BV.bookOwnerId && BV.bookOwnerId !== BV.user.id;
    if (!shared) {
      ctx.innerHTML = "<b>Your book</b>" + (BV.members.length
        ? " · shared with " + BV.members.length + (BV.members.length === 1 ? " person" : " people")
        : "");
    } else {
      ctx.innerHTML = "<b>" + esc(BV.bookOwnerLabel || "Shared book") + "</b>" +
        '<span class="bv-role-badge ' + esc(BV.role) + '">' + esc(BV.role) + "</span>" +
        (BV.role === "viewer" ? " · view-only" : "");
    }
    bar.style.display = "";
    document.body.classList.toggle("bv-ro", BV.role === "viewer");
  }

  // Viewer guards: the prototype's mutating entry points are global
  // functions (inline onclick handlers resolve them at click time),
  // so a viewer session replaces them with a polite refusal. CSS
  // (body.bv-ro in app.html) hides/freezes the controls themselves;
  // this is the second layer, and RLS is the third.
  var bvGuardedNames = {};
  function bvReadOnlyNote() {
    setPill("View-only access — you can't change this book", true);
    clearTimeout(BV.roTimer);
    BV.roTimer = setTimeout(function () {
      if (!BV.syncError) setPill("Cloud board loaded ✓", false);
    }, 2600);
  }
  function bvInstallViewerGuards() {
    /* BV-14: every board-mutating entry point, including the
       task deletes the original list missed (deleteListTask /
       deleteOtherTask / deleteTask). The wrapper checks the
       CURRENT role at call time and delegates to the original
       for owner/editor, so installing guards in a viewer session
       does not permanently freeze a later editable session. */
    ["quickAddTask", "toggleListTask", "deleteListTask",
     "toggleOtherTask", "deleteOtherTask", "saveOtherTaskLabel",
     "openTaskEditor", "openOtherTaskEditor", "saveTaskEditor",
     "addTaskToCalendar", "addOtherTaskToCalendar",
     "addTaskToCalendarFromEditor",
     "toggleTask", "deleteTask", "addTask",
     "archiveCase", "restoreCase", "deleteCase", "bringBackCase",
     "deleteForeverCase", "startEdit", "saveEdit",
     "addLicenseForm", "doImport", "openImport"].forEach(function (name) {
      if (bvGuardedNames[name]) return;
      if (typeof window[name] === "function") {
        bvGuardedNames[name] = true;
        var orig = window[name];
        window[name] = function () {
          if (BV.role === "viewer" || BV.offline) {
            bvReadOnlyNote();
            return undefined;
          }
          return orig.apply(this, arguments);
        };
      }
    });
  }

  // ------------------------------------------------------ share panel
  function bvMembersSig() {
    return (BV.members || []).map(function (r) {
      return r.invited_email + ":" + r.role + ":" + (r.member_user_id || "");
    }).join("|");
  }

  window.bvShareOpen = function () {
    var b = document.getElementById("bvShareBack");
    if (b) b.classList.add("open");
    bvShareRender();
    var sig = bvMembersSig();
    bvLoadMembers().then(function () {
      // Refresh the list if it changed underneath us — but never
      // re-render over an invite form the owner may already be
      // typing in (a re-render rebuilds the panel's DOM).
      if (bvMembersSig() !== sig) { bvShareRender(); bvBookBarRender(); }
    });
  };
  window.bvShareClose = function () {
    var b = document.getElementById("bvShareBack");
    if (b) b.classList.remove("open");
  };

  function bvMemberName(r) {
    if (r._profile) return r._profile.display_name || r._profile.email || r.invited_email;
    return r.invited_email;
  }

  function bvShareRender() {
    var body = document.getElementById("bvShareBody");
    if (!body) return;
    var isOwner = BV.role === "owner";
    var html = "";
    // The owner row: "You" for the owner; the owner's name for members.
    html += '<div class="bv-member"><span class="bv-m-who">' +
      '<span class="bv-m-name">' + (isOwner ? "You" : esc(BV.bookOwnerLabel.replace(/’s book$/, ""))) + "</span>" +
      '<span class="bv-role-badge owner">Owner</span>' +
      '<span class="bv-m-sub">' + (isOwner ? "Owns this book and pays for it" : "Owns this book") + "</span></span></div>";
    if (!BV.members.length) {
      html += '<p class="dim" style="padding:4px 2px 10px">Nobody else is in this book yet.</p>';
    }
    BV.members.forEach(function (r, ri) {
      var mine = r.member_user_id && BV.user && r.member_user_id === BV.user.id;
      html += '<div class="bv-member"><span class="bv-m-who">' +
        '<span class="bv-m-name">' + esc(bvMemberName(r)) + (mine ? " (you)" : "") + "</span>" +
        '<span class="bv-role-badge ' + esc(r.role) + '">' + esc(r.role) + "</span>" +
        '<span class="bv-m-sub">' + esc(r.invited_email) +
        (r.member_user_id ? "" : " · invite pending — joins only if they accept") +
        "</span></span>";
      if (isOwner) {
        html += '<span class="bv-m-actions">' +
          '<select aria-label="Role for ' + esc(r.invited_email) + '" onchange="bvShareSetRoleIdx(' + ri + ', this.value)">' +
            '<option value="editor"' + (r.role === "editor" ? " selected" : "") + ">Editor</option>" +
            '<option value="viewer"' + (r.role === "viewer" ? " selected" : "") + ">Viewer</option>" +
          "</select>" +
          '<button class="btn plain" onclick="bvShareRevokeIdx(' + ri + ')">Revoke</button>' +
          "</span>";
      }
      html += "</div>";
    });
    if (isOwner) {
      html += '<div class="bv-invite-row">' +
        '<input id="bvInviteEmail" type="email" placeholder="Teammate\u2019s email" autocomplete="off" aria-label="Email to invite" onkeydown="if(event.key===\'Enter\')bvShareInvite()">' +
        '<select id="bvInviteRole" aria-label="Role for the invite">' +
          '<option value="editor">Editor — can work the book</option>' +
          '<option value="viewer">Viewer — read-only</option>' +
        "</select>" +
        '<button class="btn" onclick="bvShareInvite()">Invite</button></div>' +
        '<p class="bv-share-note">Editors can work cases, tasks and the calendar. Viewers can look, not touch. ' +
        'You can change a role or revoke access any time — a revoke takes effect at their next page load. ' +
        'One Vera task pool covers the whole book, from your plan.</p>' +
        '<p class="bv-share-note">New to BookView? An invite shares your book, but the person still needs a place on ' +
        'BookView\u2019s invitation list before their first sign-in will open it — if they get an \u201Cinvite only\u201D ' +
        'screen, ask BookView support to add them.</p>' +
        '<p class="bv-share-err" id="bvShareErr" style="display:none"></p>';
    } else {
      html += '<p class="bv-share-note">You have <b>' + esc(BV.role) + '</b> access to this book. ' +
        (BV.role === "viewer"
          ? "Viewers can look at everything but change nothing."
          : "Editors can work cases, tasks and the calendar; the owner manages members and billing.") +
        "</p>";
    }
    body.innerHTML = html;
  }

  function bvShareErr(msg) {
    var e = document.getElementById("bvShareErr");
    if (!e) return;
    e.textContent = msg || "";
    e.style.display = msg ? "" : "none";
  }

  window.bvShareInvite = function () {
    var inp = document.getElementById("bvInviteEmail");
    var sel = document.getElementById("bvInviteRole");
    var email = ((inp && inp.value) || "").trim();
    var role = sel ? sel.value : "editor";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      bvShareErr("Enter the email address to invite.");
      return;
    }
    bvShareErr("");
    sb.rpc("book_invite", { p_email: email, p_role: role })
      .then(function (res) {
        if (res.error) throw res.error;
        return bvLoadMembers();
      })
      .then(function () { bvShareRender(); bvBookBarRender(); })
      .catch(function (e) {
        console.error("[BookView] invite failed", e);
        console.error("[BookView] share send that invite failed", e);
        bvShareErr("Couldn't send that invite. Check the email address and try again.");
      });
  };

  // Phase 2: share controls pass a member index — the email is
  // looked up here, never interpolated into handler code.
  window.bvShareRevokeIdx = function (i) {
    var r = (BV.members || [])[i];
    if (r) window.bvShareRevoke(r.invited_email);
  };
  window.bvShareSetRoleIdx = function (i, role) {
    var r = (BV.members || [])[i];
    if (r) window.bvShareSetRole(r.invited_email, role);
  };
  window.bvShareRevoke = function (email) {
    bvShareErr("");
    sb.rpc("book_revoke", { p_email: email })
      .then(function (res) {
        if (res.error) throw res.error;
        return bvLoadMembers();
      })
      .then(function () { bvShareRender(); bvBookBarRender(); })
      .catch(function (e) {
        console.error("[BookView] revoke failed", e);
        console.error("[BookView] share revoke failed", e);
        bvShareErr("Couldn't revoke. Check the email address and try again.");
      });
  };

  window.bvShareSetRole = function (email, role) {
    bvShareErr("");
    sb.rpc("book_set_role", { p_email: email, p_role: role })
      .then(function (res) {
        if (res.error) throw res.error;
        return bvLoadMembers();
      })
      .then(function () { bvShareRender(); })
      .catch(function (e) {
        console.error("[BookView] role change failed", e);
        console.error("[BookView] share change that role failed", e);
        bvShareErr("Couldn't change that role. Check the email address and try again.");
        bvShareRender();
      });
  };

  // ---------------------------------------------------- history sheet
  var histRequest=0;
  window.bvHistoryOpen = function () {
    var request=++histRequest, board=BV.boardId;
    var b = document.getElementById("bvHistoryBack");
    if (b) b.classList.add("open");
    var body = document.getElementById("bvHistoryBody");
    bvHistoryRender([], [], "Checking cloud recovery history…");
    // FIX-006: History also reads the tombstone snapshots so a
    // deleted-forever case can be recovered from here. A backend
    // without the snapshot column just yields no Recover buttons.
    Promise.all([
      sb.from("case_history").select("*")
        .eq("board_id", BV.boardId)
        .eq("action", "deleted")
        .order("created_at", { ascending: false })
        .limit(100),
      sb.from("case_tombstones").select("*")
        .eq("board_id", BV.boardId)
        .not("snapshot", "is", null)
        .is("recovered_at", null)
    ]).then(function (rs) {
        if(request!==histRequest||board!==BV.boardId)return;
        if (rs[0].error || rs[1].error) throw new Error("history read unavailable");
        bvHistoryRender(rs[0].data || [], rs[1].data || []);
      })
      .catch(function (e) {
        console.error("[BookView] history load failed", e);
        if(request===histRequest&&board===BV.boardId)bvHistoryRender([], [], "Cloud history unavailable; showing local entries only.");
      });
  };
  window.bvHistoryClose = function () {
    var b = document.getElementById("bvHistoryBack");
    if (b) b.classList.remove("open");
  };

  // Bring back from History (Dec 8, 2026): AJ went looking for the
  // undo in the History sheet, so a history entry that records a
  // case's deletion carries a Bring back button whenever that case
  // is CURRENTLY soft-deleted (present in local state with deletedAt
  // set). The join is case_id -> the case's cloud uuid. The label
  // snapshot is only a fallback for legacy rows with no case_id,
  // and only when it identifies exactly one deleted case — a reused
  // label must never make an old deletion look recoverable by
  // pointing Bring back at a different case. AJ, Dec 16/21: History
  // carries no delete rows that can't be recovered, and no duplicate
  // rows for one recoverable case — a deleted entry renders only
  // when Bring back can actually act (soft-deleted case still
  // present, or a tombstone snapshot), once per recoverable target.
  // Non-recoverable delete-forever rows are hidden in the UI;
  // tombstone data stays backend-side.
  var histBackKeys = [];
  function histDeletedCase(r) {
    if (r.action !== "deleted") return null;
    var cs = (typeof S !== "undefined" && S && S.cases) || [];
    var matches = cs.filter(function (c) {
      if (!c.deletedAt) return false;
      return r.case_id ? c._uuid === r.case_id
        : !!(r.case_label && c.who === r.case_label);
    });
    return matches.length === 1 ? matches[0] : null;
  }
  window.bvHistoryBringBack = function (i) {
    if (BV.role === "viewer") return;  // read-only; RLS is the backstop
    var key = histBackKeys[i];
    if (key == null) return;
    var cs = (typeof S !== "undefined" && S && S.cases) || [];
    var c = null;
    for (var j = 0; j < cs.length; j++) {
      var hit = key.uuid ? cs[j]._uuid === key.uuid : cs[j].who === key.who;
      if ((cs[j].deletedAt || cs[j].archivedAt) && hit) { c = cs[j]; break; }
    }
    if (!c) { window.bvHistoryOpen(); return; }  // stale row — reload the sheet
    delete c.deletedAt;
    delete c.deletedBy;
    delete c.archivedAt;
    save();            // the normal path: localStorage + cloud sync writes deleted_at back to null
    renderAll();       // board, KPIs, Tasks, calendar reflect the restore
    window.bvHistoryOpen();  // re-render the sheet: this row's button is gone now
  };

  // FIX-006 recover: re-insert the case + tasks from the tombstone
  // snapshot under the original label, then mark the tombstone
  // recovered so reconcile never deletes the recovered case.
  var histRecoverKeys = [];
  var histRecoverTombs = {};
  function histRecoverableTomb(r, tombs) {
    if (r.action !== "deleted") return null;
    var cs = (typeof S !== "undefined" && S && S.cases) || [];
    // Already back on the board (recovered or never left): no button.
    // Identity is case_id when the row has one; the label is only a
    // legacy fallback, so a new case reusing the label neither blocks
    // nor falsely enables recovery of the old one.
    for (var i = 0; i < cs.length; i++) {
      var activeHit = r.case_id ? cs[i]._uuid === r.case_id
        : !!(r.case_label && cs[i].who === r.case_label);
      if (!cs[i].deletedAt && activeHit) return null;
    }
    for (var j = 0; j < (tombs || []).length; j++) {
      var tb = tombs[j];
      if (!tb.snapshot || tb.recovered_at) continue;
      var tombHit = r.case_id ? tb.case_id === r.case_id
        : !!(r.case_label && tb.case_label === r.case_label);
      if (tombHit) return tb;
    }
    return null;
  }
  window.bvHistoryRecover = function (i) {
    if (BV.role === "viewer") return;  // read-only; RLS is the backstop
    var tb = histRecoverTombs[histRecoverKeys[i]];
    if (!tb || !tb.snapshot || !tb.snapshot.case) { window.bvHistoryOpen(); return; }
    var snap = tb.snapshot;
    var newId = crypto.randomUUID();
    var row = Object.assign({}, snap.case, {
      id: newId,
      board_id: BV.boardId,
      owner_id: BV.bookOwnerId,
      client_ref: newId,
      deleted_at: null
      // archived_at rides along: a case deleted from Archived
      // recovers back to Archived, matching Bring back.
    });
    insertCaseRow(row).then(function (res) {
      var tasks = (snap.tasks || []).map(function (t, pos) {
        return {
          case_id: newId, owner_id: BV.bookOwnerId,
          title: t.title, done: !!t.done,
          due_date: t.due_date || null, due_time: t.due_time || null, reminder_offset_minutes: t.reminder_offset_minutes == null ? null : t.reminder_offset_minutes,
          position: typeof t.position === "number" ? t.position : pos
        };
      });
      return tasks.length
        ? sb.from("case_tasks").insert(tasks).then(function (r2) {
            if (r2.error) throw r2.error;
          })
        : null;
    }).then(function () {
      return sb.from("case_tombstones")
        .update({ recovered_at: new Date().toISOString() })
        .eq("id", tb.id);
    }).then(function () {
      return loadBoard();
    }).then(function () {
      window.bvHistoryOpen();
    }).catch(function (e) {
      console.error("[BookView] recover failed", e);
      var body = document.getElementById("bvHistoryBody");
      if (body) body.innerHTML = '<p class="dim">Couldn\u2019t recover that case \u2014 please try again.</p>';
    });
  };

  function bvHistoryRender(rows, tombs, notice) {
    var body = document.getElementById("bvHistoryBody");
    if (!body) return;
    histBackKeys = [];
    histRecoverKeys = [];
    histRecoverTombs = {};
    var label = function (v) { return esc(window.bvLabel ? bvLabel(v) : v); };
    // AJ, Dec 21: History is recoverable ONLY. Audit rows (created,
    // updated, and every other non-recoverable entry) never render;
    // they stay backend-side. Archived and deleted entries render
    // only when Bring back can actually act on them, merged into one
    // newest-first list (archived used to pin above newer deletes).
    var entries = [];
    var seq = 0;
    function pushEntry(when, html) {
      var ts = Date.parse(when);
      entries.push({ ts: isNaN(ts) ? 0 : ts, seq: seq++, html: html });
    }
    // Archived cases aren't logged to case_history, so surface the
    // currently-archived ones from local state — recoverable, with
    // the same Bring back action as a soft delete.
    var cs = (typeof S !== "undefined" && S && S.cases) || [];
    var histSeenTargets = {};
    cs.filter(function (c) { return c.archivedAt || c.deletedAt; })
      .forEach(function (c) {
        var back = "";
        if (BV.role !== "viewer") {
          histBackKeys.push({ uuid: c._uuid || null, who: c.who });
          back = '<button class="btn plain" onclick="bvHistoryBringBack(' + (histBackKeys.length - 1) + ')">Bring back</button>';
        }
        var field=c.deletedAt?"deleted_at":"archived_at", when=c.deletedAt||c.archivedAt;
        var base=BV.base&&BV.base.cases&&BV.base.cases[c._uuid];
        var durable=!!(base&&base.payload&&Date.parse(base.payload[field])===Date.parse(when));
        histSeenTargets["case:"+(c._uuid||("idx:"+cs.indexOf(c)))]=true;
        pushEntry(when, '<div class="bv-hist-row">' +
          '<span class="bv-hist-actor">'+(c.deletedAt?"Deleted":"Archived")+"</span>" +
          '<span class="bv-hist-what"><b>' + label(c.who) + "</b> — "+(durable?"Saved — recoverable":"Pending sync — local only")+"</span>" +
          '<span class="bv-hist-when">' + esc(supWhen(when)) + "</span>" + back + "</div>");
      });
    // One row per recoverable target: repeated "deleted" entries for
    // the same case/tombstone (e.g. double-logged deletes) collapse
    // to the newest row instead of stacking identical Bring back
    // buttons that all act on the same case.
    (rows || []).forEach(function (r) {
      if (r.action !== "deleted") return;  // audit row — never shown
      var dc = histDeletedCase(r);
      var tb = dc ? null : histRecoverableTomb(r, tombs);
      if (!dc && !tb) return;  // can't be brought back — hidden
      var targetKey = dc ? "case:" + (dc._uuid || ("idx:" + cs.indexOf(dc)))
        : "tomb:" + tb.id;
      if (histSeenTargets[targetKey]) return;
      histSeenTargets[targetKey] = true;
      var back = "";
      if (BV.role !== "viewer") {
        if (dc) {
          histBackKeys.push({ uuid: dc._uuid || null, who: dc.who });
          back = '<button class="btn plain" onclick="bvHistoryBringBack(' + (histBackKeys.length - 1) + ')">Bring back</button>';
        } else {
          histRecoverKeys.push(tb.id);
          histRecoverTombs[tb.id] = tb;
          back = '<button class="btn plain" onclick="bvHistoryRecover(' + (histRecoverKeys.length - 1) + ')">Bring back</button>';
        }
      }
      pushEntry(r.created_at, '<div class="bv-hist-row">' +
        '<span class="bv-hist-actor">' + esc(r.actor_label || "Someone") + "</span>" +
        '<span class="bv-hist-what">deleted <b>' + label(r.case_label) + "</b> — Saved — recoverable</span>" +
        '<span class="bv-hist-when">' + esc(supWhen(r.created_at)) + "</span>" + back + "</div>");
    });
    // Orphan tombstones: a recoverable snapshot whose deleted row is
    // missing from case_history (aged out of the 100-row limit, or
    // never logged) must still render — History is driven by
    // recoverable targets, not by history rows. Anything a history
    // row already claimed is in histSeenTargets and skipped here.
    (tombs || []).forEach(function (tb) {
      if (!tb || !tb.snapshot || !tb.snapshot.case || tb.recovered_at) return;
      var targetKey = "tomb:" + tb.id;
      if (histSeenTargets[targetKey]) return;
      var snapLabel = tb.case_label || tb.snapshot.case.label ||
        tb.snapshot.case.who || "";
      var present = cs.filter(function (c) {
        return tb.case_id ? c._uuid === tb.case_id
          : !!(snapLabel && c.who === snapLabel);
      });
      // Already back on the board (active or archived): no row here —
      // an archived case already renders from local state above.
      if (present.some(function (c) { return !c.deletedAt; })) return;
      var dc2 = present.length === 1 && present[0].deletedAt ? present[0] : null;
      if (dc2 && histSeenTargets["case:"+(dc2._uuid||("idx:"+cs.indexOf(dc2)))])return;
      if (present.length && !dc2) return;  // ambiguous label — never guess
      histSeenTargets[targetKey] = true;
      var back = "";
      if (BV.role !== "viewer") {
        if (dc2) {
          histBackKeys.push({ uuid: dc2._uuid || null, who: dc2.who });
          back = '<button class="btn plain" onclick="bvHistoryBringBack(' + (histBackKeys.length - 1) + ')">Bring back</button>';
        } else {
          histRecoverKeys.push(tb.id);
          histRecoverTombs[tb.id] = tb;
          back = '<button class="btn plain" onclick="bvHistoryRecover(' + (histRecoverKeys.length - 1) + ')">Bring back</button>';
        }
      }
      var when = tb.deleted_at || tb.created_at || null;
      pushEntry(when, '<div class="bv-hist-row">' +
        '<span class="bv-hist-actor">Deleted</span>' +
        '<span class="bv-hist-what">deleted <b>' + label(snapLabel) + "</b> — Saved — recoverable</span>" +
        '<span class="bv-hist-when">' + (when ? esc(supWhen(when)) : "") + "</span>" + back + "</div>");
    });
    entries.sort(function (a, b) { return (b.ts - a.ts) || (a.seq - b.seq); });
    var review="";
    try{
      var stash=JSON.parse(localStorage.getItem(cacheKey("bvDeletedSnapshots"))||"{}");
      var durableIds=new Set((tombs||[]).map(function(t){return t.case_id;}));
      Object.keys(stash).forEach(function(k){
        if(!durableIds.has(k))review+='<p class="dim">'+label(stash[k].who)+' — permanent deletion pending sync; local snapshot only.</p>';
      });
      var saved=bvRecoveryEntries();
      if(saved.length&&BV.role!=="viewer"){
        review+='<p>Local sync review: '+saved.length+' retained candidate(s). Saved values may differ; download and compare before discarding. Not a backup.</p>';
        saved.forEach(function(e){review+='<p class="dim">'+esc(e.notes.join("; "))+'</p>';});
        review+='<button class="btn plain" onclick="bvSyncReviewDownload()">Download local review</button> <button class="btn plain" onclick="bvSyncReviewClear()">Discard review copies</button>';
      }
    }catch(e){review+='<p>Local recovery storage unavailable.</p>';}
    body.innerHTML=(notice?'<p class="dim">'+esc(notice)+'</p>':"")+review+(entries.length ? entries.map(function (e) { return e.html; }).join("")
      : '<p class="dim">Nothing to bring back in the available history.</p>');
  }

  function shareReset() {
    BV.bookOwnerId = null; BV.role = "owner"; BV.members = []; BV.bookOwnerLabel = "";
    nbReset(); // Batch 1: the notebook belongs to the book just left
    dgReset(); // Deploy 5: so does the patrol digest + badge
    drReset(); // Dec 16 stress fix: and the drafts tray
    var bar = document.getElementById("bvBookBar");
    if (bar) bar.style.display = "none";
    document.body.classList.remove("bv-ro");
    ["bvShareBack", "bvHistoryBack"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.remove("open");
    });
  }

  // Offline board (Dec 23, 2026): shell from service worker, board
  // from this user's scoped local cache, READ-ONLY (viewer guards).
  // Only when a session exists and the cache key belongs to that
  // exact user id — never another account's board.
  function bvOfflineBoard() {
    // Cached membership is not authority after revocation. Fail closed without
    // a verified session/book; retained local work is not rendered offline.
    return false;
  }
  // Pending book invites: explicit accept/decline (0034).
  function bvPendingInvites() {
    if (!BV.user) return Promise.resolve([]);
    return sb.rpc("list_pending_invites").then(function (res) {
      var rows = (!res.error && Array.isArray(res.data)) ? res.data : [];
      var host = document.getElementById("bvPendingInvites");
      if (!rows.length) { if (host) host.remove(); return rows; }
      if (!host) {
        host = document.createElement("div");
        host.id = "bvPendingInvites";
        host.setAttribute("role", "region");
        host.setAttribute("aria-label", "Pending book invites");
        host.style.cssText = "margin:12px auto;max-width:1144px;padding:12px 16px;border:1px solid var(--border,#ccc);border-radius:12px;background:var(--surface,#fff);color:var(--text,#111)";
        var bar = document.getElementById("bvBookBar");
        if (bar && bar.parentNode) bar.parentNode.insertBefore(host, bar.nextSibling);
        else document.body.insertBefore(host, document.body.firstChild);
      }
      host.textContent = "";
      rows.forEach(function (r) {
        var row = document.createElement("div");
        row.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:6px 0";
        var label = document.createElement("span");
        label.textContent = "You were invited to join a shared book as " + (r.role || "viewer") + ". Accepting gives you access to that book; your own book stays separate.";
        label.style.flex = "1 1 260px";
        var acc = document.createElement("button"); acc.className = "btn"; acc.textContent = "Accept invite";
        var dec = document.createElement("button"); dec.className = "btn plain"; dec.textContent = "Decline";
        acc.addEventListener("click", function () {
          acc.disabled = dec.disabled = true;
          sb.rpc("accept_invite", { p_book_id: r.book_id }).then(function (res2) {
            if (res2.error || !res2.data || !res2.data.ok) throw new Error("accept failed");
            return loadBoard();
          }).then(function () { bvAfterBoardLoad(); return bvPendingInvites(); })
            .catch(function () { acc.disabled = dec.disabled = false; label.textContent = "Couldn't accept that invite. Please try again."; });
        });
        dec.addEventListener("click", function () {
          acc.disabled = dec.disabled = true;
          sb.rpc("decline_invite", { p_book_id: r.book_id }).then(function () { return bvPendingInvites(); })
            .catch(function () { acc.disabled = dec.disabled = false; });
        });
        row.appendChild(label); row.appendChild(acc); row.appendChild(dec);
        host.appendChild(row);
      });
      return rows;
    }).catch(function () { return []; });
  }
  window.bvPendingInvites = bvPendingInvites;

  // ------------------------------------------------------------ boot
  function boot(session) {
    var epoch=isolationEpoch;
    if(isolationLocked)return;
    if (!session) { gateShow("gateSignIn"); setPill("Signed out", false); supportReset(); shareReset(); return; }
    BV.user = session.user;
    sb.from("profiles").select("id, email").eq("id", BV.user.id).maybeSingle()
      .then(function (res) {
        assertEpoch(epoch);
        if (res.error) throw res.error;
        if (!res.data && !boot.__claimTried) {
          // Invite repair (migration 0033): signing in before being
          // allowlisted used to brick the account — the signup
          // trigger fires only on first-ever sign-in. Ask the
          // database to re-run the exact-email gate for this
          // session, then re-check for a profile once.
          boot.__claimTried = true;
          return sb.rpc("claim_invites").then(function () {
            return sb.from("profiles").select("id, email").eq("id", BV.user.id).maybeSingle();
          }).then(function (res2) {
            if (res2 && res2.data) { boot(session); return; }
            gateShow(BV.INVITE_ONLY ? "gateInvite" : "gateError");
            if (BV.INVITE_ONLY) setPill("Invite only", true);
          }).catch(function () {
            if(epoch!==isolationEpoch)return;
            gateShow(BV.INVITE_ONLY ? "gateInvite" : "gateError");
            if (BV.INVITE_ONLY) setPill("Invite only", true);
          });
        }
        if (!res.data) {
          // Authenticated, but no profile: the signup trigger creates
          // profiles only for invite_allowlist emails. While
          // INVITE_ONLY (config.js) holds, that's the invite-only
          // screen. If sign-up is ever opened and an account still
          // lands here, the database trigger wasn't updated with the
          // flag — a setup error, not an invitation state.
          if (BV.INVITE_ONLY) {
            gateShow("gateInvite");
            setPill("Invite only", true);
          } else {
            console.error("[BookView] account has no profile while INVITE_ONLY is off — check handle_new_user");
            gateShow("gateError");
          }
          return;
        }
        // Phase 2 (audit Top 10 #5): the loading gate stays up
        // until loadBoard resolves — the board behind it is still
        // seed/demo state at this point, and edits made in the
        // load window would be silently overwritten by the load.
        gateShow("gateLoading");
        if (document.activeElement && document.activeElement.blur)
          document.activeElement.blur();
        // Sign-out affordance.
        if (!document.getElementById("bvSignOut")) {
          var b = document.createElement("button");
          b.id = "bvSignOut";
          b.textContent = "Sign out";
          b.onclick = window.bvSignOut;
          document.body.appendChild(b);
          if (gate && gate.style.display === "flex") setAppInert(true);
        }
        supportBoot(res.data);
        // Invite acceptance is explicit (migration 0034): signing
        // in never links a book invite. Load own book, then prompt
        // for any pending invites addressed to this exact email.
        return loadBoard().then(function () {
          if(epoch!==isolationEpoch || isolationLocked)return;
          gateHide();
          bvAfterBoardLoad();
          bvPendingInvites();
        });
      })
      .catch(function (e) {
        if(epoch!==isolationEpoch || isolationLocked)return;
        if (bvOfflineBoard()) return;
        console.error("[BookView] boot failed");
        gateShow("gateError");
      });
  }

  var membershipCheckInFlight=false;
  function checkMembership(){
    if(isolationLocked||!BV.user||!BV.boardId||membershipCheckInFlight)return;
    var epoch=isolationEpoch,user=BV.user.id,board=BV.boardId;
    membershipCheckInFlight=true;
    resolveBook().then(function(member){
      assertEpoch(epoch);
      if((member?member.book_id:user)!==BV.bookOwnerId ||
         (member?(member.role||"viewer"):"owner")!==BV.role)
        finishTransition(isolationSession,user,board);
    }).catch(function(){if(epoch===isolationEpoch)isolationUnverified();})
      .finally(function(){if(epoch===isolationEpoch)membershipCheckInFlight=false;});
  }
  setInterval(checkMembership,30000);
  if(typeof window.addEventListener==="function")window.addEventListener("focus",checkMembership);
  document.addEventListener("visibilitychange",function(){if(!document.hidden)checkMembership();});
  rawSb.auth.getSession().then(function (res) {
    if(isolationEpoch===0)finishTransition(res.data.session,null,null);
  }).catch(function(){isolationNotice("Session verification unavailable.");});
  rawSb.auth.onAuthStateChange(function (_evt, session) {
    if(signingOut){deferredAuth=session;return;}
    if(BV.user && session && BV.user.id===session.user.id && !isolationLocked){
      isolationSession=session;
      // Token renewal is also a chance to detect changed membership.
      if(_evt==="TOKEN_REFRESHED" || _evt==="USER_UPDATED")setTimeout(checkMembership,0);
      return;
    }
    if(blockedExit){
      isolationSession=session;
      if(resumeOriginal(session))return;
      isolationNotice("Previous local work or cleanup is unresolved. Retry before opening another account.");
      return;
    }
    finishTransition(session,BV.user&&BV.user.id,null);
  });
})();
