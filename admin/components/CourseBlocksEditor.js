// 課程內頁的元件編輯器：新增 次標題 / 內文 / 列表 / 按鈕，一次展開一個。
// 按鈕「按下去之後」三選一：跳出視窗、展開行事曆、開啟連結。
import { newId } from "../utils.js";
import { FIELD_TYPES, todayString } from "../../js/course-blocks.js";

export function newButton() {
  return {
    label: "我要報名", action: "booking", collect: true, url: "", linkLabel: "", title: "", note: "", successMessage: "",
    fields: defaultFields(), sessions: [],
  };
}

function defaultFields() {
  return [
    { id: newId("f"), label: "姓名", type: "text", required: true, options: "" },
    { id: newId("f"), label: "聯絡電話", type: "tel", required: true, options: "" },
  ];
}

// 依「星期幾＋起訖日期」列出日期，例如每週二、四。日期格式 YYYY-MM-DD
function datesBetween(from, to, weekdays) {
  const out = [];
  const t = new Date(from + "T00:00:00Z");
  const end = new Date(to + "T00:00:00Z");
  for (let i = 0; i < 370 && t <= end; i++, t.setUTCDate(t.getUTCDate() + 1)) {
    if (weekdays.includes(t.getUTCDay())) out.push(t.toISOString().slice(0, 10));
  }
  return out;
}

const MAX_SESSIONS = 200; // 全部存在同一份文件裡，避免超過大小上限

// 固定時段：這幾個欄位改了會套用到它底下沒有單獨調整過的場次
const SHARED = ["time", "capacity", "desc", "tag"];

function newSlot() {
  return { id: newId("sl"), days: [], time: "", capacity: 0, desc: "", tag: "", from: todayString(), to: "", skip: [] };
}

