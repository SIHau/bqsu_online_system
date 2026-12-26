# 議事

議事模組管名冊、會議與議程、簽到、表決與代理投票。細項的討論與每一項的決定在[議事資料模組：功能與流程細項討論](https://claude.ai/artifact/KuATD3PCFbJ9xKkKNuwYgs)（2026-12-25 定案）。

## 原則

- **網站是唯一的資料來源**：網頁不在本機另存議事資料。首頁、人事同意、法案、整站備份都讀同一個 API。
- **每個能開會的機關一份議事設定**：名冊、委員會、黨團（含顏色）、法定人數與表決門檻。學生議會只是其中一個；規則不寫死在程式裡，板中的值只是預設（`packages/core/src/council/settings.ts`）。
- **每場會議分開存**：開會前的編輯附上讀到時的版本，版本對不上回 409 與最新內容，不會兩台裝置互蓋。開會中的簽到、表決逐筆送。
- **宣告後鎖定**：宣告後票數與結果都不能改；紀錄可以自行更正，但每次更正留下理由，原結果保留。
- **每筆修改照登入模組的規則**：登入憑證決定是誰、能不能做；裝置簽章連同帳號、裝置、時間寫進這場會議的紀錄（見 [identity.md](identity.md)）。無記名投票例外：紀錄只寫誰投過，不存簽章。

## 會議的狀態

```
草稿 ──公告──▶ 已公告 ──開會──▶ 開會中 ──散會──▶ 已散會
 │               │
 └─撤銷＝刪除     └─撤銷──▶ 已撤銷
```

- 草稿只有能管理這場會議的人看得到（這個機關有「建立會議」權限的人；委員會會議另加該委員會召委）。
- 開會時把當時的議員名單凍結在這場會議，之後名冊或人事變動不影響這場的紀錄。
- 散會時，沒簽到也沒請假的記為缺席；還有表決沒宣告就不能散會。
- 啟用前可以開「練習會議」：標成練習，不算正式紀錄，也不列進人事同意與法案帶入。

## 誰能做什麼

| 動作 | 誰 |
| --- | --- |
| 看已公告的會議、已宣告的結果、表決與會議進度的紀錄 | 所有人 |
| 建立、編輯、公告、撤銷會議；改議事設定（名冊、委員會、黨團、門檻） | 這個機關有「建立會議」權限的人；委員會會議另加召委 |
| 簽到、開始表決、補登票數、宣告 | 上面的人、這場會議的主席、紀錄、指定的議事人員 |
| 更正已宣告的結果 | 這場會議的紀錄、能管理這場會議的人 |
| 簽到、投票、委託 | 這場會議名單上的議員本人 |

治理帳本（職位與權限）還沒搬過來，伺服器的 `can()` 先照外殼的規則：登入的人都當測試人員。帳本搬過來後只換這一處。

## 表決

- 方式：無異議、舉手、投票（無記名）、點名。人事案只能無記名投票。
- 開始表決時記下出席名單，之後才簽到的人不能投這一次。
- 法定人數與門檻照議事設定計算。**法定人數不足只提醒、不擋**；全體人數用現任人數。特殊門檻（例：修改章程）由主席宣告時選「通過／不通過」並寫下依據。
- 手機投票：記名表決在結束前可以改票，以最後一次為準；無記名只記誰投過與票數，投了不能改，「誰投過」不公開。
- 主席端可以替沒帶手機的議員逐一補登（記名），或輸入紙本票數（無記名、舉手），但改不了議員用手機投的票。
- 放棄還沒宣告的表決：直接刪除（紀錄裡仍有開始與放棄兩筆）。

## 代理投票

- 請假的議員可以委託同一場會議的另一位議員；受託人可以代很多人。委託可以在會議公告後、開會前或開會中登記，本人到場簽到委託就失效。
- 代理算出席，也算進法定人數。
- 人事案與無記名投票不能代理；這兩種表決時委託人不算出席。
- 受託人手機上分開投「自己的票」和「代某某的票」；記名表決的紀錄寫「由誰代投」。
- 目前板中法規沒有委託表決的條文（使用者決定先不補）。

## API

| 方法與路徑 | 說明 |
| --- | --- |
| `GET /api/council` | 能開會的機關 |
| `GET /api/council/<機關>` | 議事設定（沒有權限的人看公開版，沒有 email）與會議列表 |
| `POST /api/council/<機關>/settings` | `council.settings.update`，`{ baseVersion, settings }` |
| `POST /api/council/<機關>/sittings` | `council.sitting.create`，`{ kind, committee?, date, time?, place?, practice? }` |
| `GET /api/council/<機關>/sittings/<id>` | 一場會議（議事人員看完整版，其他人看公開版） |
| `POST /api/council/<機關>/sittings/<id>` | 一個動作，見下表；body 一律含 `sittingId` |
| `GET /api/council/<機關>/sittings/<id>/log` | 修改紀錄（公開的只有表決與會議進度） |

POST 的 body 都是 `{ action }`，`action` 是這台裝置用 `signAction` 簽的修改。

| 動作 | body |
| --- | --- |
| `council.sitting.update` | `baseVersion`、`patch`（title、date、time、place、chair、recorder、staff、observers、items） |
| `council.sitting.publish`／`open`／`close`／`cancel` | — |
| `council.attend.set` | `person`、`status`（present、leave、absent）、`proxy?` |
| `council.attend.signin` | —（本人） |
| `council.attend.proxy` | `proxy`（空白是取消） |
| `council.observer.signin` | `name?` |
| `council.item.current` | `itemId` |
| `council.vote.open` | `itemId`、`question`、`method`、`phone` |
| `council.vote.cast` | `voteId`、`choice`、`for?`（代理時填委託人） |
| `council.vote.manual` | `voteId`、`counts?`、`ballots?`、`objection?`、`chairCast?`、`question?` |
| `council.vote.close`／`discard` | `voteId` |
| `council.vote.declare` | `voteId`、`override?: { outcome, reason }` |
| `council.vote.correct` | `voteId`、`reason`、`outcome`、`counts?` |

## 還沒做的

- 網頁（議事設定、名冊、會議與議程）：下一個 PR。
- 開會畫面、手機投票房間（每個機關固定一個）、投影畫面、議案關係文書：再下一個 PR。房間會用 WebSocket 即時推送；現在的 API 已經能投票，只是要重新讀取。
- 名冊從人事自動帶入、屆次從任期算：治理帳本搬過來後。
