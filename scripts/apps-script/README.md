# 新報名 Email 通知設定（免費、不用 Blaze）

通知會晚幾分鐘（依你設定的間隔），不是即時。

## 1. 建立「只能讀資料」的服務帳號
1. Firebase 主控台 → 專案設定 → 服務帳戶 → 管理服務帳戶權限（會開 Google Cloud）。
2. 「建立服務帳戶」，名稱例如 `submission-notifier`。
3. 角色選 **Cloud Datastore 檢視者**（只能讀，不能改或刪）。
4. 建好後進入該帳戶 → 金鑰 → 新增金鑰 → JSON，下載。
> 不要重用 `scripts/service-account.json`（那把是管理員權限）。這把金鑰只貼進 Apps Script，不要放進網頁或 git。

## 2. 建立 Apps Script
1. 開 https://script.google.com → 新專案。
2. 把 `notify-submissions.gs` 的內容整份貼進去，儲存。
3. 左側 ⚙ 專案設定 → 指令碼屬性 → 新增 4 個：

| 屬性 | 值 |
|---|---|
| PROJECT_ID | `topro-admin` |
| SERVICE_ACCOUNT_EMAIL | JSON 裡的 `client_email` |
| PRIVATE_KEY | JSON 裡的 `private_key`（整段，含 BEGIN/END） |
| NOTIFY_TO | 收通知的信箱，多個用逗號分隔 |

## 3. 測試與排程
1. 上方選函式 `checkNewSubmissions` → 執行（第一次會要求授權，同意即可）。第一次執行只會記錄時間，不寄信。
2. 到網站送出一筆測試預約，再執行一次 `checkNewSubmissions`，應該會收到信。
3. 左側 ⏰ 觸發條件 → 新增觸發條件 → 函式 `checkNewSubmissions`、時間驅動、每 5 分鐘（或你要的間隔）。

## 注意
- 信是從建立這支腳本的 Google 帳號寄出。收件建議填另一個信箱，才不會只躺在寄件備份。
- 一般 Gmail 一天最多寄 100 封；腳本每次最多彙整一封，通常用不完。
- 要停止通知：刪掉觸發條件即可。
