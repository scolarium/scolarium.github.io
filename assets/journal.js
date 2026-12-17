
const db = supabase.createClient("https://hqjctkusvriltgxosrlf.supabase.co", "sb_publishable_1jZ3GuZtNljcclg3zzyzoQ_qksUFylO");
const ATT = {present:"Был", absent:"Н — отсутствовал", excused:"Уважительная", late:"Опоздал"};
const MARK = {absent:"н", excused:"у", late:"оп"};
const MONTHS = ["Январь","Февраль","Март","Апрель","Май","Июнь","Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"];
// Даты семестров текущего года лежат в базе (таблица school_years), их меняет директор: см. years.js
const SEMESTERS = Years.SEMESTERS;
const fmtFull = d => d.slice(8,10) + "." + d.slice(5,7) + "." + d.slice(0,4);
async function fetchAll(make){   // сервер отдаёт не больше 1000 строк за раз: читаем страницами
  let out = [];
  for (let i = 0; ; i += 1000){ const r = await make().range(i, i + 999); if (r.error) throw r.error; out = out.concat(r.data); if (r.data.length < 1000) return out; }
}
const DAYS_FULL = ["","Понедельник","Вторник","Среда","Четверг","Пятница","Суббота"];
let ME, SUBIN = [], SUBOUT = [], ONE = [], ASSIGN = [], A = null, SLOTS = [], BREAKS = [], sem = SEMESTERS[0], students = [], cols = [], grades = {}, att = {}, UNREAD = new Map(), view = location.pathname.startsWith("/teacher/schedule") ? "schedule" : "journal", msgTimer;
const dlg = document.getElementById("dlg");
dlg.addEventListener("close", () => Route.q({lesson:null}));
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
function say(text, ok = true){
  const m = document.getElementById("msg"); m.textContent = text; m.className = ok ? "ok" : "bad"; m.hidden = false;
  clearTimeout(msgTimer); msgTimer = setTimeout(() => m.hidden = true, 5000);
}
const label = (t, el) => h("label", {}, t, el);
const aName = a => a.classes.name + " — " + a.subjects.name + (a.class_groups ? " (" + a.class_groups.name + ")" : "");
const fmt = d => d.slice(8,10) + "." + d.slice(5,7);
const wd = d => new Date(d + "T00:00").toLocaleDateString(I18n.locale, {weekday:"short"});
const today = () => new Date().toLocaleDateString("sv");
// Оценки за прошедшие месяцы закрыты для всех (по времени школы), даже для администратора, пока директор не откроет колонки до даты.
// Эта проверка нужна для вида страницы; настоящая защита стоит в базе.
const schoolDay = () => new Date().toLocaleDateString("sv", {timeZone:"Europe/Chisinau"});
let UNL = [];   // открытия, сделанные директором: {from_date, to_date, open_until}
const isPast = date => date.slice(0, 7) < schoolDay().slice(0, 7);
const unlockFor = date => UNL.find(u => date >= u.from_date && date <= u.to_date && u.open_until >= schoolDay());
const isClosed = date => isPast(date) && !unlockFor(date);
const shiftMonth = (m, n) => { const d = new Date(+m.slice(0,4), +m.slice(5,7) - 1 + n, 1); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + " МБ" : Math.max(1, Math.round(n / 1024)) + " КБ";
const fail = e => say("Ошибка: " + (e.message || e), false);
const lid = c => c.lesson?.id;

async function init(){
  const { data: { session } } = await db.auth.getSession();
  if (!session) return location.replace("/login/");
  await Years.load(db, Route.param("y"));
  const { data: me } = await db.from("profiles").select("id, full_name, role, can_schedule").eq("id", session.user.id).single();
  if (!me || !["teacher","admin"].includes(me.role)) return location.replace("/cabinet/");
  ME = me;
  document.getElementById("who").textContent = me.full_name;
  document.getElementById("adm").hidden = me.role !== "admin";
  document.getElementById("sch").hidden = !(me.role === "admin" || me.can_schedule);
  db.from("classes").select("id").eq("homeroom_teacher_id", me.id).limit(1).then(r => { document.getElementById("hr").hidden = !(me.role === "admin" || (r.data && r.data.length)); });
  const { data, error } = await db.from("teacher_assignments")
    .select("id, class_id, subject_id, group_id, classes(name, school_year), subjects(name), class_groups(name)").eq("teacher_id", me.id);
  if (error) return say("Не удалось загрузить ваши классы: " + error.message, false);
  ASSIGN = (data || []).sort((a,b) => (a.classes.name + a.subjects.name).localeCompare(b.classes.name + b.subjects.name, "ru", {numeric:true}));
  // замены: где я заменяю (SUBIN) и где заменяют меня (SUBOUT). Если таблицы ещё нет в базе, журнал работает как раньше
  const sb = await db.from("substitutions").select("*, classes(name, school_year), subjects(name), class_groups(name), orig:profiles!substitutions_original_teacher_id_fkey(full_name), subst:profiles!substitutions_substitute_teacher_id_fkey(full_name)")
    .or("substitute_teacher_id.eq." + me.id + ",original_teacher_id.eq." + me.id).order("lesson_date");
  if (!sb.error){
    SUBIN = sb.data.filter(x => x.substitute_teacher_id === me.id); SUBOUT = sb.data.filter(x => x.original_teacher_id === me.id);
    for (const x of SUBIN){
      const gid = x.group_id ?? null;
      if (ASSIGN.some(a => a.class_id === x.class_id && a.subject_id === x.subject_id && (a.group_id ?? null) === gid)) continue;
      ASSIGN.push({id:"s" + x.class_id + "-" + x.subject_id + "-" + (gid ?? 0), class_id:x.class_id, subject_id:x.subject_id, group_id:gid, classes:x.classes, subjects:x.subjects, class_groups:x.class_groups, sub:true});
    }
  }
  // разовые уроки (одна дата): если таблицы ещё нет в базе, журнал работает как раньше
  const ot = await db.from("one_time_lessons").select("*").eq("teacher_id", me.id).order("lesson_date");
  ONE = ot.error ? [] : ot.data;
  if (!ASSIGN.length){
    return document.getElementById("grid").append(h("p", {class:"note"}, me.role === "admin"
      ? "Вам не назначен ни один класс и предмет. В «Администрирование» → «Назначения» назначьте себя."
      : "Вам пока не назначен ни один класс и предмет. Обратитесь в администрацию школы."));
  }
  const [sl, br] = await Promise.all([db.from("schedule_slots").select("*").in("assignment_id", ASSIGN.filter(a => !a.sub).map(a => a.id)), db.from("school_breaks").select("*")]);
  if (sl.error || br.error) return fail(sl.error || br.error);
  SLOTS = sl.data; BREAKS = br.data;
  const t = document.getElementById("tabs"); t.hidden = false;
  t.replaceChildren(...[["journal","Журнал"],["schedule","Моё расписание"]].map(([k,n]) => h("button", {role:"tab", "aria-selected":view === k, onclick:() => { view = k; Route.push(k === "schedule" ? "/teacher/schedule/" : "/teacher/"); init2(); }}, n)),
    h("button", {role:"tab", "aria-selected":false, onclick:() => { location.href = "/teacher/plan/?a=" + (A ? A.id : "") + "&sem=" + sem.n; }}, "КТП"));
  pick(ASSIGN.find(x => String(x.id) === Route.param("a")) || ASSIGN[0]);
}
function init2(){
  document.querySelectorAll("#tabs button").forEach((b, i) => b.setAttribute("aria-selected", String(i < 2 && (i === 0) === (view === "journal"))));
  render();
}

function pick(a){
  A = a; sem = SEMESTERS.find(x => String(x.n) === Route.param("sem")) || ((Years.archive || today() <= SEMESTERS[0].end) ? SEMESTERS[0] : SEMESTERS[1]);
  Route.q({a:a.id, sem:sem.n, lesson:null});
  document.getElementById("title").textContent = "Журнал: " + a.classes.name + " · " + a.subjects.name + (a.class_groups ? " · " + a.class_groups.name + " группа" : "");
  const box = document.getElementById("pick");
  box.replaceChildren(...ASSIGN.map(x => h("button", {type:"button", "aria-pressed":x.id === a.id, onclick:() => pick(x)}, aName(x) + (x.sub ? " · замена" : ""))));
  Promise.all([db.from("students").select("profile_id, profiles!students_profile_id_fkey(full_name)").eq("class_id", a.class_id),
               a.group_id ? db.from("student_groups").select("student_id").eq("group_id", a.group_id) : Promise.resolve({data:null})]).then(([st, gr]) => {
    if (st.error || gr.error) return fail(st.error || gr.error);
    const ok = gr.data ? new Set(gr.data.map(x => x.student_id)) : null;   // у группового предмета только ученики этой группы
    students = st.data.filter(s => !ok || ok.has(s.profile_id)).map(s => ({id:s.profile_id, name:s.profiles?.full_name || "—"})).sort((x,y) => x.name.localeCompare(y.name, "ru"));
    loadSem();
  });
}

// колонки журнала = уроки по расписанию за семестр (кроме каникул) + уже существующие уроки
function buildCols(rows){
  const mine = SLOTS.filter(s => s.assignment_id === A.id), out = [];
  const gone = new Set(SUBOUT.filter(x => x.assignment_id === A.id).map(x => x.lesson_date + "_" + x.lesson_no));   // меня на этих уроках заменяют
  for (let d = new Date(sem.start + "T00:00"); d.toLocaleDateString("sv") <= sem.end; d.setDate(d.getDate() + 1)){
    const date = d.toLocaleDateString("sv"), dow = d.getDay();
    if (!dow || BREAKS.some(b => date >= b.start_date && date <= b.end_date)) continue;
    mine.filter(s => s.weekday === dow && !gone.has(date + "_" + s.lesson_no)).sort((a,b) => a.lesson_no - b.lesson_no).forEach(s => out.push({date, no:s.lesson_no, lesson:null}));
  }
  SUBIN.filter(x => x.class_id === A.class_id && x.subject_id === A.subject_id && (x.group_id ?? null) === (A.group_id ?? null) && x.lesson_date >= sem.start && x.lesson_date <= sem.end)
    .forEach(x => out.push({date:x.lesson_date, no:x.lesson_no, lesson:null, sub:x}));
  ONE.filter(x => x.assignment_id === A.id && x.lesson_date >= sem.start && x.lesson_date <= sem.end)
    .forEach(x => out.push({date:x.lesson_date, no:x.lesson_no, lesson:null, once:x}));
  for (const l of rows){ const c = out.find(x => x.date === l.lesson_date && x.no === l.lesson_no && !x.lesson); if (c) c.lesson = l; else out.push({date:l.lesson_date, no:l.lesson_no, lesson:l}); }
  // в архивном году колонок «по расписанию» нет: показываем только реально проведённые уроки
  return out.filter(c => !Years.archive || c.lesson).sort((a,b) => a.date.localeCompare(b.date) || (a.no ?? 99) - (b.no ?? 99));
}

async function loadSem(){
  try {
    const rows = await fetchAll(() => db.from("lessons").select("*").eq("class_id", A.class_id).eq("subject_id", A.subject_id)
      .eq("teacher_id", ME.id).gte("lesson_date", sem.start).lte("lesson_date", sem.end).order("id"));
    grades = {}; att = {};
    const un = await db.from("grade_unlocks").select("*").eq("teacher_id", ME.id).eq("class_id", A.class_id).eq("subject_id", A.subject_id);
    UNL = (un.data || []).filter(u => u.group_id == null || u.group_id === A.group_id);
    if (rows.length){
      const ids = rows.map(l => l.id);
      const [g, t] = await Promise.all([fetchAll(() => db.from("grades").select("lesson_id, student_id, value").in("lesson_id", ids).order("id")),
                                        fetchAll(() => db.from("attendance").select("lesson_id, student_id, status").in("lesson_id", ids).order("id"))]);
      g.forEach(r => (grades[r.lesson_id] ??= {})[r.student_id] = r.value);
      t.forEach(r => (att[r.lesson_id] ??= {})[r.student_id] = r.status);
    }
    UNREAD = await Chat.unread();
    cols = buildCols(rows); render(); deepLink();
  } catch (e) { fail(e); }
}

// цвет колонки по типу урока (обычный «Урок» остаётся белым); сами цвета заданы в teacher.css (.lt1…lt7)
const LT = {"Первичное оценивание":"lt1", "Суммативное оценивание":"lt2", "Формативное оценивание":"lt3", "Практическая работа":"lt4", "Лабораторная работа":"lt5", "Теза":"lt6", "Отработка":"lt7"};
const ltc = c => LT[c.lesson?.lesson_type] ? " " + LT[c.lesson.lesson_type] : "";

function render(){
  const j = view === "journal";
  document.getElementById("exportBtn").hidden = !j;
  document.getElementById("pick").hidden = !j || ASSIGN.length < 2;
  document.getElementById("title").textContent = j ? "Журнал: " + A.classes.name + " · " + A.subjects.name + (A.class_groups ? " · " + A.class_groups.name + " группа" : "") : "Моё расписание";
  document.getElementById("bar").replaceChildren(...(j ? [h("div", {class:"bar"},
    SEMESTERS.map(x => h("button", {class:"btn" + (x === sem ? "" : " ghost"), type:"button", "aria-pressed":x === sem, onclick:() => { sem = x; Route.q({sem:x.n, lesson:null}); loadSem(); }}, x.label)),
    Years.select(h),
    h("span", {class:"muted"}, (Years.archive ? "Архив: " : "") + fmtFull(sem.start) + " — " + fmtFull(sem.end)),
    Years.archive ? "" : h("button", {class:"btn ghost", type:"button", onclick:signAll}, "Подписать всё до сегодня"))] : []));
  // сохраняем прокрутку таблицы и страницы, чтобы после оценки журнал не «прыгал» в начало
  const oldTw = document.querySelector("#grid .tw"), keep = oldTw && j ? {x:oldTw.scrollLeft, y:oldTw.scrollTop} : null, px = scrollX, py = scrollY;
  document.getElementById("grid").replaceChildren(j ? journal() : weekly());
  const newTw = document.querySelector("#grid .tw");
  if (keep && newTw){ newTw.scrollLeft = keep.x; newTw.scrollTop = keep.y; scrollTo(px, py); }
}

function journal(){
  if (!students.length) return h("p", {class:"note"}, A.group_id ? "В группе «" + A.class_groups.name + "» пока нет учеников. Администрация распределяет учеников по группам." : "В классе " + A.classes.name + " пока нет учеников.");
  if (!cols.length) return h("div", {}, h("p", {class:"note", style:"margin-bottom:12px"}, "В этом семестре по расписанию нет уроков по этому предмету. Расписание составляет администрация (директор или завуч). Колонки появятся здесь сами."),
    h("div", {class:"tw"}, h("table", {}, h("tbody", {}, students.map(s => h("tr", {}, h("td", {}, s.name)))))));
  const avg = s => { const v = cols.map(c => grades[lid(c)]?.[s.id]).filter(Boolean); return v.length ? (v.reduce((a,b) => a + b, 0) / v.length).toLocaleString(I18n.locale, {maximumFractionDigits:1}) : ""; };
  const groups = []; cols.forEach(c => { const m = c.date.slice(0, 7), cl = isClosed(c.date), last = groups[groups.length - 1]; if (last && last.m === m){ last.n++; last.cl = last.cl && cl; } else groups.push({m, n:1, cl}); });
  const head0 = h("tr", {class:"mrow"}, h("th", {}, ""), groups.map(g => h("th", {colspan:g.n, class:g.cl ? "cl" : "", style:"text-align:center", title:g.cl ? "Месяц закрыт" : ""}, MONTHS[+g.m.slice(5) - 1] + " " + g.m.slice(0, 4))), h("th", {class:"avg"}, ""));
  const head = h("tr", {class:"drow"}, h("th", {}, "Ученик"),
    cols.map(c => h("th", {class:(isClosed(c.date) ? "cl" : "") + ltc(c), title:(c.lesson?.lesson_type && c.lesson.lesson_type !== "Урок" ? c.lesson.lesson_type + ". " : "") + (isClosed(c.date) ? "Колонка закрыта: оценки изменить нельзя" : "")}, h("button", {class:"hd", type:"button", title:(c.lesson?.topic || "Тема не указана") + " — перейти к уроку", onclick:() => openLesson(c)},
      h("small", {}, wd(c.date)), fmt(c.date), c.no ? h("small", {}, I18n.t("{n} ур.", {n:c.no})) : "",
        c.sub ? h("small", {class:"op", title:"Замена: вы ведёте этот урок вместо " + (c.sub.orig?.full_name || "другого учителя")}, "замена") : "",
        isPast(c.date) && !isClosed(c.date) ? h("small", {class:"op", title:"Колонка открыта директором до " + fmtFull(unlockFor(c.date).open_until)}, I18n.t("до {d}", {d:fmt(unlockFor(c.date).open_until)})) : ""),
    )),
    h("th", {class:"avg"}, "Средняя за семестр"));
  const rows = students.map(s => h("tr", {}, h("td", {}, s.name),
    cols.map(c => { const v = grades[lid(c)]?.[s.id], st = att[lid(c)]?.[s.id], txt = v ? String(v) : (MARK[st] || "");
      return h("td", {class:(isClosed(c.date) ? "cl" : "") + ltc(c)}, h("button", {type:"button", class:"cell" + (v ? (v <= 4 ? " low" : v >= 9 ? " hi" : v >= 7 ? " good" : " mid") : "") + (!v && txt ? " mk" : "") + (c.lesson && UNREAD.get(lid(c) + "|" + s.id) ? " unread" : ""),
        "aria-label":s.name + ", " + fmt(c.date) + ": " + (txt || I18n.t("пусто")) + (c.lesson && UNREAD.get(lid(c) + "|" + s.id) ? I18n.t(", есть новое сообщение") : ""), "data-k":c.lesson ? lid(c) + "|" + s.id : null, onclick:() => openCell(s, c)}, txt)); }),
    h("td", {class:"avg"}, avg(s))));
  const outs = SUBOUT.filter(x => x.assignment_id === A.id && x.lesson_date >= sem.start && x.lesson_date <= sem.end);
  const banner = outs.length ? h("p", {class:"note", style:"margin-bottom:12px"}, "Вас заменяют: " + outs.map(x => fmt(x.lesson_date) + ", " + x.lesson_no + " ур. — " + (x.subst?.full_name || "—")).join("; ") + ". Эти уроки в вашем журнале не отображаются.") : "";
  // подпись колонки: нижняя строка таблицы, ✓ — подписано (ученики видят оценки), ✕ — не подписано
  const foot = h("tr", {class:"sigrow"}, h("td", {title:"Подпись колонки: ✓ ученики и родители видят оценки, ✕ скрыты"}, "Подпись"),
    cols.map(c => { const on = !!c.lesson?.signed_at, tip = on ? "Колонка подписана: ученики видят оценки. Нажмите, чтобы снять подпись" : "Колонка не подписана: ученики и родители не видят оценки. Нажмите, чтобы подписать";
      return h("td", {class:(isClosed(c.date) ? "cl" : "") + ltc(c)}, h("button", {class:"sig" + (on ? " on" : ""), type:"button", title:tip, "aria-label":fmt(c.date) + ": " + tip, onclick:() => toggleSign(c)}, on ? "✓" : "✕")); }),
    h("td", {class:"avg"}, ""));
  return h("div", {}, banner, h("div", {class:"tw"}, h("table", {}, h("thead", {}, head0, head), h("tbody", {}, rows), h("tfoot", {}, foot))));
}

function subPanel(){
  const t = today(), up = [...SUBIN.filter(x => x.lesson_date >= t).map(x => ({x, mine:true})), ...SUBOUT.filter(x => x.lesson_date >= t).map(x => ({x, mine:false}))]
    .sort((a, b) => a.x.lesson_date.localeCompare(b.x.lesson_date) || a.x.lesson_no - b.x.lesson_no).slice(0, 30);
  if (!up.length) return "";
  return h("div", {class:"panel", style:"display:block;margin-bottom:14px"}, h("h3", {}, "Замены"),
    up.map(({x, mine}) => h("p", {style:"margin:4px 0"}, fmt(x.lesson_date) + " (" + wd(x.lesson_date) + "), " + x.lesson_no + " ур. · " + x.classes.name + " · " + x.subjects.name + (x.class_groups ? " (" + x.class_groups.name + ")" : "") + " — ",
      mine ? h("b", {}, "вы заменяете " + (x.orig?.full_name || "—")) : h("b", {}, "вас заменяет " + (x.subst?.full_name || "—")), x.note ? " · " + x.note : "")));
}
// «Моё расписание»: неделя за неделей, с заменами, разовыми уроками и каникулами
const isoD = d => d.toLocaleDateString("sv");
const shift = (d, n) => { const x = new Date(d + "T00:00"); x.setDate(x.getDate() + n); return isoD(x); };
const mondayNow = () => { const x = new Date(); x.setDate(x.getDate() - ((x.getDay() || 7) - 1)); return isoD(x); };
let tWeek = mondayNow();

function weekly(){
  if (!SLOTS.length && !SUBIN.length && !SUBOUT.length && !ONE.length) return h("p", {class:"note"}, "Ваше расписание пока не составлено. Его создаёт администрация (директор или завуч).");
  const all6 = [0, 1, 2, 3, 4, 5].map(k => shift(tWeek, k)), extra = [...SUBIN, ...ONE].filter(x => x.lesson_date >= all6[0] && x.lesson_date <= all6[5]);
  const sat = SLOTS.some(s => s.weekday === 6) || extra.some(x => new Date(x.lesson_date + "T00:00").getDay() === 6);
  const days = sat ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5], dates = days.map(d => all6[d - 1]);
  const maxNo = Math.max(8, ...SLOTS.map(s => s.lesson_no), ...extra.map(x => x.lesson_no));
  const off = k => { const b = BREAKS.find(x => dates[k] >= x.start_date && dates[k] <= x.end_date); return b ? (b.note || "нерабочий день") : null; };
  const tile = (subj, cls, grp, room, badges) => ({key:subj, title:subj + (grp ? " (" + grp + ")" : ""), sub:"Класс " + cls, room, badges});
  const bar = h("div", {class:"bar"},
    h("button", {class:"btn ghost", type:"button", "aria-label":"Предыдущая неделя", onclick:() => { tWeek = shift(tWeek, -7); render(); }}, "←"),
    h("span", {class:"muted"}, fmt(dates[0]) + " — " + fmt(dates[dates.length - 1]) + "." + dates[0].slice(0, 4)),
    h("button", {class:"btn ghost", type:"button", "aria-label":"Следующая неделя", onclick:() => { tWeek = shift(tWeek, 7); render(); }}, "→"),
    h("button", {class:"btn ghost", type:"button", onclick:() => { tWeek = mondayNow(); render(); }}, "Сегодня"));
  return h("div", {}, subPanel(), bar, Timetable.week({days, maxNo, dates, dayName:d => DAYS_FULL[d], off,
    cell:(d, n, k) => { const date = dates[k], out = [];
      SLOTS.filter(s => s.weekday === d && s.lesson_no === n).forEach(s => { const a = ASSIGN.find(x => x.id === s.assignment_id); if (!a) return;
        const so = SUBOUT.find(x => x.assignment_id === s.assignment_id && x.lesson_date === date && x.lesson_no === n);
        out.push(tile(a.subjects.name, a.classes.name, a.class_groups?.name, s.room, so ? ["вас заменяет " + (so.subst?.full_name || "—")] : [])); });
      SUBIN.filter(x => x.lesson_date === date && x.lesson_no === n).forEach(x => out.push(tile(x.subjects.name, x.classes.name, x.class_groups?.name, x.room, ["вы заменяете " + (x.orig?.full_name || "—")])));
      ONE.filter(x => x.lesson_date === date && x.lesson_no === n).forEach(x => { const a = ASSIGN.find(y => y.id === x.assignment_id); if (a) out.push(tile(a.subjects.name, a.classes.name, a.class_groups?.name, x.room, [])); });
      return out; }}));
}

