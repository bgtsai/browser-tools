# browser-tools 交接

每支工具各自一個資料夾，總覽見 README.md。這裡只放「進行中」工具的目前狀態；歷史在各工具的 docs/開發紀錄.md（不要再往這裡累積，這個檔每次開工都會整份載入）。

## route-rain（RouteRain・旅途中的雨）— v1.14.3

### 目前狀態
- v1.14.3 使用者實機（Chrome）驗過：點格子飛過去後不再留錯位粗色帶 ✓、「下面沒有資料了」置中在方塊表格下 ✓、停下且滑鼠在面板上粗色帶會自己出現 ✓。
- 機制：Google 地圖改在主執行緒用 WebGL 畫（document-start 刪 OffscreenCanvas／transferControlToOffscreen），改寫它的線條 shader 換路線色；認路線看樣式貼圖的本體色（深藍紫、亮度 < 45、a ≥ 128）。粗色帶（光暈＋掃描線）只在滑鼠在面板上、地圖沒在動時畫。細節見 route-rain/docs/開發紀錄.md 與知識庫 12 號第⑥節。

### 待驗／待辦
- 交接（2026-12-10 00:0x，Route Rain_V9 串）：舊串交接時 C＝62.3 萬（伺服器實際用量）。那串後半在修 Claude 對話工具（bgtsai/claude-chat-tools v0.11～v0.13：伺服器實際用量、壓縮點 78 萬、頁首按鈕樣式），交接在那個 repo 的 CLAUDE.md；等使用者看深色主題下頁首按鈕。
- 待驗：移動中只換色、沒有粗色帶（使用者還沒看清楚）；Firefox 全部（沙箱沒有 Firefox）。
- 待辦：舊拖曳退路（原生鏡頭失敗才走到）會來回修正；只有經緯度的途經點，網址解析只算到 4 個控制點，沒查影響。

### 怎麼測
- 測試：route-rain/tests 的 test_panel／test_ribbon／test_focus／test_modes（要 `--shots DIR 腳本`）、test_route_pick、test_gl（Python＋Playwright）、test_route_mask.js／test_short_title.js（node）。**測試另成一個指令，看完沒有 FAIL 才 commit。**推送前六項檢查見知識庫 01 第⑤條；遠端常有 cwa_cache 自動 commit，推送前先 fetch 再 rebase。
- 雲端跑真的 Google 地圖：分支 rr-diag-20261209 的 route-rain/tests/lab/bisect.py（偽裝顯示卡、機車路線加 `&gl=tw`）；分支上的診斷開關不要合進 main。
- 使用者 Chrome：Claude in Chrome；不用使用者更新就能測的 robots.txt 載入法見開發紀錄 v1.13.1。使用者自己更新：Tampermonkey 圖示「檢查使用者腳本更新」。
- 測試路線一律用長的繞圈機車路線（網址見開發紀錄 v1.13.2）。
