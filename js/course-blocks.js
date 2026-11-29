// 課程內頁的自訂元件：標題 / 內文 / 列表（每列可附按鈕）/ 獨立按鈕。
// 按鈕有兩種動作：link（開新分頁）、booking（跳出預約視窗，欄位由後台自訂，送出後寫入 submissions）。
// 資料存在 course_cards 文件的 blocks 陣列。後台編輯器 (admin/components/CourseBlocksEditor.js) 與前台 (course-detail.html) 共用這份格式。
import { collection, addDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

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
  const fields = (button.fields || []).filter((f) => (f.label || "").trim());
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

  const form = document.createElement("form");
  form.noValidate = true;
  const inputs = [];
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
    inputs.push({ f, input });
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
    for (const { input } of inputs) {
      if (!input.checkValidity()) { input.reportValidity(); return; }
    }
    // 以欄位名稱當 key；名稱重複時補上 (2)(3)，避免後面的蓋掉前面的
    const data = {};
    for (const { f, input } of inputs) {
      let k = f.label.trim();
      for (let n = 2; k in data; n++) k = f.label.trim() + "(" + n + ")";
      data[k] = input.value.trim();
    }
    submit.disabled = true;
    try {
      await addDoc(collection(ctx.db, "submissions"), {
        pageSlug: "course:" + ctx.cardId,
        formId: ctx.courseLabel + (button.label ? "｜" + button.label : "") + (ctx.itemText ? "｜" + ctx.itemText : ""),
        data,
        submittedAt: serverTimestamp(),
        status: "new",
        userAgent: navigator.userAgent,
      });
      form.remove();
      const ok = el("div", "booking-success");
      ok.appendChild(el("div", "check", "✓"));
      ok.appendChild(el("p", null, button.successMessage || "預約已送出，我們會盡快與你聯絡！"));
      const done = el("button", "btn btn-outline event-cta", "關閉");
      done.type = "button";
      done.addEventListener("click", close);
      ok.appendChild(done);
      dlg.appendChild(ok);
    } catch (_) {
      err.textContent = "送出失敗，請確認網路連線後再試一次；若持續發生，請直接透過 LINE 聯絡我們。";
      err.hidden = false;
      submit.disabled = false;
    }
  });

  document.body.appendChild(overlay);
  const first = form.querySelector("input,select,textarea");
  if (first) first.focus();
}

function renderButton(button, ctx, extraClass) {
  if (!button || !(button.label || "").trim()) return null;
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
export function renderCourseBlocks(box, blocks, { db, cardId, courseLabel }) {
  (blocks || []).forEach((b) => {
    const ctx = { db, cardId, courseLabel: courseLabel || "" };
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