// урок создаётся в базе при первом обращении (оценка, тема, файлы)
async function ensure(c){
  if (c.lesson) return c.lesson;
  const key = {class_id:A.class_id, subject_id:A.subject_id, teacher_id:ME.id, lesson_date:c.date, lesson_no:c.no};
  let r = await db.from("lessons").insert({...key, group_id:A.group_id ?? null, topic:"", homework:""}).select().single();
  if (r.error && r.error.code === "23505") r = await db.from("lessons").select("*").match(key).single();
  if (r.error) throw r.error;
  return c.lesson = r.data;
}

async function toggleSign(c){
  try {
    const l = await ensure(c), val = l.signed_at ? null : new Date().toISOString();
    const r = await db.from("lessons").update({signed_at:val}).eq("id", l.id); if (r.error) throw r.error;
    l.signed_at = val; render();
    say(val ? "Колонка подписана: ученики и родители видят оценки" : "Подпись снята: оценки скрыты от учеников и родителей");
  } catch (e) { fail(e); }
}
async function signAll(){
  const t = today(), todo = cols.filter(c => c.date <= t && !c.lesson?.signed_at);
  if (!todo.length) return say("Все колонки до сегодняшнего дня уже подписаны");
  if (!confirm(I18n.t("Подписать колонок: {n}? Ученики и родители увидят оценки в них.", {n:todo.length}))) return;
  const now = new Date().toISOString(), have = todo.filter(c => c.lesson).map(c => c.lesson.id), missing = todo.filter(c => !c.lesson);
  try {
    if (have.length){ const r = await db.from("lessons").update({signed_at:now}).in("id", have); if (r.error) throw r.error; }
    if (missing.length){ const r = await db.from("lessons").upsert(missing.map(c => ({class_id:A.class_id, subject_id:A.subject_id, teacher_id:ME.id, lesson_date:c.date, lesson_no:c.no,
      group_id:A.group_id ?? null, topic:"", homework:"", signed_at:now})), {onConflict:"class_id,subject_id,teacher_id,lesson_date,lesson_no"}); if (r.error) throw r.error; }
    say("Подписано колонок: " + todo.length); loadSem();
  } catch (e) { fail(e); }
}

