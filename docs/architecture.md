# 架構

## 原則

- **身分一律是學校 Google 帳號**（`person:google:<sub>`）。機關（學生議會、學生會）可以登記自己的機關帳號，用它登入就擔任該機關的職位。
- **驗證只看 Google 登入**：伺服器驗過學校 Google 帳號的 id_token 後發登入憑證，能不能做只看登入的帳號與它的職位。
- **裝置只做紀錄**：每台裝置有一把 Ed25519 簽章鑰。登入時記下是哪台裝置；每筆修改附上裝置簽章，連同帳號、裝置、時間寫進紀錄，事後證明是誰從哪台裝置改的，也讓人察覺帳號有沒有被盜用。簽章不決定權限。詳見 [identity.md](identity.md)。
- **一套登入**：平台、議員手機投票、選舉投票與參選登記都用同一個登入憑證。
- **權限只算一次**：職位與權限由治理帳本推導，網頁外殼載入一次，各頁用同一個判斷函式；伺服器用同一份程式重算。
- **程式不寫死學校**：板中的機關與職位是啟用時使用的範本資料，不是程式碼。
- **設定各留一處**：Google client ID 與學校網域只在部署設定；網站標題、外觀、開放功能存在伺服器，改了所有人都看到。
- **服務網址不能從網頁改**：各服務的網址只由部署設定決定，中央管理的技術設定不提供修改服務網址，也不從網址推測其他服務。

## 五種身分

| 身分 | 誰 | 能做什麼 |
| --- | --- | --- |
| 所有人 | 沒登入的訪客 | 看公開資訊 |
| 會員 | 用學校帳號登入的全體學生 | 會員功能（投票、陳情……） |
| 幹部、議員、首長 | 帳本上擔任職位的人 | 依法規設定的職位權限 |
| 測試人員 | 測試階段由首長或其他測試人員任命 | 測試結束日前有所有權限，過期自動失效 |
| 管理員 | 預設的管理員職位 | 所有權限，危及自治的更動需機關首長背書 |

## 模組

| 模組 | 位置 | 狀態 |
| --- | --- | --- |
| 共用核心 | `packages/core` | 簽章事件、id_token 驗證、身分碼、Policy、職位推導（從 studentgov 搬來） |
| 登入模組 | `packages/core/src/login.ts`、`action.ts`；`packages/server`（`/api/auth/*`）；`apps/web/src/auth` | 見 [identity.md](identity.md) |
| 平台外殼 | `apps/web` | 見 [identity.md](identity.md) |
| 治理紀錄與中央管理 | `packages/core/src/setup.ts`、`site.ts`；`packages/server/src/gov.ts`、`site.ts`（`/api/gov/*`、`/api/site/*`）；`apps/web/src/admin` | 啟用、確認、退回、停用、測試階段、網站設定、登入名單，見 [governance.md](governance.md) |
| 議事 | `packages/core/src/council`；`packages/server/src/council.ts`（`/api/council/*`） | 見 [council.md](council.md) |
| 部署 | `packages/server/wrangler.jsonc`、`.github/workflows/deploy.yml` | 一個 Worker，https://banqiaosu.org/，見 [deploy.md](deploy.md) |

## 整理順序

1. 骨架（本文件、CI）
2. 共用核心的身分部分：從 studentgov `packages/protocol` 搬簽章事件、Google id_token 驗證、身分碼、Policy 與職位推導，連同測試
3. 登入模組
4. 平台外殼

之後：治理帳本與資料儲存 → 部署 → 議事資料 → 公文 → 人事 → 中央管理 → 公告與法規 → 陳情 → 評議 → 選舉。

## 共用核心（packages/core）

從 studentgov `packages/protocol` 原樣搬來的檔案：`jcs`、`encoding`、`keys`、`event`、`rsa`、`googleLogin`、`identity`、`policy`、`governance`、`testing`（測試用的假 Google 簽發者）。唯一的改動是把 `governance` 用到的事件排序 `orderEvents` 從公文的 `state.ts` 移到 `order.ts`，讓核心不依賴公文。

`governance.ts`（698 行）這次不拆，等整理治理帳本那一輪再拆。板中的機關職位範本在 `templates/banqiao-2026-10.json`，測試用它當實例。

公文文件包、密件、網站內容規則（`package`、`manifest`、`state`、`authority`、`sealed`、`docAccess`、`mailbox`、`site/*`）之後隨各模組搬；原本測試裡用到公文文件包的 7 個案例也一起等那時候搬。
