/* BookView app — modal accessibility manager (Dec 27, 2026 critical fix).
   Classic script, load order in index.html; globals shared. Load LAST,
   after bookview-cloud.js, so every opener/closer it observes exists.

   What it does, generically, without touching the existing openers:
   - Discovers the app's dialogs: every `.sheet-back > .sheet` (import,
     welcome, share, history, task label, case, task editor, vocab),
     the Vera panel (#vaPanel) and the Help & support panel
     (#bvSupportPanel). A MutationObserver watches class/style/hidden
     and DOM changes, so dialogs added or re-rendered later are picked
     up too.
   - Decorates each dialog once: role="dialog", aria-modal="true",
     an aria-label derived from its heading (refreshed when a sheet
     re-renders with a new heading; author labels/labelledby are never
     overwritten), tabindex="-1" so the container itself can take
     initial focus without popping a phone keyboard.
   - aria-expanded / aria-controls / aria-haspopup="dialog" on the
     identifiable panel togglers (#tab-va, the mobile Vera tab,
     #tab-support, #bvSupportBtn), kept in sync with panel state.
     The stage-detail and license-lines dropdown togglers already
     render aria-expanded; this file only closes them on Tab-away /
     focus-out (below) and their own re-render resets the attribute.
   - Focus trap: Tab / Shift+Tab cycle inside the topmost open
     dialog only. Stacking follows the paint order: sheets (z 70,
     later in DOM = on top) above the support panel above Vera
     (both z 60, support later in DOM). A sheet opened over Vera
     traps; Vera traps again once the sheet closes.
   - Initial focus moves into a newly opened top dialog (container,
     or [autofocus]) unless the opener already focused something
     inside it — the task/label editors' input focus, Vera's desktop
     composer focus and Support's chat-input focus all still win.
   - Focus returns to the opener on close (the element focused or
     tapped just before opening), resolving through dialogs that
     closed in the same gesture (welcome -> importer, support ->
     Vera/import) and re-finding an equivalent element when a
     re-render replaced the opener. If another dialog is still open
     underneath, focus lands inside that one instead of escaping.
   - Escape: the existing handler in app-vera.js already closes the
     top sheet (in reverse-DOM = paint order) or Vera, and dropdown
     menus own Escape first; this file deliberately lets those run.
     It only intercepts the two cases that handler gets wrong:
     (1) the support panel, which had no Escape at all (the old
     handler would close Vera/a sheet underneath it), and
     (2) an orphaned dropdown whose menu is open while focus is
     outside it. A timed fallback closes the top dialog via its own
     close button if nothing else handled the Escape.
   - Dropdown orphan fix: Tab from inside the stage-detail
     (.bv-dd-menu) or license-lines (.lic-lines-menu) listbox closes
     it and moves focus to the field after (Shift+Tab: before) its
     toggler, instead of leaving the menu floating over the sheet
     while focus walks away. Focus leaving the widget by mouse or
     programmatically closes it too, restoring focus to the
     equivalent destination element after the sheet re-render that
     closing triggers.
   - If a re-render destroys the focused element inside the top
     dialog (renderSheet replaces the case sheet's innerHTML), focus
     is restored to the equivalent new element instead of dropping
     to <body> behind the backdrop.

   It never opens/closes anything on its own except the Escape and
   dropdown cases above, and it closes only through the app's own
   close buttons / toggles / backdrop handlers. */
