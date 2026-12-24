# 身分驗證

全站只有一套登入：學校 Google 帳號。**能不能做只看帳號**；裝置只用來留紀錄，讓本人和管理的人看得出帳號有沒有被盜用，並證明每筆修改是誰從哪台裝置做的。

## 流程

```
這台裝置 ──① 登入──▶ Google ──② id_token──▶ 這台裝置 ──③ id_token＋裝置代碼──▶ 伺服器
                                                                              │ 驗證後發登入憑證、記下裝置
這台裝置 ◀─────────────────────────────────────────── ④ 登入憑證 ─────────────┘
之後的請求：Authorization: Bearer <登入憑證>；修改另附這台裝置的簽章，寫進紀錄
```

1. **裝置鑰**：每台裝置第一次開網站時產生一把 Ed25519 簽章鑰，私鑰存在這台裝置的 IndexedDB，不離開裝置。公鑰 id（`ed25519:…`）就是這台裝置的代碼（`apps/web/src/auth/auth.ts` 的 `loadDevice`）。
2. **發起登入**：`startLogin(env, config, { returnTo, purpose, loginHint })`。`state` 和「登入完回到哪一頁、哪種帳號」一起存在這個分頁；`nonce` 是裝置代碼的 hash。`purpose` 為 `member`（學校帳號，帶 `hd` 提示）或 `organ`（機關帳號，例：學生議會的 Gmail）。
3. **登入回來**：每次載入網頁呼叫一次 `initAuth(env)`，它是唯一接住 Google 回應的地方：核對 state、把網址換回原本的頁面，再把 id_token 和裝置代碼送到 `POST /api/auth/login`。
4. **伺服器**（`packages/server/src/auth.ts`）用 `verifyLogin` 驗證後發一張登入憑證（30 天，用到時延長），並更新這個帳號的裝置紀錄。這個帳號以前登入過、但沒看過這台裝置時回 `newDevice: true`，畫面提醒本人確認。
5. **之後**：請求帶 `Authorization: Bearer <登入憑證>`。登入憑證放在請求標頭、不用 cookie，別的網站沒辦法替使用者送出請求。重新載入時 `initAuth` 用 `GET /api/auth/me` 確認憑證；伺服器連不上時先顯示上次的登入資料並標示離線。

## 驗證規則（`packages/core/src/login.ts` 的 `verifyLogin`）

- Google 的 RS256 簽章，金鑰只來自伺服器自己向 Google 取得的 JWKS；遇到不認得的金鑰會重新取得一次。
- 簽發者是 Google、`aud` 是本站的 OAuth 用戶端。
- `nonce` 對得上送來的裝置代碼：id_token 被別台裝置撿到也換不到憑證。
- 學校網域（`hd`），或登記的機關帳號 email。
- id_token 還沒過期（一小時內，多留五分鐘時鐘誤差）。之後都用登入憑證，id_token 過期不影響。

## 修改的裝置簽章與紀錄

裝置簽章不決定權限，只當證據：

1. 網頁送出修改時用 `signChange(state, type, body, now)` 讓這台裝置簽下要做的修改（`packages/core/src/action.ts`）。
2. 伺服器先用登入憑證確認是誰、有沒有權限，再用 `checkAction` 確認簽章屬於這次登入的那台裝置、時間差在 10 分鐘內（`packages/server/src/log.ts`）。
3. `logEntry` 把帳號、裝置、時間和原樣的簽章一起存進紀錄。事後用 `verifyLogEntry` 重驗，就能證明這筆修改確實是那個帳號從那台裝置送出的，伺服器捏造不出來。

各模組（公告、任免、議事……）搬過來時，寫入都走這三步。

## 裝置紀錄與登出

- 每個帳號保存登入過的裝置：名稱（例：`Chrome · Windows`）、第一次與最近一次使用時間。
- `POST /api/auth/logout`：只讓這張登入憑證失效。
- `POST /api/auth/devices/signout { deviceId }`：把自己的某台裝置登出，它所有的登入憑證立即失效；本人重新在那台登入就恢復。管理的人替別人登出，等權限（治理帳本）搬過來再加。

## 投票與參選登記

議員手機投票、選舉投票、參選登記不再各自跳去 Google，改用同一個登入憑證。議事與選舉頁面搬過來時接上；這一輪先把登入做好並測試。

## 設定只有一處

Google 用戶端 ID 與學校網域只來自部署設定：GitHub Actions Variables `GOOGLE_CLIENT_ID`、`GOOGLE_HOSTED_DOMAIN`。網頁建置時帶成 `VITE_GOOGLE_CLIENT_ID`、`VITE_GOOGLE_HOSTED_DOMAIN`，伺服器用同名的環境變數；網頁也可以從 `GET /api/auth/config` 讀到同一組值。

## 和 studentgov 的差別

| studentgov | 這裡 |
| --- | --- |
| 平台、選舉、議事三套登入，各自存 state、各自處理回來的網址 | 一個 `startLogin`／`initAuth` |
| 每筆任免、發文都要裝置簽章才有效，伺服器不能代簽 | 能不能做只看登入的帳號；裝置簽章只寫進紀錄當證據 |
| 網頁自己驗 id_token、帳本裡存 `gov.bind` 綁定 | 伺服器驗 id_token、發登入憑證，記下裝置 |
| 沒有裝置紀錄，無法察覺帳號在陌生裝置登入 | 每個帳號列出登入過的裝置，新裝置會提醒，可以登出某台裝置 |
| Google 設定有建置變數、Policy、Worker `--var` 三處 | 部署設定一處 |
