# 板橋高中學聯會數位系統

板橋高中學生聯合自治會的線上系統。這個 repo 只放**確認可以上線**的部分；新功能先在實驗用的 [SIHau/studentgov](https://github.com/SIHau/studentgov) 做，確認後再整理搬過來。

## 目前進度

第一輪只整理平台底層的兩塊：

1. **平台外殼**：單一路由表與選單（電腦版頁首、手機下方選單共用同一份設定）、登入關卡、「開放功能」鎖。
2. **身分驗證**：一套學校 Google 帳號登入，平台、議員手機投票、選舉投票都用它；「我是誰、我有哪些權限」只算一次，各頁共用。

第二輪搬了**議事**（名冊、會議與議程、開會、手機投票、投影畫面、議案關係文書）。

網站部署在 **https://banqiaosu.org/**（合併到 main 後自動部署，見 [docs/deploy.md](docs/deploy.md)）。治理帳本的寫入、其他系統（公文、人事、選舉……）之後依序加上去。

## 結構

```
packages/core      共用核心：簽章事件、身分、Google 登入驗證、職位與權限推導
apps/web           網頁（之後加入）
docs/              架構與規格文件
```

## 開發

需要 Node.js 22 以上。

```sh
npm install
npm run typecheck
npm test
npm run build
```

每個 PR 都由 GitHub Actions（`.github/workflows/test.yml`）跑型別檢查、測試與建置。

架構說明見 [docs/architecture.md](docs/architecture.md)。