(function () {
  "use strict";
  if (window.__bvModalA11y) return;
  window.__bvModalA11y = true;

  var FOCUSABLE = [
    "a[href]", "button:not([disabled])",
    "input:not([disabled]):not([type=\"hidden\"])",
    "select:not([disabled])", "textarea:not([disabled])",
    "summary", "[contenteditable=\"true\"]",
    "[tabindex]:not([tabindex=\"-1\"])"
  ].join(",");

  /* Heading-derived labels are wrong or noisy for these; the rest
     read their first heading (case sheet = case label, vocab sheet
     = "Manage options — …", import/share/history = their <h3>). */
  var LABEL_FALLBACK = {
    importBack: "Import your book",
    bvWelcomeBack: "Welcome to BookView",
    bvShareBack: "Share this book",
    bvHistoryBack: "History",
    sheetBack: "Case details",
    vocabBack: "Manage options",
    vaPanel: "Vera",
    bvSupportPanel: "Help and support"
  };
  var TOGGLERS = {
    vaPanel: ["#tab-va", ".tabbar button[data-mv=\"ai\"]"],
    bvSupportPanel: ["#tab-support", "#bvSupportBtn"]
  };

  var records = [];        /* {el, back, kind, open, opener, openerDesc, seq} */
  var byEl = new Map();
  var openSeq = 0;
  var lastPointerTarget = null, lastPointerAt = 0;
  var lastFocusedOutside = null;
  var lastFocusedInside = null;   /* {rec, el, desc} for re-render restore */

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.checkVisibility) {
      try { return el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true }); }
      catch (e) { /* fall through */ }
    }
    return !!(el.getClientRects && el.getClientRects().length);
  }
  function focusables(root) {
    return Array.prototype.filter.call(root.querySelectorAll(FOCUSABLE), function (el) {
      return el.tabIndex >= 0 && isVisible(el) && !el.closest("[aria-hidden=\"true\"]");
    });
  }
  function tryFocus(el) {
    if (!el || !el.isConnected) return false;
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    return document.activeElement === el;
  }

  /* --- element descriptors: survive innerHTML re-renders --- */
  function signature(el) {
    return el.tagName + "|" + (el.getAttribute("aria-label") || "") + "|" +
      (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 48);
  }
  function describe(el, scope) {
    if (!el || el === document.body) return null;
    var desc = { id: el.id || "", sig: signature(el), index: 0 };
    if (scope) {
      var same = focusables(scope).filter(function (x) { return signature(x) === desc.sig; });
      desc.index = Math.max(0, same.indexOf(el));
    }
    return desc;
  }
  function resolveDesc(desc, scope) {
    if (!desc) return null;
    if (desc.id) {
      var byId = document.getElementById(desc.id);
      if (byId && isVisible(byId)) return byId;
    }
    if (!scope) return null;
    var same = focusables(scope).filter(function (x) { return signature(x) === desc.sig; });
    return same[Math.min(desc.index, same.length - 1)] || null;
  }

  /* --- registry --- */
  function kindOf(el, back) {
    if (el.id === "vaPanel") return "vera";
    if (el.id === "bvSupportPanel") return "support";
    return "sheet";
  }
  function isOpen(rec) {
    if (rec.kind === "sheet") return !!(rec.back && rec.back.classList.contains("open"));
    if (rec.kind === "vera") return rec.el.classList.contains("open");
    /* Support toggles inline display (bookview-cloud.js); computed
       style also covers a future class-based open. */
    return !rec.el.hidden && getComputedStyle(rec.el).display !== "none";
  }
  function headingLabel(rec) {
    var key = rec.back ? rec.back.id : rec.el.id;
    if (key === "bvWelcomeBack" || rec.kind !== "sheet") return LABEL_FALLBACK[key] || null;
    var h = rec.el.querySelector("h2, h3, .sup-title");
    var text = h ? h.textContent.trim().replace(/\s+/g, " ") : "";
    return text || LABEL_FALLBACK[key] || "Dialog";
  }
  function decorate(rec) {
    var el = rec.el;
    if (!el.getAttribute("role")) el.setAttribute("role", "dialog");
    if (!el.getAttribute("aria-modal")) el.setAttribute("aria-modal", "true");
    if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    if (!el.getAttribute("aria-labelledby") &&
        (!el.getAttribute("aria-label") || el.dataset.bvModalAutoLabel)) {
      var label = headingLabel(rec);
      if (label && el.getAttribute("aria-label") !== label) {
        el.setAttribute("aria-label", label);
        el.dataset.bvModalAutoLabel = "1";
      }
    }
  }
  function register(el, back) {
    if (!el || byEl.has(el)) return byEl.get(el);
    var rec = { el: el, back: back || null, kind: kindOf(el, back),
                open: false, opener: null, openerDesc: null, seq: 0 };
    records.push(rec); byEl.set(el, rec);
    decorate(rec);
    rec.open = isOpen(rec);
    if (rec.open) rec.seq = ++openSeq;
    return rec;
  }
  function discover() {
    document.querySelectorAll(".sheet-back > .sheet").forEach(function (el) {
      register(el, el.parentElement);
    });
    register(document.getElementById("vaPanel"), null);
    register(document.getElementById("bvSupportPanel"), null);
  }
  function recordContaining(el) {
    if (!el || !el.closest) return null;
    var found = null;
    records.forEach(function (rec) { if (rec.el.contains(el)) found = rec; });
    return found;
  }
  /* Paint order: sheets above panels; among sheets the later one in
     the DOM paints on top; support paints above Vera. */
  function topRecord() {
    var open = records.filter(function (r) { return r.open && r.el.isConnected; });
    if (!open.length) return null;
    var sheets = open.filter(function (r) { return r.kind === "sheet"; });
    if (sheets.length) {
      return sheets.sort(function (a, b) {
        return (a.back.compareDocumentPosition(b.back) &
          Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1;
      })[sheets.length - 1];
    }
    return open.filter(function (r) { return r.kind === "support"; })[0] || open[0];
  }

  function syncTogglers() {
    Object.keys(TOGGLERS).forEach(function (id) {
      var rec = byEl.get(document.getElementById(id));
      TOGGLERS[id].forEach(function (sel) {
        document.querySelectorAll(sel).forEach(function (btn) {
          btn.setAttribute("aria-haspopup", "dialog");
          btn.setAttribute("aria-controls", id);
          btn.setAttribute("aria-expanded", rec && rec.open ? "true" : "false");
        });
      });
    });
  }

  /* --- opener tracking --- */
  function captureOpener(rec) {
    var active = document.activeElement;
    var candidate = null;
    if (active && active !== document.body && !rec.el.contains(active)) candidate = active;
    else if (lastPointerTarget && Date.now() - lastPointerAt < 3000 &&
             lastPointerTarget.isConnected && !rec.el.contains(lastPointerTarget)) {
      /* Safari does not focus buttons on tap; the tapped element is
         still the right place to return focus to. */
      candidate = lastPointerTarget.closest("button, a[href], input, select, textarea, [tabindex]") ||
        lastPointerTarget;
    } else if (lastFocusedOutside && lastFocusedOutside.isConnected &&
               !rec.el.contains(lastFocusedOutside)) candidate = lastFocusedOutside;
    rec.opener = candidate;
    rec.openerDesc = describe(candidate, document.body);
  }
  /* Opener inside a dialog that has since closed (welcome ->
     importer in one click): walk out to that dialog's opener. */
  function resolveOpener(rec, seen) {
    seen = seen || new Set();
    if (seen.has(rec)) return null;
    seen.add(rec);
    var el = rec.opener;
    if (el && el.isConnected && isVisible(el)) {
      var host = recordContaining(el);
      if (!host || host.open) return el;
      return resolveOpener(host, seen);
    }
    var equiv = resolveDesc(rec.openerDesc, document.body);
    if (equiv) {
      var host2 = recordContaining(equiv);
      if (!host2 || host2.open) return equiv;
    }
    return null;
  }

  function focusInto(rec) {
    var preferred = rec.el.querySelector("[data-bv-initial-focus], [autofocus]");
    if (preferred && isVisible(preferred) && tryFocus(preferred)) return;
    tryFocus(rec.el);
  }
  function onOpened(rec) {
    rec.seq = ++openSeq;
    captureOpener(rec);
    decorate(rec);
    if (topRecord() !== rec) return;   /* opened beneath a sheet: don't steal */
    setTimeout(function () {
      if (!rec.open || topRecord() !== rec) return;
      if (rec.el.contains(document.activeElement)) return; /* opener focused inside */
      focusInto(rec);
    }, 0);
  }
  function onClosed(rec) {
    var top = topRecord();
    var active = document.activeElement;
    var focusStranded = !active || active === document.body || rec.el.contains(active);
    if (top) {
      /* Another dialog remains: focus must live inside it. */
      if (focusStranded || !top.el.contains(active)) {
        var opener = resolveOpener(rec);
        if (opener && top.el.contains(opener) && tryFocus(opener)) return;
        if (lastFocusedInside && lastFocusedInside.rec === top &&
            tryFocus(resolveDesc(lastFocusedInside.desc, top.el))) return;
        focusInto(top);
      }
      return;
    }
    if (!focusStranded) return;  /* app already returned focus, or user clicked on */
    var target = resolveOpener(rec);
    if (target && tryFocus(target)) return;
    /* Panel togglers are the natural landing spot when the opener
       is gone (programmatic open, re-rendered board). */
    var togglers = TOGGLERS[rec.el.id] || [];
    for (var i = 0; i < togglers.length; i++) {
      var btn = document.querySelector(togglers[i]);
      if (btn && isVisible(btn) && tryFocus(btn)) return;
    }
  }

  function syncAll() {
    /* Backdrop mouse-close delegated here so backdrops need no inline
     onclick (keyboard path is Esc + each sheet's close button). */
  document.addEventListener("click", function (e) {
    var back = e.target && e.target.classList && e.target.classList.contains("sheet-back") ? e.target : null;
    if (!back) return;
    var close = back.querySelector(".sheet-close, .bv-wx");
    if (close) close.click();
  });
  discover();
    records.forEach(function (rec) {
      if (!rec.el.isConnected) { rec.open = false; return; }
      decorate(rec);   /* refresh auto-label after re-render */
      var now = isOpen(rec);
      if (now && !rec.open) { rec.open = true; onOpened(rec); }
      else if (!now && rec.open) { rec.open = false; onClosed(rec); }
    });
    syncTogglers();
    /* Re-render destroyed the focused element inside the top dialog. */
    var top = topRecord();
    if (top && lastFocusedInside && lastFocusedInside.rec === top &&
        !lastFocusedInside.el.isConnected &&
        (!document.activeElement || document.activeElement === document.body)) {
      var equiv = resolveDesc(lastFocusedInside.desc, top.el);
      if (equiv) tryFocus(equiv); else focusInto(top);
    }
  }
  var syncQueued = false;
  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    queueMicrotask(function () { syncQueued = false; syncAll(); });
  }

  /* --- dropdowns (stage detail + license lines) --- */
  function openDropdown() {
    var menu = document.querySelector(".bv-dd-menu, .lic-lines-menu");
    if (!menu || !isVisible(menu)) return null;
    var wrap = menu.closest(".bv-dd, .lic-lines-dd");
    if (!wrap) return null;
    return { menu: menu, wrap: wrap,
             toggler: wrap.querySelector(".bv-dd-btn, .lic-lines-btn"),
             kind: menu.classList.contains("bv-dd-menu") ? "detail" : "lines" };
  }
  function closeDropdown(dd) {
    if (dd.kind === "detail" && typeof window.bvDetailClose === "function") {
      window.bvDetailClose(); return;
    }
    if (dd.kind === "lines" && typeof window.licLinesDone === "function" &&
        dd.wrap.dataset.lines) {
      window.licLinesDone(dd.wrap.dataset.lines); return; /* focuses toggler */
    }
    if (dd.toggler) dd.toggler.click();  /* toggle shut as a fallback */
  }

  /* --- closing through the app's own controls --- */
  function closeRecord(rec) {
    var btn = rec.el.querySelector(".sheet-close, .va-x, .sup-x, .bv-wx");
    if (btn) { btn.click(); return; }
    if (rec.kind === "support" && typeof window.bvSupportToggle === "function") {
      window.bvSupportToggle(); return;
    }
    if (rec.back) {
      /* Backdrop handlers check event.target === backdrop. */
      rec.back.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      return;
    }
    rec.el.classList.remove("open");
    if (rec.kind === "support") rec.el.style.display = "none";
    queueSync();
  }

  /* --- keyboard: Escape + Tab trap (capture, before app handlers) --- */
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (e.defaultPrevented) return;
      var dd = openDropdown();
      if (dd) {
        if (dd.menu.contains(e.target) || dd.menu.contains(document.activeElement)) {
          return;  /* menu's own handler closes it and refocuses toggler */
        }
        e.preventDefault(); e.stopPropagation();
        var togglerDesc = describe(dd.toggler, document.body);
        closeDropdown(dd);
        setTimeout(function () { tryFocus(resolveDesc(togglerDesc, document.body)); }, 0);
        return;
      }
      var top = topRecord();
      if (!top) return;
      if (top.kind === "support") {
        /* No existing Escape for support; the app-vera handler would
           close Vera/a sheet underneath instead. */
        e.preventDefault(); e.stopPropagation();
        closeRecord(top);
        return;
      }
      /* Sheets/Vera: the existing handler closes exactly the top
         one. Fallback only if it somehow did not run. */
      setTimeout(function () {
        syncAll();
        if (top.open && topRecord() === top && !openDropdown()) closeRecord(top);
      }, 0);
      return;
    }

    if (e.key !== "Tab" || e.defaultPrevented) return;
    var dd2 = openDropdown();
    if (dd2 && dd2.menu.contains(document.activeElement)) {
      /* Tab out of a listbox closes it (arrows move inside it);
         land on the field after/before the toggler, not orphaned. */
      e.preventDefault();
      var host = recordContaining(dd2.wrap);
      var scope = host ? host.el : document.body;
      var items = focusables(scope).filter(function (el) { return !dd2.menu.contains(el); });
      var ti = items.indexOf(dd2.toggler);
      var dest = null;
      if (ti >= 0) {
        dest = e.shiftKey ? items[ti - 1] : items[ti + 1];
        if (!dest && host) dest = e.shiftKey ? items[items.length - 1] : items[0];
      }
      var destDesc = describe(dest || dd2.toggler, scope);
      closeDropdown(dd2);   /* re-renders the sheet; dest may be replaced */
      setTimeout(function () {
        if (!tryFocus(resolveDesc(destDesc, scope))) {
          var t = scope.querySelector(".bv-dd-btn, .lic-lines-btn");
          if (t) tryFocus(t);
        }
      }, 0);
      return;
    }
    var top2 = topRecord();
    if (!top2) return;
    var list = focusables(top2.el);
    if (!list.length) { e.preventDefault(); tryFocus(top2.el); return; }
    var active = document.activeElement;
    var idx = list.indexOf(active);
    if (idx === -1) {
      /* Focus on the container or escaped the dialog: pull it in. */
      e.preventDefault();
      tryFocus(e.shiftKey ? list[list.length - 1] : list[0]);
    } else if (e.shiftKey && idx === 0) {
      e.preventDefault(); tryFocus(list[list.length - 1]);
    } else if (!e.shiftKey && idx === list.length - 1) {
      e.preventDefault(); tryFocus(list[0]);
    }
    /* Otherwise native Tab moves within the dialog. */
  }, true);

  /* Focus leaving a dropdown widget by mouse/programmatic move:
     close it (deferred so the click that caused it completes) and
     restore focus to the destination's post-re-render equivalent. */
  document.addEventListener("focusout", function (e) {
    var dd = openDropdown();
    if (!dd || !dd.wrap.contains(e.target)) return;
    if (e.relatedTarget && dd.wrap.contains(e.relatedTarget)) return;
    var host = recordContaining(dd.wrap);
    var scope = host ? host.el : document.body;
    var destDesc = e.relatedTarget && scope.contains(e.relatedTarget)
      ? describe(e.relatedTarget, scope) : null;
    setTimeout(function () {
      var still = openDropdown();
      if (!still || still.wrap !== dd.wrap) return;   /* already closed */
      if (dd.wrap.contains(document.activeElement)) return; /* focus came back */
      closeDropdown(dd);
      if (destDesc) {
        setTimeout(function () { tryFocus(resolveDesc(destDesc, scope)); }, 0);
      } else if (dd.kind === "lines") {
        /* licLinesDone focused the toggler; the user clicked away to
           nowhere focusable, so don't leave focus parked there. */
        var t = document.querySelector(".lic-lines-btn");
        if (t && document.activeElement === t) t.blur();
      }
    }, 0);
  });

  document.addEventListener("pointerdown", function (e) {
    lastPointerTarget = e.target; lastPointerAt = Date.now();
  }, true);
  document.addEventListener("focusin", function (e) {
    var host = recordContaining(e.target);
    if (host && host.open) {
      lastFocusedInside = { rec: host, el: e.target, desc: describe(e.target, host.el) };
    } else if (!host) {
      lastFocusedOutside = e.target;
    }
  });

  discover();
  syncAll();
  new MutationObserver(queueSync).observe(document.body, {
    childList: true, subtree: true,
    attributes: true, attributeFilter: ["class", "style", "hidden"]
  });

  /* Small surface for tests/diagnostics; not used by the app. */
  window.__bvModal = {
    top: function () { var t = topRecord(); return t ? (t.back ? t.back.id : t.el.id) : null; },
    open: function () {
      return records.filter(function (r) { return r.open; })
        .map(function (r) { return r.back ? r.back.id : r.el.id; });
    },
    sync: syncAll
  };
})();
