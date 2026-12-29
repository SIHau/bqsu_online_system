# 板橋高中學聯會數位系統

用以整合板橋高中學生聯合自治會各機關（學生會、學生議會、學生評議會等）公務所需之功能及對會員之服務

網站：**https://banqiaosu.org/**

## 目前有的功能

| 系統 | 網址 | 內容 | 說明 |
| --- | --- | --- | --- |
| 平台外殼與登入 | `/`、`/account` | 學校 Google 帳號登入（全站一套）、依身分顯示的選單、深色與淺色模式、裝置與登入紀錄 | [identity.md](docs/identity.md) |
| 人事 | `/people` | 總覽、名冊、任免、機關與職位、人事紀錄 | [governance.md](docs/governance.md) |
| 議事（只給學生議會用） | `/council` | 議員名單、會議與議程、開會（簽到、請假委託、表決）、議案關係文書、測試會議 | [council.md](docs/council.md) |
| 議員手機投票 | `/vote/council` | 用手機簽到、投票（含代理投票） | [council.md](docs/council.md) |
| 投影畫面 | `/screen/council` | 半圓座位圖或議員名單、目前議案、表決結果 | [council.md](docs/council.md) |
| 中央管理 | `/admin` | 系統狀態、啟用、登入名單、網站設定、備份 | [governance.md](docs/governance.md) |

人事與議事要在中央管理的「開放功能」打開後，一般人才看得到；打開前只有測試人員和管理員看得到。

還沒搬過來：公文、公告與法規、陳情、評議、選舉。實驗中的舊系統在另一個 repo（studentgov）。

## 結構

```
apps/web           網頁（React、Vite）
packages/core      共用核心：身分與登入驗證、裝置簽章、職位與權限、議事規則；網頁和伺服器用同一份
packages/server    伺服器（Cloudflare Worker）：/api/*，資料存在 Durable Objects
templates/         板中的機關與職位範本，啟用時使用
docs/              架構與各模組的規格
```

## 開發

需要 Node.js 22 以上。

```sh
npm install
npm run typecheck
npm test
npm run build
```

### 預覽版

不用部署、不用登入就能操作的版本：伺服器的程式直接在瀏覽器裡跑，附範例資料，可以切換不同身分的帳號；資料只存在那個分頁，重新整理就重來。

```sh
npm run build:preview -w @bqsu/web    # 產生 apps/web/dist-preview/
```

一打開是人事頁；要從別的頁面開始時加上 `VITE_PREVIEW_START`，例：`VITE_PREVIEW_START=/council/council`。

## 測試與部署

- 每個 PR 由 `.github/workflows/test.yml` 跑型別檢查、測試與建置。
- 合併到 `main` 後，`.github/workflows/deploy.yml` 再跑一次測試，通過就自動部署到 https://banqiaosu.org/。需要的 secrets 與變數見 [docs/deploy.md](docs/deploy.md)。

## 文件

- [架構](docs/architecture.md)：原則、五種身分、模組
- [身分驗證](docs/identity.md)
- [治理紀錄：啟用與職位](docs/governance.md)
- [議事](docs/council.md)
- [部署](docs/deploy.md)
