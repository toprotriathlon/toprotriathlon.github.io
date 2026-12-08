// 後台「報名紀錄」：列出 submissions（課程內頁的預約表單、活動頁面的報名表單），可標記已處理、匯出 CSV。
import { collection, getDocs, doc, updateDoc, deleteDoc, writeBatch, query, orderBy, limit, where, startAfter, Timestamp, runTransaction } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const RULES_HINT = "沒有權限讀取報名紀錄。請確認 Firestore 規則允許管理者讀取、更新 submissions。";

function fmt(ts) {
  const d = ts && ts.toDate ? ts.toDate() : null;
  if (!d) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const PAGE = 50;

// yyyy-mm-dd（本地時間）→ 當天 00:00；endOfDay 為 true 時取隔天 00:00（用「小於」比較，才會包含整個結束日）
function dayStart(str, endOfDay) {
  const [y, m, d] = str.split("-").map(Number);
  return Timestamp.fromDate(new Date(y, m - 1, d + (endOfDay ? 1 : 0)));
}
function toRow(d) {
  const x = d.data();
  return { id: d.id, source: x.formId || x.pageSlug || "", pageSlug: x.pageSlug || "", at: fmt(x.submittedAt), status: x.status || "new", data: x.data || {}, seatId: x.seatId || "" };
}
function show(v) {
  return Array.isArray(v) ? v.join("、") : String(v ?? "");
}

export default {
  props: { db: Object },
  emits: ["changed"],
  data() { return { rows: [], loading: true, loadingMore: false, exporting: false, deleting: false, hasMore: false, last: null, err: "", filter: "all", source: "", from: "", to: "" }; },
  computed: {
    sources() { return [...new Set(this.rows.map((r) => r.source))]; },
    shown() {
      return this.rows.filter((r) => this.match(r));
    },
  },
  async mounted() { await this.load(); },
  methods: {
    // 依日期區間組出查詢（排序用 submittedAt，單一欄位不需要另外建索引）
    buildQuery(after) {
      const c = [orderBy("submittedAt", "desc")];
      if (this.from) c.push(where("submittedAt", ">=", dayStart(this.from, false)));
      if (this.to) c.push(where("submittedAt", "<", dayStart(this.to, true)));
      if (after) c.push(startAfter(after));
      return c;
    },
    explain(e) {
      return e && e.code === "permission-denied" ? RULES_HINT : "發生錯誤：" + (e && e.message ? e.message : e);
    },
    async load() {
      this.loading = true;
      this.err = "";
      try {
        const snap = await getDocs(query(collection(this.db, "submissions"), ...this.buildQuery(null), limit(PAGE)));
        this.rows = snap.docs.map(toRow);
        this.last = snap.docs[snap.docs.length - 1] || null;
        this.hasMore = snap.docs.length === PAGE;
      } catch (e) {
        this.err = this.explain(e);
      }
      this.loading = false;
    },
    async loadMore() {
      if (!this.last) return;
      this.loadingMore = true;
      this.err = "";
      try {
        const snap = await getDocs(query(collection(this.db, "submissions"), ...this.buildQuery(this.last), limit(PAGE)));
        this.rows.push(...snap.docs.map(toRow));
        this.last = snap.docs[snap.docs.length - 1] || this.last;
        this.hasMore = snap.docs.length === PAGE;
      } catch (e) {
        this.err = this.explain(e);
      }
      this.loadingMore = false;
    },
    clearDates() {
      this.from = "";
      this.to = "";
      this.load();
    },
    async toggle(r) {
      const next = r.status === "new" ? "done" : "new";
      try {
        await updateDoc(doc(this.db, "submissions", r.id), { status: next });
        r.status = next;
        this.$emit("changed");
      } catch (e) {
        this.err = e && e.code === "permission-denied" ? RULES_HINT : "更新失敗：" + (e && e.message ? e.message : e);
      }
    },
    entries(r) { return Object.entries(r.data).map(([k, v]) => [k, show(v)]); },
    // 抓回日期區間內的全部資料（每 500 筆一批）
    async fetchAll() {
      const all = [];
      let cursor = null;
      for (;;) {
        const snap = await getDocs(query(collection(this.db, "submissions"), ...this.buildQuery(cursor), limit(500)));
        all.push(...snap.docs.map(toRow));
        if (snap.docs.length < 500) break;
        cursor = snap.docs[snap.docs.length - 1];
      }
      return all;
    },
    async removeOne(r) {
      if (!confirm(`確定要刪除這筆報名紀錄嗎？\n\n${r.at}｜${r.source}\n${this.entries(r).map(([k, v]) => k + "：" + v).join("\n")}\n\n${r.seatId ? "這筆佔用的場次名額會一併釋出。" : ""}刪除後無法還原。`)) return;
      this.err = "";
      try {
        if (r.seatId) {
          // 取消預約：刪紀錄的同時把名額還回去
          await runTransaction(this.db, async (tx) => {
            const seat = doc(this.db, "session_seats", r.seatId);
            const snap = await tx.get(seat);
            if (snap.exists() && snap.data().count > 0) tx.update(seat, { count: snap.data().count - 1 });
            tx.delete(doc(this.db, "submissions", r.id));
          });
        } else await deleteDoc(doc(this.db, "submissions", r.id));
        this.rows.splice(this.rows.indexOf(r), 1);
        this.$emit("changed");
      } catch (e) {
        this.err = this.explain(e);
      }
    },
    // 批次刪除：只刪「已處理」的，範圍是目前選的日期區間（沒選就是全部已處理的）
    async removeHandled() {
      this.err = "";
      this.deleting = true;
      try {
        const targets = (await this.fetchAll()).filter((r) => r.status !== "new");
        if (!targets.length) {
          alert("這個範圍內沒有「已處理」的資料可以刪除。");
          this.deleting = false;
          return;
        }
        const range = this.from || this.to ? `${this.from || "最早"} ～ ${this.to || "今天"}` : "全部日期";
        if (!confirm(`日期範圍：${range}\n將刪除 ${targets.length} 筆「已處理」的報名紀錄。\n\n批次刪除不會釋出場次名額（要取消某人的預約請單筆刪除）。\n刪除後無法還原，建議先按「匯出 CSV」備份。\n確定要刪除嗎？`)) {
          this.deleting = false;
          return;
        }
        for (let i = 0; i < targets.length; i += 400) {
          const batch = writeBatch(this.db);
          targets.slice(i, i + 400).forEach((r) => batch.delete(doc(this.db, "submissions", r.id)));
          await batch.commit();
        }
        await this.load();
        this.$emit("changed");
        alert(`已刪除 ${targets.length} 筆。`);
      } catch (e) {
        this.err = this.explain(e);
      }
      this.deleting = false;
    },
    // 匯出：把日期區間內的全部資料抓回來（不只畫面上這幾十筆），再套用目前的狀態／來源篩選
    async exportCsv() {
      this.exporting = true;
      this.err = "";
      try {
        const all = await this.fetchAll();
        const rows = all.filter((r) => this.match(r));
        const keys = [...new Set(rows.flatMap((r) => Object.keys(r.data)))];
        const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
        const lines = [["時間", "來源", "狀態", ...keys].map(q).join(",")];
        rows.forEach((r) => lines.push([r.at, r.source, r.status === "new" ? "未處理" : "已處理", ...keys.map((k) => show(r.data[k]))].map(q).join(",")));
        const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "報名紀錄" + (this.from || this.to ? `_${this.from || "起"}_${this.to || "今"}` : "") + ".csv";
        a.click();
        URL.revokeObjectURL(url);
      } catch (e) {
        this.err = this.explain(e);
      }
      this.exporting = false;
    },
    match(r) {
      return (this.filter === "all" || (this.filter === "new") === (r.status === "new")) && (!this.source || r.source === this.source);
    },
  },
  template: `
    <div>
      <div class="admin-editor-head">
        <div>
          <h2>報名紀錄</h2>
          <p class="sub">課程內頁的「預約」按鈕與活動頁面報名表單送出的資料，最新的在最上面，每次載入 50 筆。匯出 CSV 會匯出所選日期區間內的全部資料。</p>
        </div>
        <div class="admin-toolbar">
          <button class="btn btn-outline" @click="load" :disabled="loading">重新整理</button>
          <button class="btn btn-primary" @click="exportCsv" :disabled="exporting || loading">{{ exporting ? '匯出中…' : '匯出 CSV' }}</button>
        </div>
      </div>
      <div class="admin-error" v-if="err">{{ err }}</div>
      <div class="admin-panel">
        <div class="admin-status-toggle">
          <button type="button" :class="{ on: filter === 'all' }" @click="filter = 'all'">全部</button>
          <button type="button" :class="{ on: filter === 'new' }" @click="filter = 'new'">未處理</button>
          <button type="button" :class="{ on: filter === 'done' }" @click="filter = 'done'">已處理</button>
        </div>
        <div class="admin-sub-dates">
          <label>日期區間</label>
          <input type="date" v-model="from" @change="load" aria-label="開始日期" />
          <span>～</span>
          <input type="date" v-model="to" @change="load" aria-label="結束日期" />
          <button type="button" class="btn btn-outline" v-if="from || to" @click="clearDates">清除</button>
        </div>
        <div class="admin-sub-clean">
          <button type="button" class="admin-sub-del" @click="removeHandled" :disabled="deleting || loading">{{ deleting ? '處理中…' : '刪除這個日期範圍內「已處理」的資料' }}</button>
          <span class="sub">刪除前請先匯出 CSV 備份，刪掉後無法還原。</span>
        </div>
        <div class="form-row" v-if="sources.length > 1">
          <label>來源</label>
          <select v-model="source"><option value="">全部</option><option v-for="s in sources" :key="s" :value="s">{{ s }}</option></select>
        </div>
        <p v-if="loading">載入中…</p>
        <p class="sub" v-else-if="!shown.length">目前沒有紀錄。</p>
        <div class="admin-sub-wrap" v-else>
        <table class="admin-sub-table">
          <thead><tr><th>時間</th><th>來源</th><th>填寫內容</th><th>狀態</th></tr></thead>
          <tbody>
            <tr v-for="r in shown" :key="r.id" :class="r.status === 'new' ? 'is-new' : 'is-done'">
              <td class="admin-sub-time">{{ r.at }}</td>
              <td><span class="admin-sub-src">{{ r.source }}</span></td>
              <td><dl class="admin-sub-data" :class="{ 'admin-sub-done': r.status !== 'new' }"><template v-for="[k, v] in entries(r)" :key="k"><dt>{{ k }}</dt><dd>{{ v || '—' }}</dd></template></dl></td>
              <td>
                <span class="admin-sub-badge" :class="r.status === 'new' ? 'is-new' : 'is-done'">{{ r.status === 'new' ? '未處理' : '已處理' }}</span><br />
                <button type="button" class="btn btn-outline" @click="toggle(r)">{{ r.status === 'new' ? '標記已處理' : '改回未處理' }}</button><br />
                <button type="button" class="admin-sub-del" @click="removeOne(r)">刪除</button>
              </td>
            </tr>
          </tbody>
        </table>
        </div>
        <div class="admin-sub-more" v-if="!loading">
          <span class="sub">已載入 {{ rows.length }} 筆{{ hasMore ? '，還有更多' : '，已經是全部' }}。狀態／來源篩選只會套用在已載入的資料。</span>
          <button type="button" class="btn btn-outline" v-if="hasMore" @click="loadMore" :disabled="loadingMore">{{ loadingMore ? '載入中…' : '載入更多 50 筆' }}</button>
        </div>
      </div>
    </div>
  `,
};
