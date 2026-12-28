/* BookView app — tasks + init. Classic script, load order in index.html; globals shared. */
/* ============ MOBILE APP SHELL (v2.1) ============ */
function showMobile(v){
  document.querySelectorAll(".tabbar button").forEach(b => b.classList.toggle("active", b.dataset.mv === v));
  document.body.classList.toggle("mv-ai", v === "ai");
  if (v !== "ai") showTab(v);
  window.scrollTo({top: 0});
  setTimeout(() => { if (typeof fitMonth === "function") fitMonth(); }, 30);
}

/* ============ TASKS TAB (v3.0) ============ */
function dueMeta(iso){
  if (!iso) return {g:3, label:"No date", cls:"nod"};
  const d = daysUntil(iso);
  if (d < 0) return {g:0, label:"Overdue " + (-d) + "d", cls:"ov"};
  if (d === 0) return {g:1, label:"Due today", cls:"td"};
  if (d === 1) return {g:2, label:"Tomorrow", cls:"up"};
  return {g:2, label:fmtDate(iso), cls:"up"};
}
function taskCalAdded(x){
  const label = x.other ? (x.t.label || "Other") : bvLabel(x.c.who);
  const title = "Reminder: " + x.t.t + " — " + label;
  return (S.events || []).some(e => e.kind === "reminder" && e.title === title);
}
function taskListRow(x){
  const label = x.other ? (x.t.label || "Other") : bvLabel(x.c.who);
  const meta = x.other ? esc(label) + ' <button type="button" class="task-label-edit" aria-label="Edit task label" onclick="editOtherTaskLabel(' + x.i + ');event.stopPropagation();">Edit label</button>'
    : esc(label) + (x.c.company ? ' \u00B7 ' + esc(x.c.company) : '') + (x.c.product ? ' \u00B7 ' + esc(x.c.product) : '');
  const editFn = x.other ? 'openOtherTaskEditor(' + x.i + ')' : 'openTaskEditor(' + (+x.c.id || 0) + ',' + x.i + ')';
  const calFn = x.other ? 'addOtherTaskToCalendar(' + x.i + ')' : 'addTaskToCalendar(' + (+x.c.id || 0) + ',' + x.i + ')';
  const added = taskCalAdded(x);
  return '<div class="trow">' +
    '<button class="tcbox' + (x.t.done ? " done" : "") + '" onclick="' + (x.other ? 'toggleOtherTask(' + x.i + ')' : 'toggleListTask(' + (+x.c.id || 0) + ',' + x.i + ')') + '" aria-label="Mark task done">' + (x.t.done ? "\u2713" : "") + '</button>' +
    '<div class="tmain">' +
      (x.other
        ? '<div class="ttitle' + (x.t.done ? " done" : "") + '">' + esc(x.t.t) + '</div>'
        : '<button type="button" class="ttitle' + (x.t.done ? " done" : "") + '" aria-label="Open case ' + esc(bvLabel(x.c.who)) + '" onclick="openCase(' + (+x.c.id || 0) + ')">' + esc(x.t.t) + '</button>') +
      '<div class="tmeta">' + meta + '</div>' +
      '<div class="task-acts">' +
        '<button type="button" class="due-chip ' + x.m.cls + '" aria-label="Edit due date and time" onclick="' + editFn + ';event.stopPropagation();">' + esc(x.m.label) + (x.t.dueTime ? " \u00B7 " + esc(fmtTime(x.t.dueTime)) : "") + '</button>' +
        '<button type="button" class="task-cal' + (added ? " added" : "") + '" aria-label="Add this task to the calendar as a reminder" onclick="' + calFn + ';event.stopPropagation();">' + (added ? "\u2713 On calendar" : "+ Add to calendar") + '</button>' +
      '</div>' +
    '</div>' + (x.other ? '' : '<span class="tchev">\u203A</span>') + '<button type="button" class="task-x" title="Delete this task" aria-label="Delete task" onclick="' + (x.other ? 'deleteOtherTask(' + x.i + ')' : 'deleteListTask(' + (+x.c.id || 0) + ',' + x.i + ')') + ';event.stopPropagation();">\u00D7</button></div>';
}
function toggleOtherTask(i){ const t=(S.otherTasks||[])[i]; if(!t)return; t.done=!t.done; save(); renderTasks(); renderKPIs(); renderCalendar(); }
function deleteOtherTask(i){ if(!(S.otherTasks||[])[i])return; S.otherTasks.splice(i,1); save(); renderTasks(); renderKPIs(); renderCalendar(); }
let bvLabelEditIndex = null, bvLabelReturnFocus = null;
function editOtherTaskLabel(i){ const t=(S.otherTasks||[])[i]; if(!t)return;
  bvLabelEditIndex = i; bvLabelReturnFocus = document.activeElement;
  const back=document.getElementById("bvLabelBack"), input=document.getElementById("bvLabelInput");
  input.value=t.label||"Other"; back.classList.add("open");
  setTimeout(()=>{ input.focus(); input.select(); },0); }
