// 後台「課程連結」：編輯 linkinbio 頁面「跑步課程」「客製化課程」「游泳課程」兩個下拉選單裡的按鈕。
// 公開內容在 course_cards。「儲存變更」只寫草稿 course_drafts，「發布」才寫進 course_cards，
// 並在 course_history/{版本}/cards 留一份快照供回溯。草稿與歷史只有管理者讀得到。
import { collection, getDocs, doc, writeBatch, serverTimestamp, query, where, orderBy } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { newId } from "../utils.js";
import { cropImage } from "../components/imageCropper.js";
import CourseBlocksEditor from "../components/CourseBlocksEditor.js";
import { legacyBlocks, safeUrl, seatId } from "../../js/course-blocks.js";
import MenuVisibilityToggle, { MENU_DOC } from "../components/MenuVisibilityToggle.js";

// 後台新增的下拉選單清單存在這份文件：{ group: "_menus", list: [{ id, label }] }（前台排在游泳課程之後）
const MENUS_DOC = "_custom_menus";

const GROUPS = [
  { id: "running", label: "專業跑步課程" },
  { id: "custom", label: "客製化課程" },
  { id: "swim", label: "游泳課程" },
];

// 資料庫還是空的時候，後台直接顯示目前網站上的按鈕
const SAMPLES = [
  { group: "running", label: "跑者專項肌力訓練(課程可分開報名)", url: "running-plan.html", image: "assets/courses/run-strength.jpg", status: "open" },
  { group: "running", label: "Vol. 19 一四常訓跑班·臺北", url: "running-plan.html", image: "assets/courses/run-taipei-vol19.jpg", status: "full" },
  { group: "running", label: "Vol. 02 五常訓跑班·板橋", url: "running-plan.html", image: "assets/courses/run-banqiao-vol02.jpg", status: "full" },
  { group: "custom", label: "跑步課程", url: "event-page.html?slug=customize-running-camp" },
  { group: "custom", label: "游泳課程", url: "custom-course.html" },
  { group: "swim", label: "新一期游泳班", url: "event-page.html?slug=swim-camp", image: "assets/courses/swim-camp.jpg", status: "open" },
];

const HISTORY_KEEP = 20;
const OUT_W = 800; // 封面圖固定 16:9 橫式，跟前台顯示的比例一致
const OUT_H = 450;
const MAX_DATA_URL = 300 * 1024; // 每張封面上限，Firestore 單一文件上限是 1MB

const RULES_HINT =
  "沒有權限讀寫資料。請先到 Firebase 主控台更新 Firestore 規則，開放 course_cards、course_drafts、course_history 與 session_seats（作法見 docs/campaign-page-system-spec.md 第 5 節）。";

