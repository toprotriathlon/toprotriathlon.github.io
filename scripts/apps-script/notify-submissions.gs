/**
 * 新報名 Email 通知（Google Apps Script，免費，不需要 Firebase Blaze）。
 *
 * 做法：每隔幾分鐘由 Apps Script 自己去 Firestore 查「上次檢查之後新增的 submissions」，
 * 有的話寄一封彙整信。網頁完全不會呼叫這支腳本，所以沒有公開網址可以被亂打。
 * 設定步驟見同資料夾的 README.md。
 *
 * 需要的「指令碼屬性」（專案設定 → 指令碼屬性）：
 *   PROJECT_ID             Firebase 專案 ID，例如 topro-admin
 *   SERVICE_ACCOUNT_EMAIL  只讀服務帳號的 client_email
 *   PRIVATE_KEY            該服務帳號 JSON 裡的 private_key（整段貼上，含 BEGIN/END）
 *   NOTIFY_TO              收通知的信箱，多個用逗號分隔
 */

var MAX_PER_RUN = 50;

function checkNewSubmissions() {
  var props = PropertiesService.getScriptProperties();
  var p = props.getProperties();
  ["PROJECT_ID", "SERVICE_ACCOUNT_EMAIL", "PRIVATE_KEY", "NOTIFY_TO"].forEach(function (k) {
    if (!p[k]) throw new Error("缺少指令碼屬性：" + k);
  });

  // 第一次執行：只記下現在的時間，不會把以前的舊資料全部寄出來
  var lastSeen = p.LAST_SEEN;
  if (!lastSeen) {
    props.setProperty("LAST_SEEN", new Date().toISOString());
    return;
  }

  var token = getAccessToken_(p.SERVICE_ACCOUNT_EMAIL, p.PRIVATE_KEY);
  var res = UrlFetchApp.fetch(
    "https://firestore.googleapis.com/v1/projects/" + p.PROJECT_ID + "/databases/(default)/documents:runQuery",
    {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + token },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "submissions" }],
          where: { fieldFilter: { field: { fieldPath: "submittedAt" }, op: "GREATER_THAN", value: { timestampValue: lastSeen } } },
          orderBy: [{ field: { fieldPath: "submittedAt" }, direction: "ASCENDING" }],
          limit: MAX_PER_RUN,
        },
      }),
    }
  );
  if (res.getResponseCode() !== 200) throw new Error("查詢 Firestore 失敗：" + res.getContentText());

  var docs = JSON.parse(res.getContentText()).filter(function (r) { return r.document; }).map(function (r) { return r.document; });
  if (!docs.length) return;

  var lines = [];
  var newest = lastSeen;
  docs.forEach(function (d, i) {
    var f = d.fields || {};
    var source = str_(f.formId) || str_(f.pageSlug) || "未命名來源";
    var at = f.submittedAt && f.submittedAt.timestampValue;
    if (at && at > newest) newest = at;
    lines.push("【" + (i + 1) + "】" + source);
    if (at) lines.push("時間：" + Utilities.formatDate(new Date(at), "Asia/Taipei", "yyyy/MM/dd HH:mm"));
    var data = (f.data && f.data.mapValue && f.data.mapValue.fields) || {};
    Object.keys(data).forEach(function (k) { lines.push(k + "：" + (str_(data[k]) || "—")); });
    lines.push("");
  });
  lines.push("到後台「報名紀錄」查看與標記處理。");
  if (docs.length === MAX_PER_RUN) lines.push("（這次只列出前 " + MAX_PER_RUN + " 筆，其餘會在下一次通知。）");

  MailApp.sendEmail({
    to: p.NOTIFY_TO,
    subject: "【新預約】共 " + docs.length + " 筆",
    body: lines.join("\n"),
  });
  // 寄成功才更新「上次檢查時間」，寄失敗下次會重試，不會漏掉
  props.setProperty("LAST_SEEN", newest);
}

// 把 Firestore REST 的值轉成純文字
function str_(v) {
  if (!v) return "";
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.integerValue !== undefined) return v.integerValue;
  if (v.doubleValue !== undefined) return String(v.doubleValue);
  if (v.booleanValue !== undefined) return v.booleanValue ? "是" : "否";
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.arrayValue) return (v.arrayValue.values || []).map(str_).join("、");
  return "";
}

// 用服務帳號簽 JWT 換 access token（只要 Firestore 讀取權限）
function getAccessToken_(email, privateKey) {
  var now = Math.floor(Date.now() / 1000);
  var b64 = function (s) { return Utilities.base64EncodeWebSafe(s).replace(/=+$/, ""); };
  var header = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  var claim = b64(JSON.stringify({
    iss: email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  var unsigned = header + "." + claim;
  var sig = Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(unsigned, privateKey.replace(/\\n/g, "\n"))).replace(/=+$/, "");
  var res = UrlFetchApp.fetch("https://oauth2.googleapis.com/token", {
    method: "post",
    payload: { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + sig },
    muteHttpExceptions: true,
  });
  var body = JSON.parse(res.getContentText());
  if (!body.access_token) throw new Error("取得 access token 失敗：" + res.getContentText());
  return body.access_token;
}