// 以前建立、還沒有固定時段的場次，依相同的時間／上限／說明／標籤歸成時段
function adoptSessions(button, today) {
  const groups = new Map();
  button.sessions
    .filter((x) => !x.slotId && x.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((x) => {
      const key = JSON.stringify(SHARED.map((k) => x[k] || ""));
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(x);
    });
  for (const list of groups.values()) {
    const first = list[0];
    const days = [...new Set(list.map((x) => new Date(x.date + "T00:00:00Z").getUTCDay()))].sort();
    const slot = { ...newSlot(), days, time: first.time || "", capacity: first.capacity || 0, desc: first.desc || "", tag: first.tag || "", from: first.date, to: list[list.length - 1].date };
    // 期間內原本就沒開的日子，記成停課，之後調整時不會自己長回來
    const have = new Set(list.map((x) => x.date));
    slot.skip = datesBetween(slot.from, slot.to, days).filter((d) => !have.has(d));
    list.forEach((x) => { x.slotId = slot.id; });
    button.slots.push(slot);
  }
}

function newItem() {
  return { id: newId("li"), text: "", date: "", time: "", desc: "", tag: "", button: null };
}

export function newBlock(type) {
  const id = newId("cb");
  if (type === "heading" || type === "subheading" || type === "text") return { id, type, text: "" };
  if (type === "list") return { id, type, variant: "simple", showDate: true, items: [] };
  return { id, type: "button", button: newButton() };
}

const TYPE_LABEL = { heading: "大標題", subheading: "次標題", text: "內文", list: "列表", button: "按鈕" };

// 報名表單設定：視窗標題、說明、欄位、成功訊息
const FormSettings = {
  props: { button: Object },
  emits: ["change"],
  data() { return { FIELD_TYPES }; },
  computed: {
    // toggleOn 只在編輯中使用；存檔後有文字就代表有勾選框
    hasToggle() { return !!(this.button.toggleOn || (this.button.toggleLabel || "").trim()); },
  },
  methods: {
    touch() { this.$emit("change"); },
    setToggle(on) {
      this.button.toggleOn = on;
      if (!on) this.button.toggleLabel = "";
      this.touch();
    },
    addField() {
      this.button.fields.push({ id: newId("f"), label: "", type: "text", required: false, options: "" });
      this.touch();
    },
    removeField(i) { this.button.fields.splice(i, 1); this.touch(); },
    moveField(i, d) {
      const j = i + d, f = this.button.fields;
      if (j < 0 || j >= f.length) return;
      [f[i], f[j]] = [f[j], f[i]];
      this.touch();
    },
  },
  template: `
    <div>
      <div class="form-row">
        <label class="admin-check"><input type="checkbox" :checked="hasToggle" @change="setToggle($event.target.checked)" /> 表單最上面加一個勾選框</label>
      </div>
      <div class="form-row" v-if="hasToggle">
        <label>勾選框顯示的文字</label>
        <input type="text" v-model="button.toggleLabel" @input="button.toggleOn = true; touch()" placeholder="例如：我是舊學員" />
        <p class="cbe-hint">訪客勾起來之後，只需要填下面有勾「勾選後仍要填」的欄位。</p>
      </div>
      <div class="form-row">
        <label>要填的欄位（送出後出現在「報名紀錄」）</label>
        <div class="cbe-field" v-for="(f, i) in button.fields" :key="f.id">
          <input type="text" v-model="f.label" @input="touch" placeholder="欄位名稱，例如：姓名" />
          <select v-model="f.type" @change="touch">
            <option v-for="t in FIELD_TYPES" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
          <label class="admin-check"><input type="checkbox" v-model="f.required" @change="touch" /> 必填</label>
          <label class="admin-check" v-if="hasToggle"><input type="checkbox" v-model="f.onToggle" @change="touch" /> 勾選後仍要填</label>
          <span class="cbe-actions">
            <button type="button" class="admin-icon-btn" @click="moveField(i, -1)" :disabled="i === 0" title="上移">▲</button>
            <button type="button" class="admin-icon-btn" @click="moveField(i, 1)" :disabled="i === button.fields.length - 1" title="下移">▼</button>
            <button type="button" class="admin-icon-btn is-delete" @click="removeField(i)" title="刪除欄位">✕</button>
          </span>
          <textarea v-if="f.type === 'dropdown'" rows="3" v-model="f.options" @input="touch" placeholder="選項，一行一個" class="cbe-options"></textarea>
        </div>
        <button type="button" class="btn btn-outline" @click="addField">+ 新增欄位</button>
      </div>
      <div class="form-row">
        <label>送出成功後顯示的文字（選填）</label>
        <input type="text" v-model="button.successMessage" @input="touch" placeholder="預約已送出，我們會盡快與你聯絡！" />
      </div>
    </div>
  `,
};

const ButtonEditor = {
  components: { FormSettings },
  // noCalendar：舊版列表裡每一列的按鈕不提供行事曆
  props: { button: Object, noCalendar: Boolean, seats: { type: Object, default: () => ({}) } },
  emits: ["change"],
  data() {
    return { today: todayString(), WEEK: [..."日一二三四五六"], slotMsg: "", listOpen: false };
  },
  created() {
    if (this.button.action === "calendar") this.prepareSlots();
  },
  methods: {
    touch() { this.$emit("change"); },
    setAction(a) {
      this.button.action = a;
      if (a !== "link") {
        if (!this.button.fields || !this.button.fields.length) this.button.fields = defaultFields();
        if (!this.button.sessions) this.button.sessions = [];
      }
      if (a === "calendar") this.prepareSlots();
      this.touch();
    },
    prepareSlots() {
      if (!this.button.sessions) this.button.sessions = [];
      if (!this.button.slots) this.button.slots = [];
      adoptSessions(this.button, this.today);
      if (!this.button.slots.length) this.button.slots.push(newSlot());
    },
    slotSessions(slot) {
      return this.button.sessions.filter((x) => x.slotId === slot.id && x.date >= this.today);
    },
    // 時間、人數、說明、標籤：套用到這個時段所有沒單獨調整過的場次
    applyShared(slot) {
      this.button.sessions.filter((x) => x.slotId === slot.id && !x.custom && x.date >= this.today)
        .forEach((x) => SHARED.forEach((k) => { x[k] = slot[k]; }));
      this.touch();
    },
    toggleDay(slot, d) {
      const i = slot.days.indexOf(d);
      if (i < 0) slot.days.push(d); else slot.days.splice(i, 1);
      this.syncDates(slot);
    },
    // 星期或期間變了：補上缺的日期、移除不再符合的。已有人報名或單獨調整過的場次保留
    syncDates(slot) {
      this.slotMsg = "";
      this.touch();
      // 日期還沒打完（例如年份只打到一半）時先不動
      if (!slot.to || slot.to < this.today || !slot.from) return;
      const from = slot.from > this.today ? slot.from : this.today;
      const want = new Set(datesBetween(from, slot.to, slot.days).filter((d) => !slot.skip.includes(d)));
      const keep = this.button.sessions.filter((x) => x.slotId !== slot.id || x.date < this.today || want.has(x.date) || x.custom || this.seats[x.id] > 0);
      const have = new Set(keep.filter((x) => x.slotId === slot.id).map((x) => x.date));
      const add = [...want].filter((d) => !have.has(d));
      if (keep.length + add.length > MAX_SESSIONS) { this.slotMsg = `場次最多 ${MAX_SESSIONS} 堂，請縮短期間。`; return; }
      add.forEach((date) => keep.push({ id: newId("s"), slotId: slot.id, date, time: slot.time, capacity: slot.capacity, desc: slot.desc, tag: slot.tag, full: false }));
      this.button.sessions = keep.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    },
    addSlot() { this.button.slots.push(newSlot()); this.touch(); },
    removeSlot(slot) {
      const list = this.slotSessions(slot);
      const booked = list.filter((x) => this.seats[x.id] > 0).length;
      if (list.length && !confirm(`確定要刪除這個時段嗎？它的 ${list.length} 堂場次會一起移除${booked ? `，其中 ${booked} 堂已經有人報名` : ""}。`)) return;
      this.button.sessions = this.button.sessions.filter((x) => x.slotId !== slot.id || x.date < this.today);
      this.button.slots.splice(this.button.slots.indexOf(slot), 1);
      this.touch();
    },
    // 單獨改過的場次，之後不再跟著固定時段變動
    editSession(x) {
      if (x.slotId) x.custom = true;
      this.touch();
    },
    resetSession(x) {
      const slot = this.button.slots.find((g) => g.id === x.slotId);
      if (!slot) return;
      SHARED.forEach((k) => { x[k] = slot[k]; });
      x.custom = false;
      this.touch();
    },
    addSession() {
      this.button.sessions.push({ id: newId("s"), date: "", time: "", desc: "", tag: "", full: false, capacity: 0 });
      this.listOpen = true;
      this.touch();
    },
    removeExpired() {
      this.button.sessions = this.button.sessions.filter((x) => !x.date || x.date >= this.today);
      this.touch();
    },
    // 停掉某一天：記下來，調整固定時段時不會又長回來
    removeSession(i) {
      const x = this.button.sessions[i];
      if (this.seats[x.id] > 0 && !confirm(`這一堂已經有 ${this.seats[x.id]} 人報名，確定要刪除嗎？`)) return;
      const slot = this.button.slots.find((g) => g.id === x.slotId);
      if (slot && x.date) slot.skip.push(x.date);
      this.button.sessions.splice(i, 1);
      this.touch();
    },
  },
  template: `
    <div class="cbe-button">
      <div class="form-row">
        <label>按鈕上的文字</label>
        <input type="text" v-model="button.label" @input="touch" placeholder="例如：團課 10 堂報名" />
      </div>
      <div class="form-row">
        <label>按下去之後</label>
        <div class="admin-status-toggle">
          <button type="button" :class="{ on: button.action === 'booking' }" @click="setAction('booking')">跳出視窗</button>
          <button type="button" v-if="!noCalendar" :class="{ on: button.action === 'calendar' }" @click="setAction('calendar')">展開行事曆</button>
          <button type="button" :class="{ on: button.action === 'link' }" @click="setAction('link')">開啟連結</button>
        </div>
        <p class="cbe-hint">{{ { booking: '適合整期團課：顯示說明，可以順便收報名資料。', calendar: '適合單堂預約：在按鈕下方展開月曆，訪客點日期就跳出預約表單。', link: '直接在新分頁打開網址。' }[button.action] }}</p>
      </div>

      <div class="form-row" v-if="button.action === 'link'">
        <label>連結網址</label>
        <input type="text" v-model="button.url" @input="touch" placeholder="https://forms.gle/..." />
      </div>

      <template v-else-if="button.action === 'booking'">
        <div class="form-row">
          <label>視窗標題（不填就用按鈕文字）</label>
          <input type="text" v-model="button.title" @input="touch" />
        </div>
        <div class="form-row">
          <label>視窗裡的說明文字（按 Enter 換行）</label>
          <textarea rows="4" v-model="button.note" @input="touch" placeholder="例如：團體班共 10 堂，每週三 19:30，費用 NT$3,000。"></textarea>
        </div>
        <div class="form-row">
          <label class="admin-check"><input type="checkbox" :checked="button.collect !== false" @change="button.collect = $event.target.checked; touch()" /> 在視窗裡收報名資料</label>
        </div>
        <details class="cbe-more" v-if="button.collect !== false">
          <summary>報名欄位（預設：姓名、聯絡電話）</summary>
          <form-settings :button="button" @change="touch" />
        </details>
        <template v-else>
          <div class="form-row">
            <label>視窗裡的連結按鈕文字（選填）</label>
            <input type="text" v-model="button.linkLabel" @input="touch" placeholder="例如：前往填寫表單" />
          </div>
          <div class="form-row">
            <label>連結網址（選填）</label>
            <input type="text" v-model="button.url" @input="touch" placeholder="https://..." />
          </div>
        </template>
      </template>

      <template v-else>
        <div class="form-row">
          <label>固定時段（改這裡會套用到所有日期；前台一次顯示兩個月）</label>
          <div class="cbe-slot" v-for="slot in button.slots" :key="slot.id">
            <div class="cbe-days">
              <button type="button" v-for="(w, d) in WEEK" :key="d" :class="{ on: slot.days.includes(d) }" :aria-pressed="slot.days.includes(d)" @click="toggleDay(slot, d)">{{ w }}</button>
            </div>
            <div class="cbe-session">
              <span class="cbe-hint">時間<input type="text" v-model="slot.time" @input="applyShared(slot)" placeholder="例如 19:30–21:00" /></span>
              <span class="cbe-hint">每堂人數上限（0＝不限）<input type="number" min="0" step="1" v-model.number="slot.capacity" @input="applyShared(slot)" /></span>
              <span class="cbe-hint">開始日期<input type="date" v-model="slot.from" @change="syncDates(slot)" /></span>
              <span class="cbe-hint">結束日期<input type="date" v-model="slot.to" @change="syncDates(slot)" /></span>
              <input type="text" v-model="slot.desc" @input="applyShared(slot)" placeholder="說明（選填）" />
              <input type="text" v-model="slot.tag" @input="applyShared(slot)" placeholder="標籤，例如 NT$300（選填）" />
              <div class="cbe-session-foot">
                <strong class="cbe-count">{{ slot.days.length && slot.to ? '共 ' + slotSessions(slot).length + ' 堂' : '選好星期和結束日期，就會自動排出場次' }}</strong>
                <button type="button" class="admin-icon-btn is-delete" @click="removeSlot(slot)" title="刪除這個時段">✕</button>
              </div>
            </div>
          </div>
          <p class="cbe-hint" role="status">{{ slotMsg }}</p>
          <button type="button" class="btn btn-outline" @click="addSlot">+ 另一個時段（例如不同天不同時間）</button>
        </div>
        <details class="cbe-more" :open="listOpen" @toggle="listOpen = $event.target.open">
          <summary>單日調整（共 {{ button.sessions.length }} 堂）：某天改時間、停課或額滿</summary>
          <div class="cbe-session" v-for="(x, i) in button.sessions" :key="x.id">
            <input type="date" v-model="x.date" @input="editSession(x)" title="日期" />
            <input type="text" v-model="x.time" @input="editSession(x)" placeholder="時間 19:30–21:00" />
            <input type="text" v-model="x.desc" @input="editSession(x)" placeholder="說明（選填）" />
            <input type="text" v-model="x.tag" @input="editSession(x)" placeholder="標籤（選填）" />
            <span class="cbe-hint">人數上限（0＝不限）<input type="number" min="0" step="1" v-model.number="x.capacity" @input="editSession(x)" /></span>
            <span class="cbe-hint cbe-booked">已報名 {{ seats[x.id] || 0 }} 人{{ x.capacity > 0 && (seats[x.id] || 0) >= x.capacity ? '（已滿）' : '' }}<template v-if="!(x.capacity > 0)">（有設上限才會計算）</template></span>
            <div class="cbe-session-foot">
              <label class="admin-check"><input type="checkbox" v-model="x.full" @change="touch" /> 已額滿</label>
              <span class="cbe-expired" v-if="x.date && x.date < today">已過期，前台不顯示</span>
              <button type="button" class="btn btn-text" v-if="x.custom" @click="resetSession(x)">已單獨調整・恢復固定時段</button>
              <button type="button" class="admin-icon-btn is-delete" @click="removeSession(i)" title="這天停課">✕</button>
            </div>
          </div>
          <div class="cbe-row-btns">
            <button type="button" class="btn btn-outline" @click="addSession">+ 手動加一堂</button>
            <button type="button" class="btn btn-outline" v-if="button.sessions.some((x) => x.date && x.date < today)" @click="removeExpired">清掉過期場次</button>
          </div>
        </details>
        <details class="cbe-more">
          <summary>預約表單（所有場次共用，預設：姓名、聯絡電話）</summary>
          <div class="form-row">
            <label>視窗裡的說明文字（選填）</label>
            <textarea rows="3" v-model="button.note" @input="touch"></textarea>
          </div>
          <form-settings :button="button" @change="touch" />
        </details>
      </template>
    </div>
  `,
};

export default {
  components: { ButtonEditor },
  props: { blocks: { type: Array, required: true }, seats: { type: Object, default: () => ({}) } },
  emits: ["change"],
  data() { return { TYPE_LABEL, openId: "" }; },
  methods: {
    touch() { this.$emit("change"); },
    add(type) {
      const b = newBlock(type);
      this.blocks.push(b);
      this.openId = b.id;
      this.touch();
    },
    toggle(b) { this.openId = this.openId === b.id ? "" : b.id; },
    summary(b) {
      if (b.type === "button") return (b.button.label || "（未填文字）") + " → " + ({ link: "開啟連結", calendar: "展開行事曆" }[b.button.action] || "跳出視窗");
      if (b.type === "list") return (b.items || []).map((x) => x.text || x.desc).filter(Boolean).join("、") || "（空白）";
      return b.text || "（空白）";
    },
    // 舊版列表（課表樣式或每列有按鈕）保留原本的編輯方式，資料不會遺失
    isLegacyList(b) { return b.variant === "schedule" || (b.items || []).some((x) => x.button); },
    listText(b) { return (b.items || []).map((x) => x.text).join("\n"); },
    setListText(b, v) {
      b.items = v.split("\n").map((text, i) => ({ ...(b.items[i] || newItem()), text }));
      this.touch();
    },
    remove(i) { this.blocks.splice(i, 1); this.touch(); },
    move(i, d) {
      const j = i + d;
      if (j < 0 || j >= this.blocks.length) return;
      [this.blocks[i], this.blocks[j]] = [this.blocks[j], this.blocks[i]];
      this.touch();
    },
    addItem(b) { b.items.push(newItem()); this.touch(); },
    removeItem(b, i) { b.items.splice(i, 1); this.touch(); },
    moveItem(b, i, d) {
      const j = i + d;
      if (j < 0 || j >= b.items.length) return;
      [b.items[i], b.items[j]] = [b.items[j], b.items[i]];
      this.touch();
    },
    toggleItemButton(it) { it.button = it.button ? null : newButton(); this.touch(); },
  },
  template: `
    <div class="cbe">
      <p class="sub" v-if="!blocks.length">還沒有任何元件，請從下面新增。</p>
      <div class="cbe-block" v-for="(b, i) in blocks" :key="b.id">
        <div class="cbe-block-head" @click="toggle(b)">
          <strong>{{ TYPE_LABEL[b.type] }}</strong>
          <span class="cbe-summary">{{ openId === b.id ? '' : summary(b) }}</span>
          <span class="cbe-actions" @click.stop>
            <button type="button" class="admin-icon-btn" @click="move(i, -1)" :disabled="i === 0" title="上移">▲</button>
            <button type="button" class="admin-icon-btn" @click="move(i, 1)" :disabled="i === blocks.length - 1" title="下移">▼</button>
            <button type="button" class="admin-icon-btn is-delete" @click="remove(i)" title="刪除這個元件">✕</button>
          </span>
          <button type="button" class="admin-icon-btn" :aria-expanded="openId === b.id" aria-label="展開或收合">{{ openId === b.id ? '⌃' : '⌄' }}</button>
        </div>
        <div class="cbe-block-body" v-if="openId === b.id">
        <input v-if="b.type === 'heading' || b.type === 'subheading'" type="text" v-model="b.text" @input="touch" :placeholder="b.type === 'heading' ? '大標題文字' : '次標題文字'" />
        <textarea v-else-if="b.type === 'text'" rows="5" v-model="b.text" @input="touch" placeholder="內文（按 Enter 換行）"></textarea>
        <textarea v-else-if="b.type === 'list' && !isLegacyList(b)" rows="5" :value="listText(b)" @input="setListText(b, $event.target.value)" placeholder="一行一項，例如：週二晚間班 19:30｜桃園體育園區（｜後面會變成灰色小字）"></textarea>
        <template v-else-if="b.type === 'list'">
          <div class="form-row">
            <label>列表樣式</label>
            <div class="admin-status-toggle">
              <button type="button" :class="{ on: b.variant !== 'schedule' }" @click="b.variant = 'simple'; touch()">簡易列表</button>
              <button type="button" :class="{ on: b.variant === 'schedule' }" @click="b.variant = 'schedule'; touch()">課表（日期＋時間＋標籤）</button>
            </div>
          </div>
          <label class="admin-check" v-if="b.variant === 'schedule'"><input type="checkbox" :checked="b.showDate !== false" @change="b.showDate = $event.target.checked; touch()" /> 顯示左側的日期（取消勾選，這個列表就不會出現大日期和星期）</label>
          <div class="cbe-item" v-for="(it, k) in b.items" :key="it.id">
            <div class="cbe-item-row">
              <div class="cbe-sched" v-if="b.variant === 'schedule'">
                <input v-if="b.showDate !== false" type="date" v-model="it.date" @input="touch" title="日期" />
                <input type="text" v-model="it.time" @input="touch" placeholder="時間，例如 07:30–09:00" />
                <input type="text" v-model="it.desc" @input="touch" placeholder="說明，例如 週三晨跑團課，桃園體育園區" class="cbe-wide" />
                <input type="text" v-model="it.tag" @input="touch" placeholder="標籤，例如 BASE · Open Training · NT$300" />
              </div>
              <input v-else type="text" v-model="it.text" @input="touch" placeholder="列表文字，例如：週二晚間班 19:30｜桃園體育園區（｜後面會變成灰色小字）" />
              <span class="cbe-actions">
                <button type="button" class="admin-icon-btn" @click="moveItem(b, k, -1)" :disabled="k === 0" title="上移">▲</button>
                <button type="button" class="admin-icon-btn" @click="moveItem(b, k, 1)" :disabled="k === b.items.length - 1" title="下移">▼</button>
                <button type="button" class="admin-icon-btn is-delete" @click="removeItem(b, k)" title="刪除這一列">✕</button>
              </span>
            </div>
            <label class="admin-check"><input type="checkbox" :checked="!!it.button" @change="toggleItemButton(it)" /> 這一列附一顆按鈕</label>
            <button-editor v-if="it.button" :button="it.button" :no-calendar="true" @change="touch" />
          </div>
          <button type="button" class="btn btn-outline" @click="addItem(b)">+ 新增一列</button>
        </template>
        <button-editor v-else-if="b.type === 'button'" :button="b.button" :seats="seats" @change="touch" />
        </div>
      </div>
      <div class="cbe-add">
        <span>新增元件：</span>
        <button type="button" class="btn btn-outline" @click="add('subheading')">次標題</button>
        <button type="button" class="btn btn-outline" @click="add('text')">內文</button>
        <button type="button" class="btn btn-outline" @click="add('list')">列表</button>
        <button type="button" class="btn btn-outline" @click="add('button')">按鈕</button>
      </div>
    </div>
  `,
};
