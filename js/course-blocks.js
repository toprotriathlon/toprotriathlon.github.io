// 課程內頁的自訂元件：標題 / 內文 / 列表（每列可附按鈕）/ 獨立按鈕。
// 按鈕有三種動作：
//   booking  跳出視窗（說明文字；collect 開啟時附報名表單，送出後寫入 submissions）
//   calendar 在按鈕下方展開場次清單 sessions，每一堂各自預約
//   link     開新分頁
// 資料存在 course_cards 文件的 blocks 陣列。後台編輯器 (admin/components/CourseBlocksEditor.js) 與前台 (course-detail.html) 共用這份格式。
import { collection, doc, addDoc, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// 有人數上限的場次，另外在 session_seats 記「已報名幾人」（公開可讀，不含個資）
export function seatId(cardId, sessionId) {
  return cardId + "_" + sessionId;
}

// 佔一個名額並寫入報名紀錄，兩件事一起成功或一起失敗；滿了丟 SESSION_FULL
// 幾個人同時送出時，晚到的那筆會被規則以 permission-denied 擋下（SDK 不會自己重試），重讀人數再試
async function bookSeat(db, id, record) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await takeSeat(db, id, record);
    } catch (e) {
      if (attempt >= 8 || !e || e.code !== "permission-denied") throw e;
      await new Promise((r) => setTimeout(r, Math.random() * 150 * attempt));
    }
  }
}

async function takeSeat(db, id, record) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "session_seats", id);
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("NO_SEAT_DOC");
    const { count = 0, capacity } = snap.data();
    if (count >= capacity) throw new Error("SESSION_FULL");
    // 人數與報名紀錄互相指向對方，Firestore 規則會拒絕只寫其中一邊
    const submission = doc(collection(db, "submissions"));
    tx.update(ref, { count: count + 1, lastBooking: submission.id });
    tx.set(submission, { ...record, seatId: id });
  });
}

export const FIELD_TYPES = [
  { id: "text", label: "單行文字" },
  { id: "tel", label: "電話" },
  { id: "email", label: "Email" },
  { id: "textarea", label: "多行文字" },
  { id: "dropdown", label: "下拉選單" },
  { id: "date", label: "日期" },
];