function closeOtherTaskLabel(){ const back=document.getElementById("bvLabelBack");
  if(back) back.classList.remove("open"); bvLabelEditIndex=null;
  if(bvLabelReturnFocus && bvLabelReturnFocus.focus) bvLabelReturnFocus.focus();
  bvLabelReturnFocus=null; }
function saveOtherTaskLabel(ev){ if(ev) ev.preventDefault();
  const t=(S.otherTasks||[])[bvLabelEditIndex]; if(!t){ closeOtherTaskLabel(); return false; }
  const v=document.getElementById("bvLabelInput").value;
  /* Typed-field privacy filter (Dec 23 review): labels are saved,
     so they get the Vera-send treatment — names shortened,
     identifiers stripped before storage. */
  if (typeof bvFilterTyped !== "function"){ bvTaskToast("Privacy check didn't load — label not saved"); return false; }
  const f=bvFilterTyped(v.trim());
  if (!f.ok){ bvTaskToast("That was only an identifier, so there was nothing left to save"); return false; }
  t.label=f.text.slice(0,60)||"Other"; save(); renderTasks(); renderCalendar();
  if (f.shortened) bvTaskToast("Name shortened to a label");
  closeOtherTaskLabel(); return false; }
document.addEventListener("keydown", e=>{
  if(e.key==="Escape" && document.getElementById("bvLabelBack")?.classList.contains("open")) closeOtherTaskLabel();
});
/* ============ TASK DATE/TIME EDITOR + CALENDAR REMINDER (Dec 23, 2026) ============ */
let bvTaskEdit = null, bvTaskReturnFocus = null, bvTaskToastTimer = null;
function bvTaskToast(msg){
  const el = document.getElementById("bvTaskToast"); if (!el) return;
  el.textContent = msg; el.classList.add("show");
  clearTimeout(bvTaskToastTimer);
  bvTaskToastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}
function bvTaskRef(){
  if (!bvTaskEdit) return null;
  if (bvTaskEdit.other){ const t = (S.otherTasks || [])[bvTaskEdit.i]; return t ? {t, label: t.label || "Other"} : null; }
  const c = S.cases.find(x => x.id === bvTaskEdit.caseId);
  const t = c && c.tasks[bvTaskEdit.i];
  return t ? {t, c, label: bvLabel(c.who)} : null;
}
function openTaskEditor(caseId, i){ bvTaskEdit = {caseId, i}; bvTaskEditorOpen(); }
function openOtherTaskEditor(i){ bvTaskEdit = {other: true, i}; bvTaskEditorOpen(); }
function bvTaskEditorOpen(){
  const r = bvTaskRef(); if (!r){ bvTaskEdit = null; return; }
  bvTaskReturnFocus = document.activeElement;
  document.getElementById("bvTaskMeta").textContent = r.label;
  document.getElementById("bvTaskName").value = r.t.t || "";
  document.getElementById("bvTaskDate").value = r.t.due || "";
  document.getElementById("bvTaskTime").value = r.t.dueTime || "";
  document.getElementById("bvTaskRemind").value =
    r.t.remind == null ? "" : String(r.t.remind);
  document.getElementById("bvTaskBack").classList.add("open");
  setTimeout(() => document.getElementById("bvTaskDate").focus(), 0);
}
function closeTaskEditor(){
  const back = document.getElementById("bvTaskBack");
  if (back) back.classList.remove("open");
  bvTaskEdit = null;
  if (bvTaskReturnFocus && bvTaskReturnFocus.focus) bvTaskReturnFocus.focus();
  bvTaskReturnFocus = null;
}
function bvTaskPreset(days){
  const dateEl = document.getElementById("bvTaskDate");
  if (days == null){ dateEl.value = ""; document.getElementById("bvTaskTime").value = ""; return; }
  const d = new Date(); d.setDate(d.getDate() + days);
  dateEl.value = isoOf(d);
}
function bvTaskApplyForm(){
  const r = bvTaskRef(); if (!r) return null;
  const name = document.getElementById("bvTaskName").value.trim();
  if (name){
    if (typeof bvFilterTyped !== "function"){ bvTaskToast("Privacy check didn't load — task not saved"); return null; }
    const f = bvFilterTyped(name);
    if (!f.ok){ bvTaskToast("That was only an identifier, so there was nothing left to save"); return null; }
    r.t.t = f.text.slice(0, 200);
    if (f.shortened) bvTaskToast("Name shortened to a label");
  }
  const date = document.getElementById("bvTaskDate").value;
  const time = document.getElementById("bvTaskTime").value;
  const remind = document.getElementById("bvTaskRemind").value;
  r.t.due = date || undefined;
  r.t.dueTime = date && time ? time : undefined;
  r.t.remind = date && remind !== "" ? Number(remind) : undefined;
  return r;
}
function bvTaskRefresh(){
  save(); renderTasks(); renderCases(); renderKPIs(); renderCalendar();
  if (typeof sheetCase !== "undefined" && sheetCase &&
      document.getElementById("sheetBack").classList.contains("open")) renderSheet();
}
function saveTaskEditor(ev){
  if (ev) ev.preventDefault();
  if (!bvTaskApplyForm()){ if (!bvTaskRef()) closeTaskEditor(); return false; }
  bvTaskRefresh(); closeTaskEditor(); bvTaskToast("Task saved");
  return false;
}
/* Add to calendar as a reminder: one linked calendar event per task
   (deduped by title), at due time minus the reminder offset
   (9:00 AM when the task has a date but no time). Editing the task
   and pressing again moves the same event — never a duplicate. */