// 允許 https:// 網址，或網站內的相對路徑（例如 running-plan.html）；擋掉 javascript: 之類的
function validUrl(u) {
  const v = (u || "").trim();
  if (!v) return false;
  if (/^https?:\/\/\S+$/i.test(v)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(v) && !/\s/.test(v);
}

export default {
  components: { MenuVisibilityToggle, CourseBlocksEditor },
  props: { db: { type: Object, required: true }, user: { type: Object, default: null } },
  data() {
    return { items: [], menus: [], names: {}, deleted: [], order: [], hasDraft: false, showHistory: false, history: [], historyLoading: false, loading: true, saving: false, seeded: false, msg: "", err: "", dirty: false, selectedKey: "", settingsFor: "", previewMode: "page", previewOpen: false, seats: {} };
  },
  computed: {
    selected() {
      return this.items.find((x) => x.key === this.selectedKey) || null;
    },
    // 沒開站內介紹頁的卡片，只有「主頁卡片」可以預覽
    previewPayload() {
      const c = this.selected;
      if (!c) return "";
      return JSON.stringify({ type: "course-preview", mode: c.pageOn ? this.previewMode : "card", card: { label: c.label, image: c.image, status: c.status, pageTitle: c.pageTitle, url: c.url, blocks: c.blocks } });
    },
    // 內建的三個 + 後台自己新增的
    allGroups() {
      const base = [...GROUPS.filter((g) => !this.deleted.includes(g.id)).map((g) => ({ ...g, label: (this.names[g.id] || "").trim() || g.label, defaultLabel: g.label, builtin: true })), ...this.menus]; // menus 直接用原物件，名稱欄位才能雙向綁定
      // 依後台排好的順序排列；不在順序清單裡的（例如剛新增的）排在最後，維持原本相對順序
      const idx = (g) => {
        const i = this.order.indexOf(g.id);
        return i < 0 ? this.order.length + base.indexOf(g) : i;
      };
      return base.slice().sort((a, b) => idx(a) - idx(b));
    },
  },
  watch: {
    previewPayload() { this.sendPreview(); },
    selectedKey() { this.loadSeats(); },
  },
  async mounted() {
    this._onMsg = (e) => {
      if (e.origin === location.origin && e.data && e.data.type === "preview-ready") this.sendPreview();
    };
    window.addEventListener("message", this._onMsg);
    await this.load();
  },
  beforeUnmount() { window.removeEventListener("message", this._onMsg); },
  methods: {
    sendPreview() {
      const frame = this.$refs.previewFrame;
      if (frame && frame.contentWindow && this.previewPayload) frame.contentWindow.postMessage(JSON.parse(this.previewPayload), location.origin);
    },
    // 目前這張卡各場次的已報名人數（給場次清單顯示用）
    async loadSeats() {
      this.seats = {};
      const id = this.selected && this.selected.id;
      if (!id) return;
      try {
        const snap = await getDocs(query(collection(this.db, "session_seats"), where("cardId", "==", id)));
        if (!this.selected || this.selected.id !== id) return;
        this.seats = Object.fromEntries(snap.docs.map((d) => [d.data().sessionId, d.data().count || 0]));
      } catch (_) { /* 還沒更新 Firestore 規則就不顯示人數 */ }
    },
    // 有人數上限的場次：同步上限到 session_seats（merge 保留已報名人數）
    async saveSeats(docs) {
      const writes = [];
      for (const d of docs) {
        for (const b of d.data.blocks || []) {
          if (b.type !== "button" || b.button.action !== "calendar") continue;
          for (const x of b.button.sessions) {
            if (x.capacity > 0) writes.push([seatId(d.id, x.id), { cardId: d.id, sessionId: x.id, capacity: x.capacity }]);
          }
        }
      }
      for (let i = 0; i < writes.length; i += 400) {
        const batch = writeBatch(this.db);
        writes.slice(i, i + 400).forEach(([id, data]) => batch.set(doc(this.db, "session_seats", id), data, { merge: true }));
        await batch.commit();
      }
    },
    select(item) {
      this.selectedKey = item.key;
    },
    statusText(item) {
      return { open: "報名中", full: "已額滿" }[item.status] || "未開放";
    },
    // 切到站內介紹頁時，如果還沒有任何內容，把原本的報名連結變成一顆按鈕帶過去
    setPageOn(item, on) {
      item.pageOn = on;
      if (on && !item.blocks.length) item.blocks.push(...legacyBlocks(item));
      this.dirty = true;
    },
    explain(e) {
      return e && e.code === "permission-denied" ? RULES_HINT : "發生錯誤：" + (e && e.message ? e.message : e);
    },
    inGroup(g) {
      return this.items.filter((x) => x.group === g);
    },
    // 把一組文件（course_cards、草稿或歷史版本）放進編輯畫面
    applyDocs(docs) {
      const menuSnap = docs.find((d) => d.id === MENUS_DOC);
      // 內建三個下拉選單改過的名稱：{ running: "...", custom: "...", swim: "..." }；沒改過就用預設
      this.order = menuSnap && Array.isArray(menuSnap.data().order) ? [...menuSnap.data().order] : [];
      this.deleted = menuSnap && Array.isArray(menuSnap.data().deleted) ? [...menuSnap.data().deleted] : [];
      // 先放入預設名稱，輸入框才會直接顯示原有的標題文字，而不是空白
      this.names = { ...Object.fromEntries(GROUPS.map((g) => [g.id, g.label])), ...(menuSnap && menuSnap.data().labels ? menuSnap.data().labels : {}) };
      this.menus = menuSnap ? (menuSnap.data().list || []).filter((m) => m && m.id).map((m) => ({ id: m.id, label: m.label || "", builtin: false })) : [];
      this.items = docs
        .filter((d) => d.id !== MENU_DOC && d.id !== MENUS_DOC)
        .map((d) => {
          const x = d.data();
          return { id: d.id, key: d.id, group: x.group, order: x.order ?? 0, label: x.label || "", url: x.url || "", image: x.image || "", status: x.status || "", pageOn: !!x.pageOn, pageTitle: x.pageTitle || "", blocks: Array.isArray(x.blocks) ? JSON.parse(JSON.stringify(x.blocks)) : (x.pageOn ? legacyBlocks(x) : []) };
        })
        .sort((a, b) => a.order - b.order);
    },
    async load() {
      this.loading = true;
      this.err = "";
      try {
        let docs = [];
        try {
          docs = (await getDocs(collection(this.db, "course_drafts"))).docs;
        } catch (e) {
          this.err = this.explain(e);
        }
        this.hasDraft = docs.some((d) => d.id === MENUS_DOC);
        if (!this.hasDraft) docs = (await getDocs(collection(this.db, "course_cards"))).docs;
        this.applyDocs(docs);
        this.dirty = false;
        this.seeded = false;
        // 資料庫還是空的：直接顯示網站目前的按鈕，不需要再按匯入
        if (!this.items.length && !this.hasDraft) {
          this.items = SAMPLES.map((x) => ({ id: null, key: newId("k"), image: "", status: "", pageOn: false, pageTitle: "", blocks: [], ...x }));
          this.seeded = true;
        }
      } catch (e) {
        this.err = this.explain(e);
      }
      this.loading = false;
    },
    // 只留下跟預設名稱不同、且不是空白的名稱
    cleanNames() {
      const out = {};
      for (const g of GROUPS) {
        const v = (this.names[g.id] || "").trim();
        if (v && v !== g.label) out[g.id] = v;
      }
      return out;
    },
    // 目前畫面上的順序（含已刪除的內建選單，放在最後），存進資料庫給前台用
    currentOrder() {
      return [...this.allGroups.map((g) => g.id), ...this.deleted];
    },
    moveGroup(g, dir) {
      const ids = this.allGroups.map((x) => x.id);
      const i = ids.indexOf(g.id);
      const j = i + dir;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      this.order = [...ids, ...this.deleted];
      this.dirty = true;
    },
    removeBuiltin(g) {
      const n = this.inGroup(g.id).length;
      if (!confirm(`確定要刪除下拉選單「${g.label}」嗎？${n ? `裡面的 ${n} 張卡片也會一起刪除。` : ""}（按「發布」後公開頁面才會移除）`)) return;
      this.items = this.items.filter((x) => x.group !== g.id);
      this.deleted.push(g.id);
      this.dirty = true;
    },
    addMenu() {
      const name = (prompt("新下拉選單的名稱（會顯示在前台按鈕上）") || "").trim();
      if (!name) return;
      this.menus.push({ id: newId("m"), label: name, builtin: false });
      this.dirty = true;
    },
    removeMenu(m) {
      const n = this.inGroup(m.id).length;
      if (!confirm(`確定要刪除下拉選單「${m.label}」嗎？${n ? `裡面的 ${n} 張卡片也會一起刪除。` : ""}（按「發布」後公開頁面才會移除）`)) return;
      this.items = this.items.filter((x) => x.group !== m.id);
      this.menus.splice(this.menus.indexOf(m), 1);
      this.dirty = true;
    },
    add(g) {
      const item = { id: null, key: newId("k"), group: g, label: "", url: "", image: "", status: "closed", pageOn: false, pageTitle: "", blocks: [] };
      this.items.push(item);
      this.selectedKey = item.key;
      this.dirty = true;
    },
    remove(item) {
      if (!confirm("確定要刪除「" + (item.label || "這個按鈕") + "」嗎？（按「發布」後公開頁面才會移除）")) return;
      this.items.splice(this.items.indexOf(item), 1);
      this.selectedKey = "";
      this.dirty = true;
    },
    move(item, dir) {
      const same = this.inGroup(item.group);
      const target = same[same.indexOf(item) + dir];
      if (!target) return;
      const a = this.items.indexOf(item);
      const b = this.items.indexOf(target);
      [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
      this.dirty = true;
    },
    async pickImage(item, e) {
      const file = (e.target.files || [])[0];
      e.target.value = "";
      if (!file) return;
      this.err = "";
      try {
        // 跳出裁切視窗，讓使用者自己決定保留照片的哪一塊；按取消就不更動
        const out = await cropImage(file, { outW: OUT_W, outH: OUT_H, maxBytes: MAX_DATA_URL });
        if (out) {
          item.image = out;
          this.dirty = true;
        }
      } catch (_) {
        this.err = `「${file.name}」無法讀取，請改用 JPG 或 PNG。`;
      }
    },
    setStatus(item, v) {
      item.status = v;
      this.dirty = true;
    },
    // 檢查內頁元件裡的按鈕設定，回傳第一個問題；沒問題回傳空字串
    checkBlocks(it) {
      const buttons = [];
      for (const b of it.blocks || []) {
        if (b.type === "button") buttons.push(b.button);
        if (b.type === "list") (b.items || []).forEach((x) => x.button && buttons.push(x.button));
      }
      for (const btn of buttons) {
        const name = (btn.label || "").trim();
        if (!name) return "有按鈕還沒填文字。";
        const collects = btn.action === "calendar" || (btn.action !== "link" && btn.collect !== false);
        if (collects && btn.toggleOn && !(btn.toggleLabel || "").trim()) return `按鈕「${name}」的勾選框還沒填顯示文字。`;
        if (collects && (btn.toggleLabel || "").trim() && !(btn.fields || []).some((f) => f.onToggle && (f.label || "").trim())) {
          return `按鈕「${name}」有勾選框，請至少勾一個「勾選後仍要填」的欄位。`;
        }
        const hasField = (btn.fields || []).some((f) => (f.label || "").trim());
        const badDropdown = (btn.fields || []).some((f) => f.type === "dropdown" && !String(f.options || "").trim());
        if (btn.action === "link") {
          if (!safeUrl(btn.url)) return `按鈕「${name}」的連結格式不對。`;
        } else if (btn.action === "calendar") {
          const sessions = btn.sessions || [];
          if (!sessions.length) return `行事曆按鈕「${name}」還沒有任何場次，請在固定時段選星期和結束日期。`;
          if (sessions.some((x) => !x.date)) return `行事曆按鈕「${name}」有場次還沒選日期。`;
          if (!hasField) return `行事曆按鈕「${name}」的預約表單至少要有一個欄位。`;
          if (badDropdown) return `按鈕「${name}」有下拉選單欄位還沒填選項。`;
        } else if (btn.collect !== false) {
          if (!hasField) return `按鈕「${name}」的報名表單至少要有一個欄位。`;
          if (badDropdown) return `按鈕「${name}」有下拉選單欄位還沒填選項。`;
        } else {
          if (!(btn.note || "").trim()) return `按鈕「${name}」的視窗還沒填說明文字。`;
          if ((btn.url || "").trim() && !safeUrl(btn.url)) return `按鈕「${name}」視窗裡的連結格式不對。`;
          if ((btn.url || "").trim() && !(btn.linkLabel || "").trim()) return `按鈕「${name}」視窗裡的連結按鈕還沒填文字。`;
        }
      }
      return "";
    },
    // 存進資料庫前清掉空白元件與空白欄位
    cleanBlocks(blocks) {
      const cleanBtn = (b) => b && { label: (b.label || "").trim(), action: ["link", "calendar"].includes(b.action) ? b.action : "booking", collect: b.collect !== false, linkLabel: (b.linkLabel || "").trim(), sessions: b.action === "calendar" ? (b.sessions || []).map((x) => ({ id: x.id, date: x.date || "", time: (x.time || "").trim(), desc: (x.desc || "").trim(), tag: (x.tag || "").trim(), full: !!x.full, capacity: Math.max(0, Math.floor(Number(x.capacity) || 0)), slotId: x.slotId || "", custom: !!x.custom })) : [], slots: b.action === "calendar" ? (b.slots || []).filter((g) => g.days.length).map((g) => ({ id: g.id, days: [...g.days], time: (g.time || "").trim(), capacity: Math.max(0, Math.floor(Number(g.capacity) || 0)), desc: (g.desc || "").trim(), tag: (g.tag || "").trim(), from: g.from || "", to: g.to || "", skip: [...(g.skip || [])] })) : [], url: (b.url || "").trim(), title: (b.title || "").trim(), note: (b.note || "").trim(), successMessage: (b.successMessage || "").trim(), toggleLabel: (b.toggleLabel || "").trim(), fields: (b.fields || []).filter((f) => (f.label || "").trim()).map((f) => ({ id: f.id, label: f.label.trim(), type: f.type || "text", required: !!f.required, onToggle: !!f.onToggle, options: f.type === "dropdown" ? String(f.options || "").trim() : "" })) };
      return (blocks || [])
        .map((b) => {
          if (b.type === "heading" || b.type === "subheading" || b.type === "text") return { id: b.id, type: b.type, text: (b.text || "").trim() };
          if (b.type === "list") {
            const sched = b.variant === "schedule";
            return { id: b.id, type: "list", variant: sched ? "schedule" : "simple", showDate: b.showDate !== false, items: (b.items || []).map((x) => ({ id: x.id, text: sched ? "" : (x.text || "").trim(), date: sched ? (x.date || "") : "", time: sched ? (x.time || "").trim() : "", desc: sched ? (x.desc || "").trim() : "", tag: sched ? (x.tag || "").trim() : "", button: cleanBtn(x.button) || null })).filter((x) => x.text || x.date || x.time || x.desc || x.tag || x.button) };
          }
          return { id: b.id, type: "button", button: cleanBtn(b.button) };
        })
        .filter((b) => (b.type === "list" ? b.items.length : b.type === "button" ? b.button && b.button.label : b.text));
    },
    // 發布前的檢查（存草稿不檢查，做到一半也能存）
    validate() {
      if (this.menus.some((m) => !m.label.trim())) {
        this.err = "每個下拉選單都需要填「名稱」。";
        return false;
      }
      for (const it of this.items) {
        if (!it.label.trim()) {
          this.select(it);
          this.err = "每張卡片都需要填「名稱」。";
          return false;
        }
        if (!it.pageOn && !validUrl(it.url)) {
          this.select(it);
          this.err = `「${it.label}」的連結格式不對。請貼上完整網址，例如 https://forms.gle/xxxx`;
          return false;
        }
        const bad = it.pageOn ? this.checkBlocks(it) : "";
        if (bad) {
          this.select(it);
          this.err = `「${it.label}」的課程內頁：${bad}`;
          return false;
        }
      }
      return true;
    },
    // 目前畫面的內容轉成文件清單。clean 為 true 時清掉空白元件（發布用）
    buildDocs(clean) {
      const out = [];
      for (const g of this.allGroups) {
        this.inGroup(g.id).forEach((it, i) => {
          if (!it.id) it.id = doc(collection(this.db, "course_cards")).id;
          const blocks = clean ? this.cleanBlocks(it.blocks) : JSON.parse(JSON.stringify(it.blocks || []));
          out.push({ id: it.id, data: { group: g.id, order: i, label: it.label.trim(), url: it.url.trim(), image: (it.image || "").trim(), status: it.status || "", pageOn: !!it.pageOn, pageTitle: (it.pageTitle || "").trim(), blocks } });
        });
      }
      out.push({ id: MENUS_DOC, data: { group: "_menus", list: this.menus.map((m) => ({ id: m.id, label: m.label.trim() })), labels: this.cleanNames(), deleted: [...this.deleted], order: this.currentOrder() } });
      return out;
    },
    // 讓某個集合的內容變成 docs（多的刪掉）。顯示／隱藏設定是另外即時生效的，不動它
    async replaceDocs(path, docs) {
      const existing = (await getDocs(collection(this.db, ...path))).docs;
      const keep = new Set(docs.map((d) => d.id));
      const batch = writeBatch(this.db);
      docs.forEach((d) => batch.set(doc(this.db, ...path, d.id), { ...d.data, updatedAt: serverTimestamp() }));
      existing.filter((d) => d.id !== MENU_DOC && !keep.has(d.id)).forEach((d) => batch.delete(doc(this.db, ...path, d.id)));
      await batch.commit();
    },
    async saveDraft() {
      this.msg = "";
      this.err = "";
      this.saving = true;
      try {
        await this.replaceDocs(["course_drafts"], this.buildDocs(false));
        this.hasDraft = true;
        this.dirty = false;
        this.seeded = false;
        this.msg = "草稿已儲存。訪客還看不到，按「發布」才會公開。";
      } catch (e) {
        this.err = this.explain(e);
      }
      this.saving = false;
    },
    async publish() {
      this.msg = "";
      this.err = "";
      if (!this.validate()) return;
      if (!confirm("確定要發布嗎？公開頁面會立刻換成目前畫面上的內容。")) return;
      this.saving = true;
      try {
        const docs = this.buildDocs(true);
        const live = (await getDocs(collection(this.db, "course_cards"))).docs.filter((d) => d.id !== MENU_DOC).map((d) => ({ id: d.id, data: d.data() }));
        await this.saveSeats(docs);
        await this.replaceDocs(["course_cards"], docs);
        let note = "";
        try {
          await this.replaceDocs(["course_drafts"], []);
          await this.addHistory(docs, live);
        } catch (e) {
          note = "但草稿清除或歷史紀錄寫入失敗：" + this.explain(e);
        }
        await this.load();
        this.loadSeats();
        this.msg = "已發布，公開頁面重新整理後就會更新。";
        if (note) this.err = note;
      } catch (e) {
        this.err = this.explain(e);
      }
      this.saving = false;
    },
    async discardDraft() {
      if (!confirm("確定要放棄草稿嗎？畫面會回到目前公開中的版本，草稿裡的修改無法找回。")) return;
      this.msg = "";
      try {
        await this.replaceDocs(["course_drafts"], []);
        this.selectedKey = "";
        await this.load();
      } catch (e) {
        this.err = this.explain(e);
      }
    },
    // 這次發布改了什麼，給歷史清單辨認用
    describe(docs, live) {
      const text = (d) => JSON.stringify(["group", "order", "label", "url", "image", "status", "pageOn", "pageTitle", "blocks", "list", "labels", "deleted"].map((k) => d[k]));
      const before = new Map(live.map((d) => [d.id, d.data]));
      const cards = docs.filter((d) => d.id !== MENUS_DOC);
      const added = cards.filter((d) => !before.has(d.id)).map((d) => d.data.label);
      const changed = cards.filter((d) => before.has(d.id) && text(before.get(d.id)) !== text(d.data)).map((d) => d.data.label);
      const removed = live.filter((d) => d.id !== MENUS_DOC && !docs.some((x) => x.id === d.id)).map((d) => d.data.label);
      const parts = [["新增", added], ["修改", changed], ["刪除", removed]].filter(([, l]) => l.length).map(([k, l]) => k + "：" + l.join("、"));
      return parts.join("；") || "下拉選單調整或沒有內容變動";
    },
    // 版本內容逐張存，最後才寫版本本身，寫到一半失敗就不會出現在清單
    async writeVersion(id, docs, summary) {
      const batch = writeBatch(this.db);
      docs.forEach((d) => batch.set(doc(this.db, "course_history", id, "cards", d.id), d.data));
      await batch.commit();
      const meta = writeBatch(this.db);
      meta.set(doc(this.db, "course_history", id), { createdAt: serverTimestamp(), by: (this.user && this.user.email) || "", summary });
      await meta.commit();
    },
    async fetchHistory() {
      return (await getDocs(query(collection(this.db, "course_history"), orderBy("createdAt", "desc")))).docs;
    },
    async addHistory(docs, live) {
      let versions = await this.fetchHistory();
      // 第一次發布：先把原本公開中的內容存起來，才回得去
      if (!versions.length && live.length) await this.writeVersion("v" + (Date.now() - 1), live, "使用發布功能之前的內容");
      await this.writeVersion("v" + Date.now(), docs, this.describe(docs, live));
      // 只留最近 HISTORY_KEEP 個版本，避免照片佔滿儲存空間
      versions = await this.fetchHistory();
      for (const v of versions.slice(HISTORY_KEEP)) {
        await this.replaceDocs(["course_history", v.id, "cards"], []);
        const batch = writeBatch(this.db);
        batch.delete(doc(this.db, "course_history", v.id));
        await batch.commit();
      }
    },
    async openHistory() {
      this.showHistory = true;
      this.historyLoading = true;
      this.history = [];
      try {
        this.history = (await this.fetchHistory()).map((d) => {
          const x = d.data();
          const t = x.createdAt && x.createdAt.toDate ? x.createdAt.toDate() : null;
          return { id: d.id, at: t ? t.toLocaleString("zh-TW", { hour12: false }) : "", by: x.by || "", summary: x.summary || "" };
        });
      } catch (e) {
        this.showHistory = false;
        this.err = this.explain(e);
      }
      this.historyLoading = false;
    },
    // 回溯：把舊版本載進畫面並存成草稿，確認後再按「發布」
    async restore(v) {
      if (!confirm(`要載入 ${v.at} 的版本嗎？${this.hasDraft || this.dirty ? "目前的草稿會被蓋掉。" : ""}公開頁面要按「發布」後才會改變。`)) return;
      this.err = "";
      try {
        const docs = (await getDocs(collection(this.db, "course_history", v.id, "cards"))).docs;
        this.selectedKey = "";
        this.applyDocs(docs);
        this.showHistory = false;
        await this.saveDraft();
        this.msg = `已載入 ${v.at} 的版本。看過沒問題後按「發布」。`;
      } catch (e) {
        this.err = this.explain(e);
      }
    },
  },
  template: `
    <div>
      <div class="admin-editor-head">
        <div>
          <h2>課程連結</h2>
          <p class="sub">編輯 linkinbio 頁面下拉選單裡的課程卡片。右邊的預覽會即時更新，「儲存變更」只存草稿，按「發布」才會公開。</p>
        </div>
        <div class="admin-toolbar">
          <button type="button" class="btn btn-outline" @click="openHistory" :disabled="saving || loading">歷史紀錄</button>
          <button type="button" class="btn btn-outline" @click="saveDraft" :disabled="saving || loading || !dirty">儲存變更</button>
          <button type="button" class="btn btn-primary" @click="publish" :disabled="saving || loading || !(dirty || hasDraft || seeded)">{{ saving ? '處理中…' : '發布' }}</button>
        </div>
      </div>

      <div class="admin-error" v-if="err">{{ err }}</div>
      <div class="admin-notice" v-if="msg">{{ msg }}</div>
      <div class="admin-dirty-banner" v-if="dirty">有尚未儲存的變更。</div>
      <div class="admin-dirty-banner" v-else-if="hasDraft">這是草稿，尚未發布。<button type="button" class="admin-link cx-discard" @click="discardDraft">放棄草稿</button></div>
      <div class="admin-modal-overlay" v-if="showHistory" @click.self="showHistory = false">
        <div class="admin-modal cx-history" role="dialog" aria-modal="true">
          <h3>歷史紀錄</h3>
          <p>每次發布留一版，保留最近 20 版。載入舊版後會成為草稿，按「發布」才會公開。</p>
          <p v-if="historyLoading">載入中…</p>
          <p v-else-if="!history.length">還沒有紀錄，第一次發布後就會出現。</p>
          <div class="cx-version" v-for="(v, i) in history" :key="v.id">
            <div><strong>{{ v.at }}</strong><span v-if="i === 0">（最近一次發布）</span><small>{{ v.summary }}</small><small>{{ v.by }}</small></div>
            <button type="button" class="btn btn-outline" @click="restore(v)">載入</button>
          </div>
          <div class="admin-modal-actions"><button type="button" class="btn btn-text" @click="showHistory = false">關閉</button></div>
        </div>
      </div>
      <div class="admin-notice" v-if="seeded">目前顯示的是網站內建的內容，還沒有存進資料庫。修改後按「發布」，之後就改由後台管理。</div>

      <div v-if="loading">載入中…</div>
      <div class="cx-layout" :class="{ 'is-editing': selected }" v-else>
        <div class="cx-list">
          <div class="cx-group" v-for="(g, gi) in allGroups" :key="g.id">
            <div class="cx-group-head">
              <span>{{ g.label }}</span>
              <button type="button" class="admin-icon-btn" @click="settingsFor = settingsFor === g.id ? '' : g.id" title="下拉選單設定" aria-label="下拉選單設定">⚙</button>
            </div>
            <div class="cx-group-settings" v-show="settingsFor === g.id">
              <div class="admin-menu-name">
                <input v-if="g.builtin" type="text" v-model="names[g.id]" @input="dirty = true" :placeholder="g.defaultLabel" aria-label="下拉選單名稱" />
                <input v-else type="text" v-model="g.label" @input="dirty = true" placeholder="下拉選單名稱" aria-label="下拉選單名稱" />
                <span class="admin-group-move"><button type="button" class="admin-icon-btn" @click="moveGroup(g, -1)" :disabled="gi === 0" title="往上移">▲</button><button type="button" class="admin-icon-btn" @click="moveGroup(g, 1)" :disabled="gi === allGroups.length - 1" title="往下移">▼</button></span>
              </div>
              <menu-visibility-toggle :db="db" :menu-id="g.id" />
              <p class="cbe-hint">顯示／隱藏按下去立即生效，不用發布。</p>
              <button type="button" class="btn btn-outline" @click="g.builtin ? removeBuiltin(g) : removeMenu(g)">刪除這個下拉選單</button>
            </div>
            <button type="button" class="cx-card" :class="{ on: it.key === selectedKey }" v-for="it in inGroup(g.id)" :key="it.key" @click="select(it)">
              <span>{{ it.label || '（未命名）' }}</span><small>{{ statusText(it) }}</small>
            </button>
            <button type="button" class="cx-add-card" @click="add(g.id)">+ 新增卡片</button>
          </div>
          <button class="btn btn-outline admin-add-menu" @click="addMenu">+ 新增下拉選單</button>
        </div>

        <div class="cx-edit">
          <p class="sub" v-if="!selected">請從左邊選一張卡片。</p>
          <template v-else>
            <div class="cx-edit-head">
              <button type="button" class="btn btn-outline cx-back" @click="selectedKey = ''">‹ 清單</button>
              <button type="button" class="btn btn-outline cx-preview-toggle" @click="previewOpen = true">👁 預覽</button>
              <button type="button" class="admin-icon-btn" @click="move(selected, -1)" title="在清單中上移">▲</button>
              <button type="button" class="admin-icon-btn" @click="move(selected, 1)" title="在清單中下移">▼</button>
              <button type="button" class="admin-icon-btn is-delete" aria-label="刪除" @click="remove(selected)" title="刪除這張卡片"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg></button>
            </div>
            <div class="form-row">
              <label>名稱</label>
              <input type="text" v-model="selected.label" @input="dirty = true" placeholder="例如：新一期跑班" />
            </div>
            <div class="form-row">
              <label>封面照片（選填）</label>
              <div class="admin-cover-edit">
                <img v-if="selected.image" :src="selected.image" alt="" class="admin-cover-thumb" />
                <label class="btn btn-outline admin-cover-btn">
                  {{ selected.image ? '更換照片' : '上傳照片' }}
                  <input type="file" accept="image/*" hidden @change="pickImage(selected, $event)" />
                </label>
                <button v-if="selected.image" type="button" class="btn btn-outline admin-cover-btn" @click="selected.image = ''; dirty = true">移除照片</button>
              </div>
            </div>
            <div class="form-row">
              <label>狀態（「未開放」「已額滿」時，介紹頁裡的按鈕都不能按；標籤有封面照片才會顯示）</label>
              <div class="admin-status-toggle">
                <button type="button" :class="{ on: selected.status === 'open' }" @click="setStatus(selected, 'open')">報名中</button>
                <button type="button" :class="{ on: selected.status === 'full' }" @click="setStatus(selected, 'full')">已額滿</button>
                <button type="button" :class="{ on: !selected.status || selected.status === 'closed' }" @click="setStatus(selected, 'closed')">未開放</button>
              </div>
            </div>
            <div class="form-row">
              <label>訪客點卡片後</label>
              <div class="admin-status-toggle">
                <button type="button" :class="{ on: !selected.pageOn }" @click="setPageOn(selected, false)">開啟外部連結</button>
                <button type="button" :class="{ on: selected.pageOn }" @click="setPageOn(selected, true)">看站內介紹頁</button>
              </div>
            </div>
            <div class="form-row" v-if="!selected.pageOn">
              <label>連結網址</label>
              <input type="text" v-model="selected.url" @input="dirty = true" placeholder="https://forms.gle/..." />
            </div>
            <template v-else>
              <div class="form-row">
                <label>介紹頁大標題（不填就用「名稱」）</label>
                <input type="text" v-model="selected.pageTitle" @input="dirty = true" :placeholder="selected.label" />
              </div>
              <course-blocks-editor :key="selected.key" :blocks="selected.blocks" :seats="seats" @change="dirty = true" />
            </template>
          </template>
        </div>

        <div class="cx-preview" :class="{ 'is-open': previewOpen }" v-show="selected">
          <button type="button" class="btn btn-primary cx-preview-close" @click="previewOpen = false">關閉預覽</button>
          <div class="admin-status-toggle" v-if="selected && selected.pageOn">
            <button type="button" :class="{ on: previewMode === 'page' }" @click="previewMode = 'page'">介紹頁</button>
            <button type="button" :class="{ on: previewMode === 'card' }" @click="previewMode = 'card'">主頁卡片</button>
          </div>
          <iframe ref="previewFrame" src="course-detail.html?preview=1&v=7" title="預覽"></iframe>
        </div>
      </div>
    </div>
  `,
};