// 只接受 http(s) 網址或網站內的相對路徑，擋掉 javascript: 之類的
export function safeUrl(u) {
  u = String(u || "").trim();
  if (!u) return false;
  if (/^https?:\/\/\S+$/i.test(u)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(u) && !/\s/.test(u);
}

// 還沒有 blocks 的舊卡片：用舊欄位（內頁標題／文字／報名連結）組出等效的元件，舊資料不用搬
export function legacyBlocks(c) {
  const out = [];
  if (c.pageText) out.push({ id: "legacy-t", type: "text", text: c.pageText });
  if (safeUrl(c.url)) out.push({ id: "legacy-b", type: "button", button: { label: c.ctaLabel || "我要報名", action: "link", url: c.url.trim(), fields: [] } });
  return out;
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function optionList(f) {
  return String(f.options || "").split("\n").map((s) => s.trim()).filter(Boolean);
}

// ---- 預約視窗 ----
function openBooking(button, ctx) {
  const collect = button.collect !== false;
  const fields = collect ? (button.fields || []).filter((f) => (f.label || "").trim()) : [];
  const overlay = el("div", "booking-overlay");
  const dlg = el("div", "booking-dialog");
  dlg.setAttribute("role", "dialog");
  dlg.setAttribute("aria-modal", "true");
  overlay.appendChild(dlg);

  const close = () => { overlay.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });

  const x = el("button", "booking-close", "×");
  x.type = "button";
  x.setAttribute("aria-label", "關閉");
  x.addEventListener("click", close);
  dlg.appendChild(x);
  dlg.appendChild(el("h2", "booking-title", button.title || button.label || "預約"));
  // 後台填的說明（小字）：換行會照樣顯示
  if ((button.note || "").trim()) dlg.appendChild(el("p", "booking-note", button.note.trim()));

  // 行事曆的某一堂：在視窗裡顯示選到的是哪一堂
  if (button.action === "calendar" && ctx.itemText) dlg.appendChild(el("p", "booking-session", [ctx.itemText, ctx.itemTag].filter(Boolean).join("｜")));

  // 只顯示訊息、不收資料
  if (!collect) {
    const actions = el("div", "booking-actions");
    if ((button.linkLabel || "").trim() && safeUrl(button.url)) {
      const a = el("a", "btn btn-primary event-cta", button.linkLabel.trim());
      a.href = button.url.trim();
      a.target = "_blank";
      a.rel = "noopener";
      actions.appendChild(a);
    }
    const done = el("button", "btn btn-outline event-cta", "關閉");
    done.type = "button";
    done.addEventListener("click", close);
    actions.appendChild(done);
    dlg.appendChild(actions);
    document.body.appendChild(overlay);
    return;
  }

  const form = document.createElement("form");
  form.noValidate = true;
  const inputs = [];
  // 後台填了勾選框文字才出現：勾起來只留下標了 onToggle 的欄位
  const toggleLabel = collect ? (button.toggleLabel || "").trim() : "";
  let toggle = null;
  if (toggleLabel) {
    const wrap = el("label", "booking-toggle");
    toggle = document.createElement("input");
    toggle.type = "checkbox";
    wrap.appendChild(toggle);
    wrap.appendChild(el("span", null, toggleLabel));
    form.appendChild(wrap);
    toggle.addEventListener("change", () => inputs.forEach(({ f, row }) => { row.hidden = toggle.checked && !f.onToggle; }));
  }
  fields.forEach((f, i) => {
    const row = el("div", "form-row");
    const lab = el("label", null, f.label.trim());
    if (f.required) lab.appendChild(Object.assign(el("span", "req-mark", " *")));
    row.appendChild(lab);
    let input;
    if (f.type === "textarea") input = document.createElement("textarea");
    else if (f.type === "dropdown") {
      input = document.createElement("select");
      const ph = el("option", null, "請選擇");
      ph.value = "";
      input.appendChild(ph);
      optionList(f).forEach((o) => { const op = el("option", null, o); op.value = o; input.appendChild(op); });
    } else { input = document.createElement("input"); input.type = ["tel", "email", "date"].includes(f.type) ? f.type : "text"; }
    input.name = "f" + i;
    if (f.required) input.required = true;
    row.appendChild(input);
    form.appendChild(row);
    inputs.push({ f, input, row });
  });
  if (!fields.length) form.appendChild(el("p", "sched-empty", "尚未設定預約欄位。"));

  const err = el("p", "booking-error");
  err.hidden = true;
  const submit = el("button", "btn btn-primary event-cta", "送出預約");
  submit.type = "submit";
  form.appendChild(err);
  form.appendChild(submit);
  dlg.appendChild(form);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.hidden = true;
    // 被勾選框收起來的欄位不檢查、也不送出
    const shown = inputs.filter(({ row }) => !row.hidden);
    for (const { input } of shown) {
      if (!input.checkValidity()) { input.reportValidity(); return; }
    }
    // 以欄位名稱當 key；名稱重複時補上 (2)(3)，避免後面的蓋掉前面的
    const data = {};
    if (toggle) data[toggleLabel] = toggle.checked ? "是" : "否";
    for (const { f, input } of shown) {
      let k = f.label.trim();
      for (let n = 2; k in data; n++) k = f.label.trim() + "(" + n + ")";
      data[k] = input.value.trim();
    }
    submit.disabled = true;
    try {
      const record = {
        pageSlug: "course:" + ctx.cardId,
        formId: ctx.courseLabel + (button.label ? "｜" + button.label : "") + (ctx.itemText ? "｜" + ctx.itemText : ""),
        data,
        submittedAt: serverTimestamp(),
        status: "new",
        userAgent: navigator.userAgent,
      };
      if (!ctx.preview) {
        if (ctx.seat) await bookSeat(ctx.db, ctx.seat, record);
        else await addDoc(collection(ctx.db, "submissions"), record);
        if (ctx.seat && ctx.onBooked) ctx.onBooked(ctx.sessionId);
      }
      form.remove();
      const ok = el("div", "booking-success");
      ok.appendChild(el("div", "check", "✓"));
      ok.appendChild(el("p", null, button.successMessage || "預約已送出，我們會盡快與你聯絡！"));
      if (ctx.preview) ok.appendChild(el("p", "booking-note", "（預覽模式，沒有真的送出資料）"));
      const done = el("button", "btn btn-outline event-cta", "關閉");
      done.type = "button";
      done.addEventListener("click", close);
      ok.appendChild(done);
      dlg.appendChild(ok);
    } catch (e) {
      if (e && e.message === "SESSION_FULL") {
        err.textContent = "很抱歉，這一堂剛剛額滿了，請改選其他時段。";
        err.hidden = false;
        if (ctx.onBooked) ctx.onBooked(ctx.sessionId, true);
        return;
      }
      err.textContent = "送出失敗，請確認網路連線後再試一次；若持續發生，請直接透過 LINE 聯絡我們。";
      err.hidden = false;
      submit.disabled = false;
    }
  });

  document.body.appendChild(overlay);
  const first = form.querySelector("input,select,textarea");
  if (first) first.focus();
}