function bvAddTaskToCalendar(r){
  if (!r.t.due) return false;
  const base = new Date(r.t.due + "T" + (r.t.dueTime || "09:00") + ":00");
  const when = new Date(base.getTime() - (r.t.remind || 0) * 60000);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const off = Math.round((new Date(when.getFullYear(), when.getMonth(), when.getDate()) - today) / 86400000);
  const title = "Reminder: " + r.t.t + " — " + r.label;
  const time = when.toLocaleTimeString("en-US",{hour:"numeric", minute:"2-digit"});
  S.events = S.events || [];
  const existing = S.events.find(e => e.kind === "reminder" && e.title === title);
  if (existing){ existing.off = off; existing.time = time; }
  else S.events.push({off, time, kind: "reminder", title});
  return true;
}
function addTaskToCalendar(caseId, i){
  const c = S.cases.find(x => x.id === caseId); const t = c && c.tasks[i];
  if (!t) return;
  if (!t.due){ openTaskEditor(caseId, i); bvTaskToast("Pick a due date first"); return; }
  bvAddTaskToCalendar({t, label: bvLabel(c.who)});
  bvTaskRefresh(); bvTaskToast("Added to calendar");
}
function addOtherTaskToCalendar(i){
  const t = (S.otherTasks || [])[i]; if (!t) return;
  if (!t.due){ openOtherTaskEditor(i); bvTaskToast("Pick a due date first"); return; }
  bvAddTaskToCalendar({t, label: t.label || "Other"});
  bvTaskRefresh(); bvTaskToast("Added to calendar");
}
function addTaskToCalendarFromEditor(){
  const r = bvTaskApplyForm(); if (!r) return;
  if (!r.t.due){ bvTaskToast("Pick a due date first"); return; }
  bvAddTaskToCalendar(r);
  bvTaskRefresh(); closeTaskEditor(); bvTaskToast("Added to calendar");
}
document.addEventListener("keydown", e=>{
  if(e.key==="Escape" && document.getElementById("bvTaskBack")?.classList.contains("open")) closeTaskEditor();
});
function renderTasks(){
  const el = document.getElementById("taskList"); if (!el) return;
  const qaDate = document.getElementById("qaDate");
  if (qaDate && !qaDate.value) qaDate.value = isoOf(new Date());
  const dl = document.getElementById("qaCases");
  if (dl) dl.innerHTML = '<option value="Other"></option>' + S.cases.filter(c => !c.archivedAt && !c.deletedAt).map(c => '<option value="' + esc(bvLabel(c.who)) + '"></option>').join("");
  const items = [];
  S.cases.forEach(c => { if (c.archivedAt || c.deletedAt) return; (c.tasks || []).forEach((t, i) => items.push({c, t, i, m: dueMeta(t.due)})); });
  (S.otherTasks || []).forEach((t, i) => items.push({c: null, t, i, other: true, m: dueMeta(t.due)}));
  const open = items.filter(x => !x.t.done).sort((a, b) => (a.m.g - b.m.g) || String((a.t.due || "9999") + (a.t.dueTime || "")).localeCompare(String((b.t.due || "9999") + (b.t.dueTime || ""))));
  const done = items.filter(x => x.t.done);
  const pt = document.getElementById("pendingTasksHead");
  if (pt) {
    pt.classList.toggle("clear", !open.length);
    pt.innerHTML = open.length
      ? '<span class="pt-num">' + open.length + '</span><span class="pt-label">Pending Task' + (open.length === 1 ? "" : "s") + '</span>'
      : '<span class="pt-label">No pending tasks</span>';
  }
  const ttab = document.getElementById("tab-tasks");
  if (ttab) {
    let tb = ttab.querySelector(".va-badge");
    if (!open.length) { if (tb) tb.remove(); ttab.setAttribute("aria-label", "Tasks — no pending tasks"); }
    else {
      if (!tb) { tb = document.createElement("span"); tb.className = "va-badge"; ttab.appendChild(tb); }
      tb.textContent = open.length > 9 ? "9+" : String(open.length);
      ttab.setAttribute("aria-label", "Tasks — " + open.length + " pending task" + (open.length === 1 ? "" : "s"));
    }
  }
  const names = ["Overdue", "Today", "Upcoming", "No date"], clss = ["ov", "td", "up", "nod"];
  let html = "";
  names.forEach((name, gi) => {
    const rows = open.filter(x => x.m.g === gi);
    if (rows.length) html += '<div class="tgroup ' + clss[gi] + '">' + esc(name) + ' \u00B7 ' + rows.length + '</div>' + rows.map(taskListRow).join("");
  });
  if (!open.length) html += '<div class="tempty">All clear \u2014 no open tasks. When a case needs something, its task lands here.</div>';
  if (done.length) html += '<div class="tgroup done">Completed \u00B7 ' + done.length + '</div>' + done.map(taskListRow).join("");
  el.innerHTML = html;
}
function toggleListTask(caseId, idx){
  const c = S.cases.find(x => x.id === caseId); if (!c || !c.tasks[idx]) return;
  c.tasks[idx].done = !c.tasks[idx].done;
  save(); renderTasks(); renderCases(); renderKPIs();
}
/* Tasks-tab twin of the sheet's per-task delete (Dec 8, 2026): same
   \u00D7, same no-confirm rule \u2014 task deletion exists everywhere a
   task is shown, so nobody reaches for Delete case by mistake. */
