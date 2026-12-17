
const db = supabase.createClient("https://hqjctkusvriltgxosrlf.supabase.co", "sb_publishable_1jZ3GuZtNljcclg3zzyzoQ_qksUFylO");
const DAYS = ["","Пн","Вт","Ср","Чт","Пт","Сб"], DAYS_FULL = ["","Понедельник","Вторник","Среда","Четверг","Пятница","Суббота"];
const TABS = [["classes","По классам"],["teachers","По учителям"],["substitutions","Замены"],["onetime","Разовые уроки"],["breaks","Каникулы и нерабочие дни"]];
let ME, classes = [], A = [], slots = [], breaks = [], tab = Route.tab("/schedule/", TABS.map(t => t[0]), "classes"), curClass = null, curTeacher = null, subs = [], staff = [], subsErr = "", subFrom = null, subTo = null, subNote = "", sat = false, once = [], onceErr = "", otDate = null, otClass = null, otAsg = "", otNo = "", otRoom = "", otNote = "", msgTimer;
const dlg = document.getElementById("dlg");
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });

function h(tag, props = {}, ...kids){
  const e = document.createElement(tag);
  for (const [k,v] of Object.entries(props)){
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, k.startsWith("aria-") ? "true" : "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) e.append(c instanceof Node ? c : document.createTextNode(c ?? ""));
  return e;
}
function say(t, ok = true){ const m = document.getElementById("msg"); m.textContent = t; m.className = ok ? "ok" : "bad"; m.hidden = false; clearTimeout(msgTimer); msgTimer = setTimeout(() => m.hidden = true, 5000); }
const fail = e => say("Ошибка: " + (e.message || e), false);
const label = (t, el) => h("label", {}, t, el);
const fmtD = d => d.slice(8,10) + "." + d.slice(5,7) + "." + d.slice(0,4);
const cname = id => classes.find(c => c.id === id)?.name || "—";
const asg = id => A.find(a => a.id === id);
const sub = a => a.subjects.name + (a.class_groups ? " (" + a.class_groups.name + ")" : "");
const surname = a => a?.profiles?.full_name || "—";   // полностью: фамилия и имя

async function load(){
  const [c, a, s, b, sb, pf, ot] = await Promise.all([
    db.from("classes").select("*"),
    db.from("teacher_assignments").select("id, class_id, subject_id, teacher_id, group_id, subjects(name), class_groups(name, division), profiles!teacher_assignments_teacher_id_fkey(full_name)"),
    db.from("schedule_slots").select("*"),
    db.from("school_breaks").select("*").order("start_date"),
    db.from("substitutions").select("*").gte("lesson_date", addDays(todayStr(), -60)).order("lesson_date").order("lesson_no"),
    db.from("profiles").select("id, full_name, role").in("role", ["teacher","admin"]),
    db.from("one_time_lessons").select("*").gte("lesson_date", addDays(todayStr(), -30)).order("lesson_date").order("lesson_no")]);
  const bad = [c,a,s,b,pf].find(r => r.error); if (bad) return fail(bad.error);
  subsErr = sb.error ? (sb.error.message || "ошибка") : ""; subs = sb.data || []; staff = pf.data;
  onceErr = ot.error ? (ot.error.message || "ошибка") : ""; once = ot.data || [];
  classes = c.data.filter(x => !x.archived_at).sort((x,y) => x.name.localeCompare(y.name, "ru", {numeric:true})); A = a.data; slots = s.data; breaks = b.data;
  curClass ??= classes[0]?.id; curTeacher ??= [...new Set(A.map(x => x.teacher_id))][0];
  render();
}

function render(){
  document.getElementById("tabs").replaceChildren(...TABS.map(([k,t]) => h("button", {role:"tab", "aria-selected":k === tab, onclick:() => { tab = k; Route.go("/schedule/", k); render(); }}, t)));
  document.getElementById("view").replaceChildren(({classes:vClasses, teachers:vTeachers, substitutions:vSubs, onetime:vOnce, breaks:vBreaks})[tab]());
}

// сетка «урок × день»; cellFor(day, no) -> массив строк-записей; onClick необязателен
function grid(cellFor, onClick){
  const days = sat ? [1,2,3,4,5,6] : [1,2,3,4,5];
  const maxNo = Math.max(8, ...slots.map(s => s.lesson_no));
  const satBox = h("input", {type:"checkbox", checked:sat, onchange:e => { sat = e.target.checked; render(); }}); satBox.style.width = "auto";
  return h("div", {}, h("div", {class:"chips"}, h("label", {style:"flex-direction:row;gap:8px;align-items:center;flex:0 0 auto"}, satBox, "Показать субботу")),
    Timetable.week({days, maxNo, dayName:d => DAYS_FULL[d], onCell:onClick ? onClick : null,
      cell:(d, n) => cellFor(d, n).map(e => ({key:String(e[0]).split(" · ").pop(), title:e[0], sub:e[1]}))}));
}

function vClasses(){
  if (!classes.length) return h("p", {class:"note"}, "Сначала создайте классы в «Администрировании».");
  const chips = h("div", {class:"chips"}, classes.map(c => h("button", {type:"button", "aria-pressed":c.id === curClass, onclick:() => { curClass = c.id; render(); }}, c.name)));
  const g = grid((d, n) => slots.filter(s => s.weekday === d && s.lesson_no === n && asg(s.assignment_id)?.class_id === curClass)
      .map(s => { const a = asg(s.assignment_id); return [sub(a), surname(a) + (s.room ? " · каб. " + s.room : "")]; }),
    (d, n) => openCell(d, n));
  return h("div", {}, chips, g);
}

function vTeachers(){
  const ids = [...new Set(A.map(x => x.teacher_id))];
  if (!ids.length) return h("p", {class:"note"}, "Назначений учителей пока нет. Сделайте их в «Администрировании» → «Назначения».");
  const name = id => A.find(x => x.teacher_id === id)?.profiles?.full_name || "—";
  const sel = h("select", {onchange:e => { curTeacher = e.target.value; render(); }}, ids.sort((a,b) => name(a).localeCompare(name(b), "ru")).map(id => h("option", {value:id, selected:id === curTeacher}, name(id))));
  const g = grid((d, n) => slots.filter(s => s.weekday === d && s.lesson_no === n && asg(s.assignment_id)?.teacher_id === curTeacher)
      .map(s => { const a = asg(s.assignment_id); return [cname(a.class_id) + " · " + sub(a), s.room ? "каб. " + s.room : ""]; }));
  return h("div", {}, h("div", {class:"chips"}, sel), g);
}

function vBreaks(){
  const f = h("input", {type:"date", required:true}), t = h("input", {type:"date", required:true}), n = h("input", {maxlength:100, placeholder:"Например: Осенние каникулы"});
  const form = h("form", {class:"panel", onsubmit:async e => { e.preventDefault();
    const r = await db.from("school_breaks").insert({start_date:f.value, end_date:t.value || f.value, note:n.value.trim()}); if (r.error) return fail(r.error);
    say("Добавлено"); load(); }}, label("С даты", f), label("По дату (включительно)", t), label("Название", n), h("button", {class:"btn"}, "Добавить"));
  t.required = false;
  const rows = breaks.map(b => h("div", {class:"r"}, h("span", {class:"t"}, fmtD(b.start_date) + (b.end_date !== b.start_date ? " — " + fmtD(b.end_date) : "") + (b.note ? " · " + b.note : "")),
    h("button", {class:"mini", type:"button", onclick:async () => { if (!confirm(I18n.t("Удалить запись?"))) return;
      const r = await db.from("school_breaks").delete().eq("id", b.id); if (r.error) return fail(r.error); load(); }}, "Удалить")));
  return h("div", {}, h("p", {class:"sub"}, "В эти даты уроки не появляются в журналах учителей. Один выходной день: укажите только первую дату."), form,
    rows.length ? h("div", {class:"list"}, rows) : h("p", {class:"note"}, "Каникул и выходных пока нет."));
}

// ── Замены ──────────────────────────────────────────────────────────────
function todayStr(){ return new Date().toLocaleDateString("sv", {timeZone:"Europe/Chisinau"}); }
function addDays(d, n){ const x = new Date(d + "T00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("sv"); }
const dowOf = d => new Date(d + "T00:00").getDay();   // 1 = Пн … 6 = Сб, 0 = Вс (как weekday в расписании)
const staffName = id => staff.find(x => x.id === id)?.full_name || "—";
const byName = (a, b) => staffName(a.id ?? a).localeCompare(staffName(b.id ?? b), "ru");
const subAt = (assignmentId, date, no) => subs.find(x => x.assignment_id === assignmentId && x.lesson_date === date && x.lesson_no === no);
// чем занят учитель в этот день и урок: название класса или null
function busyWith(tid, date, no){
  const s = slots.find(s => s.weekday === dowOf(date) && s.lesson_no === no && asg(s.assignment_id)?.teacher_id === tid && !subAt(s.assignment_id, date, no));
  if (s) return cname(asg(s.assignment_id).class_id);
  const x = subs.find(x => x.substitute_teacher_id === tid && x.lesson_date === date && x.lesson_no === no);
  return x ? cname(x.class_id) : null;
}
async function addSub(date, s, tid){
  const r = await db.from("substitutions").insert({assignment_id:s.assignment_id, lesson_date:date, lesson_no:s.lesson_no, substitute_teacher_id:tid, note:subNote.trim()});
  return r.error;
}
async function cancelSub(x){
  if (!confirm(I18n.t("Отменить замену?"))) return;
  const r = await db.from("substitutions").delete().eq("id", x.id); if (r.error) return fail(r.error);
  subs = subs.filter(y => y.id !== x.id); render(); say("Замена отменена");
}

function vSubs(){
  if (subsErr) return h("p", {class:"note"}, "Замены ещё не подключены в базе: выполните файл substitutions.sql в Supabase → SQL Editor, затем обновите страницу. (" + subsErr + ")");
  const ids = [...new Set(A.map(x => x.teacher_id))].sort((a, b) => byName(a, b));
  if (!ids.length) return h("p", {class:"note"}, "Назначений учителей пока нет. Сделайте их в «Администрировании» → «Назначения».");
  subFrom ??= todayStr(); subTo ??= subFrom;
  const from = h("input", {type:"date", value:subFrom}), to = h("input", {type:"date", value:subTo, min:subFrom});
  const apply = () => { subFrom = from.value || todayStr(); subTo = to.value && to.value >= subFrom ? to.value : subFrom;
    if (subTo > addDays(subFrom, 30)){ subTo = addDays(subFrom, 30); say("Период ограничен 31 днём"); } render(); };
  from.onchange = apply; to.onchange = apply;
  const who = h("select", {onchange:e => { curTeacher = e.target.value; render(); }}, ids.map(id => h("option", {value:id, selected:id === curTeacher}, staffName(id))));
  const note = h("input", {maxlength:200, value:subNote, placeholder:"Причина (необязательно): больничный, курсы…", oninput:e => { subNote = e.target.value; }});
  const others = staff.filter(p => p.id !== curTeacher).sort((a, b) => byName(a, b));

  const rows = [];
  for (let d = subFrom; d <= subTo; d = addDays(d, 1)){
    const wd = dowOf(d); if (!wd || breaks.some(b => d >= b.start_date && d <= b.end_date)) continue;
    slots.filter(s => s.weekday === wd && asg(s.assignment_id)?.teacher_id === curTeacher).sort((a, b) => a.lesson_no - b.lesson_no).forEach(s => rows.push({date:d, s}));
  }
  const bulk = h("select", {}, h("option", {value:""}, "Один заменяющий на все уроки…"), others.map(p => h("option", {value:p.id}, p.full_name)));
  const bulkBtn = h("button", {class:"btn", type:"button", onclick:async () => {
    if (!bulk.value) return say("Выберите заменяющего", false);
    const todo = rows.filter(r => !subAt(r.s.assignment_id, r.date, r.s.lesson_no)); if (!todo.length) return say("На все уроки замены уже назначены");
    let ok = 0; const errs = [];
    for (const r of todo){ const e = await addSub(r.date, r.s, bulk.value); if (e) errs.push(fmtD(r.date) + ", " + r.s.lesson_no + " ур.: " + e.message); else ok++; }
    const q = await db.from("substitutions").select("*").gte("lesson_date", addDays(todayStr(), -60)).order("lesson_date").order("lesson_no"); if (!q.error) subs = q.data;
    render(); say("Назначено замен: " + ok + (errs.length ? ". Не удалось: " + errs.join(" | ") : ""), !errs.length);
  }}, "Назначить на все уроки");

  const dayBox = [];
  let lastDate = "";
  for (const r of rows){
    if (r.date !== lastDate){ lastDate = r.date; dayBox.push(h("h3", {}, DAYS_FULL[dowOf(r.date)] + ", " + fmtD(r.date))); }
    const a = asg(r.s.assignment_id), x = subAt(r.s.assignment_id, r.date, r.s.lesson_no);
    const what = r.s.lesson_no + " урок · " + cname(a.class_id) + " · " + sub(a) + (r.s.room ? " · каб. " + r.s.room : "");
    if (x){
      dayBox.push(h("div", {class:"r", style:"display:flex;gap:10px;align-items:center;padding:6px 0;flex-wrap:wrap"},
        h("span", {style:"flex:1;min-width:200px"}, what + " → ", h("b", {}, staffName(x.substitute_teacher_id)), x.note ? " · " + x.note : ""),
        h("button", {class:"mini", type:"button", onclick:() => cancelSub(x)}, "Отменить")));
    } else {
      const sel = h("select", {}, h("option", {value:""}, "Выберите заменяющего"), others.map(p => { const b = busyWith(p.id, r.date, r.s.lesson_no); return h("option", {value:p.id, disabled:!!b}, p.full_name + (b ? " — занят(а): " + b : "")); }));
      dayBox.push(h("div", {class:"r", style:"display:flex;gap:10px;align-items:center;padding:6px 0;flex-wrap:wrap"},
        h("span", {style:"flex:1;min-width:200px"}, what), sel,
        h("button", {class:"mini", type:"button", onclick:async () => { if (!sel.value) return say("Выберите заменяющего", false);
          const e = await addSub(r.date, r.s, sel.value); if (e) return fail(e);
          const q = await db.from("substitutions").select("*").gte("lesson_date", addDays(todayStr(), -60)).order("lesson_date").order("lesson_no"); if (!q.error) subs = q.data;
          render(); say("Замена назначена"); }}, "Назначить")));
    }
  }
  const all = subs.filter(x => x.lesson_date >= subFrom && x.lesson_date <= subTo);
  const list = all.map(x => { const a = asg(x.assignment_id); return h("div", {class:"r"},
    h("span", {class:"t"}, fmtD(x.lesson_date) + " · " + x.lesson_no + " ур. · " + cname(x.class_id) + (a ? " · " + sub(a) : "") + ": " + staffName(x.original_teacher_id) + " → " + staffName(x.substitute_teacher_id) + (x.note ? " · " + x.note : "")),
    h("button", {class:"mini", type:"button", onclick:() => cancelSub(x)}, "Отменить")); });
  return h("div", {}, h("p", {class:"sub"}, "Выберите отсутствующего учителя и даты. Заменяющий увидит урок в своём журнале и сможет ставить оценки и отмечать посещаемость; у отсутствующего эти уроки исчезнут. Ученики и родители увидят пометку «замена»."),
    h("div", {class:"panel"}, label("Отсутствует", who), label("С даты", from), label("По дату", to), label("Примечание", note)),
    rows.length ? h("div", {class:"panel", style:"display:block"}, h("div", {style:"display:flex;gap:10px;align-items:end;flex-wrap:wrap;margin-bottom:8px"}, bulk, bulkBtn), dayBox)
                : h("p", {class:"note"}, "У этого учителя в выбранные дни нет уроков по расписанию (или это выходные и каникулы)."),
    h("h3", {}, "Все замены за период: " + all.length), all.length ? h("div", {class:"list"}, list) : h("p", {class:"note"}, "Замен за этот период пока нет."));
}

// ── Разовые уроки ───────────────────────────────────────────────────────
async function reloadOnce(){
  const q = await db.from("one_time_lessons").select("*").gte("lesson_date", addDays(todayStr(), -30)).order("lesson_date").order("lesson_no");
  if (!q.error) once = q.data;
}
function vOnce(){
  if (onceErr) return h("p", {class:"note"}, "Разовые уроки ещё не подключены в базе. (" + onceErr + ")");
  if (!classes.length) return h("p", {class:"note"}, "Сначала создайте классы в «Администрировании».");
  if (!classes.some(c => c.id === otClass)) otClass = curClass ?? classes[0].id;
  otDate ??= todayStr();
  const maxNo = Math.min(10, Math.max(8, ...slots.map(s => s.lesson_no)));
  const mine = A.filter(a => a.class_id === otClass).sort((x, y) => sub(x).localeCompare(sub(y), "ru") || surname(x).localeCompare(surname(y), "ru"));
  const date = h("input", {type:"date", value:otDate, onchange:e => { otDate = e.target.value; }});
  const cls = h("select", {onchange:e => { otClass = +e.target.value; otAsg = ""; render(); }}, classes.map(c => h("option", {value:c.id, selected:c.id === otClass}, c.name)));
  const asgSel = h("select", {onchange:e => { otAsg = e.target.value; }}, h("option", {value:""}, "Выберите предмет и учителя"),
    mine.map(a => h("option", {value:a.id, selected:String(a.id) === String(otAsg)}, sub(a) + " — " + surname(a))));
  const no = h("select", {onchange:e => { otNo = e.target.value; }}, h("option", {value:""}, "Выберите номер"),
    Array.from({length:maxNo}, (_, i) => i + 1).map(n => h("option", {value:n, selected:String(n) === String(otNo)}, n + " урок")));
  const room = h("input", {maxlength:10, value:otRoom, placeholder:"№ кабинета (необязательно)", oninput:e => { otRoom = e.target.value; }});
  const note = h("input", {maxlength:200, value:otNote, placeholder:"Примечание (необязательно): гость, экскурсия…", oninput:e => { otNote = e.target.value; }});
  const add = h("button", {class:"btn", type:"button", onclick:async () => {
    if (!otDate) return say("Выберите дату", false);
    if (!dowOf(otDate)) return say("Разовый урок нельзя поставить на воскресенье", false);
    if (!otAsg) return say("Выберите предмет и учителя", false);
    if (!otNo) return say("Выберите номер урока", false);
    const r = await db.from("one_time_lessons").insert({assignment_id:+otAsg, lesson_date:otDate, lesson_no:+otNo, room:otRoom.trim(), note:otNote.trim()});
    if (r.error) return r.error.code === "23505" ? say("Этот разовый урок уже добавлен", false) : fail(r.error);   // пересечения и каникулы проверяет база
    otNo = ""; otRoom = ""; otNote = ""; await reloadOnce(); render(); say("Разовый урок добавлен"); }}, "Добавить разовый урок");
  const form = h("div", {class:"panel"}, label("Дата", date), label("Класс", cls), label("Предмет и учитель", asgSel), label("Номер урока", no), label("Кабинет", room), label("Примечание", note), add);

  const t = todayStr();
  const line = o => { const a = asg(o.assignment_id); return h("div", {class:"r"},
    h("span", {class:"t"}, fmtD(o.lesson_date) + " (" + DAYS[dowOf(o.lesson_date)] + "), " + o.lesson_no + " ур. · " + cname(o.class_id) + (a ? " · " + sub(a) + " — " + surname(a) : "") + (o.room ? " · каб. " + o.room : "") + (o.note ? " · " + o.note : "")),
    h("button", {class:"mini", type:"button", onclick:async () => { if (!confirm(I18n.t("Отменить разовый урок?"))) return;
      const r = await db.from("one_time_lessons").delete().eq("id", o.id); if (r.error) return fail(r.error);
      await reloadOnce(); render(); say("Разовый урок отменён"); }}, "Отменить")); };
  const up = once.filter(o => o.lesson_date >= t), past = once.filter(o => o.lesson_date < t).reverse();
  return h("div", {}, h("p", {class:"sub"}, "Урок на одну конкретную дату: появится только в этот день и не повторяется на следующих неделях. Его увидят учитель (в журнале, КТП и «Моём расписании») и ученики с родителями (в недельном расписании). Нельзя поставить на каникулы, воскресенье и в занятое время учителя или класса."),
    form, h("h3", {}, "Предстоящие разовые уроки: " + up.length), up.length ? h("div", {class:"list"}, up.map(line)) : h("p", {class:"note"}, "Предстоящих разовых уроков нет."),
    past.length ? [h("h3", {}, "Прошедшие за последние 30 дней"), h("div", {class:"list"}, past.map(line))] : "");
}

function openCell(d, n){
  const here = () => slots.filter(s => s.weekday === d && s.lesson_no === n && asg(s.assignment_id)?.class_id === curClass);
  const draw = () => {
    const mine = A.filter(a => a.class_id === curClass)
      .sort((x, y) => sub(x).localeCompare(sub(y), "ru") || (x.profiles?.full_name || "").localeCompare(y.profiles?.full_name || "", "ru"));   // по алфавиту
    const sel = h("select", {}, h("option", {value:""}, "Выберите предмет и учителя"), mine.map(a => h("option", {value:a.id}, sub(a) + " — " + (a.profiles?.full_name || "—"))));
    const room = h("input", {maxlength:10, placeholder:"№ кабинета (необязательно)"});
    const err = h("p", {class:"note", role:"alert", hidden:true, style:"color:var(--pen);border-color:var(--pen);margin-top:12px"});
    const bad = m => { err.textContent = m; err.hidden = false; };
    const add = h("button", {class:"btn", type:"button", onclick:async () => {
      err.hidden = true;
      if (!sel.value) return bad("Выберите предмет и учителя");
      const a = asg(+sel.value), clash = slots.find(s => s.weekday === d && s.lesson_no === n && asg(s.assignment_id)?.teacher_id === a.teacher_id);
      const own = slots.find(s => { const o = asg(s.assignment_id); return s.weekday === d && s.lesson_no === n && o?.class_id === a.class_id && (!o.group_id || !a.group_id || o.group_id === a.group_id || o.class_groups?.division !== a.class_groups?.division); });
      if (own) return bad("Пересечение: у класса " + cname(a.class_id) + " в это время уже есть урок (" + sub(asg(own.assignment_id)) + "). Одновременно можно ставить только разные группы одного деления (вкладки «Группы» и «Назначения»).");
      if (clash) return bad("Пересечение: у учителя " + (a.profiles?.full_name || "—") + " в это время уже есть урок в классе " + cname(asg(clash.assignment_id).class_id));
      const r = await db.from("schedule_slots").insert({assignment_id:a.id, weekday:d, lesson_no:n, room:room.value.trim()});
      if (r.error) return bad(r.error.code === "23505" ? "Этот урок уже стоит в этой клетке" : (r.error.message || "Ошибка"));
      const s = await db.from("schedule_slots").select("*"); if (!s.error) slots = s.data; render(); draw(); say("Добавлено"); }}, "Добавить");
    const cur = here().map(s => { const a = asg(s.assignment_id); return h("div", {class:"r", style:"display:flex;gap:10px;align-items:center;padding:6px 0"},
      h("span", {style:"flex:1"}, sub(a) + " — " + (a.profiles?.full_name || "—") + (s.room ? " (каб. " + s.room + ")" : "")),
      h("button", {class:"mini", type:"button", onclick:async () => { const r = await db.from("schedule_slots").delete().eq("id", s.id); if (r.error) return bad(r.error.message);
        slots = slots.filter(x => x.id !== s.id); render(); draw(); }}, "Убрать")); });
    dlg.replaceChildren(...[h("h2", {}, DAYS_FULL[d] + ", " + n + " урок · " + cname(curClass)),
      h("h3", {}, "Сейчас в этой клетке"), cur.length ? cur : h("p", {class:"sub"}, "Пока пусто."),
      mine.length ? [h("h3", {}, "Добавить урок (группы одного класса можно ставить одновременно)"), label("Предмет и учитель", sel), label("Кабинет", room), err] : h("p", {class:"note"}, "Для этого класса нет назначений учителей: «Администрирование» → «Назначения»."),
      h("div", {class:"acts"}, mine.length ? add : "", h("button", {class:"btn ghost", type:"button", onclick:() => dlg.close()}, "Готово"))].flat());
  };
  draw(); if (!dlg.open) dlg.showModal();
}

document.getElementById("out").addEventListener("click", async () => { await signOutAll(db); location.replace("/login/"); });
(async () => {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return location.replace("/login/");
  const { data: me } = await db.from("profiles").select("id, full_name, role, can_schedule").eq("id", session.user.id).single();
  if (!me || !(me.role === "admin" || me.can_schedule)) return location.replace("/cabinet/");
  ME = me; document.getElementById("who").textContent = me.full_name;
  if (me.role !== "admin") document.getElementById("back").hidden = true;
  load();
})();

addEventListener("popstate", () => { tab = Route.tab("/schedule/", TABS.map(t => t[0]), "classes"); if (ME) render(); });