export function todayString() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

// 打開某一堂的預約表單
function bookSession(button, s, ctx) {
  const [, m, d] = s.date.split("-");
  const itemText = [Number(m) + "/" + Number(d), (s.time || "").trim(), (s.desc || "").trim()].filter(Boolean).join(" ");
  const seat = s.capacity > 0 ? seatId(ctx.cardId, s.id) : "";
  openBooking(button, { ...ctx, itemText, itemTag: (s.tag || "").trim(), seat, sessionId: s.id });
}

// 同一天有兩堂以上時的場次清單，每一堂一顆「預約」
function renderDaySessions(button, sessions, ctx) {
  const ul = el("ul", "cd-sched");
  sessions.forEach((s) => {
    const li = renderSchedItem(s, ctx, true);
    const act = el("div", "cd-s-act");
    const b = el("button", "btn btn-primary cd-s-btn", s.full ? "已額滿" : "預約");
    b.type = "button";
    b.disabled = !!s.full;
    b.addEventListener("click", () => bookSession(button, s, ctx));
    act.appendChild(b);
    li.appendChild(act);
    ul.appendChild(li);
  });
  return ul;
}

// 一個月的月曆：有場次的日期可以點，格子裡顯示開始時間
function renderMonth(ym, byDate, onPick) {
  const [y, m] = ym.split("-").map(Number);
  const box = el("div", "cd-month");
  box.appendChild(el("div", "cd-month-title", y + "年" + m + "月"));
  const grid = el("div", "cd-month-grid");
  [...WEEK].forEach((w) => grid.appendChild(el("span", "cd-month-week", w)));
  for (let i = new Date(y, m - 1, 1).getDay(); i > 0; i--) grid.appendChild(el("span"));
  const last = new Date(y, m, 0).getDate();
  for (let d = 1; d <= last; d++) {
    const date = ym + "-" + String(d).padStart(2, "0");
    const list = byDate.get(date);
    const cell = el(list ? "button" : "span", "cd-day");
    cell.appendChild(el("span", "cd-day-num", String(d)));
    if (list) {
      cell.type = "button";
      cell.dataset.date = date;
      const full = list.every((s) => s.full);
      const start = (/\d{1,2}:\d{2}/.exec(list[0].time || "") || [""])[0];
      cell.classList.add("has-session");
      if (start && parseInt(start, 10) < 12) cell.classList.add("is-morning");
      if (full) cell.classList.add("is-full");
      cell.appendChild(el("span", "cd-day-time", full ? "額滿" : list.length > 1 ? list.length + "堂" : start || "可約"));
      cell.disabled = full;
      cell.addEventListener("click", () => onPick(date, box));
    }
    grid.appendChild(cell);
  }
  box.appendChild(grid);
  return box;
}