function show(...nodes){ dlg.replaceChildren(...nodes); if (!dlg.open) dlg.showModal(); }
const closeBtn = () => h("button", {class:"btn ghost", type:"button", onclick:() => dlg.close()}, "Закрыть");

function openCell(s, c){
  let g = grades[lid(c)]?.[s.id] ?? null, st = att[lid(c)]?.[s.id] ?? "present";
  const closed = isClosed(c.date), gb = [], ab = [];
  const paint = () => { gb.forEach(([v,b]) => b.setAttribute("aria-pressed", String(v === g))); ab.forEach(([k,b]) => b.setAttribute("aria-pressed", String(k === st))); };
  for (let i = 1; i <= 10; i++) gb.push([i, h("button", {type:"button", class:"opt", disabled:closed, onclick:() => { g = i; paint(); }}, String(i))]);
  gb.push([null, h("button", {type:"button", class:"opt", disabled:closed, onclick:() => { g = null; paint(); }}, "Без оценки")]);
  Object.entries(ATT).forEach(([k,t]) => ab.push([k, h("button", {type:"button", class:"opt", onclick:() => { st = k; paint(); }}, t)]));
  paint();
  const save = h("button", {class:"btn", type:"button"}, "Сохранить");
  save.onclick = async () => {
    save.disabled = true;
    try {
      const l = await ensure(c);
      if (closed){}   // оценки закрытого месяца не трогаем, посещаемость сохраняется
      else if (g){ const r = await db.from("grades").upsert({lesson_id:l.id, student_id:s.id, value:g}, {onConflict:"lesson_id,student_id"}); if (r.error) throw r.error; }
      else { const r = await db.from("grades").delete().eq("lesson_id", l.id).eq("student_id", s.id); if (r.error) throw r.error; }
      const r2 = await db.from("attendance").upsert({lesson_id:l.id, student_id:s.id, status:st}, {onConflict:"lesson_id,student_id"}); if (r2.error) throw r2.error;
      if (!closed){ (grades[l.id] ??= {})[s.id] = g; if (!g) delete grades[l.id][s.id]; }
      (att[l.id] ??= {})[s.id] = st;
      render(); dlg.close(); say("Сохранено");
    } catch (e) { fail(e); save.disabled = false; }
  };
  const chatBox = h("div", {class:"chat-wrap"}), key = () => c.lesson ? c.lesson.id + "|" + s.id : "";
  const openChat = async () => {
    try {
      const l = await ensure(c);
      chatBox.replaceChildren(Chat.mount({lessonId:l.id, studentId:s.id, meId:ME.id, onError:fail, alive:() => dlg.open && chatBox.isConnected,
        hint:"Один общий чат по этому уроку: его видят вы, " + s.name + " и родители ученика. Для каждого урока чат отдельный.",
        onRead:() => { const k = l.id + "|" + s.id; if (UNREAD.delete(k)) document.querySelectorAll('.cell[data-k="' + k + '"]').forEach(b => b.classList.remove("unread")); }}));
    } catch (e) { fail(e); }
  };
  if (c.lesson) openChat(); else chatBox.append(h("button", {class:"btn ghost", type:"button", onclick:openChat}, "Начать чат по этому уроку"));
  show(h("h2", {}, s.name), h("p", {class:"sub"}, wd(c.date) + ", " + fmt(c.date) + (c.no ? " · " + I18n.t("{n} урок", {n:c.no}) : "") + (c.lesson?.topic ? " · " + c.lesson.topic : "")),
    c.lesson?.signed_at ? "" : h("p", {class:"sub", style:"color:var(--pen)"}, "Колонка не подписана: ученики и родители пока не видят оценки."),
    h("h3", {}, "Оценка"), closed ? h("p", {class:"sub", style:"color:var(--pen)"}, "Месяц закрыт: оценки за него изменить нельзя. Посещаемость можно менять. Чтобы исправить оценку, попросите директора открыть колонку.")
      : isPast(c.date) ? h("p", {class:"sub", style:"color:var(--ok)"}, "Колонка открыта директором до " + fmtFull(unlockFor(c.date).open_until) + ": оценки можно менять.") : "",
    h("div", {class:"grid10"}, gb.map(x => x[1])),
    h("h3", {}, "Посещаемость"), h("div", {class:"seg"}, ab.map(x => x[1])),
    h("h3", {}, "Чат с учеником и родителями"), chatBox,
    h("div", {class:"acts"}, save, h("button", {class:"btn ghost", type:"button", onclick:() => openLesson(c)}, "Перейти к уроку →"), closeBtn()));
}