function deleteListTask(caseId, idx){
  const c = S.cases.find(x => x.id === caseId); if (!c || !c.tasks[idx]) return;
  c.tasks.splice(idx, 1);
  save(); renderTasks(); renderCases(); renderKPIs();
}
function quickAddTask(){
  const inp = document.getElementById("qaText"), lab = document.getElementById("qaCase");
  const v0 = inp.value.trim(); if (!v0) return;
  if (typeof bvFilterTyped !== "function"){ bvTaskToast("Privacy check didn't load — task not saved"); return; }
  const fv = bvFilterTyped(v0);
  if (!fv.ok){ bvTaskToast("That was only an identifier, so there was nothing left to save"); return; }
  const v = fv.text;
  const raw0 = (lab.value || "").trim();
  const fl = bvFilterTyped(raw0);
  if (!fl.ok){ bvTaskToast("That label was only an identifier, so there was nothing left to save"); return; }
  const raw = fl.text;
  if (fv.shortened || fl.shortened) bvTaskToast("Name shortened to a label");
  const norm = raw.replace(/\s+/g, " ").toUpperCase();
  const c = norm && norm !== "OTHER" ? S.cases.find(x => !x.archivedAt && !x.deletedAt &&
    (x.who.toUpperCase() === norm || bvLabel(x.who).toUpperCase() === norm)) : null;
  const qaDate = document.getElementById("qaDate"), qaTime = document.getElementById("qaTime");
  const due = (qaDate && qaDate.value) || isoOf(new Date());
  const dueTime = qaTime && qaTime.value ? qaTime.value : undefined;
  const task = {t: v, done: false, due, dueTime, remind: dueTime ? 60 : undefined};
  if (c) { c.tasks = c.tasks || []; c.tasks.push(task); }
  else { S.otherTasks = S.otherTasks || [];
    task.label = (!raw || norm === "OTHER") ? "Other" : raw.slice(0, 60);
    S.otherTasks.push(task); }
  inp.value = ""; lab.value = "";
  save(); renderTasks(); renderCases(); renderKPIs(); renderCalendar();
}

/* ============ INIT ============ */
renderKPIs(); renderFilters(); renderCases(); renderTasks(); renderRenewals(); renderLicenses(); renderCalendar(); renderCredits();