// 「展開行事曆」按鈕：回傳按鈕＋下方可收合的月曆。過期的場次不顯示，只列出有場次的月份。
function renderCalendar(button, ctx, extraClass) {
  const wrap = el("div", "cd-cal");
  const toggle = el("button", "btn btn-primary cd-cal-toggle " + (extraClass || ""), button.label.trim());
  toggle.type = "button";
  const panel = el("div", "cd-cal-panel");

  const today = todayString();
  const byDate = new Map();
  (button.sessions || [])
    .filter((s) => s.date && s.date >= today)
    .sort((a, b) => (a.date + (a.time || "").padStart(11, "0")).localeCompare(b.date + (b.time || "").padStart(11, "0")))
    // 後台手動勾的「已額滿」，或報名人數到上限
    .map((s) => ({ ...s, full: !!s.full || (s.capacity > 0 && ((ctx.seats && ctx.seats.get(s.id)) || 0) >= s.capacity) }))
    .forEach((s) => byDate.set(s.date, [...(byDate.get(s.date) || []), s]));

  const day = el("div", "cd-day-sessions");
  const selKey = "sel:" + ctx.blockId + ":";
  const pick = (date, month) => {
    // 當天只有一堂：直接跳出表單
    if (byDate.get(date).length === 1) {
      day.remove();
      panel.querySelectorAll(".cd-day.on").forEach((n) => n.classList.remove("on"));
      if (ctx.openCalendars) [...ctx.openCalendars].filter((k) => k.startsWith(selKey)).forEach((k) => ctx.openCalendars.delete(k));
      bookSession(button, byDate.get(date)[0], ctx);
      return;
    }
    panel.querySelectorAll(".cd-day.on").forEach((n) => n.classList.remove("on"));
    month.querySelector('[data-date="' + date + '"]').classList.add("on");
    day.replaceChildren(renderDaySessions(button, byDate.get(date), ctx));
    month.after(day);
    if (ctx.openCalendars) {
      [...ctx.openCalendars].filter((k) => k.startsWith(selKey)).forEach((k) => ctx.openCalendars.delete(k));
      ctx.openCalendars.add(selKey + date);
    }
  };
  if (byDate.size) {
    panel.appendChild(el("p", "cd-cal-hint", "點選日期即可預約"));
    // 一次只顯示兩個月（從最近有場次的月份起算），之後的月份隨時間遞補
    [...new Set([...byDate.keys()].map((d) => d.slice(0, 7)))].slice(0, 2).forEach((ym) => panel.appendChild(renderMonth(ym, byDate, pick)));
    const kept = ctx.openCalendars && [...byDate.keys()].find((d) => ctx.openCalendars.has(selKey + d) && panel.querySelector('[data-date="' + d + '"]'));
    if (kept) pick(kept, panel.querySelector('[data-date="' + kept + '"]').closest(".cd-month"));
  } else panel.appendChild(el("p", "sched-empty", "目前沒有可預約的場次。"));

  // ctx.openCalendars：後台預覽每次打字都會重畫，用它記住哪個行事曆是展開的
  const set = (open) => {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (ctx.openCalendars) ctx.openCalendars[open ? "add" : "delete"](ctx.blockId);
  };
  toggle.addEventListener("click", () => set(panel.hidden));
  set(!!(ctx.openCalendars && ctx.openCalendars.has(ctx.blockId)));
  wrap.appendChild(toggle);
  wrap.appendChild(panel);
  return wrap;
}

function renderButton(button, ctx, extraClass) {
  if (!button || !(button.label || "").trim()) return null;
  // 課程「未開放」或「已額滿」：按鈕照樣顯示，但不能按
  if (ctx.closed) {
    if (button.action === "link" && !safeUrl(button.url)) return null;
    const off = el("button", "btn btn-primary " + (extraClass || ""), button.label.trim());
    off.type = "button";
    off.disabled = true;
    return off;
  }
  if (button.action === "calendar") return renderCalendar(button, ctx, extraClass);
  if (button.action === "booking") {
    const b = el("button", "btn btn-primary " + (extraClass || ""), button.label.trim());
    b.type = "button";
    b.addEventListener("click", () => openBooking(button, ctx));
    return b;
  }
  if (!safeUrl(button.url)) return null;
  const a = el("a", "btn btn-primary " + (extraClass || ""), button.label.trim());
  a.href = button.url.trim();
  a.target = "_blank";
  a.rel = "noopener";
  return a;
}


const WEEK = "日一二三四五六";

// 課表樣式的一列：左邊大日期＋星期，中間時間／說明／標籤／名額進度，右邊按鈕
function renderSchedItem(it, ctx, showDate) {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(it.date || "");
  if (!showDate) m = null;
  const hasAny = m || (it.time || "").trim() || (it.desc || "").trim() || (it.tag || "").trim() || (it.button && it.button.label);
  if (!hasAny) return null;
  const li = el("li", "cd-s-item");

  const main = el("div", "cd-s-main");
  // 第一排橫向：日期 → 星期 → 時間；下面接課程內容敘述、標籤
  const line = el("div", "cd-s-line");
  const meta = line;
  if (m) {
    meta.appendChild(el("span", "cd-s-day", Number(m[2]) + "/" + m[3]));
    meta.appendChild(el("span", "cd-s-week", "週" + WEEK[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()]));
  }
  if ((it.time || "").trim()) meta.appendChild(el("span", "cd-s-timeblk", it.time.trim()));
  if ((it.desc || "").trim()) line.appendChild(el("div", "cd-s-desc", it.desc.trim()));
  if (line.children.length) main.appendChild(line);
  if ((it.tag || "").trim()) main.appendChild(el("div", "cd-s-tag", it.tag.trim()));

  const itemText = [m ? Number(m[2]) + "/" + Number(m[3]) : "", (it.time || "").trim(), (it.desc || "").trim()].filter(Boolean).join(" ");
  li.appendChild(main);

  const btn = renderButton(it.button, { ...ctx, itemText }, "cd-s-btn");
  if (btn) {
    const act = el("div", "cd-s-act");
    act.appendChild(btn);
    li.appendChild(act);
  }
  return li;
}