let deepDone = false;   // ссылка на урок: /teacher/?a=..&sem=..&lesson=2026-09-03_2
function deepLink(){
  if (deepDone) return; deepDone = true;
  const q = Route.param("lesson"); if (!q || view !== "journal") return;
  const c = cols.find(x => x.date + "_" + (x.no ?? 0) === q); if (c) openLesson(c);
}
async function openLesson(c){
  Route.q({lesson: c.date + "_" + (c.no ?? 0)});
  let l; try { l = await ensure(c); } catch (e) { return fail(e); }
  const LESSON_TYPES = ["Урок","Первичное оценивание","Суммативное оценивание","Формативное оценивание","Практическая работа","Лабораторная работа","Теза","Отработка"];
  const ty = h("select", {}, LESSON_TYPES.map(x => h("option", {value:x, selected:x === (l.lesson_type || "Урок")}, x)));
  const t = h("input", {value:l.topic || "", placeholder:"Тема урока"}),
        hw = h("textarea", {placeholder:"Домашнее задание"}, l.homework || ""), list = h("ul", {class:"files"}),
        up = h("input", {type:"file", multiple:true}), upMsg = h("small", {});
  const loadFiles = async () => {
    const { data, error } = await db.from("lesson_files").select("*").eq("lesson_id", l.id).order("created_at");
    if (error) return list.replaceChildren(h("li", {}, "Не удалось загрузить файлы"));
    list.replaceChildren(...(data.length ? data.map(f => h("li", {}, h("span", {class:"n"}, f.name + " ", h("small", {}, size(f.size))),
      h("button", {class:"mini", type:"button", onclick:async () => { const r = await db.storage.from("lesson-materials").createSignedUrl(f.path, 60, {download:f.name});
        if (r.error) return fail(r.error); const a = document.createElement("a"); a.href = r.data.signedUrl; a.click(); }}, "Скачать"),
      h("button", {class:"mini del", type:"button", onclick:async () => { if (!confirm(I18n.t("Удалить файл «{f}»?", {f:f.name}))) return;
        await db.storage.from("lesson-materials").remove([f.path]); const r = await db.from("lesson_files").delete().eq("id", f.id); if (r.error) return fail(r.error); loadFiles(); }}, "Удалить")))
      : [h("li", {}, h("small", {}, "Файлов пока нет."))]));
  };
  up.onchange = async () => {
    for (const [i, f] of [...up.files].entries()){
      if (f.size > 10485760){ say("«" + f.name + "» больше 10 МБ", false); continue; }
      upMsg.textContent = "Загрузка: " + f.name + "…";
      const ext = (f.name.match(/\.([A-Za-z0-9]{1,8})$/) || [,"bin"])[1].toLowerCase(), path = l.id + "/" + Date.now() + "-" + i + "." + ext;
      const u = await db.storage.from("lesson-materials").upload(path, f, {contentType:f.type || "application/octet-stream"});
      if (u.error){ fail(u.error); continue; }
      const r = await db.from("lesson_files").insert({lesson_id:l.id, name:f.name, path, size:f.size});
      if (r.error){ await db.storage.from("lesson-materials").remove([path]); fail(r.error); }
    }
    upMsg.textContent = ""; up.value = ""; loadFiles();
  };
  const sigBtn = h("button", {class:"btn ghost", type:"button"}, l.signed_at ? "Снять подпись колонки" : "Подписать колонку");
  sigBtn.onclick = async () => { await toggleSign(c); sigBtn.textContent = l.signed_at ? "Снять подпись колонки" : "Подписать колонку"; };
  const save = h("button", {class:"btn", type:"button"}, "Сохранить урок");
  save.onclick = async () => {
    save.disabled = true;
    const r = await db.from("lessons").update({lesson_type:ty.value, topic:t.value.trim(), homework:hw.value.trim()}).eq("id", l.id);
    if (r.error){ save.disabled = false; return fail(r.error); }
    l.lesson_type = ty.value; l.topic = t.value.trim(); l.homework = hw.value.trim(); render(); dlg.close(); say("Урок сохранён");
  };
  show(h("h2", {}, "Урок"), h("p", {class:"sub"}, A.classes.name + " · " + A.subjects.name + (A.class_groups ? " · " + A.class_groups.name : "") + " · " + wd(c.date) + ", " + fmt(c.date) + (c.no ? ", " + I18n.t("{n} урок", {n:c.no}) : "")),
    label("Тип урока", ty), label("Тема урока", t), label("Домашнее задание", hw),
    h("h3", {}, "Материалы (до 10 МБ каждый)"), list, label("Прикрепить файлы", up), upMsg,
    h("div", {class:"acts"}, save, sigBtn, closeBtn()));
  loadFiles();
}

document.getElementById("out").addEventListener("click", async () => { await signOutAll(db); location.replace("/login/"); });
init();

addEventListener("popstate", () => { const v = location.pathname.startsWith("/teacher/schedule") ? "schedule" : "journal"; if (v !== view && ME && ASSIGN.length){ view = v; init2(); } });
