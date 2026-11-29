// 課程內頁的元件編輯器：新增 標題 / 內文 / 列表 / 按鈕，可上下移動、刪除。
// 列表的每一列、以及獨立按鈕，都能設定按鈕：「預約」（跳出視窗＋自訂欄位，資料進報名紀錄）或「開啟連結」。
import { newId } from "../utils.js";
import { FIELD_TYPES } from "../../js/course-blocks.js";

export function newButton() {
  return {
    label: "預約", action: "booking", url: "", title: "", note: "", successMessage: "",
    fields: [
      { id: newId("f"), label: "姓名", type: "text", required: true, options: "" },
      { id: newId("f"), label: "聯絡電話", type: "tel", required: true, options: "" },
    ],
  };
}

function newItem() {
  return { id: newId("li"), text: "", date: "", time: "", desc: "", tag: "", button: null };
}

export function newBlock(type) {
  const id = newId("cb");
  if (type === "heading" || type === "subheading" || type === "text") return { id, type, text: "" };
  if (type === "list") return { id, type, variant: "simple", showDate: true, items: [newItem()] };
  return { id, type: "button", button: newButton() };
}

const TYPE_LABEL = { heading: "大標題", subheading: "次標題", text: "內文", list: "列表", button: "按鈕" };

const ButtonEditor = {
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
    <div class="cbe-button">
      <div class="form-row">
        <label>按鈕上的文字</label>
        <input type="text" v-model="button.label" @input="touch" placeholder="例如：預約體驗" />
      </div>
      <div class="form-row">
        <label>按下去要做什麼</label>
        <div class="admin-status-toggle">
          <button type="button" :class="{ on: button.action === 'booking' }" @click="button.action = 'booking'; touch()">預約（跳出表單）</button>
          <button type="button" :class="{ on: button.action === 'link' }" @click="button.action = 'link'; touch()">開啟連結</button>
        </div>
      </div>
      <div class="form-row" v-if="button.action === 'link'">
        <label>連結網址</label>
        <input type="text" v-model="button.url" @input="touch" placeholder="https://forms.gle/..." />
      </div>
      <template v-else>
        <div class="form-row">
          <label>預約視窗標題（不填就用按鈕文字）</label>
          <input type="text" v-model="button.title" @input="touch" />
        </div>
        <div class="form-row">
          <label>預約視窗的說明小字（選填，顯示在標題下方，按 Enter 可換行）</label>
          <textarea rows="3" v-model="button.note" @input="touch" placeholder="例如：體驗課限初學者，請穿著運動服裝。送出後我們會透過 LINE 與你確認。"></textarea>
        </div>
        <div class="form-row">
          <label>預約欄位（訪客要填的資料，送出後會出現在「報名紀錄」）</label>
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
      </template>
    </div>
  `,
};

export default {
  components: { ButtonEditor },
  props: { blocks: { type: Array, required: true } },
  emits: ["change"],
  data() { return { TYPE_LABEL, adding: false }; },
  methods: {
    touch() { this.$emit("change"); },
    add(type) { this.blocks.push(newBlock(type)); this.touch(); },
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
        <div class="cbe-head">
          <strong>{{ TYPE_LABEL[b.type] }}</strong>
          <span class="cbe-actions">
            <button type="button" class="admin-icon-btn" @click="move(i, -1)" :disabled="i === 0" title="上移">▲</button>
            <button type="button" class="admin-icon-btn" @click="move(i, 1)" :disabled="i === blocks.length - 1" title="下移">▼</button>
            <button type="button" class="admin-icon-btn is-delete" @click="remove(i)" title="刪除這個元件">✕</button>
          </span>
        </div>
        <input v-if="b.type === 'heading' || b.type === 'subheading'" type="text" v-model="b.text" @input="touch" :placeholder="b.type === 'heading' ? '大標題文字' : '次標題文字'" />
        <textarea v-else-if="b.type === 'text'" rows="5" v-model="b.text" @input="touch" placeholder="內文（按 Enter 換行）"></textarea>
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
            <button-editor v-if="it.button" :button="it.button" @change="touch" />
          </div>
          <button type="button" class="btn btn-outline" @click="addItem(b)">+ 新增一列</button>
        </template>
        <button-editor v-else-if="b.type === 'button'" :button="b.button" @change="touch" />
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