// 把 blocks 畫進 box（會先清空）。全部用 textContent，後台輸入的文字一律當純文字。
export function renderCourseBlocks(box, blocks, { db, cardId, courseLabel, preview, openCalendars, seats, onBooked, closed }) {
  (blocks || []).forEach((b) => {
    const ctx = { db, cardId, courseLabel: courseLabel || "", preview, openCalendars, seats, onBooked, closed, blockId: b.id };
    if (b.type === "heading" && (b.text || "").trim()) {
      box.appendChild(el("h1", "course-detail-title", b.text.trim()));
    } else if (b.type === "subheading" && (b.text || "").trim()) {
      box.appendChild(el("h2", "course-detail-subtitle", b.text.trim()));
    } else if (b.type === "text" && (b.text || "").trim()) {
      box.appendChild(el("p", "course-detail-text", b.text.trim()));
    } else if (b.type === "list") {
      if (b.variant === "schedule") {
        const ul = el("ul", "cd-sched");
        (b.items || []).forEach((it) => { const li = renderSchedItem(it, ctx, b.showDate !== false); if (li) ul.appendChild(li); });
        if (ul.children.length) box.appendChild(ul);
        return;
      }
      const ul = el("ul", "cd-list");
      (b.items || []).forEach((it) => {
        if (!(it.text || "").trim() && !(it.button && it.button.label)) return;
        const li = el("li", "cd-list-item");
        // 「｜」或換行後面的字當作說明，用較小的灰字顯示在主文字下面
        const parts = (it.text || "").trim().split(/\s*[｜|]\s*|\n+/).filter(Boolean);
        const txt = el("span", "cd-list-text");
        txt.appendChild(el("span", "cd-list-main", parts[0] || ""));
        if (parts.length > 1) txt.appendChild(el("span", "cd-list-sub", parts.slice(1).join("　")));
        li.appendChild(txt);
        const btn = renderButton(it.button, { ...ctx, itemText: (it.text || "").trim() }, "cd-list-btn");
        if (btn) li.appendChild(btn);
        ul.appendChild(li);
      });
      if (ul.children.length) box.appendChild(ul);
    } else if (b.type === "button") {
      const btn = renderButton(b.button, ctx, "event-cta");
      if (btn) box.appendChild(btn);
    }
  });
}

// 整個課程內頁：大標題、封面圖、自訂元件。前台與後台預覽共用。
export function renderCoursePage(box, c, opts) {
  box.innerHTML = "";
  const title = (c.pageTitle || c.label || "").trim();
  if (title) box.appendChild(el("h1", "course-detail-title", title));
  if (safeImage(c.image)) {
    const im = el("img", "course-detail-img");
    im.src = c.image.trim();
    im.alt = c.label || "";
    box.appendChild(im);
  }
  // 還沒用過自訂元件的舊卡片，就用舊欄位組出等效內容
  const blocks = Array.isArray(c.blocks) ? c.blocks : legacyBlocks(c);
  // 跟後台的狀態標籤一致：只有「報名中」可以按（沒設過狀態的後台也顯示為未開放）
  renderCourseBlocks(box, blocks, { ...opts, courseLabel: c.label || "", closed: c.status !== "open" });
}

export function safeImage(src) {
  return !!src && (safeUrl(src) || /^data:image\/(jpeg|png|webp);base64,/i.test(src));
}

// linkinbio 下拉選單裡的卡片長相（後台預覽用，結構要跟 linkinbio.html 一致）
export function renderMenuCard(box, c) {
  box.innerHTML = "";
  const list = el("div", "course-info-cards");
  const a = el("div", "course-info-card");
  if (safeImage(c.image)) {
    a.classList.add("has-cover");
    const wrap = el("span", "course-cover");
    const im = el("img");
    im.src = c.image.trim();
    im.alt = "";
    wrap.appendChild(im);
    const text = { open: "報名中", full: "已額滿", closed: "未開放" }[c.status];
    if (text) wrap.appendChild(el("span", "course-badge course-badge-" + c.status, text));
    a.appendChild(wrap);
  }
  a.appendChild(el("span", "course-title", (c.label || "").trim() || "（尚未填名稱）"));
  list.appendChild(a);
  box.appendChild(list);
}
