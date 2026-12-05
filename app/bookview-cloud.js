/* BookView Stage 2 — cloud wiring layer.
 *
 * Loaded AFTER the v4.1 app script in app.html. In demo mode (no anon
 * key in config.js) it does nothing and the prototype behaves exactly
 * as before. In cloud mode it:
 *   1. Gates the app behind Google sign-in (Supabase Auth).
 *   2. Enforces invite-only in the UI: the database already enforces
 *      it (no profiles row -> RLS denies everything); here an
 *      uninvited account simply gets the "invite only" screen.
 *   3. Replaces localStorage persistence with Supabase: the board is
 *      loaded from Postgres on sign-in and every save() syncs back.
 *   4. Routes VA messages to the `va` Edge Function (draft -> confirm
 *      -> write, server-side). If the function reports it is not
 *      configured (MODEL_API_KEY not set yet), it falls back to the
 *      prototype's built-in demo assistant so the app still works.
 *
 * No-PII note: this layer moves exactly the fields the prototype
 * already had — labels, statuses, amounts, agent codes. There is no
 * client-identifier field anywhere in the payload shapes below,
 * mirroring the database schema.
 */
(function () {
  "use strict";

  var CFG = window.BOOKVIEW_CONFIG || {};
  var gate = document.getElementById("authGate");

  function gateShow(which) {
    if (!gate) return;
    gate.style.display = "flex";
    ["gateLoading", "gateSignIn", "gateInvite", "gateError"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.style.display = id === which ? "" : "none";
    });
  }
  function gateHide() { if (gate) gate.style.display = "none"; }

  // ------------------------------------------------------------ demo mode
  if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY || !window.supabase) {
    gateHide();
    console.info("[BookView] Demo mode — add SUPABASE_ANON_KEY to config.js to enable cloud.");
    return;
  }

  // ------------------------------------------------------------ cloud mode
  var sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  var BV = {
    sb: sb,
    user: null,
    boardId: null,
    syncTimer: null,
    syncError: false,
    // Access policy (see config.js): invite-only until AJ opens
    // sign-up. Read once here; boot() is the only consumer.
    INVITE_ONLY: CFG.INVITE_ONLY !== false
  };
  window.BV = BV;

  gateShow("gateLoading");

  // Small sync status pill, bottom-left.
  var pill = document.createElement("div");
  pill.id = "bvSyncPill";
  pill.textContent = "Connecting…";
  document.body.appendChild(pill);
  function setPill(text, isErr) {
    pill.textContent = text;
    pill.className = isErr ? "err" : "";
  }

  window.bvSignIn = function () {
    sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.href.split("#")[0] }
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
      otpErr("otpEmailErr", "Couldn't send the sign-in email — " + ((e && e.message) || "please try again") + ".");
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
  window.bvSignOut = function () {
    sb.auth.signOut().then(function () { window.location.reload(); });
  };

  // ------------------------------------------------------------ mapping
  function daysBetween(a, b) { return Math.round((b - a) / 86400000); }
  function todayMidnight() { var d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function isoOf(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") +
      "-" + String(d.getDate()).padStart(2, "0");
  }

  function rowsToState(board, cases, tasks, renewals, licenses, events, tasksLeft) {
    var byCase = {};
    tasks.forEach(function (t) {
      (byCase[t.case_id] = byCase[t.case_id] || []).push(t);
    });
    var today = todayMidnight();
    var state = {
      cases: cases.map(function (r, i) {
        BV.caseUuid = BV.caseUuid || {};
        BV.caseUuid[i + 1] = r.id;
        return {
          id: i + 1,
          _uuid: r.id,
          who: r.label,
          type: r.type || "",
          company: r.company || "",
          product: r.product || "",
          status: r.status,
          detail: r.detail || "",
          age: Math.max(0, daysBetween(new Date(r.app_date + "T12:00:00"), today)),
          fyc: Number(r.fyc) || 0,
          credits: Number(r.carrier_credits) || 0,
          size: Number(r.case_size) || 0,
          share: r.my_share == null ? 1 : Number(r.my_share),
          splits: Array.isArray(r.splits) ? r.splits : [],
          exam: r.exam_date || undefined,
          docs: !!r.docs_in_cloud,
          postDocs: !!r.post_delivery_docs,
          funding: r.funding_source || "",
          waitingOn: r.waiting_on || "",
          recurring: !!r.recurring,
          stuck: !!r.stuck,
          tasks: (byCase[r.id] || [])
            .sort(function (a, b) { return a.position - b.position; })
            .map(function (t) {
              return { t: t.title, done: !!t.done, due: t.due_date || undefined };
            })
        };
      }),
      renewals: renewals.map(function (r) {
        return { who: r.label, line: r.line || "", carrier: r.carrier || "", date: r.renewal_date, premium: Number(r.premium) || 0 };
      }),
      licenses: licenses.map(function (r) {
        var appts = {};
        Object.keys(r.appointments || {}).forEach(function (k) { appts[k] = r.appointments[k] ? 1 : 0; });
        return { state: r.state, expires: r.expires_on, ce: r.ce_status || "", appts: appts };
      }),
      events: events.map(function (r) {
        return {
          off: daysBetween(today, new Date(r.event_date + "T12:00:00")),
          time: r.time_text || "",
          kind: r.kind || "",
          title: r.title
        };
      }),
      onboarded: true,
      vaCredits: tasksLeft == null ? 1000 : tasksLeft
    };
    return state;
  }

  function labelNumberOf(who) {
    var m = String(who || "").match(/(\d+)\s*$/);
    return m ? parseInt(m[1], 10) : null;
  }

  // ------------------------------------------------------------ loading
  function renderAll() {
    renderKPIs(); renderFilters(); renderCases(); renderTasks();
    renderRenewals(); renderLicenses(); renderCalendar(); renderCredits();
  }

  function loadBoard() {
    return sb.from("boards").select("*").eq("is_default", true).maybeSingle()
      .then(function (res) {
        if (res.error) throw res.error;
        if (!res.data) throw new Error("no_board");
        BV.boardId = res.data.id;
        var b = BV.boardId;
        return Promise.all([
          sb.from("cases").select("*").eq("board_id", b).order("created_at", { ascending: true }),
          sb.from("case_tasks").select("*").eq("owner_id", BV.user.id),
          sb.from("renewals").select("*").eq("board_id", b),
          sb.from("licenses").select("*").eq("board_id", b),
          sb.from("events").select("*").eq("board_id", b),
          sb.rpc("va_balance", { p_owner: BV.user.id })
        ]);
      })
      .then(function (rs) {
        rs.forEach(function (r) { if (r.error) throw r.error; });
        var bal = rs[5].data || {};
        S = rowsToState(BV.boardId, rs[0].data, rs[1].data, rs[2].data, rs[3].data, rs[4].data, bal.tasks_left);
        var fr = document.getElementById("firstrunBack");
        if (fr) fr.classList.remove("open");
        renderAll();
        setPill("Cloud board loaded ✓", false);
      });
  }

  // ------------------------------------------------------------ syncing
  // Phase 1 sync strategy: full-board write-through on every save(),
  // debounced. Board sizes are small (hundreds of cases); a diff-based
  // sync is a Phase 2 optimization, noted in BUILD-STATUS.md.
  function syncNow() {
    if (!BV.boardId || !BV.user) return Promise.resolve();
    setPill("Syncing…", false);
    var owner = BV.user.id, board = BV.boardId, today = todayMidnight();

    var caseRows = S.cases.map(function (c) {
      if (!c._uuid) c._uuid = crypto.randomUUID();
      var app = new Date(today); app.setDate(app.getDate() - (c.age || 0));
      return {
        id: c._uuid,
        board_id: board,
        owner_id: owner,
        client_ref: String(c.id),
        label: c.who,
        label_number: labelNumberOf(c.who),
        type: c.type || "",
        company: c.company || "",
        product: c.product || "",
        status: c.status || "Pending",
        detail: c.detail || "",
        app_date: isoOf(app),
        fyc: c.fyc || 0,
        carrier_credits: c.credits || 0,
        case_size: c.size || 0,
        my_share: c.share == null ? 1 : c.share,
        splits: c.splits || [],
        exam_date: c.exam || null,
        docs_in_cloud: !!c.docs,
        post_delivery_docs: !!c.postDocs,
        funding_source: c.funding || "",
        waiting_on: c.waitingOn || "",
        recurring: !!c.recurring,
        stuck: !!c.stuck
      };
    });
    var keepIds = caseRows.map(function (r) { return r.id; });
    var maxLabel = caseRows.reduce(function (m, r) {
      return r.label_number != null ? Math.max(m, r.label_number) : m;
    }, 0);

    var chain = Promise.resolve();
    if (caseRows.length) {
      chain = chain.then(function () {
        return sb.from("cases").upsert(caseRows, { onConflict: "id" })
          .then(function (r) { if (r.error) throw r.error; });
      });
    }
    // Remove cases deleted on the board (their tasks cascade).
    chain = chain.then(function () {
      var q = sb.from("cases").delete().eq("board_id", board);
      if (keepIds.length) q = q.not("id", "in", "(" + keepIds.join(",") + ")");
      return q.then(function (r) { if (r.error) throw r.error; });
    });
    // Tasks: rewrite the owner's stacks from state.
    chain = chain.then(function () {
      return sb.from("case_tasks").delete().eq("owner_id", owner)
        .then(function (r) { if (r.error) throw r.error; });
    }).then(function () {
      var rows = [];
      S.cases.forEach(function (c) {
        (c.tasks || []).forEach(function (t, i) {
          rows.push({
            case_id: c._uuid, owner_id: owner, title: t.t,
            done: !!t.done, due_date: t.due || null, position: i
          });
        });
      });
      if (!rows.length) return null;
      return sb.from("case_tasks").insert(rows)
        .then(function (r) { if (r.error) throw r.error; });
    });
    // Renewals / licenses / events: same rewrite pattern (small sets).
    chain = chain.then(function () {
      return sb.from("renewals").delete().eq("board_id", board)
        .then(function (r) { if (r.error) throw r.error; });
    }).then(function () {
      if (!S.renewals.length) return null;
      return sb.from("renewals").insert(S.renewals.map(function (r) {
        return { board_id: board, owner_id: owner, label: r.who, line: r.line || "", carrier: r.carrier || "", renewal_date: r.date, premium: r.premium || 0 };
      })).then(function (r) { if (r.error) throw r.error; });
    }).then(function () {
      return sb.from("licenses").delete().eq("board_id", board)
        .then(function (r) { if (r.error) throw r.error; });
    }).then(function () {
      if (!S.licenses.length) return null;
      return sb.from("licenses").insert(S.licenses.map(function (r) {
        var appts = {};
        Object.keys(r.appts || {}).forEach(function (k) { appts[k] = !!r.appts[k]; });
        return { board_id: board, owner_id: owner, state: r.state, expires_on: r.expires, ce_status: r.ce || "", appointments: appts };
      })).then(function (r) { if (r.error) throw r.error; });
    }).then(function () {
      return sb.from("events").delete().eq("board_id", board)
        .then(function (r) { if (r.error) throw r.error; });
    }).then(function () {
      if (!S.events.length) return null;
      return sb.from("events").insert(S.events.map(function (e) {
        var d = new Date(today); d.setDate(d.getDate() + (e.off || 0));
        return { board_id: board, owner_id: owner, event_date: isoOf(d), time_text: e.time || "", kind: e.kind || "", title: e.title };
      })).then(function (r) { if (r.error) throw r.error; });
    });
    // Keep the server-side label counter ahead of anything created here,
    // so VA-created cases never collide on numbers.
    if (maxLabel > 0) {
      chain = chain.then(function () {
        return sb.from("boards")
          .update({ label_counter: maxLabel })
          .eq("id", board).lt("label_counter", maxLabel)
          .then(function () { /* best effort */ });
      });
    }
    return chain.then(function () {
      BV.syncError = false;
      setPill("Saved to cloud ✓", false);
    }).catch(function (e) {
      BV.syncError = true;
      setPill("Sync error — working locally, will retry", true);
      console.error("[BookView] sync failed", e);
    });
  }

  // ------------------------------------------------------------ overrides
  var localSave = window.save;
  window.save = function () {
    try { localSave(); } catch (e) { /* local cache is best-effort */ }
    bvSampleRefresh(); // keep the sample-book bar honest as cases change
    if (!BV.boardId) return;
    clearTimeout(BV.syncTimer);
    BV.syncTimer = setTimeout(syncNow, 900);
  };

  var localHandleAI = window.handleAI;
  window.demoTopUp = function () {
    botMsg("Top-ups open when billing switches on — for now, Vera tasks refill to 1,000 each month and unused ones bank (up to 3,000).");
  };

  function invokeVA(body) {
    return sb.functions.invoke(CFG.VA_FUNCTION || "va", { body: body })
      .then(function (res) {
        if (!res.error) return res.data;
        var ctx = res.error && res.error.context;
        if (ctx && typeof ctx.json === "function") {
          return ctx.json().catch(function () { return { error: "invoke_failed" }; });
        }
        return { error: "invoke_failed" };
      })
      .catch(function () { return { error: "invoke_failed" }; });
  }

  function applyBalance(bal) {
    if (bal && typeof bal.tasks_left === "number") {
      S.vaCredits = bal.tasks_left;
      renderCredits();
    }
  }

  window.sendAI = function () {
    var inp = document.getElementById("aiText");
    var v = (inp.value || "").trim();
    if (!v) return;
    inp.value = "";
    userMsg(v);

    // Same hard guardrail as the demo assistant (server re-checks too).
    if (/\d{3}-\d{2}-\d{4}/.test(v) || /\b(ssn|social security|date of birth|policy number|account number)\b/i.test(v)) {
      botMsg("⛔ I can't take that — BookView never stores client identifiers (no SSNs, birth dates, or policy/account numbers). Refer to the case by its label instead, like “John M. S. 12”.");
      return;
    }

    botMsg("…");
    var thinking = chat.lastChild;
    invokeVA({ action: "draft", message: v }).then(function (data) {
      if (thinking && thinking.parentNode) thinking.remove();
      if (!data || data.error) {
        if (data && data.error === "out_of_tasks") {
          applyBalance(data.balance);
          botMsg("You're out of Vera tasks. Your board works as normal — tasks only cover Vera. They refill to 1,000 next month (unused ones bank, up to 3,000).");
          return;
        }
        // Not configured / unreachable: fall back to the built-in
        // demo assistant so the app never dead-ends.
        if (data && data.error === "va_not_configured") {
          botMsg("Cloud Vera isn't switched on yet — answering with the built-in assistant.");
        }
        localHandleAI(v);
        return;
      }
      applyBalance(data.balance);
      if (data.redactions && data.redactions.length) {
        var kinds = data.redactions.map(function (f) { return f.kind.replace(/_/g, " "); }).join(", ");
        botMsg("🔒 Before anything was sent, I stripped: " + kinds + ". BookView never stores or sends client identifiers.");
      }
      var act = data.action || {};
      if (act.type === "answer") {
        botMsg((act.payload && act.payload.text) || "Done.");
        return;
      }
      draftCard("<b>Vera draft:</b> " + (act.summary || act.type), function () {
        invokeVA({ action: "confirm", draft_id: data.draft_id }).then(function (res) {
          if (res && res.ok) {
            botMsg(res.applied || "Saved.");
            applyBalance(res.balance);
            loadBoard();
          } else {
            botMsg("Couldn't save that — " + ((res && res.error) || "please try again") + ". Nothing was written.");
          }
        });
      });
    });
  };

  // ------------------------------------------------------------ support chat
  // Human support, in-app (AJ, Dec 4 2026): a user must be able to
  // reach a human from inside the app. One thread per user
  // (support_threads), messages in support_messages; RLS does the
  // guarding — this layer only renders what the database allows.
  // Vera's seat exists in the schema (sender 'vera', ai_enabled flag)
  // but NOTHING here posts as Vera in v1: no auto-replies, no fake AI.
  // Refresh is polling — the app has no realtime channel anywhere
  // (board sync is debounced write-through), so the chat polls its
  // thread every 15s (messages when open, badge state when closed).
  var SUP = {
    ready: false, isSupport: false, email: "",
    thread: null, messages: [],
    inboxThreads: [], inboxMsgs: {}, openThreadId: null,
    timers: []
  };

  function supEsc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function supWhen(iso) {
    var d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ", " +
      d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  function supSeenKey() { return SUP.thread ? "bvSupSeen:" + SUP.thread.id : ""; }
  function supInboxSeenKey(id) { return "bvSupInboxSeen:" + id; }
  function supMarkSeen() {
    if (!SUP.thread) return;
    try { localStorage.setItem(supSeenKey(), new Date().toISOString()); } catch (e) { /* private mode */ }
    supBadge();
  }
  function supBadge() {
    var badge = document.getElementById("bvSupportBadge");
    if (!badge || !SUP.thread) { if (badge) badge.style.display = "none"; return; }
    var seen = "";
    try { seen = localStorage.getItem(supSeenKey()) || ""; } catch (e) { /* ignore */ }
    var n = SUP.messages.filter(function (m) {
      return m.sender !== "user" && (!seen || m.created_at > seen);
    }).length;
    badge.textContent = n > 9 ? "9+" : String(n);
    badge.style.display = n > 0 && !supPanelOpen() ? "" : "none";
  }
  function supPanelOpen() {
    var p = document.getElementById("bvSupportPanel");
    return !!p && p.style.display !== "none";
  }

  function supRenderMessages(el, messages) {
    if (!el) return;
    el.innerHTML = messages.map(function (m) {
      var who = m.sender === "user" ? "You"
        : m.sender === "support" ? "BookView Support" : "Vera";
      var side = m.sender === "user" ? "me" : "them";
      return '<div class="sup-who ' + side + '">' + who + "</div>" +
        '<div class="sup-msg ' + supEsc(m.sender) + '">' + supEsc(m.body) + "</div>" +
        '<div class="sup-when ' + side + '">' + supWhen(m.created_at) + "</div>";
    }).join("");
    el.scrollTop = el.scrollHeight;
  }

  function supLoadThread() {
    return sb.from("support_threads").select("*")
      .eq("user_id", BV.user.id).maybeSingle()
      .then(function (res) {
        if (res.error) throw res.error;
        SUP.thread = res.data || null;
        if (!SUP.thread) { SUP.messages = []; return null; }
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
        if (empty) empty.style.display = SUP.messages.length ? "none" : "";
        if (list) list.style.display = SUP.messages.length ? "" : "none";
        supBadge();
      });
  }
  function supEnsureThread() {
    if (SUP.thread) return Promise.resolve(SUP.thread);
    return sb.from("support_threads")
      .insert({ user_id: BV.user.id, user_email: SUP.email })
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

  window.bvSupportToggle = function () {
    var p = document.getElementById("bvSupportPanel");
    if (!p) return;
    if (supPanelOpen()) {
      p.style.display = "none";
      supMarkSeen();
    } else {
      p.style.display = "flex";
      supLoadThread().then(function () { supMarkSeen(); });
      var inp = document.getElementById("bvSupportText");
      if (inp && window.innerWidth > 900) setTimeout(function () { inp.focus(); }, 80);
    }
    supBadge();
  };

  window.bvSupportSend = function () {
    var inp = document.getElementById("bvSupportText");
    var v = (inp.value || "").trim();
    if (!v || !BV.user) return;
    inp.value = "";
    supEnsureThread().then(function (thread) {
      return sb.from("support_messages")
        .insert({ thread_id: thread.id, sender: "user", body: v })
        .select().single()
        .then(function (res) {
          if (res.error) throw res.error;
          var msg = res.data;
          if (thread.status === "closed") {
            // A new message from the user reopens their thread.
            sb.from("support_threads").update({ status: "open" })
              .eq("id", thread.id)
              .then(function () { SUP.thread.status = "open"; });
          }
          supNotify(thread.id, msg.id);
          return supLoadMessages();
        });
    }).catch(function (e) {
      console.error("[BookView] support send failed", e);
      inp.value = v;
    });
  };

  // ---------------------------------------------------------- support inbox
  // Rendered only for support accounts (public.is_support() RPC; RLS
  // independently limits every row, so a hidden tab is chrome, not
  // the security boundary).
  window.bvShowSupport = function () {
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
        if (!SUP.inboxThreads.length) {
          document.getElementById("supInboxList").innerHTML =
            '<p class="card-sub">No support threads yet.</p>';
          return null;
        }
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
    el.innerHTML = SUP.inboxThreads.map(function (t) {
      var msgs = SUP.inboxMsgs[t.id] || [];
      var last = msgs[0];
      var seen = "";
      try { seen = localStorage.getItem(supInboxSeenKey(t.id)) || ""; } catch (e) { /* ignore */ }
      var unread = msgs.filter(function (m) {
        return m.sender === "user" && (!seen || m.created_at > seen);
      }).length;
      return '<button class="sup-thread-row" onclick="bvSupportOpenThread(\'' + t.id + "')\">" +
        '<span><span class="sup-t-email">' + supEsc(t.user_email) + "</span>" +
        '<span class="sup-t-prev">' + (last ? supEsc(last.body) : "No messages yet") + "</span></span>" +
        '<span class="sup-t-meta"><span class="sup-t-when">' + supWhen(t.last_message_at) + "</span><br>" +
        '<span class="sup-pill ' + t.status + '">' + t.status + "</span>" +
        (unread ? ' <span class="sup-pill unread">' + unread + " new</span>" : "") +
        "</span></button>";
    }).join("");
  }

  window.bvSupportOpenThread = function (id) {
    SUP.openThreadId = id;
    var t = SUP.inboxThreads.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    document.getElementById("supInboxList").style.display = "none";
    document.getElementById("supThreadView").style.display = "";
    document.getElementById("supThreadTitle").textContent = t.user_email;
    supRenderThreadMeta(t);
    var msgs = (SUP.inboxMsgs[id] || []).slice().reverse();
    supRenderMessages(document.getElementById("supThreadMsgs"), msgs);
    try { localStorage.setItem(supInboxSeenKey(id), new Date().toISOString()); } catch (e) { /* ignore */ }
  };

  function supRenderThreadMeta(t) {
    document.getElementById("supThreadMeta").textContent =
      "Thread " + t.status + " · started " + supWhen(t.created_at) +
      " · last message " + supWhen(t.last_message_at);
    document.getElementById("supCloseBtn").textContent =
      t.status === "open" ? "Close thread" : "Reopen thread";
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
    inp.value = "";
    var id = SUP.openThreadId;
    sb.from("support_messages")
      .insert({ thread_id: id, sender: "support", body: v })
      .select().single()
      .then(function (res) {
        if (res.error) throw res.error;
        (SUP.inboxMsgs[id] = SUP.inboxMsgs[id] || []).unshift(res.data);
        var msgs = SUP.inboxMsgs[id].slice().reverse();
        supRenderMessages(document.getElementById("supThreadMsgs"), msgs);
      })
      .catch(function (e) {
        console.error("[BookView] support reply failed", e);
        inp.value = v;
      });
  };

  window.bvSupportToggleClose = function () {
    var id = SUP.openThreadId;
    var t = SUP.inboxThreads.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    var next = t.status === "open" ? "closed" : "open";
    sb.from("support_threads").update({ status: next }).eq("id", id)
      .then(function (res) {
        if (res.error) throw res.error;
        t.status = next;
        supRenderThreadMeta(t);
      })
      .catch(function (e) { console.error("[BookView] thread status failed", e); });
  };

  function supportBoot(profile) {
    SUP.email = (profile && profile.email) || (BV.user && BV.user.email) || "";
    SUP.ready = true;
    var btn = document.getElementById("bvSupportBtn");
    if (btn) btn.style.display = "inline-flex";
    supLoadThread();
    // One steady 15s poll: an open panel reloads its messages; a
    // closed one reloads the thread so the unread badge stays honest.
    SUP.timers.push(setInterval(function () {
      if (!BV.user) return;
      if (supPanelOpen()) supLoadMessages();
      else supLoadThread();
    }, 15000));
    sb.rpc("is_support").then(function (res) {
      SUP.isSupport = !res.error && res.data === true;
      if (SUP.isSupport) {
        var tab = document.getElementById("tab-support");
        if (tab) tab.style.display = "";
      }
    }).catch(function () { /* inbox stays hidden; RLS is the boundary */ });
  }

  function supportReset() {
    SUP.timers.forEach(clearInterval);
    SUP.timers = [];
    SUP.ready = false; SUP.thread = null; SUP.messages = []; SUP.openThreadId = null;
    var btn = document.getElementById("bvSupportBtn");
    if (btn) btn.style.display = "none";
    var p = document.getElementById("bvSupportPanel");
    if (p) p.style.display = "none";
    var tab = document.getElementById("tab-support");
    if (tab) tab.style.display = "none";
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
  // records it as seen. Vera's step reuses the app's own honest
  // unavailable-state language ("Cloud Vera isn't switched on yet —
  // answering with the built-in assistant") so a first-run user is
  // never promised a live Vera we don't have yet.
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

  // ------------------------------------------------------------ boot
  function boot(session) {
    if (!session) { gateShow("gateSignIn"); setPill("Signed out", false); supportReset(); return; }
    BV.user = session.user;
    sb.from("profiles").select("id, email").eq("id", BV.user.id).maybeSingle()
      .then(function (res) {
        if (res.error) throw res.error;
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
        gateHide();
        // Sign-out affordance.
        if (!document.getElementById("bvSignOut")) {
          var b = document.createElement("button");
          b.id = "bvSignOut";
          b.textContent = "Sign out";
          b.onclick = window.bvSignOut;
          document.body.appendChild(b);
        }
        supportBoot(res.data);
        return loadBoard().then(function () { bvAfterBoardLoad(); });
      })
      .catch(function (e) {
        console.error("[BookView] boot failed", e);
        gateShow("gateError");
      });
  }

  sb.auth.getSession().then(function (res) { boot(res.data.session); });
  sb.auth.onAuthStateChange(function (_evt, session) {
    if (session && !BV.user) boot(session);
    if (!session) { BV.user = null; gateShow("gateSignIn"); supportReset(); }
  });
})();
