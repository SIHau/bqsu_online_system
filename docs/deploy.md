# 部署

整個網站是**一個 Cloudflare Worker**（`bqsu-online-system`）：同時提供網頁（`apps/web/dist`）與 `/api/*`（登入、議事）。網址是 **https://banqiaosu.org/**（自訂網域，`workers.dev` 網址也保留）。之後搬過來的模組都加在同一個 Worker 裡。

## 流程

`main` 有新的 commit（也就是合併 PR）時，`.github/workflows/deploy.yml`：

1. 跑完整測試（型別檢查、測試）。
2. 測試通過才建置網頁並 `wrangler deploy --config packages/server/wrangler.jsonc`。

還沒設定 Cloudflare 的 secrets 時只跑測試、略過部署。

## 要設定的東西（只要設一次）

| 在哪裡 | 名稱 | 內容 |
| --- | --- | --- |
| GitHub → Settings → Secrets and variables → Actions → Secrets | `CLOUDFLARE_API_TOKEN` | Cloudflare API Token：範本「Edit Cloudflare Workers」，Zone 資源要包含 `banqiaosu.org`（設定自訂網域要用） |
| 同上 | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 帳號 ID（32 個英數字） |
| 同上 → Variables | `GOOGLE_CLIENT_ID` | Google Cloud「網頁應用程式」OAuth 用戶端 ID |
| 同上 → Variables | `GOOGLE_HOSTED_DOMAIN` | 學校 Google Workspace 網域，多個以逗號分隔 |
| 同上 → Variables（選填） | `SITE_TITLE` | 網站標題；沒設定是「板橋高中學聯會數位系統」 |
| 同上 → Variables | `SETUP_ADMINS` | 可以發起啟用的學校帳號 email，多個以逗號分隔（系統設計者建置時設定）；沒設定時沒有人能發起啟用 |
| Google Cloud → OAuth 用戶端 → 已授權的重新導向 URI | `https://banqiaosu.org/` | 登入回來的網址 |

`banqiaosu.org` 這個網域要在同一個 Cloudflare 帳號裡；根網域原本有其他 DNS 紀錄（例如 A、CNAME）時，Cloudflare 會拒絕建立自訂網域，要先刪掉那筆紀錄。`vote.banqiaosu.org` 是舊的選舉站，不受影響。

## 注意

- Durable Object 的資料跟著 Worker 名稱與類別名稱（`AuthStore`、`CouncilStore`）走：改名或刪類別會清掉資料。要改時用新的 migration，不要改舊的。
- 服務網址只由部署設定決定，網頁不能改。
- 「開放功能」還沒打開前，議事只有測試人員看得到；治理帳本搬過來前，登入的人都當測試人員。
