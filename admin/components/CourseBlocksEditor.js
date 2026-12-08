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
  methods: {
    touch() { this.$emit("change"); },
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
        <label>要填的欄位（送出後出現在「報名紀錄」）</label>
        <div class="cbe-field" v-for="(f, i) in button.fields" :key="f.id">
          <input type="text" v-model="f.label" @input="touch" placeholder="欄位名稱，例如：姓名" />
          <select v-model="f.type" @change="touch">
            <option v-for="t in FIELD_TYPES" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
          <label class="admin-check"><input type="checkbox" v-model="f.required" @change="touch" /> 必填</label>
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
    return { today: todayString(), WEEK: [..."日一二三四五六"], gen: { days: [], time: "", desc: "", tag: "", capacity: "", from: todayString(), to: "" }, genMsg: "", listOpen: false };
  },
  methods: {
    touch() { this.$emit("change"); },
    setAction(a) {
      this.button.action = a;
      if (a !== "link") {
        if (!this.button.fields || !this.button.fields.length) this.button.fields = defaultFields();
        if (!this.button.sessions) this.button.sessions = [];
      }
      this.touch();
    },
    addSession() {
      this.button.sessions.push({ id: newId("s"), date: "", time: "", desc: "", tag: "", full: false, capacity: Number(this.gen.capacity) || 0 });
      this.listOpen = true;
      this.touch();
    },
    toggleDay(d) {
      const i = this.gen.days.indexOf(d);
      if (i < 0) this.gen.days.push(d); else this.gen.days.splice(i, 1);
    },
    // 固定每週開課：一次產生整段期間的場次，已經有的（同日期同時間）不重複加
    generate() {
      const g = this.gen;
      if (!g.days.length || !g.from || !g.to) { this.genMsg = "請選星期幾、開始和結束日期。"; return; }
      const time = g.time.trim();
      const have = new Set(this.button.sessions.map((x) => x.date + "|" + (x.time || "").trim()));
      const dates = datesBetween(g.from, g.to, g.days).filter((d) => !have.has(d + "|" + time));
      if (!dates.length) { this.genMsg = "這段期間沒有可以新增的日期。"; return; }
      if (this.button.sessions.length + dates.length > MAX_SESSIONS) { this.genMsg = `場次最多 ${MAX_SESSIONS} 堂，請縮短期間或刪掉舊場次。`; return; }
      dates.forEach((date) => this.button.sessions.push({ id: newId("s"), date, time, desc: g.desc.trim(), tag: g.tag.trim(), full: false, capacity: Number(g.capacity) || 0 }));
      this.button.sessions.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      this.genMsg = `已新增 ${dates.length} 堂。`;
      this.touch();
    },
    removeExpired() {
      this.button.sessions = this.button.sessions.filter((x) => !x.date || x.date >= this.today);
      this.touch();
    },
    removeSession(i) { this.button.sessions.splice(i, 1); this.touch(); },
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
        <div class="form-row cbe-gen">
          <label>每週固定開課：一次產生場次（前台一次顯示兩個月，之後的會自動遞補）</label>
          <div class="cbe-days">
            <button type="button" v-for="(w, d) in WEEK" :key="d" :class="{ on: gen.days.includes(d) }" :aria-pressed="gen.days.includes(d)" @click="toggleDay(d)">{{ w }}</button>
          </div>
          <div class="cbe-session">
            <input type="text" v-model="gen.time" placeholder="時間 19:30–21:00" />
            <input type="number" min="0" step="1" v-model="gen.capacity" placeholder="每堂人數上限（不填＝不限）" aria-label="每堂人數上限" />
            <input type="text" v-model="gen.desc" placeholder="說明（選填）" />
            <input type="text" v-model="gen.tag" placeholder="標籤，例如 NT$300（選填）" />
            <span class="cbe-hint">開始日期<input type="date" v-model="gen.from" /></span>
            <span class="cbe-hint">結束日期<input type="date" v-model="gen.to" /></span>
          </div>
          <div class="cbe-row-btns">
            <button type="button" class="btn btn-outline" @click="generate">產生場次</button>
            <span class="cbe-hint" role="status">{{ genMsg }}</span>
          </div>
        </div>
        <details class="cbe-more" :open="listOpen" @toggle="listOpen = $event.target.open">
          <summary>目前 {{ button.sessions.length }} 堂（點開可改單堂、標記額滿或刪除）</summary>
          <div class="cbe-session" v-for="(x, i) in button.sessions" :key="x.id">
            <input type="date" v-model="x.date" @input="touch" title="日期" />
            <input type="text" v-model="x.time" @input="touch" placeholder="時間 19:30–21:00" />
            <input type="text" v-model="x.desc" @input="touch" placeholder="說明，例如：桃園體育園區" />
            <input type="text" v-model="x.tag" @input="touch" placeholder="標籤，例如：NT$300" />
            <span class="cbe-hint">人數上限（0＝不限）<input type="number" min="0" step="1" v-model.number="x.capacity" @input="touch" /></span>
            <span class="cbe-hint cbe-booked">已報名 {{ seats[x.id] || 0 }} 人{{ x.capacity > 0 && (seats[x.id] || 0) >= x.capacity ? '（已滿）' : '' }}<template v-if="!(x.capacity > 0)">（有設上限才會計算）</template></span>
            <div class="cbe-session-foot">
              <label class="admin-check"><input type="checkbox" v-model="x.full" @change="touch" /> 已額滿</label>
              <span class="cbe-expired" v-if="x.date && x.date < today">已過期，前台不顯示</span>
              <button type="button" class="admin-icon-btn is-delete" @click="removeSession(i)" title="刪除這一堂">✕</button>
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
