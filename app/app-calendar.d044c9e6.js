/* BookView app — calendar. Classic script, load order in index.html; globals shared. */
/* ============ CALENDAR (week + month, Google-Calendar style) ============ */
let calMode = "week";
let calCursor = new Date();
function isoOf(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function allDated(){
  const items = [];
  S.events.forEach(e => { const date = (typeof e.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(e.date)) ? e.date.slice(0,10) : (() => { const d = new Date(); d.setDate(d.getDate() + e.off); return isoOf(d); })(); items.push({date, time: e.time || "", kind: e.kind || "", title: e.title}); });
  S.renewals.forEach(r => items.push({date: r.date, time: "", kind: "ren", title: "Renewal — " + r.who + " (" + r.carrier + ")"}));
  licDueItems(S.licenses, isoOf(new Date())).forEach(i => { if (i.date) items.push({date: i.date, time: "", kind: "lic", title: i.title}); });
  S.cases.forEach(c => { if (c.archivedAt || c.deletedAt) return; c.tasks.forEach(t => { if (!t.done && t.due) items.push({date: t.due, time: t.dueTime ? fmtTime(t.dueTime) : "", kind: "task", cid: c.id, title: "Due: " + t.t + " — " + bvLabel(c.who)}); }); });
  // Other/custom-label tasks are pending tasks too (Dec 16 stress
  // fix): an open one with a due date belongs on the calendar in
  // every mode, titled with its label, with no case to open.
  (S.otherTasks || []).forEach(t => { if (!t.done && t.due) items.push({date: t.due, time: t.dueTime ? fmtTime(t.dueTime) : "", kind: "task", title: "Due: " + t.t + " — " + (t.label || "Other")}); });
  return items;
}
function setCalMode(m){ calMode = m; renderCalendar(); }
function goDay(iso){ calCursor = new Date(iso + "T12:00:00"); calMode = "day"; renderCalendar(); }
function shiftCal(dir){
  if (calMode === "month") calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + dir, 1);
  else { const d = new Date(calCursor); d.setDate(d.getDate() + dir * (calMode === "day" ? 1 : 7)); calCursor = d; }
  renderCalendar();
}
function renderCalendar(){
  const items = allDated();
  document.getElementById("cm-day").classList.toggle("active", calMode === "day");
  document.getElementById("cm-week").classList.toggle("active", calMode === "week");
  document.getElementById("cm-month").classList.toggle("active", calMode === "month");
  document.querySelector(".calcard").classList.toggle("monthmode", calMode === "month");
  document.body.classList.toggle("monthfull", calMode === "month");
  const title = document.getElementById("calTitle");
  const todayIso = isoOf(new Date());
  if (calMode === "day"){
    const iso = isoOf(calCursor);
    title.textContent = calCursor.toLocaleDateString("en-US",{weekday:"long", month:"long", day:"numeric", year:"numeric"});
    const evs = items.filter(e => e.date === iso);
    const order = {"":0, appt:0, task:1, due:1, ren:2, lic:3};
    evs.sort((a, b) => (order[a.kind] ?? 4) - (order[b.kind] ?? 4));
    const sub = {appt:"Appointment", task:"Task deadline", due:"Task deadline", reminder:"Calendar reminder", ren:"Policy renewal", lic:"License renewal"};
    const when = e => e.time ? e.time : (e.kind === "task" || e.kind === "due") ? "Due" : e.kind === "ren" ? "Renews" : e.kind === "lic" ? "Expires" : "All day";
    let html = '<div class="dlist daylist">';
    if (!evs.length) html += '<div class="tempty">Nothing on this day \u2014 no appointments, deadlines, renewals, or expiries.</div>';
    html += evs.map(e => (e.cid
        ? '<button type="button" class="drow ' + (e.kind ? "k-" + esc(e.kind) : "") + ' clk" aria-label="Open case" onclick="openCase(' + (+e.cid || 0) + ')">'
        : '<div class="drow ' + (e.kind ? "k-" + esc(e.kind) : "") + '">') +
      '<span class="ddot"></span><span class="dmain"><span class="dtitle">' + esc(e.title) + '</span>' +
      '<span class="dsub">' + esc(sub[e.kind] || "Appointment") + '</span></span>' +
      '<span class="dwhen">' + esc(when(e)) + '</span>' + (e.cid ? '<span class="tchev">\u203A</span>' : '') + (e.cid ? '</button>' : '</div>')).join("");
    document.getElementById("calendar").innerHTML = html + '</div>';
  } else if (calMode === "week"){
    const d0 = new Date(calCursor.getFullYear(), calCursor.getMonth(), calCursor.getDate());
    const mon = new Date(d0); mon.setDate(d0.getDate() - ((d0.getDay() + 6) % 7));
    const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    title.textContent = mon.toLocaleDateString("en-US",{month:"short", day:"numeric"}) + " – " +
      sun.toLocaleDateString("en-US",{month:"short", day:"numeric", year:"numeric"});
    let html = '<div class="cal">';
    for (let i = 0; i < 7; i++){
      const d = new Date(mon); d.setDate(mon.getDate() + i); const iso = isoOf(d);
      const evs = items.filter(e => e.date === iso);
      html += '<button type="button" class="day ' + (iso===todayIso ? "today" : "") + '" aria-label="Open ' + iso + '" onclick="goDay(\'' + iso + '\')">' +
        '<span class="dname">' + d.toLocaleDateString("en-US",{weekday:"short"}) + '</span>' +
        '<span class="dnum">' + d.getDate() + '</span>' +
        evs.map(e => '<span class="ev ' + (e.kind ? "k-" + esc(e.kind) : "") + '">' + (e.time ? '<span class="tm">' + esc(e.time) + '</span> ' : '') + esc(e.title) + '</span>').join("") + '</button>';
    }
    html += '</div>';
    const wk = items.filter(e => e.date >= isoOf(mon) && e.date <= isoOf(sun))
      .sort((a,b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    const sub2 = {appt:"Appointment", task:"Task deadline", due:"Task deadline", reminder:"Calendar reminder", ren:"Policy renewal", lic:"License renewal"};
    html += '<div class="dlist wkagenda">';
    if (!wk.length) html += '<div class="tempty">Nothing this week.</div>';
    html += wk.map(e => { const d = new Date(e.date + "T12:00:00");
      return (e.cid
        ? '<button type="button" class="drow ' + (e.kind ? "k-" + esc(e.kind) : "") + ' clk" aria-label="Open case" onclick="openCase(' + (+e.cid || 0) + ')">'
        : '<div class="drow ' + (e.kind ? "k-" + esc(e.kind) : "") + '">') +
      '<span class="ddot"></span><span class="dmain"><span class="dtitle">' + esc(e.title) + '</span>' +
      '<span class="dsub">' + esc(sub2[e.kind] || "Appointment") + '</span></span>' +
      '<span class="dwhen">' + d.toLocaleDateString("en-US",{weekday:"short"}) + " " + d.getDate() + (e.time ? " \u00b7 " + esc(e.time) : "") + '</span>' +
      (e.cid ? '<span class="tchev">\u203A</span>' : '') + (e.cid ? '</button>' : '</div>'); }).join("");
    document.getElementById("calendar").innerHTML = html + '</div>';
  } else {
    const y = calCursor.getFullYear(), mo = calCursor.getMonth();
    title.textContent = calCursor.toLocaleDateString("en-US",{month:"long", year:"numeric"});
    const first = new Date(y, mo, 1);
    const lead = first.getDay(); /* Sunday-first, like Google Calendar */
    const cells = 42; /* always six rows, stable while navigating */
    const start = new Date(y, mo, 1 - lead);
    let html = '<div class="mhead">' + ["S","M","T","W","T","F","S"].map(d => '<div>' + d + '</div>').join("") + '</div><div class="mcal">';
    for (let i = 0; i < cells; i++){
      const d = new Date(start); d.setDate(start.getDate() + i); const iso = isoOf(d);
      const evs = items.filter(e => e.date === iso);
      const chips = evs.slice(0,4).map(e => '<span class="mchip ' + (e.kind ? "k-" + esc(e.kind) : "k-appt") + '" title="' + esc(e.title) + '">' + esc(e.title) + '</span>').join("") +
        (evs.length > 4 ? '<span class="mmore">+' + (evs.length - 4) + ' more</span>' : '');
      html += '<button type="button" class="mday ' + (d.getMonth() !== mo ? "out" : "") + (iso===todayIso ? " today" : "") + '" aria-label="Open ' + iso + '" onclick="goDay(\'' + iso + '\')">' +
        '<span class="mnum">' + d.getDate() + '</span>' + chips + '</button>';
    }
    document.getElementById("calendar").innerHTML = html + '</div>';
  }
  fitMonth();
}
function fitMonth(){
  const cal = document.querySelector(".mcal");
  if (!cal) return;
  if (calMode === "month" && window.innerWidth <= 900)
    cal.style.height = Math.min(920, Math.max(420, window.innerHeight - 280)) + "px";
  else cal.style.height = "";
}
window.addEventListener("resize", fitMonth);
