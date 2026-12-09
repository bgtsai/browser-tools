// ==UserScript==
// @name         Route Rain — 路線降雨預報
// @namespace    https://github.com/bgtsai/browser-tools
// @version      1.14.3
// @description  在 Google Maps 路線畫面底部加一個時間軸面板，顯示沿途各點在不同出發時間下的降雨機率
// @author       bgtsai
// @match        https://www.google.com/maps*
// @icon         https://www.google.com/maps/about/images/icons/maps_512dp.png
// @connect      opendata.cwa.gov.tw
// @connect      raw.githubusercontent.com
// @connect      www.google.com
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        GM_getResourceText
// @grant        unsafeWindow
// @resource     twTowns https://raw.githubusercontent.com/bgtsai/browser-tools/main/route-rain/tw_town_boundaries_moi1140318.json
// @downloadURL  https://raw.githubusercontent.com/bgtsai/browser-tools/main/route-rain/RouteRain.user.js
// @updateURL    https://raw.githubusercontent.com/bgtsai/browser-tools/main/route-rain/RouteRain.user.js
// @run-at       document-start
// ==/UserScript==

/* eslint-disable no-unused-vars */
(function () {
    'use strict';

    // @match 用 /maps* 而不是 /maps/*：後者要求路徑必須以「/maps/」開頭（含斜線），
    // 因此 https://www.google.com/maps 與 .../maps?entry=… 都不會注入。
    // 而「先開 Google Maps、再規劃路線」的起點常常正是這兩種——
    // 一開始沒被注入，後面再怎麼改網址都沒用，因為 SPA 不會重新載入頁面，
    // @match 只在載入時判斷一次。

    // ────────────────────────────────────────────────────────────────
    // 設定常數
    // 命名用功能語意而非數值；時間一律標單位 (ms)/(sec)；排列依執行時序
    // ────────────────────────────────────────────────────────────────

    const PREFIX = 'rr';                       // 自己加到 DOM 上的 class／屬性一律加專案前綴
    const BUTTON_LABEL = '旅途中的雨';         // 注入到面板上的按鈕文字
    const BUTTON_GAP_PX = 8;                   // 注入按鈕與原「選項」之間的間距
    const CLOSE_LABEL = '關閉·回到路線';       // 面板開啟時，按鈕改成這個文字並移到「選項」的位置

    // 節點切分
    const SUBDIVIDE_SEC = 15 * 60;             // 同一鄉鎮停留超過此秒數就多切一個節點
    const FLAP_GAP_SEC = 180;                  // 同一鄉鎮兩次出現間隔在此秒數內視為同一次穿越（邊界抖動）
    const MIN_DWELL_SEC = 60;                  // 累加停留低於此秒數的鄉鎮不產生節點（切到邊角）
    const ROAD_NAME_MAX_GAP_SEC = 300;         // 節點所在 step 無路名時，前後找路名的時間差上限

    // 底部時間軸面板（v1.0.0 介面重構；數值照 mockup v3，1512×888 視窗 1:1）
    // 96 欄要一次放下：欄距 14（色塊 11＋間距 3）× 96 ＝ 1344，加地點欄 140 ＝ 1484，
    // 1512 寬的視窗扣掉右側 64 還有 1448 → 稍窄的視窗會橫捲（使用者選 A，2026-12-02）。
    // 比例照 GitHub 活躍度方格（10×10、上下左右間距 3、圓角 2）放大：上下左右間距一樣，看起來才勻稱
    // （v1.11 以前左右 1 px、上下 4 px，看起來是一條條橫線）。
    const PANEL_RIGHT_GAP_PX = 64;             // 右側讓出給 Google 的縮放鈕與街景小人
    const PANEL_TITLE_H_PX = 40;               // 標題列高度（收合時整個面板只剩這麼高）
    const PANEL_DEFAULT_H_PX = 288;            // 使用者還沒拖拉過時的面板高度
    const PANEL_MAP_MIN_PX = 80;               // 拖拉上限：面板上方至少留這麼多地圖
    const PANEL_MIN_ROWS = 3;                  // 拖拉下限：至少看得到這麼多列
    const CELL_PX = 11;                        // 色塊邊長
    const COL_PITCH_PX = 14;                   // 每欄節距（色塊＋3px 間距）
    const ROW_PITCH_PX = 14;                   // 每列節距（同欄距：四面間距一樣）
    const LABEL_W_PX = 140;                    // 左側地點欄寬度（sticky）
    const LABEL_TIME_W_PX = 36;                // 地點欄裡時間的固定寬度，靠右對齊才排得整齊
    // 標頭各層的 y。整點圓 18、15 分小點 4 都是偶數，軸線也取 2px，
    // 圓心才會落在線的正中、而且左右也對得上 12px 色塊的中心（03 第④節奇偶數原則）。
    // mockup 的軸線 1px、小點 3px 會落在半像素，這裡各加 1px。
    const PIN_Y_PX = 1;                        // 已釘住那一欄的 ▼（高 8，到 9）
    // 欄框上緣離「沿路最濕」留這麼多（v1.14.0 使用者要求：框不要剛好貼著摘要格，上面留呼吸空間）
    const COLBOX_TOP_GAP_PX = 4;
    const SUM_Y_PX = 15;                       // 「沿路最濕」摘要格：欄框上緣 11＝▼ 下緣 9＋2
    const SUM_H_PX = 11;                       // v1.14.0 改成跟格子一樣的圓角正方形（CELL_PX）
    const AXIS_Y_PX = 38;                      // 時間軸線（2px 高，中心在 39；整點圓 29～49，離摘要格 3px）
    const HOUR_DOT_PX = 20;                    // 整點圓（含白圈；18 時兩位數字只剩約 14 px 寬太擠）
    const HOUR_RING_PX = 2;                    // 整點圓外的白圈
    const QUARTER_DOT_PX = 4;                  // 15 分小點
    const HEAD_H_PX = 56;                      // 標頭總高（sticky）
    const GRID_BOTTOM_PAD_PX = 8;              // 最後一列下方的留白
    const END_ROW_H_PX = 28;                   // 最底下「下面沒有資料了」那一行（捲到底時看得出是到底了，不是卡住）
    const COLBOX_PAD_PX = 2;                   // 欄框比色塊每邊多出的寬度

    // 地圖上的路線色帶：每段外框用該級的外框色（v1.5.0 起不再墊 Google 藍外框，
    // 新配色最淺級有自己的外框色）。疊在 Google 路線上，蓋住它才不會兩條線並排。
    const RIBBON_W_PX = 10;                    // 填色寬
    // 外框寬（每邊露出 2px）。必須蓋得住底下 Google 的路線：15 級實測 Google 線約 12 px
    // （深邊 2＋填色 7～8＋深邊 2），10 px 時兩側會露深藍；再留每邊 1 px 給投影偏移 → 14（使用者看比較頁定的）
    const RIBBON_FRAME_W_PX = 14;
    const RIBBON_BLEND_PX = 36;                // 兩級交界前後共這麼長（螢幕 px）逐漸變色，不硬接
    const RIBBON_PIECE_PX = 3;                 // 交界漸變區切成這麼長的小段各自上色
    // 光暈：色帶下墊一層模糊的寬線，顏色用同色系第 3 級填色（最深那級才像發光、不像陰影）。
    // 強度跟雨勢走：第 1～4 級不透明度依序，使用者定「最強到 0.6，其他依次降」
    const RIBBON_GLOW_EXTRA_PX = 10;           // 光暈比外框寬這麼多
    const RIBBON_GLOW_BLUR_PX = 5;             // feGaussianBlur 的 stdDeviation
    const RIBBON_GLOW_ALPHA = [0.15, 0.3, 0.45, 0.6];
    // S1 掃描線：色帶上固定不動的橫向細線（每 SCAN_PITCH_PX 一條、高 1px）
    const RIBBON_SCAN_PITCH_PX = 3;
    const RIBBON_SCAN_ALPHA = 0.28;
    const RIBBON_MIN_STEP_PX = 2;              // 投影後離上一點不到這麼遠就略過，點數少一個量級
    const RIBBON_FADE_MS = 150;                // 地圖一被操作就淡出
    const MOVE_SETTLE_MS = 300;                // 地圖停下這麼久沒再動，才算移動結束（粗色帶可以開回來）
    // 拖動中網址的 @ 不更新，放開約 0.5 秒才更新（12 第④節實測）：
    // 最後一次操作後至少等這麼久，而且連續兩次輪詢網址都沒變，才重畫
    const RIBBON_IDLE_MS = 700;
    const RIBBON_POLL_MS = 200;
    const MARK_R_PX = 9;                       // 指到某格時，地圖上標出那個點的圈
    // 開啟時把整條路線移進面板上方的可見區
    const FIT_MARGIN_PX = 48;                  // 路線離可見區四邊至少留這麼多
    const FIT_MAX_ZOOM = 17;                   // 很短的路線也不拉得比這更近（跟 Google 點節點的層級一致）
    // 自動隱藏與讓位（mockup 第 5～7 區）
    const SIDEBAR_GAP_PX = 9;                  // 左側面板被打開時，底部面板左緣離展開鈕右緣（mockup：519→528）
    const CAPSULE_BOTTOM_PX = 24;              // 暫停膠囊離下緣
    const CAPSULE_LEFT_PX = 24;                // 街景畫面左下沒有「圖層」縮圖，貼左下
    const CAPSULE_LEFT_LAYERS_PX = 110;        // 地圖畫面左下有「圖層」縮圖（72＋左 24＋間距），要讓開
    // 離 Google 節點多近就吸附過去。
    //
    // 原本的做法是「避開」，現在反過來：Google 的節點是轉彎、匯流這類
    // 行車動作點，對使用者比我們中間插的取樣點更有意義，所以靠得夠近就直接改用它。
    //
    // 距離可以放得寬，因為看天氣不在乎幾百公尺——氣象資料是 3 小時一格，
    // 500 公尺就算用走的也才偏 6 分鐘，遠不足以跨格。
    // 真正的硬限制是**不能跨到別的鄉鎮**，否則會取到另一個鄉鎮的天氣，
    // 那是實質錯誤；因此同鄉鎮是必要條件，距離只是次要的門檻。
    const NODE_SNAP_M = 500;

    // ── 動畫參數 ──
    // 目標是接近原生的滑順度。先前卡頓的四個成因與對策：
    //   ① 動作被切成很多段    → 整段平移只按下／放開一次，中間持續送 move
    //   ② 每段之間等網址更新  → 先算好整段軌跡再一次播完，只在最後校正一次
    //   ③ 等速移動            → 加上 easeInOutCubic 緩動，起停自然
    //   ④ 縮放不順            → v1.11.1 起改用鍵盤 +／-（Google 原生的一級縮放動畫；以前是一串滾輪事件）
    const PAN_MIN_MS = 350;                    // 平移最短時長
    // ── 點格子把地圖移到那個點（v0.77.0 的做法，v1.4.0 搬回來）──
    // 與 Google 自己一致：實測點路線節點時，它一律縮放到整數 17.00
    //（18.03→17.00、16.17→17.00，一個往下一個往上都精準落在 17）
    const MAP_FOCUS_ZOOM = 17;                 // 點擊節點時要拉近到的縮放層級
    const PAN_MS_PER_SCREEN = 300;             // 每多移動一個畫面寬就多這麼久
    const PAN_MAX_MS = 900;                    // 平移最長時長
    const ARC_MAX_ZOOM_OUT = 10;               // 拉遠的級數上限（台北→高雄這種極遠距離需要 9 級）
    const CONVERGE_MIN_EFFECT = 0.5;           // 一次修正的實際改善量，至少要有該次拖曳量的一半；
                                               // 也用於「再點同一個節點」時判斷不必動作
    const DEAD_ZONE_PX = 50;                   // 停滯時若剩下的誤差在此範圍內，視為抖動、接受它
    // 舊的滾輪縮放實測（v1.11.0 以前）：16ms 間隔 0 級、30ms 0.256 級、50ms 以上 0.320 級——一串事件接起來不順，已換成鍵盤 +／-。
    const KEY_ZOOM_GAP_MS = 150;               // 連按 +／- 的間隔（ms）：60 會少算一級，150 實測每次都算
    // 拖曳時游標不能離開畫布，單次手勢最多只能移動約 0.4 個畫面；超過就分幾次拖。
    const DRAG_MAX_SCREENS = 0.6;              // 單次拖曳的位移上限（畫面數）；
                                               // 方向感知的按下點讓行程從 0.4 提高到 0.6
    const SAFE_PRESS_MIN_PX = 60;              // 按下點至少要離路線這麼遠，否則會被判定為拖曳路線
    const PRESS_EDGE_MARGIN_PX = 40;           // 按下點與拖曳終點都要離畫布邊緣這麼遠
    // ── 收斂 ──
    const PAN_TOLERANCE_PX = 15;               // 路線中心離可見區中心這麼近就算到位
    const SETTLE_POLL_MS = 250;                // 輪詢間隔；連續兩次相同即視為停止
    const SETTLE_TIMEOUT_MS = 3000;            // 等待上限，逾時就用當下的值繼續
    const PAN_MAX_ITERATIONS = 5;              // 修正的次數上限
    const ZOOM_TOLERANCE = 0.3;                // 縮放層級與目標差距在此範圍內即可
    const MIN_WORK_ZOOM = 5;                   // 把路線移進可見區時，拉遠的下限
    const ROUTE_CHANGE_DEBOUNCE_MS = 600;      // 路線改變後等它安定再重算（ms）
    const DEPART_STEP_MIN = 15;                // 出發時間欄距（分鐘）
    const DEPART_COLUMNS_MAX = 96;             // 欄數上限（96 欄 × 15 分 = 24 小時）
                                               // 預報涵蓋 96 小時、可排到約 370 欄，但步行模式節點多，
                                               // 格數會上萬；第一版先封頂，確認效能後再放寬
    const SIDEBAR_MAX_X_PX = 520;              // 左側面板的寬度上限；用來篩掉地圖上的搜尋框

    // 預報資料
    const FORECAST_HORIZON_HOURS = 96;         // 「未來3天」資料集實測涵蓋 96 小時
    const PLACE_CACHE_MAX = 600;               // 地點名稱快取的筆數上限；座標→名稱不會變，可放久
    const PLACE_GRID = 1e4;                    // 快取以座標取整到小數第 4 位（約 10 公尺）為鍵
    const PLACE_GAP_MS = 120;                  // 連續查詢的間隔，避免對 Google 造成突發流量
    const CACHE_TTL_MS = 30 * 60 * 1000;       // 氣象快取有效期：資料齊全且未超過此時間就直接沿用
    // 儲存鍵
    const KEY_CWA = 'cwaAuthorization';
    const KEY_CWA_CACHE = 'cwaForecastCache';
    const KEY_PLACE_CACHE = 'placeNameCache';
    const KEY_SOURCE_MODE = 'forecastSourceMode';   // 'github'（預設）｜'api'
    const KEY_PANEL_HEIGHT = 'panelHeight';         // 使用者拖拉過的面板高度（px）
    const KEY_PALETTE = 'ribbonPalette';            // 'k2'｜'m'
    const KEY_GL = 'glRibbon';                      // 色帶畫進地圖裡（實驗）；false＝不攔 Google 的繪圖

    function getSourceMode() {
        const v = GM_getValue(KEY_SOURCE_MODE, 'github');
        return v === 'api' ? 'api' : 'github';
    }

    // ────────────────────────────────────────────────────────────────
    // 依賴 Google Maps DOM 結構的選擇器，集中一處
    // 網站改版時只改這個物件。class 名稱是混淆過的，會隨版本變動——
    // 因此凡是能用「可見文字」或「結構特徵」判斷的，優先用那種方式。
    // ────────────────────────────────────────────────────────────────
    const SITE_SELECTORS = {
        panelCandidate: 'div.m6QErb.WNBkOb.XiKgde',   // 路線面板外層（量到寬 408、高 >400）
        optionsButtonText: '選項',                     // 用可見文字定位，不依賴 class
        routeRowClassHint: 'UgZKXd',                   // 單一條路線那一列
        durationClassHint: 'Fk3sm',                     // 「8 小時 44 分」
        distanceClassHint: 'ivN21e',                    // 「35.8 公里」
        // 左側面板的收合／展開鈕（2026-11-24 實測；收起後 aria-label 換成「展開」）
        sidebarCollapse: 'button[aria-label="收合側邊面板"]',
        sidebarExpand: 'button[aria-label="展開側邊面板"]',
    };

    // 縣市 → 「鄉鎮天氣預報-未來3天」dataid
    // 已與官方 swagger 端點清單核對；奇數編號為未來3天、偶數為未來1週
    const CWA_DATAID = {
        '臺北市': 'F-D0047-061', '新北市': 'F-D0047-069', '基隆市': 'F-D0047-049',
        '桃園市': 'F-D0047-005', '新竹市': 'F-D0047-053', '新竹縣': 'F-D0047-009',
        '苗栗縣': 'F-D0047-013', '臺中市': 'F-D0047-073', '彰化縣': 'F-D0047-017',
        '南投縣': 'F-D0047-021', '雲林縣': 'F-D0047-025', '嘉義市': 'F-D0047-057',
        '嘉義縣': 'F-D0047-029', '臺南市': 'F-D0047-077', '高雄市': 'F-D0047-065',
        '屏東縣': 'F-D0047-033', '宜蘭縣': 'F-D0047-001', '花蓮縣': 'F-D0047-041',
        '臺東縣': 'F-D0047-037', '澎湖縣': 'F-D0047-045', '金門縣': 'F-D0047-085',
        '連江縣': 'F-D0047-081',
    };

    // 降雨機率分級：0～20／30～40／50～60／70% 以上
    const RAIN_LEVELS = [{ maxPct: 20 }, { maxPct: 40 }, { maxPct: 60 }, { maxPct: 100 }];
    // 兩套配色（2026-11-25 使用者選定，在〔設定〕切換，預設 K2 紫）。LCh 固定色相 312／278，
    // 填色 L* 90／72／52／30、外框 L* 62／48／32／14，一級比一級重；最淺級外框取中間調。
    // 色帶、格子、圖例都從這裡取色，切換時不重算路線。
    const PALETTES = {
        // hour＝時間軸整點圓：取 Google 地標圖示的顏色（使用者截圖取色，2026-12-02）
        k2: { name: 'K2 紫', hour: '#5f249f', fill: ['#ecddf8', '#c9a0eb', '#9d5cde', '#5f249f'],
            out: ['#b57dea', '#944be2', '#6622af', '#320d5b'] },
        m: { name: 'M 藍', hour: '#284774', fill: ['#dbe2f8', '#95b1eb', '#4a7dc6', '#284774'],
            out: ['#6097ea', '#3d73bb', '#274c7f', '#0f2440'] },
    };
    const PALETTE_DEFAULT = 'k2';
    // 查不到預報：比兩套最淺級都深的灰＋斜線（使用者選 N1＋斜線），格子跟色帶共用
    const RAIN_NA_COLOR = '#c3c7cc';
    const RAIN_NA_OUT = '#9aa0a6';
    const RAIN_NA_STRIPES = 'repeating-linear-gradient(135deg,transparent 0 3px,rgba(255,255,255,.75) 3px 4px)';
    // 雷雨、大雨不是機率問題，是後果問題：機率加這麼多再查表（剛好往上一級，紫封頂）
    const RAIN_BUMP_PCT = 20;

    function getPaletteKey() {
        const v = GM_getValue(KEY_PALETTE, PALETTE_DEFAULT);
        return PALETTES[v] ? v : PALETTE_DEFAULT;
    }
    // 還沒套用過（例如還沒打開面板）就讀儲存的選擇
    const currentPalette = () => PALETTES[state.paletteKey || getPaletteKey()];
    /** 格子、摘要條、圖例共用的 class：顏色由面板根節點上的 CSS 變數決定，換配色只改變數 */
    const levelClass = rain => PREFIX + (rain ? '-l' + rain.level : '-na');
    /** 把配色寫成面板根節點上的 CSS 變數，並重畫色帶（不重算路線） */
    function applyPalette(key) {
        state.paletteKey = PALETTES[key] ? key : PALETTE_DEFAULT;
        const pal = currentPalette();
        const root = document.documentElement;
        pal.fill.forEach((v, i) => root.style.setProperty(`--${PREFIX}-f${i}`, v));
        pal.out.forEach((v, i) => root.style.setProperty(`--${PREFIX}-o${i}`, v));
        root.style.setProperty(`--${PREFIX}-hour`, pal.hour || pal.fill[3]);
        if (state.ribbon) state.ribbon.cache = null;
        drawRibbon();
    }

    const state = {
        instanceId: Math.random().toString(36).slice(2, 8),  // 區分同一支腳本的不同次載入
        active: false,
        panel: null,                // 底部面板的根元素（掛在 document.body）
        body: null,                 // 面板裡放格線或訊息的那一層
        view: null,                 // 目前畫出來的資料與互動狀態，見 render()
        collapsed: false,           // 使用者按了〔收合〕
        pinnedMs: null,             // 已釘住那一欄的出發時刻；重算後用它找回同一欄
        sidebarCollapsedByUs: false,
        needFit: false,             // 這次打開還沒把路線移進可見區
        pageMode: 'route',          // 'route'｜'place'｜'street'｜'other'，見 detectPageMode()
        autoCollapsed: false,       // 點了地圖上的地點，自動收合成標題列（不是使用者按的）
        forceShown: false,
        paletteKey: null,            // 目前配色，見 applyPalette()；null＝還沒套用，讀儲存值          // 自動隱藏期間按了暫停膠囊，硬叫回來
        sawSidebarToggle: false,    // 這次打開後看過 Google 左側面板的開關鈕（拿來當地標）
        capsule: null,              // 暫停膠囊
        layoutKey: '',              // 上次排面板時的「左側面板右緣｜視窗寬」
        ribbon: null,               // 地圖色帶的狀態，見 ensureRibbon()// Google 左側面板是我們收起來的（關閉時才展開回去）
        lastSelected: null,         // { key, names }：左側面板收著時讀不到地點名稱，同一條路線沿用上次的
        initialDataKey: '',         // 頁面載入當下的路線（停靠點＋交通方式）；只有它能用 preload 補抓
        usedCaptureAt: 0,           // 這次畫面用的是哪一份路線資料（capturedDirections.at）
        routeMismatch: '',          // 選出來的路線跟 Google 清單上選中那列對不上：不畫色帶，ⓘ 變紅
        lastRouteKey: '',
        lastRouteKeyHref: '',
        ownFetches: new Set(),      // 自己補抓的網址：它也會經過攔截器，要跳過，不然會被當成 Google 的請求
        focusSeq: 0,                // 點格子移動地圖的第幾趟；新的一趟開始，舊的就停手
        sidebarCollapseDone: false, // 這次打開已經收過 Google 左側面板（重算時不再收）
        sawIntercept: false,        // 頁面載入後攔到過 Google 自己的路線請求（之後畫面用的就不是 preload 那份）
        capturedDirections: null,   // 攔截到的 /maps/preview/directions 回應
        gToken: '',                 // Google 內部端點的 session 權杖
        routePoints: null,          // 目前顯示路線的座標，用來算出離路線夠遠的按下點
        rerunTimer: null,
        townCache: null,
    };

    const log = (...args) => console.log(`[RouteRain ${state.instanceId}]`, ...args);
    const warn = (...args) => console.warn(`[RouteRain ${state.instanceId}]`, ...args);

    // ════════════════════════════════════════════════════════════════
    // 幾何與編碼工具
    // ════════════════════════════════════════════════════════════════

    /** Google Polyline 解碼。回傳 [[lat, lon], ...] */
    function decodePolyline(str, precision) {
        const factor = Math.pow(10, precision === undefined ? 5 : precision);
        const out = [];
        let index = 0, lat = 0, lon = 0;
        while (index < str.length) {
            let result = 1, shift = 0, b;
            do {
                b = str.charCodeAt(index++) - 63 - 1;
                result += b << shift;
                shift += 5;
            } while (b >= 0x1f);
            lat += (result & 1) ? ~(result >> 1) : (result >> 1);
            result = 1; shift = 0;
            do {
                b = str.charCodeAt(index++) - 63 - 1;
                result += b << shift;
                shift += 5;
            } while (b >= 0x1f);
            lon += (result & 1) ? ~(result >> 1) : (result >> 1);
            out.push([lat / factor, lon / factor]);
        }
        return out;
    }

    /** 兩點球面距離（公尺） */
    function haversine(aLat, aLon, bLat, bLon) {
        const R = 6371000, toRad = Math.PI / 180;
        const dLat = (bLat - aLat) * toRad, dLon = (bLon - aLon) * toRad;
        const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(aLat * toRad) * Math.cos(bLat * toRad) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.asin(Math.sqrt(h));
    }

    /** 射線法：點是否在單一環內。ring 為 [[x, y], ...]，x=經度 y=緯度 */
    function pointInRing(x, y, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
                inside = !inside;
            }
        }
        return inside;
    }

    /** 點是否落在某個鄉鎮內（外環內、且不在任何內環洞裡） */
    function pointInTown(x, y, town) {
        for (const poly of town.rings) {
            if (!pointInRing(x, y, poly[0])) continue;
            let inHole = false;
            for (let h = 1; h < poly.length; h++) {
                if (pointInRing(x, y, poly[h])) { inHole = true; break; }
            }
            if (!inHole) return true;
        }
        return false;
    }

    /** 載入並解碼內建的鄉鎮界線資料（只做一次） */
    function loadTowns() {
        if (state.townCache) return state.townCache;
        let raw;
        try {
            raw = GM_getResourceText('twTowns');
        } catch (err) {
            throw new Error('讀不到內建的鄉鎮界線資料（@resource twTowns）：' + err.message);
        }
        const doc = JSON.parse(raw);
        // 把資料版本印出來。檔名要翻目錄才看得到，這樣每次執行都看得見，
        // 想確認「這份對應內政部哪一版」時不必去找檔案。
        const meta = doc._meta || {};
        log('界線資料：', meta.moi_version || '（未標版本）',
            meta.moi_date ? `（內政部 ${meta.moi_date} ／ ${meta.moi_date_roc}）` : '',
            meta.built_at ? `，${meta.built_at} 轉出` : '',
            '，', (doc.towns || []).length, '個鄉鎮');
        state.townCache = doc.towns.map(t => ({
            county: t.c,
            town: t.t,
            bbox: t.b,                                   // [minLon, minLat, maxLon, maxLat]
            // 編碼版的環是 polyline 字串，解碼後為 [lat, lon]，這裡轉成 [lon, lat]
            rings: t.e.map(poly => poly.map(enc => decodePolyline(enc, 5).map(p => [p[1], p[0]]))),
        }));
        log('界線資料載入完成，鄉鎮數', state.townCache.length);
        return state.townCache;
    }

    // ════════════════════════════════════════════════════════════════
    // 網址解析：取出停靠站與路徑控制點（依出現順序）
    // ════════════════════════════════════════════════════════════════

    /**
     * data= 段裡有兩種區塊：
     *   …!1s{PlaceID}[!2z{名稱}]!2m2!1d{lng}!2d{lat}   → 正式停靠站
     *   3m4!1m2!1d{lng}!2d{lat}!3s{id}                 → 路徑控制點（手動拖曳產生）
     *
     * 停靠站的前綴數字會浮動，而且**浮動的不只一層**：
     *   路線檢視： !1m5!1m1!1s{PlaceID}!2m2!1d…!2d…
     *   點了景點： !1m6!1m2!1s{PlaceID}!2z{名稱}!2m2!1d…!2d…
     * 早先只放寬了最外層（1m5／1m20），把 1m1 寫死，結果點到景點時
     * 六個停靠站只抓到一個，等於整條路線解析失敗。
     * 因此改為只認 1s{PlaceID} 這個核心錨點，前綴一律不管，
     * 中間的名稱段（!2z…）可有可無。
     */
    function parseRouteFromUrl(href) {
        const m = href.match(/\/data=([^?]+)/);
        if (!m) return null;
        const data = m[1];
        const items = [];
        const stopRe = /1s(0x[0-9a-f]+:0x[0-9a-f]+)(?:!2z[^!]*)?!2m2!1d(-?[\d.]+)!2d(-?[\d.]+)/g;
        const ctrlRe = /3m4!1m2!1d(-?[\d.]+)!2d(-?[\d.]+)!3s([^!]+)/g;
        let r;
        while ((r = stopRe.exec(data)) !== null) {
            items.push({ pos: r.index, kind: 'stop', lon: +r[2], lat: +r[3] });
        }
        while ((r = ctrlRe.exec(data)) !== null) {
            items.push({ pos: r.index, kind: 'via', lon: +r[1], lat: +r[2] });
        }
        items.sort((a, b) => a.pos - b.pos);
        const modeMatch = data.match(/!3e(\d+)/);
        return {
            points: items,
            urlTravelCode: modeMatch ? modeMatch[1] : null,
        };
    }

    // ════════════════════════════════════════════════════════════════
    // 從 DOM 讀「使用者實際選中的那條路線」
    // ════════════════════════════════════════════════════════════════

    function findPanel() {
        const cands = [...document.querySelectorAll('div')].filter(d => {
            const r = d.getBoundingClientRect();
            return r.height > 400 && d.className &&
                String(d.className).includes('m6QErb') && String(d.className).includes('WNBkOb');
        });
        return cands[0] || null;
    }

    function findOptionsButton() {
        // 用可見文字定位，不依賴混淆過的 class。
        // 必須排除我們自己注入的按鈕：先前用 cloneNode 時，若文字替換沒套用到，
        // 就會出現一顆文字仍是「選項」的注入按鈕，於是自己找到自己、無限疊加。
        const btns = [...document.querySelectorAll('button')];
        return btns.find(b =>
            !b.hasAttribute('data-' + PREFIX + '-btn') &&
            b.textContent.trim() === SITE_SELECTORS.optionsButtonText) || null;
    }

    /**
     * Google 畫面上選的是第幾條：寫在網址 data= 段的 !5i{n}，沒有就是第 0 條。
     * 實測（2026-11-25）：點清單第 2 條，網址多出 !5i1，Google 不重新請求、用手上那份換一條畫；
     * 回應裡 alternatives 的順序＝清單順序。所以用這個編號直接取資料，不再用距離去猜——
     * 「最佳路線」頁籤會混合交通方式，機車 5319 m 跟大眾運輸 5316 m 用距離分不出來。
     */
    function selectedIndexFromUrl(href) {
        const data = String(href).split('/data=')[1] || '';
        const m = data.split('?')[0].match(/!5i(\d+)/);
        return m ? +m[1] : 0;
    }

    /**
     * 清單上選中那一列的文字（拿來核對，不拿來挑路線）。
     * 左側面板收起後清單列仍在 DOM 裡、只是尺寸 0，文字照樣讀得到（2026-11-25 實測），
     * 所以這裡不用 findPanel()（它要求高度 > 400）。
     */
    function readSelectedRowText() {
        const rows = [...document.querySelectorAll('div[class*="' + SITE_SELECTORS.routeRowClassHint + '"]')];
        const row = rows.find(r => r.querySelectorAll('button').length >= 2);
        if (!row) return null;
        const pick = hint => {
            const el = row.querySelector('[class*="' + hint + '"]');
            return el ? el.textContent.trim() : '';
        };
        const durationText = pick(SITE_SELECTORS.durationClassHint);
        const distanceText = pick(SITE_SELECTORS.distanceClassHint);
        if (!durationText && !distanceText) return null;
        return {
            durationText, distanceText,
            durationSec: parseDurationText(durationText),
            distanceMeters: parseDistanceText(distanceText),
        };
    }

    /**
     * 選出來的路線跟清單上選中那列是不是同一條：只比距離字串。
     * 不比時間：清單的時間是 Google 另外更新的即時預估，跟路線資料常差一兩分鐘（v1.11.2 實機：資料 23／25 分、清單 22 分，
     * 重抓也一樣），比時間會讓色帶整條不畫。時程本來就照清單顯示的時間排（applyPanelTiming）——以使用者看到的為準。
     * 回傳空字串＝一致；讀不到清單列時回傳 null（無法核對）。
     */
    function routeMismatchReason(alt, row) {
        if (!row) return null;
        const reasons = [];
        if (row.distanceText && alt.distanceText && row.distanceText !== alt.distanceText) {
            reasons.push(`距離 ${alt.distanceText}／清單 ${row.distanceText}`);
        }
        return reasons.join('，');
    }

    function parseDurationText(text) {
        if (!text) return null;
        const h = text.match(/(\d+)\s*小時/);
        const mi = text.match(/(\d+)\s*分/);
        if (!h && !mi) return null;
        return (h ? +h[1] * 3600 : 0) + (mi ? +mi[1] * 60 : 0);
    }

    function parseDistanceText(text) {
        if (!text) return null;
        const km = text.match(/([\d.]+)\s*公里/);
        if (km) return Math.round(+km[1] * 1000);
        const m = text.match(/([\d.]+)\s*公尺/);
        return m ? Math.round(+m[1]) : null;
    }

    /**
     * 交通方式。
     * 尚未驗證的部分：網址裡 !3e{n} 的完整對應表我沒有權威來源
     *   （實測樣本出現過 3e9，不在常見的 0=駕車／1=單車／2=步行／3=公共運輸 之內）。
     * 因此改以「面板上被選中的交通方式頁籤」為主要判斷，並把網址代碼記進 log，
     * 累積足夠樣本後再補成對照表。查不出來時退回 DRIVE 並在畫面上標明。
     */
    // 網址 !3e{n} → Routes API travelMode。
    // 這張表只放「實測確認過」的對應，不是照抄常見說法：
    //   0 = 開車（2026-07-30 於面板顯示★開車時實測）
    // 其餘代碼還沒有樣本，留空讓它退回 DOM 判斷；每次執行都會把代碼記進 log，
    // 累積到樣本就補進來。DOM 那條路本身不乾淨（候選裡「大眾運輸」「單車」各出現兩次、
    // 還有「沒有航班」這種不是交通方式的項目），所以有網址代碼時優先用它。
    const URL_TRAVEL_CODE_MODE = {
        '0': 'DRIVE',
    };

    function detectTravelMode(urlTravelCode) {
        const byUrl = URL_TRAVEL_CODE_MODE[urlTravelCode];
        if (byUrl) {
            log('交通方式：由網址代碼 3e' + urlTravelCode + ' 判定為', byUrl);
            return { mode: byUrl, confident: true, via: '網址代碼 3e' + urlTravelCode, label: '' };
        }
        // 交通方式頁籤在面板最上方那一排（開車／大眾運輸／步行／單車…）。
        // 它不一定帶 aria-selected，實測也可能靠 class 或 aria-label 的「已選取」字樣表示，
        // 所以三種訊號都找，並把所有候選記進 log 以便後續補強判斷條件。
        // 對應到 Routes API 的 travelMode。Google Maps 提供的選項比 Routes API 支援的多，
        // 不支援的（航班、叫車）標成 null，之後直接告知使用者，不要退回 DRIVE 硬算出一張錯的表。
        const KEYWORDS = [
            [/步行|走路|walk/i, 'WALK'],
            [/機車|摩托車|two[-\s]?wheel|motorcycl/i, 'TWO_WHEELER'],
            [/自行車|單車|腳踏車|bicycl|bike|cycling/i, 'BICYCLE'],
            [/大眾運輸|公共運輸|大眾交通|轉乘|捷運|公車|transit/i, 'TRANSIT'],
            [/駕駛車輛|開車|駕車|汽車|driv/i, 'DRIVE'],
            [/航班|飛機|flight/i, null],
            [/叫車|共乘|計程車|ride|taxi/i, null],
        ];
        const cands = [...document.querySelectorAll('button,[role="tab"],[role="radio"]')]
            .map(el => ({
                el,
                label: (el.getAttribute('aria-label') || el.getAttribute('data-tooltip') || el.textContent || '').trim(),
                selected: el.getAttribute('aria-selected') === 'true' ||
                    el.getAttribute('aria-checked') === 'true' ||
                    el.getAttribute('aria-pressed') === 'true' ||
                    /selected|active/i.test(String(el.className || '')),
            }))
            .filter(x => x.label && KEYWORDS.some(([re]) => re.test(x.label)));

        log('交通方式候選：', cands.map(x => `${x.selected ? '★' : '　'}${x.label}`).join(' | ') || '（無）',
            '｜網址 3e 代碼=', urlTravelCode);

        const classify = (label, via) => {
            for (const [re, mode] of KEYWORDS) {
                if (re.test(label)) return { mode, confident: true, via, label };
            }
            return null;
        };
        const hit = cands.find(x => x.selected);
        if (hit) {
            const r = classify(hit.label, 'aria/class');
            if (r) return r;
        }
        if (cands.length === 1) {
            const r = classify(cands[0].label, '唯一候選');
            if (r) return { ...r, confident: false };
        }
        return { mode: 'DRIVE', confident: false, via: '預設值', label: '' };
    }

    // ════════════════════════════════════════════════════════════════
    // Routes API
    // ════════════════════════════════════════════════════════════════

    function gmRequest(opts) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: opts.method || 'GET',
                url: opts.url,
                headers: opts.headers || {},
                data: opts.data,
                timeout: 20000,
                onload: res => {
                    if (res.status >= 200 && res.status < 300) { resolve(res.responseText); return; }
                    reject(new Error(`HTTP ${res.status}：${String(res.responseText).slice(0, 300)}`));
                },
                onerror: () => reject(new Error('網路錯誤')),
                ontimeout: () => reject(new Error('請求逾時')),
            });
        });
    }


    // ════════════════════════════════════════════════════════════════
    // 攔截 Google Maps 自己算好的路線資料
    //
    // 為什麼不用 Routes API 重算：畫面上既然已經把路線畫出來，資料就在頁面裡。
    // 重算一次不但消耗每日配額，算出來的還不保證跟畫面上完全一致
    //（先前實測出現過「面板顯示 1 小時 16 分、算出來 46 分」的落差）。
    //
    // 攔截器必須在 document-start 就架好：實測「直接開啟已規劃好的網址」時，
    // 那個請求在頁面載入的最初期就發出（0.00s），等到 document-idle 才架就已經錯過。
    // ════════════════════════════════════════════════════════════════

    const DIRECTIONS_URL_RE = /\/maps\/preview\/directions\?/;

    /**
     * 攔到疑似路線資料時，先確認「解析得出可用路線」才收下。
     *
     * 這個端點不只回傳一種東西：點擊格子會改寫網址、觸發 Google 重新請求，
     * 而它可能回傳局部更新或另一種形態的回應。若無條件覆蓋，
     * 原本好好的那份就會被蓋掉，下次解析直接失敗。
     * 因此改成「驗證後才存」，並且永遠保留最後一份可用的。
     */
    // Google 內部端點共用的 session 權杖，格式為 !1s{token}!7e81。
    // 它在同一個頁面的多種請求裡都會出現（directions、place、log204…），
    // 所以順手從攔截器取一次即可，不必另外操作。
    const TOKEN_RE = /!1s([A-Za-z0-9_-]{16,})!7e81/;
    function keepToken(url) {
        if (state.gToken) return;
        const m = String(url).match(TOKEN_RE);
        if (m) {
            state.gToken = m[1];
            log('已取得 Google session 權杖，地點名稱查詢可用');
        }
    }

    function keepIfDirections(url, text, source) {
        keepToken(url);
        if (!url || !DIRECTIONS_URL_RE.test(String(url))) return;
        if (!text || text.length < 1000) return;
        let alts;
        try {
            alts = parseDirections(text);
        } catch (err) {
            log('攔到 directions 回應但解析不了，保留原本那份｜', err.message,
                '｜大小', (text.length / 1024).toFixed(1) + 'KB');
            return;
        }
        const usable = alts.filter(a => a.points.length > 1 && a.steps.length > 0);
        if (!usable.length) {
            log('攔到 directions 回應但沒有可用路線，保留原本那份｜大小',
                (text.length / 1024).toFixed(1) + 'KB');
            return;
        }
        // 記下這份資料屬於哪一條路線（停靠點＋交通方式）。實測 Google 先改網址、再發請求，
        // 回應到的時候網址已經是新路線了，所以用回應當下的網址。
        const dataKey = routeDataKey(location.href);
        const prev = state.capturedDirections;
        state.capturedDirections = {
            text, at: Date.now(), url: String(url), altCount: usable.length, dataKey,
            source: source || 'intercept',
        };
        if (source !== 'refetch') state.sawIntercept = true;
        log('已收下路線資料', (text.length / 1024).toFixed(1) + 'KB｜可用路線', usable.length, '條｜來源',
            source || '攔截');
        // Google 自己重新規劃（依路況更新、改了路線）時，畫面上的清單會換掉，
        // 網址卻可能完全沒變——以前只看網址，色帶就一直停在舊路線（2026-11-25 實測）。
        // 攔到同一條路線的新資料、內容又不一樣，就重算。自己補抓的不觸發，免得繞圈。
        if (source !== 'refetch' && state.active && state.body &&
            (!prev || prev.text !== text) && dataKey === routeDataKey(state.lastRouteKeyHref || '')) {
            log('攔到這條路線的新資料，重新計算');
            clearTimeout(state.rerunTimer);
            state.rerunTimer = setTimeout(rerun, ROUTE_CHANGE_DEBOUNCE_MS);
        }
    }

    /**
     * 頁面初次載入時，Google 有時用 HTML 裡的 <link rel=preload> 預先抓路線資料，
     * 網頁之後直接用那份、不再經過 fetch／XHR，攔截器就完全看不到（實測 2026-11-18，
     * 10 個途經點的機車路線：整頁只有一個 initiatorType=link 的 directions 請求）。
     * 而且那個網址帶 sig= 參數，回應是二進位（application/octet-stream），不是 JSON。
     * 實測拿掉 sig 重送同一個網址就回 JSON，內容跟 Google 自己切換交通方式時
     * 發的 XHR 完全一致（距離、時間、座標數都相同）。
     * 所以攔截器沒收到東西時，改從頁面找出那個 preload 網址、拿掉 sig 自己請求一次。
     */
    const DIRECTIONS_WAIT_MS = 3000;          // 路線改了之後等 Google 自己那份資料回來的上限（ms）
    const DIRECTIONS_POLL_MS = 200;

    /**
     * 拿「這條路線」（停靠點＋交通方式）的資料，而且是 Google 自己收到的那份。
     * 網址先變、Google 的請求後到（實測差約 1 秒），所以先等一下；
     * 只有 Google 從頁面載入後都沒再請求過（畫面用的還是 preload 那份）才自己補抓。
     */
    async function directionsFor(dataKey) {
        // 資料身分要對；或是「上次畫面用過的那份之後才攔到的新資料」也算——
        // 換交通方式、改途經點時，回應有時比網址先到，收下時記的是舊網址的身分（2026-12-09 實機：
        // 換成開車後 3:28:11 攔到新資料、3:28:12 網址才變 → 對不上 → 拿頁面載入時的舊 preload 補抓 → 跟清單對不上）
        const match = () => {
            const c = state.capturedDirections;
            if (!c) return null;
            if (c.dataKey === dataKey) return c;
            return (state.usedCaptureAt && c.at > state.usedCaptureAt && c.source !== 'refetch') ? c : null;
        };
        const until = Date.now() + DIRECTIONS_WAIT_MS;
        while (!match() && state.sawIntercept && Date.now() < until) {
            await new Promise(r => setTimeout(r, DIRECTIONS_POLL_MS));
        }
        // 等不到也補抓一次：攔到的那份可能是網址還沒有座標時收的（直接打地名開路線，網址之後才補上 data=…，
        // 資料身分不同就對不上；2026-12-09 實機：長路線開面板「還沒拿到這條路線的資料」）
        if (!match()) await refetchPreloadedDirections();
        return match();
    }

    /** 拿掉 sig 重送同一個路線網址，回傳 { text, at, url, source:'refetch' }；失敗回 null */
    async function refetchDirections(url) {
        if (!url) return null;
        try {
            const u = new URL(url, location.href);
            u.searchParams.delete('sig');
            const text = await ownFetchText(u.href);
            keepIfDirections(u.href, text, 'refetch');
            const c = state.capturedDirections;
            return c && c.text === text ? c : null;
        } catch (err) {
            log('重抓路線資料失敗｜', err.message);
            return null;
        }
    }

    /**
     * 自己補抓路線資料。用網頁的 fetch（要帶 Google 的 cookie），但它已經被我們攔截了——
     * 不跳過的話，同一份會再以「攔截」收一次，被當成 Google 自己的請求（2026-11-25 實機看到）。
     */
    async function ownFetchText(href) {
        state.ownFetches.add(href);
        try {
            const res = await pageWindow().fetch(href, { credentials: 'include' });
            return await res.text();
        } finally {
            state.ownFetches.delete(href);
        }
    }

    async function refetchPreloadedDirections() {
        const isDir = u => DIRECTIONS_URL_RE.test(String(u || ''));
        // 最新的請求先試：頁面載入時的 preload 是最初那條路線，路線改過之後再拿它會拿到舊的
        const urls = [];
        try {
            const es = performance.getEntriesByType('resource').filter(e => isDir(e.name)).sort((a, b) => b.startTime - a.startTime);
            for (const e of es) if (!urls.includes(e.name)) urls.push(e.name);
        } catch (err) { log('讀不到 performance 紀錄｜', err.message); }
        for (const h of [...document.querySelectorAll('link[href]')].map(l => l.href).filter(isDir)) if (!urls.includes(h)) urls.push(h);
        if (!urls.length) { log('頁面上找不到 preload 的路線網址'); return; }
        for (const raw of urls) {
            try {
                const u = new URL(raw, location.href);
                u.searchParams.delete('sig');
                const text = await ownFetchText(u.href);
                keepIfDirections(u.href, text, 'refetch');   // 內部會驗證能解析才收下
                if (state.capturedDirections) {
                    log('攔截器沒收到，改用頁面 preload 網址（去掉 sig）重新取得路線資料');
                    return;
                }
            } catch (err) {
                log('重抓 preload 路線網址失敗｜', err.message);
            }
        }
    }

    /** 真正的網頁 window。用了 GM_* 授權後腳本跑在沙箱裡，很多操作必須經由它才有效 */
    function pageWindow() {
        return (typeof unsafeWindow !== 'undefined' && unsafeWindow) || window;
    }

    function armInterceptors() {
        // 一旦用了任何 GM_* 授權，Tampermonkey 就會把腳本放進沙箱執行，
        // 此處的 window 是包裝過的代理物件——改它的 fetch / XMLHttpRequest
        // 只會動到沙箱自己那份副本，網頁實際使用的那份完全沒被攔到。
        // 必須改 unsafeWindow（真正的網頁 window）才有效。
        // （先前用 @grant none 的診斷腳本攔得到，是因為它本來就跑在網頁環境裡；
        //   拿那個結果推論有 grant 的腳本也會成立，是錯的。）
        const w = pageWindow();
        if (w === window) {
            warn('取不到 unsafeWindow，將在沙箱內攔截——很可能攔不到網頁自己的請求');
        }

        const XHR = w.XMLHttpRequest;
        if (XHR && XHR.prototype) {
            const origOpen = XHR.prototype.open;
            const origSend = XHR.prototype.send;
            XHR.prototype.open = function (method, url) {
                this.__rrUrl = url;
                return origOpen.apply(this, arguments);
            };
            XHR.prototype.send = function () {
                this.addEventListener('load', () => {
                    try { keepIfDirections(this.__rrUrl, this.responseText); } catch (err) { /* 非文字回應 */ }
                });
                return origSend.apply(this, arguments);
            };
        }

        const origFetch = w.fetch;
        if (typeof origFetch === 'function') {
            w.fetch = function (...args) {
                const reqUrl = String((args[0] && args[0].url) || args[0]);
                if (state.ownFetches.has(reqUrl)) return origFetch.apply(this, args);
                return origFetch.apply(this, args).then(res => {
                    // 一定要 clone：把 body 讀掉會讓網站自己拿不到資料
                    res.clone().text()
                        .then(t => keepIfDirections((args[0] && args[0].url) || args[0], t))
                        .catch(() => {});
                    return res;
                });
            };
        }
        log('攔截器已架設（XHR + fetch）｜環境=', w === window ? '沙箱（可能無效）' : 'unsafeWindow');
    }

    // ── 解析 ──
    // 結構（實測驗證過，數字路徑固定）：
    //   [0][1][r]                     第 r 條替代路線的摘要
    //     [0][2] = [公尺, "35.9 公里", 0]
    //     [0][3] = [秒,   "1 小時 13 分"]
    //     [1][0][1]                   legs 陣列，每個 leg 的 [1] 是 steps
    //       step[0][2] = [公尺, 文字, 0]
    //       step[0][3] = [秒, 文字]
    //       step[0][14]                結構化指示 token，型別碼 2 且帶旗標 1 者為路名
    //   [0][7][r]                     第 r 條路線的座標（與 [0][1] 索引對齊）
    //     [0] 緯度、[1] 經度：第一個元素是絕對值 ×1e7，其餘為差量，累加還原
    //     [4] 海拔差量（未使用）

    function accumulate(deltas) {
        let sum = 0;
        const out = new Array(deltas.length);
        for (let i = 0; i < deltas.length; i++) { sum += deltas[i]; out[i] = sum; }
        return out;
    }

    function roadNamesOf(step) {
        const tokens = (step[0] && step[0][14]) || [];
        const names = [];
        for (const t of tokens) {
            // 型別碼 2 = 文字/道路，14 = 轉彎方向；第二個元素帶旗標 1 表示這是專有名稱
            if (Array.isArray(t) && t[0] === 2 && Array.isArray(t[1]) && t[1][1] === 1) {
                names.push(t[1][0]);
            }
        }
        return names;
    }

    function parseDirections(text) {
        const body = text.replace(/^\)\]\}'\n?/, '');   // Google 慣用的防劫持前綴
        const root = JSON.parse(body);
        const alts = root[0] && root[0][1];
        const geos = root[0] && root[0][7];
        if (!Array.isArray(alts) || !Array.isArray(geos)) {
            const shape = `頂層=${Array.isArray(root) ? 'Array(' + root.length + ')' : typeof root}` +
                `，[0][1]=${Array.isArray(alts) ? 'Array(' + alts.length + ')' : typeof alts}` +
                `，[0][7]=${Array.isArray(geos) ? 'Array(' + geos.length + ')' : typeof geos}`;
            throw new Error('路線資料的結構與預期不符（' + shape + '）');
        }
        const out = [];
        for (let r = 0; r < Math.min(alts.length, geos.length); r++) {
            const summary = alts[r][0];
            // 這一層是「路段」陣列：沒有中途停靠點時只有一段，
            // 每加一個停靠點就多一段。原本只取 [0]，因此加了停靠點之後
            // 第二段以後的步驟全部漏掉——時間軸只涵蓋到第一個停靠點，
            // 後半段的節點被壓縮進那段時間裡，目的地卻用摘要的總時程，落差就露出來。
            const segments = (alts[r][1] || []).filter(s => Array.isArray(s));
            const steps = [];
            // 每段（停靠點之間）的兩種時間：[0][3] 不含路況、[0][10][0] 依路況。
            // 步驟層只有不含路況的秒數，依路況時間只到路段這一層（見 applyPanelTiming）。
            const segTimes = segments.map(seg => ({
                freeSec: (seg[0] && seg[0][3] && seg[0][3][0]) || 0,
                trafficSec: (seg[0] && seg[0][10] && seg[0][10][0] && seg[0][10][0][0]) || 0,
            }));
            // 注意：leg 的分界**不是**使用者設定的停靠點。實測只有起訖兩點的路線，
            // Google 仍會切成兩個 leg（第二個只有一步、三百多公尺，是抵達前的最後一小段）。
            // 停靠點要從網址的 data= 段取得，那裡才明確區分「停靠站」與「拖曳控制點」。
            for (let si = 0; si < segments.length; si++) {
                const seg = segments[si];
                for (const leg of (seg[1] || [])) {
                    for (const st of (leg[1] || [])) {
                        steps.push({
                            seg: si,
                            meters: (st[0] && st[0][2] && st[0][2][0]) || 0,
                            sec: (st[0] && st[0][3] && st[0][3][0]) || 0,
                            roads: roadNamesOf(st),
                        });
                    }
                }
            }
            const lat = accumulate(geos[r][0]);
            const lon = accumulate(geos[r][1]);
            const points = new Array(lat.length);
            for (let i = 0; i < lat.length; i++) points[i] = [lat[i] / 1e7, lon[i] / 1e7];
            out.push({
                points, steps,
                totalMeters: (summary[2] && summary[2][0]) || 0,
                totalSec: (summary[3] && summary[3][0]) || 0,
                distanceText: (summary[2] && summary[2][1]) || '',
                durationText: (summary[3] && summary[3][1]) || '',
                segTimes,
                // 摘要的 [10][0] 是面板顯示的依路況時間；[3] 是不含路況
                trafficSec: (summary[10] && summary[10][0] && summary[10][0][0]) || 0,
                trafficText: (summary[10] && summary[10][0] && summary[10][0][1]) || '',
            });
        }
        return out;
    }

    /**
     * 讓時程跟面板上使用者看到的時間一致。
     *
     * 回應裡同時有兩種時間：摘要 [3]（不含路況）與 [10][0]（依路況，面板通常顯示這個）。
     * 實測（2026-11-18，107 公里機車路線）：[3] = 3 小時 29 分，[10][0] = 2 小時 46 分 = 面板。
     * 不寫死用哪一種：拿面板顯示的時間去比，哪一種比較接近就用哪一種——
     * 交通方式、出發時間設定不同時，面板顯示的可能是任一種。
     *
     * 選到依路況時，步驟層沒有依路況的秒數，只有路段（停靠點之間）有，
     * 所以每段裡的步驟秒數依該段比例縮放（各段比例 0.74～0.87 不等，不能整條同一個比例）。
     * 某段沒有依路況時間時，那段沿用原本秒數。
     */
    function applyPanelTiming(alt, selected) {
        const panelSec = selected && selected.durationSec;
        let useTraffic = alt.trafficSec > 0;
        if (useTraffic && panelSec) {
            useTraffic = Math.abs(alt.trafficSec - panelSec) <= Math.abs(alt.totalSec - panelSec);
        }
        if (!useTraffic) {
            alt.timeBasis = alt.trafficSec > 0 ? '不含路況（與面板較接近）' : '不含路況（資料沒有路況時間）';
            return alt;
        }
        const steps = alt.steps.map(st => {
            const seg = alt.segTimes && alt.segTimes[st.seg];
            const ratio = seg && seg.freeSec > 0 && seg.trafficSec > 0 ? seg.trafficSec / seg.freeSec : 1;
            return { ...st, sec: st.sec * ratio };
        });
        return {
            ...alt, steps,
            totalSec: alt.trafficSec,
            durationText: alt.trafficText || alt.durationText,
            timeBasis: '依路況',
        };
    }

    // ════════════════════════════════════════════════════════════════
    // 地點名稱（反向地理編碼）
    //
    // 用 Google 自己的 /maps/preview/reveal——就是在地圖上點一下會冒出
    // 「崁腳里 / 207新北市萬里區」那個彈窗背後的端點。
    //
    // 為什麼不繼續用導航指示裡的路名：那是「某一段路的名稱」，
    // 節點所在的段落若沒有路名就得往前後借，而容忍範圍是時間（±300 秒）；
    // 開車五分鐘可以跑好幾公里，借來的路名常常離節點超過一個螢幕。
    //
    // 實測（真實路徑上 7 個取樣點）全部正確，且回應的 [0] 就是彈窗顯示的兩行：
    //   ["北28鄉道", "207新北市萬里區溪底里"]  → 主名稱 ／ 行政區
    // 座標可任意更換、不需要 cookie；唯一相依是 session 權杖。
    // ════════════════════════════════════════════════════════════════

    function revealUrl(lat, lon, token) {
        // 視野參數實測不影響結果，直接填目標座標即可
        return 'https://www.google.com/maps/preview/reveal?authuser=0&hl=zh-TW&gl=tw' +
            `&pb=!2m9!1m3!1d9403!2d${lon}!3d${lat}!2m0!3m2!1i1658!2i1000!4f13.1` +
            `!3m2!2d${lon}!3d${lat}!4m2!1s${encodeURIComponent(token)}!7e81` +
            '!5m5!2m4!1i96!2i64!3i1!4i8';
    }

    /** 回傳 { title, area }；查不到就回 null，由呼叫端決定要不要退回路名 */
    async function revealPlace(lat, lon, token) {
        const text = await gmRequest({ url: revealUrl(lat, lon, token) });
        const i = text.indexOf('[[');
        if (i < 0) return null;
        const data = JSON.parse(text.slice(i));
        const head = (data[0] || []).filter(x => typeof x === 'string' && x);
        if (!head.length) return null;
        return { title: head[0], area: head[1] || null };
    }

    function placeCacheKey(lat, lon) {
        return Math.round(lat * PLACE_GRID) + ',' + Math.round(lon * PLACE_GRID);
    }

    function loadPlaceCache() {
        try {
            const raw = GM_getValue(KEY_PLACE_CACHE, '');
            const o = raw ? JSON.parse(raw) : {};
            return (o && typeof o === 'object') ? o : {};
        } catch (err) { return {}; }
    }

    /**
     * 一次把所有節點的地點名稱查好。
     *
     * 座標到名稱的對應不會隨時間改變，所以快取可以放很久，不設有效期；
     * 只在筆數超過上限時丟掉最舊的。這讓反覆測試同一條路線幾乎不會再發出請求。
     */
    async function fillPlaceNames(nodes, onProgress) {
        if (!state.gToken) {
            log('沒有 session 權杖，略過地點名稱查詢（沿用導航指示的路名）');
            if (onProgress) onProgress(nodes.length, nodes.length);
            return { hit: 0, fetched: 0 };
        }
        const cache = loadPlaceCache();
        let hit = 0, fetched = 0, failed = 0;
        for (const n of nodes) {
            const key = placeCacheKey(n.lat, n.lon);
            if (cache[key]) {
                n.place = cache[key]; hit++;
                if (onProgress) onProgress(hit + fetched + failed, nodes.length);
                continue;
            }
            try {
                const r = await revealPlace(n.lat, n.lon, state.gToken);
                if (r) { n.place = r; cache[key] = r; fetched++; }
                else failed++;
            } catch (err) {
                failed++;
            }
            if (onProgress) onProgress(hit + fetched + failed, nodes.length);
            await wait(PLACE_GAP_MS);
        }
        // 超量時丟掉最舊的（物件的插入順序即為新舊）
        const keys = Object.keys(cache);
        if (keys.length > PLACE_CACHE_MAX) {
            for (const k of keys.slice(0, keys.length - PLACE_CACHE_MAX)) delete cache[k];
        }
        try { GM_setValue(KEY_PLACE_CACHE, JSON.stringify(cache)); } catch (err) { /* 寫入失敗不影響本次 */ }
        log('地點名稱：快取命中', hit, '／新查詢', fetched, failed ? `／查不到 ${failed}` : '');
        return { hit, fetched };
    }

    // ════════════════════════════════════════════════════════════════
    // 時間軸與節點切分
    // ════════════════════════════════════════════════════════════════

    /**
     * 把座標點與 step 資料組成時間軸。
     *
     * 資料裡沒有「第幾步對應到第幾個座標點」的索引（整包掃過確認沒有），
     * 因此改用累積距離對應：先算出每個點的累積距離，再依各 step 宣告的公尺數
     * 切出邊界，落在哪一段就用那一段的秒數線性內插。
     * 實測座標累加距離與宣告總距離誤差僅 0.01%，這個對應足夠準確。
     */
    function buildTimeline(alt) {
        const pts = alt.points;
        const cum = new Array(pts.length);
        cum[0] = 0;
        for (let i = 1; i < pts.length; i++) {
            cum[i] = cum[i - 1] + haversine(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
        }
        const geoTotal = cum[cum.length - 1] || 1;
        const declared = alt.steps.reduce((s, st) => s + st.meters, 0) || geoTotal;
        const scale = geoTotal / declared;   // 消化兩者間的微小差異

        // step 的累積邊界（已換算成「座標尺度」的公尺）
        const bounds = [0];
        const stepTimes = [0];
        for (const st of alt.steps) {
            bounds.push(bounds[bounds.length - 1] + st.meters * scale);
            stepTimes.push(stepTimes[stepTimes.length - 1] + st.sec);
        }

        const timeline = new Array(pts.length);
        let si = 0;
        for (let i = 0; i < pts.length; i++) {
            while (si < alt.steps.length - 1 && cum[i] >= bounds[si + 1]) si++;
            const segLen = bounds[si + 1] - bounds[si];
            const frac = segLen > 0 ? (cum[i] - bounds[si]) / segLen : 0;
            const sec = stepTimes[si] + Math.max(0, Math.min(1, frac)) * alt.steps[si].sec;
            timeline[i] = { sec, lat: pts[i][0], lon: pts[i][1] };
        }
        // 時間軸必須單調遞增，否則後面的二分搜尋會出錯
        for (let i = 1; i < timeline.length; i++) {
            if (timeline[i].sec < timeline[i - 1].sec) timeline[i].sec = timeline[i - 1].sec;
        }

        // 保留一道防呆：步驟與摘要若仍對不上，只記錄不臆測，
        // 免得又用一個推估模型把真正的資料問題蓋掉。
        const stepsTotal = stepTimes[stepTimes.length - 1] || 0;
        const declaredTotal = alt.totalSec || stepsTotal;
        const declaredMeters = alt.totalMeters || declared;
        if (Math.abs(declaredTotal - stepsTotal) > 60 || declared < declaredMeters * 0.9) {
            warn('步驟與摘要不一致：步驟', alt.steps.length, '個、加總',
                Math.round(declared), '公尺 /', Math.round(stepsTotal / 60), '分；',
                '摘要', Math.round(declaredMeters), '公尺 /', Math.round(declaredTotal / 60), '分');
        }

        const steps = alt.steps.map((st, k) => ({
            t0: stepTimes[k], t1: stepTimes[k + 1], roads: st.roads,
        }));
        return {
            timeline, steps,
            totalSec: alt.totalSec || stepTimes[stepTimes.length - 1],
        };
    }

    /** 在時間軸上精確內插出某個累積秒數對應的座標（不吸附到最近頂點——吸附會破壞等分性質） */
    function positionAt(timeline, sec) {
        if (!timeline.length) return null;
        if (sec <= timeline[0].sec) return { lat: timeline[0].lat, lon: timeline[0].lon };
        const last = timeline[timeline.length - 1];
        if (sec >= last.sec) return { lat: last.lat, lon: last.lon };
        let lo = 0, hi = timeline.length - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (timeline[mid].sec <= sec) lo = mid; else hi = mid;
        }
        const a = timeline[lo], b = timeline[hi];
        const f = (b.sec === a.sec) ? 0 : (sec - a.sec) / (b.sec - a.sec);
        return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
    }

    /**
     * 節點切分：
     *   1. 每進入一個新鄉鎮 → 一個節點
     *   2. 邊界抖動（來回穿越）依 FLAP_GAP_SEC 併回同一次穿越，並記錄「跨度」與「實際累加」
     *   3. 用實際累加判斷要不要留（MIN_DWELL_SEC），用跨度等分取中點
     *   等分取中點的數學性質：n=2 時節點落在 1/4 與 3/4，於是 a+c=b（a=進入到第一點、
     *   b=兩點之間、c=最後一點到離開）。這個等式可以當自我檢查用。
     */
    // 使用者自己規劃的三類位置，在表格上要標示出來
    const KIND_LABEL = { origin: '出發', waypoint: '停靠', destination: '抵達' };

    /**
     * 把時間軸切成節點。
     *
     * 基本規則是「同一鄉鎮取中點」，但**使用者自己規劃的點必須保留**——
     * 起點、目的地、以及他設定的中途停靠點。那些是他刻意選的位置，
     * 看不到就等於工具漏掉了他最在意的資訊。
     *
     * 因此切分時改成：某一小段裡若含有這類錨點，就**用錨點取代中點**；
     * 一段裡有好幾個錨點就全部保留，不合併。沒有錨點的段落才取中點。
     *
     * @param anchors [{ sec, kind }]，kind 為 origin／waypoint／destination
     */
    /**
     * 讀出使用者在路線面板上輸入的地點名稱，依 DOM 順序：起點、（停靠站…）、目的地。
     * 網址裡只有 PlaceID 沒有名稱，而使用者認得的是自己打的那串字
     * （例如「野柳女王頭 207新北市萬里區…」），不是鄉鎮名。
     */
    function readEndpointNames() {
        // 輸入框不在 findPanel() 找到的那個容器裡——那是「路線清單」面板，
        // 起點/目的地的搜尋框在它上方，屬於另一個容器。所以改為全頁掃描，
        // 再用「可見、有值、位於左側面板寬度內」篩選，並依畫面上的位置排序。
        const cands = [...document.querySelectorAll('input')]
            .map(el => ({ el, r: el.getBoundingClientRect(), v: (el.value || '').trim() }))
            .filter(o => o.v && o.r.width > 60 && o.r.height > 10 &&
                o.r.left < SIDEBAR_MAX_X_PX && o.el.offsetParent !== null);
        cands.sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
        return cands.map(o => o.v);
    }

    /** 找出時間軸上離指定座標最近的那一點的時刻——用來把停靠站對應到行程時間 */
    function nearestSecOnTimeline(timeline, lat, lon) {
        let best = null, bestD = Infinity;
        for (const p of timeline) {
            const d = (p.lat - lat) * (p.lat - lat) + (p.lon - lon) * (p.lon - lon);
            if (d < bestD) { bestD = d; best = p; }
        }
        return best ? best.sec : null;
    }

    /**
     * 把靠近 Google 節點的中途節點吸附過去，改用 Google 的節點。
     *
     * Google 在路線上畫的白色圓點就是 step 邊界（實測確認），它們是轉彎、
     * 匯流這類行車動作點，對使用者是「記憶點」；我們中間插的取樣點只是
     * 為了取天氣而等分出來的位置，本身沒有意義。靠得夠近時改用它更好，
     * 而且點下去的行為也一致（懸停就會冒出 Google 自己的資訊卡）。
     *
     * 兩個限制：
     *   ・必須同一個鄉鎮——跨了就會取到別的鄉鎮的天氣，那是實質錯誤
     *   ・多個節點吸到同一個 Google 節點時要去重，否則表格會出現重複列
     *
     * 使用者指定的起點／停靠／目的地不動。
     */
    function snapToGoogleNodes(nodes, timeline, steps, townAt) {
        if (!steps || steps.length < 2) return { snapped: 0, removed: 0 };
        const bounds = steps.slice(1).map(s => s.t0);      // 內部邊界，不含起訖
        if (!bounds.length) return { snapped: 0, removed: 0 };

        const used = new Set();
        let snapped = 0;
        for (const n of nodes) {
            if (n.kind) continue;                          // 使用者指定的位置不動
            let bestSec = null, best = Infinity;
            for (const b of bounds) {
                if (b < n.enterSec || b > n.exitSec) continue;   // 超出本鄉鎮區段就不考慮
                const p = positionAt(timeline, b);
                const d = haversine(n.lat, n.lon, p.lat, p.lon);
                if (d < best) { best = d; bestSec = b; }
            }
            if (bestSec === null || best > NODE_SNAP_M) continue;
            const p = positionAt(timeline, bestSec);
            // 同鄉鎮是硬條件：吸過去卻換了鄉鎮，天氣就取錯了。
            // townAt 由呼叫端傳入——鄉鎮查詢的資料只在 buildNodes 內建立，
            // 這裡不能直接用（先前寫成直接呼叫，執行時報 whoAt is not defined）
            const t = townAt ? townAt(p.lat, p.lon) : null;
            if (!t || t.county !== n.county || t.town !== n.town) continue;
            n.sec = bestSec;
            n.lat = p.lat;
            n.lon = p.lon;
            n.isGoogleNode = true;                         // 之後只懸停、不點擊
            n.snappedFrom = Math.round(best);
            snapped++;
        }

        // 去重：多個節點可能吸到同一個 Google 節點
        const kept = [];
        let removed = 0;
        for (const n of nodes) {
            if (n.isGoogleNode) {
                const key = Math.round(n.sec);
                if (used.has(key)) { removed++; continue; }
                used.add(key);
            }
            kept.push(n);
        }
        nodes.length = 0;
        nodes.push(...kept);
        return { snapped, removed };
    }

    function buildNodes(timeline, totalSec, anchors) {
        const towns = loadTowns();

        // 先用整條路線的 bbox 篩掉不可能命中的鄉鎮（實測 368 → 約 85 個）
        let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
        for (const p of timeline) {
            if (p.lon < minLon) minLon = p.lon;
            if (p.lon > maxLon) maxLon = p.lon;
            if (p.lat < minLat) minLat = p.lat;
            if (p.lat > maxLat) maxLat = p.lat;
        }
        const cands = towns.filter(t =>
            !(t.bbox[2] < minLon || t.bbox[0] > maxLon || t.bbox[3] < minLat || t.bbox[1] > maxLat));
        log('bbox 預篩：', towns.length, '→', cands.length);

        const whoAt = (lat, lon) => {
            for (const t of cands) {
                if (lon < t.bbox[0] || lon > t.bbox[2] || lat < t.bbox[1] || lat > t.bbox[3]) continue;
                if (pointInTown(lon, lat, t)) return t;
            }
            return null;
        };

        // 逐點判斷 → 連續同鄉鎮的區段
        const runs = [];
        for (const p of timeline) {
            const t = whoAt(p.lat, p.lon);
            if (!t) continue;
            const last = runs[runs.length - 1];
            if (last && last.county === t.county && last.town === t.town) last.t1 = p.sec;
            else runs.push({ county: t.county, town: t.town, t0: p.sec, t1: p.sec });
        }

        // 抖動合併：同一鄉鎮的多次出現，間隔在 FLAP_GAP_SEC 內就併成同一次穿越
        const byTown = new Map();
        for (const r of runs) {
            const key = r.county + '|' + r.town;
            if (!byTown.has(key)) byTown.set(key, []);
            byTown.get(key).push(r);
        }
        const presences = [];
        for (const [key, list] of byTown) {
            list.sort((a, b) => a.t0 - b.t0);
            const [county, town] = key.split('|');
            let cur = { county, town, t0: list[0].t0, t1: list[0].t1, accum: list[0].t1 - list[0].t0 };
            for (let i = 1; i < list.length; i++) {
                const r = list[i];
                if (r.t0 - cur.t1 <= FLAP_GAP_SEC) {
                    cur.t1 = Math.max(cur.t1, r.t1);
                    cur.accum += r.t1 - r.t0;
                } else {
                    presences.push(cur);
                    cur = { county, town, t0: r.t0, t1: r.t1, accum: r.t1 - r.t0 };
                }
            }
            presences.push(cur);
        }

        const kept = presences.filter(p => p.accum >= MIN_DWELL_SEC);
        const dropped = presences.filter(p => p.accum < MIN_DWELL_SEC);
        if (dropped.length) {
            log('累加停留不足 ' + MIN_DWELL_SEC + ' 秒、未產生節點：',
                dropped.map(d => `${d.county}${d.town}(${Math.round(d.accum)}s)`).join('、'));
        }
        kept.sort((a, b) => (a.t0 + a.t1) / 2 - (b.t0 + b.t1) / 2);

        const anchorList = (anchors || []).slice().sort((a, b) => a.sec - b.sec);
        const usedAnchors = new Set();
        // kind 可傳字串或整個錨點物件（後者才帶得出使用者輸入的名稱）
        const makeNode = (sec, p, part, kind) => {
            const pos = positionAt(timeline, sec);
            return {
                sec, lat: pos.lat, lon: pos.lon,
                county: p ? p.county : null, town: p ? p.town : null,
                enterSec: p ? p.t0 : sec, exitSec: p ? p.t1 : sec,
                dwellSec: p ? p.accum : 0,
                part, kind: kind ? kind.kind || kind : null,
                placeName: (kind && kind.name) || null,
                isFlap: p ? Math.abs((p.t1 - p.t0) - p.accum) > 5 : false,
            };
        };

        const nodes = [];
        for (const p of kept) {
            const span = p.t1 - p.t0;
            const n = Math.max(1, Math.floor(span / SUBDIVIDE_SEC) + 1);
            for (let k = 0; k < n; k++) {
                const segStart = p.t0 + span * k / n;
                const segEnd = p.t0 + span * (k + 1) / n;
                // 這一小段裡的錨點；最後一段要含右端點，否則目的地會落在區間外
                const inSeg = anchorList.filter(a =>
                    a.sec >= segStart && (k === n - 1 ? a.sec <= segEnd : a.sec < segEnd));
                if (inSeg.length) {
                    // 錨點取代中點，而且有幾個就保留幾個——使用者規劃的位置不合併
                    for (const a of inSeg) {
                        nodes.push(makeNode(a.sec, p, [k + 1, n], a));
                        usedAnchors.add(a);
                    }
                } else {
                    nodes.push(makeNode(p.t0 + span * (2 * k + 1) / (2 * n), p, [k + 1, n], null));
                }
            }
        }

        // 保險：落在被丟棄的鄉鎮裡、或不屬於任何鄉鎮的錨點，仍然要出現。
        // 起點特別容易走到這裡：出發座標常在建築物內或路網邊緣，
        // 逐點判斷時第一個點未必落在任何鄉鎮多邊形內。
        for (const a of anchorList) {
            if (usedAnchors.has(a)) continue;
            const pos = positionAt(timeline, a.sec);
            let t = whoAt(pos.lat, pos.lon);
            if (!t) {
                // 往後找最近一個判得出鄉鎮的點，總比顯示「未知區域」好
                for (const q of timeline) {
                    if (q.sec < a.sec) continue;
                    const cand = whoAt(q.lat, q.lon);
                    if (cand) { t = cand; break; }
                }
            }
            nodes.push(makeNode(a.sec, t ? { county: t.county, town: t.town,
                t0: a.sec, t1: a.sec, accum: 0 } : null, [1, 1], a));
            log('錨點不在任何保留的鄉鎮區段內，另外補上：', a.kind,
                Math.round(a.sec / 60), '分', t ? `（${t.county}${t.town}）` : '（查不到鄉鎮）');
        }

        nodes.sort((a, b) => a.sec - b.sec);
        nodes.townAt = whoAt;          // 供 snapToGoogleNodes 判斷吸附後是否仍在同鄉鎮
        // 起點沒出現時，要能直接看出是「錨點沒傳進來」還是「配對到哪裡去了」
        log('錨點：', (anchors || []).map(a =>
            `${a.kind}@${Math.round(a.sec / 60)}分`).join('、') || '（無）',
            '／已標記的節點：', nodes.filter(n => n.kind).map(n =>
                `${n.kind}@${Math.round(n.sec / 60)}分`).join('、') || '（無）');
        log('節點數', nodes.length, '／涵蓋鄉鎮', new Set(nodes.map(n => n.county + n.town)).size,
            '／總行程', Math.round(totalSec / 60), '分');
        return nodes;
    }

    // ════════════════════════════════════════════════════════════════
    // 路名抽取
    // ════════════════════════════════════════════════════════════════

    /**
     * 節點所在 step 若沒有路名，前後雙向找時間差最小的；相同時優先取「前」。
     *
     * 路名不再靠解析中文句子。Google 自己的資料就把指示拆成結構化 token，
     * 型別碼 2 且帶旗標者即為道路專有名稱（見 roadNamesOf）。
     * 先前用 12 條正則去比對「進入X」「繼續走X」這類句型，遇到「繼續直行」
     * 這種沒有路名的指示就抓不到，還得再寫一層驗證去過濾誤抓；現在都不需要了。
     */
    function resolveRoadName(steps, sec) {
        let idx = steps.findIndex(s => s.t0 <= sec && sec < s.t1);
        if (idx < 0) idx = steps.length - 1;
        if (idx >= 0 && steps[idx] && steps[idx].roads.length) {
            return { name: steps[idx].roads[0], borrowed: false };
        }
        let best = null;
        for (let j = 0; j < steps.length; j++) {
            if (j === idx || !steps[j].roads.length) continue;
            const gap = j < idx ? Math.max(0, sec - steps[j].t1) : Math.max(0, steps[j].t0 - sec);
            if (gap > ROAD_NAME_MAX_GAP_SEC) continue;
            const dir = j < idx ? 'before' : 'after';
            if (!best || gap < best.gap || (gap === best.gap && dir === 'before')) {
                best = { name: steps[j].roads[0], gap, dir };
            }
        }
        return best ? { name: best.name, borrowed: true } : { name: null, borrowed: false };
    }

    // ════════════════════════════════════════════════════════════════
    // 天氣 → 顏色級數
    // ════════════════════════════════════════════════════════════════

    const SEEN_WEATHER_CODES = new Set();       // 記錄實際出現過的代碼，用真實使用補完官方拿不到的完整清單

    /**
     * 一格預報 → { pop, eff, level, baseLevel, reason }（顏色由目前配色依 level 決定）；沒有機率時回 null。
     *
     * 取代 v0.x 的 severityOf()＋洋紅疊色：第二個變數疊在色相上，四級配色時
     * 一格會有 8 種顏色，在 12px 的格子上分不出來。改成「雷雨／大雨就把機率提高
     * RAIN_BUMP_PCT 再查表」，顏色只剩四種，往上一級的意思是「當成更可能淋到」。
     * 官方天氣現象代碼表拿不到完整版，所以看中文描述裡的字，不看代碼。
     */
    function rainOf(row) {
        if (!row || row.pop == null) return null;
        if (row.code) SEEN_WEATHER_CODES.add(row.code);
        const text = row.weather || '';
        const reason = text.includes('雷') ? '雷陣雨'
            : text.includes('豪雨') ? '豪雨'
            : text.includes('大雨') ? '大雨' : '';
        const pop = Math.round(row.pop / 10) * 10;
        const eff = Math.min(100, pop + (reason ? RAIN_BUMP_PCT : 0));
        const levelOf = pct => RAIN_LEVELS.findIndex(l => pct <= l.maxPct);
        const level = levelOf(eff);
        return { pop: row.pop, eff, level, baseLevel: levelOf(pop), reason };
    }

    // ════════════════════════════════════════════════════════════════
    // 中央氣象署查詢
    // ════════════════════════════════════════════════════════════════




    /**
     * 依縣市分組批次查詢。LocationName 官方標為 array<string>，可重複帶多個值，
     * 因此呼叫次數只跟「經過幾個縣市」掛勾，不隨鄉鎮數膨脹。
     * 注意：參數名大小寫敏感（LocationName／ElementName），寫成小寫開頭會靜默失效——
     * 伺服器不報錯，只是退回未篩選的完整資料。
     */
    /**
     * 一次把該縣市的完整預報取回來，不帶 timeFrom／timeTo。
     *
     * 實測（新北市 4 個區，各 5 次取中位數）：
     *   下時間段（6 小時）→  4.0 KB / 0.29 秒
     *   不下時間段（96 小時）→ 35.7 KB / 0.45 秒
     * 資料量差 8.9 倍，耗時只差 0.16 秒；一條經過 5 個縣市的路線也只多約 0.8 秒，而且只多這一次。
     *
     * 換來的是：快取一次涵蓋完整 96 小時，往後除非跑到新的鄉鎮或過了 TTL，都不必再打 API。
     * 表格的出發時間上限是 24 小時，加上行程時間仍遠在 96 小時內，全取即一次拿齊。
     *
     * 順帶消掉一整類風險：timeFrom 只要沒對齊 3 小時邊界、或帶錯時區，
     * 氣象署會靜默回傳空陣列而不報錯——不帶這個參數就不會踩到。
     */
    async function fetchForecast(auth, nodes) {
        const byCounty = new Map();
        for (const n of nodes) {
            if (!byCounty.has(n.county)) byCounty.set(n.county, new Set());
            byCounty.get(n.county).add(n.town);
        }
        const forecast = new Map();     // town → [{startMs, endMs, pop, weather, code}]
        const failures = [];

        for (const [county, townSet] of byCounty) {
            const dataid = CWA_DATAID[county];
            if (!dataid) { failures.push(`${county}（沒有對應的 dataid）`); continue; }
            const params = [...townSet].map(t => 'LocationName=' + encodeURIComponent(t)).join('&');
            const url = `https://opendata.cwa.gov.tw/api/v1/rest/datastore/${dataid}` +
                `?Authorization=${encodeURIComponent(auth)}&${params}` +
                `&ElementName=${encodeURIComponent('3小時降雨機率')}` +
                `&ElementName=${encodeURIComponent('天氣現象')}&format=JSON`;
            try {
                const json = JSON.parse(await gmRequest({ url }));
                const group = json.records && json.records.Locations && json.records.Locations[0];
                if (!group) { failures.push(`${county}（回應格式非預期）`); continue; }
                for (const loc of group.Location || []) {
                    const merged = new Map();
                    for (const el of loc.WeatherElement || []) {
                        for (const tt of el.Time || []) {
                            const key = tt.StartTime + '|' + tt.EndTime;
                            if (!merged.has(key)) {
                                merged.set(key, {
                                    startMs: Date.parse(tt.StartTime),
                                    endMs: Date.parse(tt.EndTime),
                                    pop: null, weather: null, code: null,
                                });
                            }
                            const slot = merged.get(key);
                            const v = (tt.ElementValue || [])[0] || {};
                            if (v.ProbabilityOfPrecipitation != null) slot.pop = +v.ProbabilityOfPrecipitation;
                            if (v.Weather != null) slot.weather = v.Weather;
                            if (v.WeatherCode != null) slot.code = v.WeatherCode;
                        }
                    }
                    // key 用「縣市|鄉鎮」複合字串，避免跨縣市同名鄉鎮（中山區、中正區等）互相覆蓋，
                    // 與第 1003 行 runs 分組時使用的複合 key 格式一致。
                    forecast.set(county + '|' + loc.LocationName, [...merged.values()].sort((a, b) => a.startMs - b.startMs));
                }
            } catch (err) {
                failures.push(`${county}（${err.message}）`);
            }
        }
        log('CWA 呼叫', byCounty.size, '次，取得', forecast.size, '個鄉鎮的預報');
        if (SEEN_WEATHER_CODES.size) log('本次出現的天氣現象代碼：', [...SEEN_WEATHER_CODES].join(','));
        return { forecast, failures, callCount: byCounty.size };
    }

    const GITHUB_CACHE_URL =
        'https://raw.githubusercontent.com/bgtsai/browser-tools/main/route-rain/cwa_cache.json';

    /**
     * 從 NAS/Huginn 端維護的 GitHub 快取抓整份資料。
     * towns 的 key 已經是「縣市/鄉鎮」，轉成內部統一使用的「縣市|鄉鎮」格式。
     * 不篩選路線目前用到的鄉鎮——整份抓下來存進本機快取，往後切換/調整路線
     * 只是換一次 Map 查詢，不必為了新鄉鎮再打一次 GitHub。
     */
    async function fetchForecastFromGitHub(nodes) {
        const raw = await gmRequest({ url: GITHUB_CACHE_URL });
        const json = JSON.parse(raw);
        if (!json || typeof json.towns !== 'object') {
            throw new Error('GitHub 快取格式非預期（缺少 towns）');
        }
        const forecast = new Map();
        for (const [compositeName, rows] of Object.entries(json.towns)) {
            const key = compositeName.replace('/', '|');
            forecast.set(key, rows.map(([startIso, pop, weather]) => {
                const startMs = Date.parse(startIso);
                return {
                    startMs,
                    endMs: startMs + 3 * 3600 * 1000,
                    pop: pop == null ? null : +pop,
                    weather: weather ?? null,
                    code: null,
                };
            }));
        }
        const staleList = (json._meta && json._meta.stale_this_run) || [];
        log('GitHub 快取抓取完成，', forecast.size, '個鄉鎮，最後更新於',
            json._meta && json._meta.fetched_at_tw,
            staleList.length ? `（其中 ${staleList.length} 個鄉鎮 NAS 端沿用舊資料）` : '');
        // stale_this_run 只代表 NAS 端該鄉鎮這次抓取失敗、沿用舊值，資料仍存在，
        // 不算「整體取得失敗」，不觸發 fallback 到直連 API。
        return { forecast, failures: [], callCount: 1, fetchedAtRemote: json._meta && json._meta.fetched_at_tw };
    }

    // ── 快取 ──
    // 規則：
    //   1. 每次向氣象署取資料都記下時間
    //   2. 下次先檢查「這次需要的地點與時間範圍」快取裡是否齊全
    //   3. 有缺 → 把這次需要的地點整批重新取（不補差額），並更新時間
    //   4. 沒缺 → 看時間，未超過 CACHE_TTL_MS 就直接沿用
    //
    // 之所以「有缺就整批重取」而不是只補缺的那幾個：氣象署的預報會整批更新，
    // 同一張表裡若混用不同時間點取得的資料，各列的基準會不一致。
    //
    // 但「整批重取」不等於「丟掉其他路線的資料」。舊版把整個 towns 物件覆蓋掉，
    // 結果在兩條路線之間來回切換時，每次都會把上一條的資料洗掉、每次都重打 API。
    // 因此改成逐鄉鎮各自記錄時間戳與涵蓋範圍，寫入時合併。
    // 這樣同一張表用到的鄉鎮仍然來自同一次請求（因為它們是一起重取的），
    // 不會有基準不一致的問題，但別條路線的資料得以保留。

    function loadCache() {
        try {
            const raw = GM_getValue(KEY_CWA_CACHE, '');
            if (!raw) return {};
            const obj = JSON.parse(raw);
            if (!obj || typeof obj !== 'object') return {};
            return obj.towns && obj.fetchedAt ? {} : obj;   // 舊格式直接丟棄，重新建立
        } catch (err) {
            warn('快取讀取失敗，視為沒有快取：', err.message);
            return {};
        }
    }

    /** 把本次取得的資料合併進快取，不動其他鄉鎮 */
    function saveCache(forecast) {
        const cache = loadCache();
        const at = Date.now();
        for (const [name, rows] of forecast) {
            cache[name] = { at, rows };
        }
        try {
            GM_setValue(KEY_CWA_CACHE, JSON.stringify(cache));
        } catch (err) {
            warn('快取寫入失敗（不影響本次結果）：', err.message);
        }
    }

    /**
     * 檢查快取能否滿足這次的需求。
     *
     * 改為全取之後只剩兩個條件：地點有沒有、有沒有過期。
     * 原本還有第三條「時間範圍夠不夠」，那是誤判的主因——
     * 需要的範圍會隨時間往前推移，只要跨過一格就判定不足而整批重取，
     * 但實際上同一個 3 小時格內的資料完全相同，重取毫無意義。
     * 全取讓快取一次涵蓋 96 小時，這個條件就不需要存在了。
     */
    function cacheShortfall(cache, neededKeys) {
        const now = Date.now();
        const missing = [], stale = [];
        for (const t of neededKeys) {
            const e = cache[t];
            if (!e || !e.rows || !e.rows.length) { missing.push(t); continue; }
            if (now - e.at > CACHE_TTL_MS) stale.push(t);
        }
        if (missing.length) {
            return { reason: `快取裡沒有這 ${missing.length} 個鄉鎮：` + missing.join('、') };
        }
        if (stale.length) {
            const age = Math.round((now - Math.min(...stale.map(t => cache[t].at))) / 60000);
            return { reason: `資料已過 ${age} 分鐘（上限 ${CACHE_TTL_MS / 60000} 分鐘）` };
        }
        return null;
    }

    async function getForecast(auth, nodes, onFetchStart) {
        const neededKeys = [...new Set(nodes.map(n => n.county + '|' + n.town))];
        const cache = loadCache();
        const shortfall = cacheShortfall(cache, neededKeys);

        if (!shortfall) {
            const forecast = new Map(neededKeys.map(k => [k, cache[k].rows]));
            const oldest = Math.min(...neededKeys.map(k => cache[k].at));
            log('【氣象】沿用快取，未呼叫資料來源。',
                neededKeys.length, '個鄉鎮齊全，最舊一筆為',
                Math.round((Date.now() - oldest) / 60000), '分鐘前取得');
            return { forecast, failures: [], callCount: 0, fetchedAt: oldest, fromCache: true, source: 'cache' };
        }
        log('【氣象】快取不可用，將重新取得資料。原因：' + shortfall.reason +
            '｜本次需要 ' + neededKeys.length + ' 個鄉鎮');

        const mode = getSourceMode();
        const sourceLabel = { github: 'GitHub 快取', api: '中央氣象署 API' };
        if (onFetchStart) onFetchStart(sourceLabel[mode]);

        let res, source;
        if (mode === 'github') {
            try {
                res = await fetchForecastFromGitHub(nodes);
                source = 'github';
                if (res.failures.length) throw new Error(res.failures.join('；'));
            } catch (err) {
                warn('【氣象】GitHub 來源失敗，改用直連中央氣象署 API。原因：' + err.message);
                if (onFetchStart) onFetchStart('中央氣象署 API（GitHub 失敗，改直連）');
                res = await fetchForecast(auth, nodes);
                source = 'api-fallback';
            }
        } else {
            res = await fetchForecast(auth, nodes);
            source = 'api';
        }

        if (!res.failures.length) {
            saveCache(res.forecast);
            log('【氣象】已取得資料並寫入快取（來源：' + source + '）');
        } else {
            warn('【氣象】有縣市取得失敗，不寫入快取（下次仍會重新呼叫）');
        }
        return { ...res, fetchedAt: Date.now(), fromCache: false, source };
    }

    function lookupForecast(forecast, county, town, whenMs) {
        const rows = forecast.get(county + '|' + town);
        if (!rows) return null;
        for (const r of rows) {
            if (r.startMs <= whenMs && whenMs < r.endMs) return r;
        }
        return null;
    }

    // ════════════════════════════════════════════════════════════════
    // 金鑰設定
    // ════════════════════════════════════════════════════════════════

    function getKeys() {
        // 只剩氣象署一組。路線資料改為攔截頁面自己的請求，不再需要 Google 金鑰。
        return { cwa: GM_getValue(KEY_CWA, '') };
    }

    /**
     * 金鑰設定面板。
     * 用業界慣例的密碼欄型式：輸入框右側嵌一顆眼睛按鈕、以細分隔線隔開，
     * 預設遮蔽（type=password），按下才顯示明碼。
     * 金鑰只存在 GM 儲存空間（使用者自己的瀏覽器），不會出現在腳本原始碼或 repo 裡。
     */
    function openSettings() {
        // 面板完全靠 CSS class 撐版面。從 Tampermonkey 選單呼叫時，
        // 樣式可能還沒注入過（那是在 activate 才做的），漏掉這一步的話
        // 面板會變成沒有樣式的 div 貼在 body 最上面——看不見、卻佔著版面又可以點。
        injectStyle();
        document.getElementById(PREFIX + '-modal')?.remove();
        const cur = getKeys();

        const back = document.createElement('div');
        back.id = PREFIX + '-modal';
        back.className = PREFIX + '-modal-back';

        const box = document.createElement('div');
        box.className = PREFIX + '-modal';

        const field = (labelText, hintHtml, value, name) => `
<label class="${PREFIX}-f">
  <span class="${PREFIX}-flabel">${labelText}</span>
  <span class="${PREFIX}-hint">${hintHtml}</span>
  <span class="${PREFIX}-inwrap">
    <input type="password" name="${name}" value="${(value || '').replace(/"/g, '&quot;')}"
           autocomplete="off" spellcheck="false">
    <button type="button" class="${PREFIX}-eye" data-${PREFIX}-eye aria-label="顯示或隱藏內容">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path class="${PREFIX}-eye-open" fill="currentColor"
          d="M12 5c-5 0-9 4.5-9 7s4 7 9 7 9-4.5 9-7-4-7-9-7Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.2a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6Z"/>
        <path class="${PREFIX}-eye-off" fill="currentColor" style="display:none"
          d="M3.3 4.7 4.7 3.3l16 16-1.4 1.4-3-3A10.6 10.6 0 0 1 12 19c-5 0-9-4.5-9-7 0-1.4 1.2-3.3 3.1-4.8L3.3 4.7Zm5.3 5.3A4.5 4.5 0 0 0 12 16.5c.7 0 1.4-.2 2-.5l-1.6-1.6a2.3 2.3 0 0 1-2.8-2.8L8.6 10Zm3.4-5A10.4 10.4 0 0 1 21 12a11 11 0 0 1-2.4 3.3l-1.5-1.5A9 9 0 0 0 18.9 12C18 10.6 15.4 7 12 7c-.4 0-.8 0-1.2.1L9.4 5.7c.8-.2 1.7-.3 2.6-.3Z"/>
      </svg>
    </button>
  </span>
</label>`;

        const CWA_KEY_PATTERN = /^CWA-[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

        const curMode = getSourceMode();
        // 配色選了就即時套用（預覽）；取消／Esc／點背景關掉時改回原本的
        const curPal = state.paletteKey || getPaletteKey();
        box.innerHTML = `
<div class="${PREFIX}-mtitle">設定</div>
<label class="${PREFIX}-f" style="flex-direction:row;align-items:center;gap:8px">
  <input type="checkbox" name="glRibbon" ${GM_getValue(KEY_GL, true) ? 'checked' : ''}>
  <span>色帶畫進地圖裡（實驗；在地名底下、縮放同步。改了要重新整理頁面）</span>
</label>
<div class="${PREFIX}-f">
  <span class="${PREFIX}-flabel">色帶配色</span>
  <div class="${PREFIX}-pals">${Object.entries(PALETTES).map(([k, pal]) => `
    <label class="${PREFIX}-palopt"><input type="radio" name="palette" value="${k}" ${k === curPal ? 'checked' : ''}>
      ${pal.name}<span class="${PREFIX}-palbar">${pal.fill.map((f, i) =>
        `<i style="background:${f};box-shadow:inset 0 0 0 1px ${pal.out[i]}"></i>`).join('')}</span></label>`).join('')}
  </div>
</div>
<label class="${PREFIX}-f">
  <span class="${PREFIX}-flabel">降雨資料來源</span>
  <select name="sourceMode">
    <option value="github" ${curMode === 'github' ? 'selected' : ''}>GitHub 快取（推薦，失敗自動改直連）</option>
    <option value="api" ${curMode === 'api' ? 'selected' : ''}>直連中央氣象署 API</option>
  </select>
</label>
<div class="${PREFIX}-info-zone">
  <div class="${PREFIX}-source-desc">
    <div class="${PREFIX}-source-desc-title">GitHub 快取</div>
    <div class="${PREFIX}-source-desc-body">讀取每小時更新的快取，減緩氣象署主機壓力；失敗時自動改走直連 API。</div>
  </div>
  <div class="${PREFIX}-source-desc">
    <div class="${PREFIX}-source-desc-title">直連中央氣象署 API</div>
    <div class="${PREFIX}-source-desc-body">即時查詢，需先在下方填妥授權碼。</div>
  </div>
</div>
${field('API 授權碼',
    `於中央氣象署 <a href="https://opendata.cwa.gov.tw/" target="_blank" rel="noopener">opendata.cwa.gov.tw</a> ` +
    `註冊帳號即可取得 API 授權碼<br>（格式為 <b>CWA-</b> 開頭）`,
    cur.cwa, 'cwa')}
<div class="${PREFIX}-danger-zone">
  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" class="${PREFIX}-danger-icon">
    <path fill="currentColor" d="M12 3.2 1.6 21h20.8L12 3.2Zm0 4.4 7.6 12.2H4.4L12 7.6Zm-.9 4.4h1.8v4.4h-1.8v-4.4Zm0 5.6h1.8v1.8h-1.8v-1.8Z"/>
  </svg>
  <div class="${PREFIX}-danger-text">授權碼只存在你自己的瀏覽器，不會上傳，也不會出現在腳本原始碼中。</div>
</div>
<div class="${PREFIX}-modal-warn" data-${PREFIX}-warn style="display:none"></div>
<div class="${PREFIX}-mact">
  <button type="button" class="${PREFIX}-mbtn" data-${PREFIX}-cancel>取消</button>
  <button type="button" class="${PREFIX}-mbtn ${PREFIX}-primary" data-${PREFIX}-save>儲存</button>
</div>`;

        back.appendChild(box);
        document.body.appendChild(back);
        box.querySelector('input[name="cwa"]')?.focus();

        const warnBox = box.querySelector(`[data-${PREFIX}-warn]`);
        const showWarn = msg => {
            warnBox.textContent = msg;
            warnBox.style.display = '';
        };
        const hideWarn = () => { warnBox.style.display = 'none'; };

        const close = () => {
            back.remove();
            if (state.paletteKey !== curPal) applyPalette(curPal);
        };
        box.querySelectorAll('input[name="palette"]').forEach(r =>
            r.addEventListener('change', () => applyPalette(r.value)));

        const selectEl = box.querySelector('select[name="sourceMode"]');
        let lastValidMode = curMode;
        selectEl.addEventListener('change', () => {
            if (selectEl.value === 'api') {
                const key = box.querySelector('input[name="cwa"]').value.trim();
                if (!CWA_KEY_PATTERN.test(key)) {
                    showWarn('選擇「直連 API」前，請先在下方填入正確格式的 API 授權碼（CWA-…）。');
                    selectEl.value = lastValidMode;
                    return;
                }
            }
            hideWarn();
            lastValidMode = selectEl.value;
        });

        box.addEventListener('click', ev => {
            const eye = ev.target.closest('[data-' + PREFIX + '-eye]');
            if (eye) {
                const input = eye.parentElement.querySelector('input');
                const show = input.type === 'password';
                input.type = show ? 'text' : 'password';
                eye.querySelector('.' + PREFIX + '-eye-open').style.display = show ? 'none' : '';
                eye.querySelector('.' + PREFIX + '-eye-off').style.display = show ? '' : 'none';
                return;
            }
            if (ev.target.closest('[data-' + PREFIX + '-cancel]')) { close(); return; }
            if (ev.target.closest('[data-' + PREFIX + '-save]')) {
                const get = n => box.querySelector(`input[name="${n}"]`).value.trim();
                const cwaValue = get('cwa');
                const modeValue = selectEl.value;
                if (modeValue === 'api' && !CWA_KEY_PATTERN.test(cwaValue)) {
                    showWarn(cwaValue
                        ? '授權碼格式不正確（應為 CWA- 開頭的完整格式），無法儲存。'
                        : '已選擇「直連 API」，但尚未填入授權碼，無法儲存。');
                    return;
                }
                const palValue = state.paletteKey;
                const sourceChanged = cwaValue !== (cur.cwa || '') || modeValue !== curMode;
                GM_setValue(KEY_CWA, cwaValue);
                GM_setValue(KEY_SOURCE_MODE, modeValue);
                GM_setValue(KEY_PALETTE, palValue);
                const glOn = !!box.querySelector('input[name="glRibbon"]').checked;
                if (glOn !== GM_getValue(KEY_GL, true)) {
                    GM_setValue(KEY_GL, glOn);
                    if (!glOn) glBreak('已在設定關閉');   // 立刻退回 SVG；攔截本身要重新整理才會拿掉
                }
                back.remove();
                log('設定已儲存');
                // 只換配色不重算路線（已經套用了）；資料來源或授權碼有改才重抓
                if (sourceChanged) rerun();
            }
        });
        back.addEventListener('click', ev => { if (ev.target === back) close(); });
        document.addEventListener('keydown', function esc(ev) {
            if (!back.isConnected) { document.removeEventListener('keydown', esc); return; }
            if (ev.key === 'Escape') { close(); document.removeEventListener('keydown', esc); }
        });
    }

    GM_registerMenuCommand('設定', openSettings);

    // 診斷做在腳本自己身上，不透過另一支腳本去讀 DOM 屬性——
    // 那樣多一層依賴，而那層依賴出過事（面板的探針被換掉，資料就沒人讀了）。
    GM_registerMenuCommand('複製上次定位診斷（debug）', () => {
        const logText = document.documentElement.getAttribute('data-' + PREFIX + '-log') || '';
        const lines = logText.trim().split('\n').filter(Boolean);
        const text = lines.length
            ? '=== route-rain 定位診斷 ===\n' + lines.join('\n')
            : '（還沒有診斷資料，請先打開一次「旅途中的雨」）';
        try {
            GM_setClipboard(text);
            log('診斷已複製到剪貼簿，共', lines.length, '筆');
        } catch (err) {
            // GM_setClipboard 不可用時退回可全選的視窗
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;top:10%;left:10%;width:80%;height:60%;z-index:2147483647';
            document.body.appendChild(ta);
            ta.select();
            warn('自動複製失敗，請手動 Ctrl+C 後關閉：', err.message);
        }
    });

    // ════════════════════════════════════════════════════════════════
    // 樣式
    // ════════════════════════════════════════════════════════════════

    function injectStyle() {
        if (document.getElementById(PREFIX + '-style')) return;
        const P = PREFIX;
        const css = `
/* 清空文字節點後仍會與原文疊字，代表原本的字可能來自虛擬元素的 content，
   這裡一併壓掉；另外標示啟用狀態 */
[data-${PREFIX}-btn]::before,[data-${PREFIX}-btn]::after,
[data-${PREFIX}-btn] *::before,[data-${PREFIX}-btn] *::after{content:none !important}
/* 原按鈕若是絕對定位（例如靠右釘住），複製出來的會落在同一個位置而與原按鈕重疊。
   強制回到一般流排版，並讓寬度隨文字撐開，不要沿用原本的固定寬度。 */
/* width:auto 在 display:block 的按鈕上等於撐滿整列，會整個蓋住右側原本的「選項」，
   使用者點「選項」其實點到的是我們這一顆——所以寬度必須改成隨內容收縮。 */
[data-${PREFIX}-btn]{display:inline-flex !important;align-items:center !important;
  width:fit-content !important;min-width:0 !important;max-width:none !important;
  flex:0 0 auto !important;float:none !important;white-space:nowrap !important;
  transform:none !important}
[data-${PREFIX}-btn][data-${PREFIX}-on="1"]{background:#e8f0fe;border-radius:8px}
.${PREFIX}-modal-back{position:fixed;inset:0;background:rgba(32,33,36,.45);z-index:2147483100;
  display:flex;align-items:center;justify-content:center}
.${PREFIX}-modal{background:#fff;border-radius:12px;padding:22px 24px;width:420px;max-width:92vw;
  box-shadow:0 12px 40px rgba(0,0,0,.3);font-family:inherit;color:#202124}
.${PREFIX}-mtitle{font-size:17px;font-weight:600;margin-bottom:16px}
.${PREFIX}-f{display:block;margin-bottom:16px}
.${PREFIX}-flabel{display:block;font-size:14px;font-weight:600;margin-bottom:2px}
.${PREFIX}-f select{font-size:13px;padding:8px 10px;border-radius:6px;border:1px solid #dadce0;
  width:100%;background:#fff;color:#202124;font-family:inherit}
.${PREFIX}-hint{display:block;font-size:11.5px;color:#5f6368;margin-bottom:6px;line-height:1.6;padding-left:10px}
.${PREFIX}-hint a{color:#1a73e8;text-decoration:underline}
.${PREFIX}-info-zone{border:1px solid rgba(26,115,232,.18);border-radius:8px;
  background:rgba(26,115,232,.05);padding:10px 12px;margin-bottom:20px}
.${PREFIX}-source-desc{padding-left:2px;margin-bottom:8px}
.${PREFIX}-source-desc:last-child{margin-bottom:0}
.${PREFIX}-source-desc-title{font-size:12px;font-weight:600;color:#202124;margin-bottom:1px}
.${PREFIX}-source-desc-body{font-size:11.5px;color:#5f6368;line-height:1.6;padding-left:10px}
.${PREFIX}-danger-zone{display:flex;gap:8px;align-items:flex-start;border:1px solid rgba(180,40,40,.25);
  border-radius:8px;background:rgba(180,40,40,.04);padding:10px 12px;margin-bottom:20px}
.${PREFIX}-danger-icon{color:rgba(160,40,40,.6);flex-shrink:0;margin-top:1px}
.${PREFIX}-danger-text{font-size:11.5px;color:rgba(140,60,60,.75);line-height:1.5}
.${PREFIX}-modal-warn{font-size:12.5px;color:#c5221f;background:#fce8e6;border-radius:6px;
  padding:8px 10px;margin-bottom:14px;line-height:1.5}
/* 膠囊形輸入框，右側嵌眼睛按鈕、以細分隔線隔開 */
.${PREFIX}-inwrap{display:flex;align-items:stretch;border:1px solid #dadce0;border-radius:8px;
  overflow:hidden;background:#fff}
.${PREFIX}-inwrap:focus-within{border-color:#1a73e8;box-shadow:0 0 0 1px #1a73e8}
.${PREFIX}-inwrap input{flex:1;border:0;outline:0;padding:9px 11px;font-size:13px;
  font-family:"SF Mono",Consolas,monospace;background:transparent;color:#202124;min-width:0}
.${PREFIX}-eye{border:0;border-left:1px solid #dadce0;background:transparent;cursor:pointer;
  padding:0 11px;color:#5f6368;display:flex;align-items:center}
.${PREFIX}-eye:hover{background:#f1f3f4;color:#202124}
.${PREFIX}-mact{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}
.${PREFIX}-mbtn{border:0;background:transparent;color:#1a73e8;font-size:13px;font-weight:600;
  padding:8px 16px;border-radius:6px;cursor:pointer;font-family:inherit}
.${PREFIX}-mbtn:hover{background:#f1f3f4}
.${PREFIX}-mbtn.${PREFIX}-primary{background:#1a73e8;color:#fff}
.${PREFIX}-mbtn.${PREFIX}-primary:hover{background:#1765cc}
/* ── 底部時間軸面板 ──
   掛在 document.body、fixed 定位，不進 Google 的渲染範圍（理由見 positionButton 的註解）。
   文字層次只用字級與顏色分，不用字重：很多預設字型沒有粗體，粗細差異看不出來。 */
.${P}-panel{position:fixed;left:0;bottom:0;z-index:2147482000;background:#fff;
  border-top:1px solid rgba(0,0,0,.10);border-right:1px solid rgba(0,0,0,.10);border-radius:0 8px 0 0;
  box-shadow:0 -2px 10px rgba(0,0,0,.10);display:flex;flex-direction:column;box-sizing:border-box;
  font-family:"Google Sans Text",Roboto,"Noto Sans TC",Arial,sans-serif;color:#202124}
.${P}-panel *{box-sizing:border-box}
.${P}-grip{position:absolute;top:0;left:0;right:0;height:8px;cursor:ns-resize;z-index:5;touch-action:none}
.${P}-grip::after{content:"";position:absolute;left:50%;top:3px;width:32px;height:4px;margin-left:-16px;
  border-radius:2px;background:#dadce0}
.${P}-grip:hover::after,.${P}-panel.${P}-dragging .${P}-grip::after{background:#9aa0a6}
.${P}-panel.${P}-collapsed .${P}-grip{display:none}
.${P}-title{height:${PANEL_TITLE_H_PX}px;flex:0 0 auto;display:flex;align-items:center;gap:14px;
  padding:6px 12px 0 16px;white-space:nowrap;overflow:hidden}
.${P}-name{font-size:16px;color:#202124}
.${P}-sel{font-size:14px;color:#3c4043;font-variant-numeric:tabular-nums}
.${P}-max{font-size:14px;color:#3c4043;display:inline-flex;align-items:center;gap:6px}
.${P}-max i{width:12px;height:12px;border-radius:2px;display:inline-block;box-shadow:inset 0 0 0 1px rgba(0,0,0,.12)}
.${P}-sp{flex:1}
.${P}-ib,.${P}-tb{height:28px;border-radius:14px;border:1px solid #dadce0;background:#fff;cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;padding:0;font-family:inherit;flex:0 0 auto}
.${P}-ib{width:28px;color:#5f6368}
.${P}-ib.${P}-has-warn{border-color:#d93025;color:#d93025}
.${P}-tb{width:56px;color:#1a73e8;font-size:13px}
.${P}-ib:hover,.${P}-tb:hover{background:#f1f3f4}
.${P}-ib[aria-expanded="true"]{background:#e8f0fe}
.${P}-body{flex:1;min-height:0;position:relative}
.${P}-panel.${P}-collapsed .${P}-body{display:none}
.${P}-panel.${P}-nomax .${P}-max{display:none}
.${P}-panel.${P}-tight .${P}-title{gap:8px}
.${P}-panel.${P}-nosel .${P}-sel{display:none}
.${P}-panel.${P}-autohide{display:none}
/* 暫停膠囊：自動隱藏期間浮在地圖左下角，點它叫回面板 */
.${P}-cap{position:fixed;bottom:${CAPSULE_BOTTOM_PX}px;z-index:2147482000;height:36px;padding:0 16px 0 12px;
  border-radius:18px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.3);display:none;align-items:center;gap:8px;
  font-size:14px;color:#202124;white-space:nowrap;border:0;cursor:pointer;
  font-family:"Google Sans Text",Roboto,"Noto Sans TC",Arial,sans-serif}
.${P}-cap.${P}-on{display:inline-flex}
.${P}-cap:hover{background:#f1f3f4}
.${P}-cap .${P}-pz{width:18px;height:18px;border-radius:50%;background:#e8f0fe;display:inline-flex;
  align-items:center;justify-content:center}
.${P}-cap .${P}-s{color:#5f6368}
/* overflow-anchor:none：內容一變動瀏覽器就會自己調捲動位置，地名陸續補上時會亂跳 */
.${P}-scroll{position:absolute;inset:0;overflow:auto;overscroll-behavior:contain;overflow-anchor:none}
.${P}-inner{position:relative}
.${P}-head{position:sticky;top:0;z-index:4;height:${HEAD_H_PX}px;background:#fff;display:flex}
/* 標頭左側那格：sticky 疊在標頭的 sticky 裡，橫捲時也留在左邊 */
.${P}-corner{position:sticky;left:0;z-index:3;width:${LABEL_W_PX}px;flex:0 0 ${LABEL_W_PX}px;height:100%;
  background:#fff;padding:0 8px 0 16px}
.${P}-sumlab{position:absolute;left:16px;top:${Math.floor(SUM_Y_PX + (SUM_H_PX - 16) / 2)}px;height:16px;line-height:16px;
  font-size:11px;color:#80868b}
.${P}-prog{position:absolute;left:16px;top:${AXIS_Y_PX + 1 - 8}px;height:16px;line-height:16px;
  font-size:11px;color:#80868b;font-variant-numeric:tabular-nums;transition:opacity .5s ease}
.${P}-prog.${P}-done{opacity:0}
.${P}-marks{position:absolute;left:0;top:0;height:100%}
.${P}-sum{position:absolute;top:${SUM_Y_PX}px;width:${CELL_PX}px;height:${SUM_H_PX}px;border-radius:2px;
  box-shadow:inset 0 0 0 1px rgba(0,0,0,.06)}
.${P}-axis{position:absolute;top:${AXIS_Y_PX}px;height:2px;background:#dadce0}
.${P}-hour{position:absolute;top:${AXIS_Y_PX + 1 - HOUR_DOT_PX / 2}px;width:${HOUR_DOT_PX}px;height:${HOUR_DOT_PX}px;
  box-sizing:border-box;border-radius:50%;background:var(--${P}-hour);border:${HOUR_RING_PX}px solid #fff;
  box-shadow:0 1px 3px rgba(60,64,67,.4),0 1px 1px rgba(60,64,67,.15);font-size:11px;color:#fff;letter-spacing:-.3px;
  display:flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums}
.${P}-q{position:absolute;top:${AXIS_Y_PX + 1 - QUARTER_DOT_PX / 2}px;width:${QUARTER_DOT_PX}px;
  height:${QUARTER_DOT_PX}px;border-radius:50%;background:#bdc1c6}
.${P}-pin{position:absolute;top:${PIN_Y_PX}px;width:${CELL_PX}px;height:8px;display:none;pointer-events:none}
.${P}-pin svg{display:block}
.${P}-rows{position:relative}
.${P}-row{display:flex;height:${ROW_PITCH_PX}px}
.${P}-lab{position:sticky;left:0;z-index:2;width:${LABEL_W_PX}px;flex:0 0 ${LABEL_W_PX}px;height:${ROW_PITCH_PX}px;
  padding:0 8px 0 16px;display:flex;align-items:center;gap:4px;background:#fff}
.${P}-lab.${P}-hl{background:#e8f0fe}
.${P}-p{font-size:12px;color:#3c4043;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 0;min-width:0}
.${P}-m{font-size:11px;color:#80868b;flex:0 0 ${LABEL_TIME_W_PX}px;text-align:right;white-space:nowrap;
  font-variant-numeric:tabular-nums}
.${P}-c{width:${CELL_PX}px;height:${CELL_PX}px;flex:0 0 ${CELL_PX}px;margin:${(ROW_PITCH_PX - CELL_PX) / 2}px
  ${COL_PITCH_PX - CELL_PX}px 0 0;border-radius:2px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.06)}
/* 欄框分成標頭與格線兩段：標頭是 sticky，畫成一整塊的話上下捲動時會跟標頭錯開。
   樣式是細邊＋往外的光暈（使用者看比較頁定的，粗框太雜）；兩段接縫處用 clip-path 切掉光暈，
   否則接縫會多出一道橫向的光 */
.${P}-cbh,.${P}-cbr{position:absolute;width:${CELL_PX + COLBOX_PAD_PX * 2}px;box-sizing:border-box;
  border:1px solid #202124;box-shadow:0 0 8px 2px rgba(32,33,36,.6);pointer-events:none;display:none;z-index:3}
.${P}-cbh{top:${SUM_Y_PX - COLBOX_TOP_GAP_PX}px;bottom:0;border-bottom:0;border-radius:3px 3px 0 0;
  clip-path:inset(-12px -12px 0 -12px)}
.${P}-cbr{top:0;border-top:0;border-radius:0 0 3px 3px;clip-path:inset(0 -12px -12px -12px)}
.${P}-cbh.${P}-hov,.${P}-cbr.${P}-hov{border-color:#1a73e8;box-shadow:0 0 8px 2px rgba(26,115,232,.6);z-index:4}
.${P}-end{margin-left:${LABEL_W_PX}px;height:${END_ROW_H_PX}px;line-height:${END_ROW_H_PX}px;
  text-align:center;font-size:11px;color:#9aa0a6}
.${P}-msg{padding:12px 16px;font-size:13px;color:#3c4043;line-height:1.7;white-space:pre-wrap}
.${P}-msg b{color:#1a73e8}
/* ⓘ 點開的說明：圖例與資料來源 */
.${P}-pop{position:absolute;right:12px;bottom:calc(100% + 8px);width:380px;background:#fff;border-radius:8px;
  box-shadow:0 2px 12px rgba(0,0,0,.25);padding:12px 14px;font-size:12px;color:#3c4043;line-height:1.7;display:none}
.${P}-pop.${P}-open{display:block}
.${P}-pop h4{margin:0 0 6px;font-size:14px;font-weight:400;color:#202124}
.${P}-lg{display:flex;flex-wrap:wrap;gap:4px 14px;margin-bottom:6px}
.${P}-lg span{display:inline-flex;align-items:center;gap:5px}
.${P}-lg i{width:12px;height:12px;border-radius:2px;display:inline-block;box-shadow:inset 0 0 0 1px rgba(0,0,0,.12)}
.${P}-note{font-size:11px;color:#80868b;border-top:1px solid #e8eaed;margin-top:8px;padding-top:6px}
.${P}-warn{color:#c5221f}
/* 雨勢四級與無資料：顏色是 applyPalette() 寫在根節點的 CSS 變數，換配色不用重畫格子。
   [class] 是為了壓過 .${P}-max i、.${P}-lg i 這類 (0,1,1) 的選擇器。
   格子不加外框也不加光暈（使用者看比較頁定的：外框太雜、光暈會滲到只隔 1 px 的隔壁格） */
${[0, 1, 2, 3].map(i => `[class].${P}-l${i}{background:var(--${P}-f${i});box-shadow:none}`).join('\n')}
/* 預設值：applyPalette() 會在根節點寫 inline 變數覆蓋，這裡讓還沒套用時也有顏色 */
:root{${currentPalette().fill.map((v, i) => `--${P}-f${i}:${v};--${P}-o${i}:${currentPalette().out[i]}`).join(';')};--${P}-hour:${currentPalette().hour}}
[class].${P}-na{background:${RAIN_NA_COLOR} ${RAIN_NA_STRIPES};box-shadow:none}
/* 設定裡的「色帶配色」：兩個選項各附四級小色條 */
.${PREFIX}-pals{display:flex;gap:8px}
.${PREFIX}-palopt{flex:1 1 0;display:flex;align-items:center;gap:8px;border:1px solid #dadce0;border-radius:8px;
  padding:8px 10px;cursor:pointer;font-size:14px;color:#3c4043}
.${PREFIX}-palopt:has(input:checked){border-color:#1a73e8;background:#e8f0fe}
.${PREFIX}-palopt input{margin:0}
.${PREFIX}-palbar{display:inline-flex;gap:1px;margin-left:auto}
.${PREFIX}-palbar i{width:12px;height:12px;border-radius:2px;display:inline-block}
.${PREFIX}-tip{position:fixed;z-index:2147483000;pointer-events:none;display:none;background:#202124;
  color:#fff;border-radius:8px;padding:9px 12px;font-size:12px;line-height:1.6;
  box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:300px}
.${PREFIX}-tip .${PREFIX}-k{color:#9aa0a6;display:inline-block;min-width:60px}
.${PREFIX}-ttl{font-size:14px;color:#fff;line-height:1.35;margin-bottom:2px}
/* 標籤放在名稱左側，字級與名稱相同（14px）——同級才夠醒目 */
.${PREFIX}-ttl em{display:inline-block;margin-right:8px;padding:1px 9px;border-radius:11px;
  background:rgba(138,180,248,.25);color:#aecbfa;font-size:14px;font-style:normal;white-space:nowrap}
/* 行政區是次要資訊：字小一級、亮度降下來，才有主次之分 */
.${PREFIX}-sub{font-size:11.5px;color:rgba(255,255,255,.62);line-height:1.4;margin-bottom:6px}
`;
        const el = document.createElement('style');
        el.id = PREFIX + '-style';
        el.textContent = css;
        document.head.appendChild(el);
    }

    // ════════════════════════════════════════════════════════════════
    // 按鈕注入
    // ════════════════════════════════════════════════════════════════


    /**
     * 放置按鈕。
     *
     * 關鍵限制：不能把按鈕插進 Google 自己管理的容器裡。
     * 診斷證據——按「選項」時，事件路徑是
     *   div.BunUDe > button.OcYctc > div.MlqQ3d > …
     * 路徑裡完全沒有我們的按鈕，但 currentTarget 卻等於我們的按鈕。
     * 兩者同時成立只有一種解釋：<b>我們插進去的那個 &lt;button&gt; 被 Google 的渲染器接管了</b>。
     * 它重繪那一列時看到多出來的子節點，不是移除，而是「就地重用」——
     * 把 class、屬性、內容全部改寫成它預期的「選項」按鈕，
     * 但 DOM 節點本身沒換，所以我們掛上去的事件監聽器還留著。
     * 於是那顆按鈕外觀與行為都變成「選項」，點下去卻執行我們的 toggle；
     * 我們的 data-rr-btn 屬性也被一併抹掉，難怪先前怎麼查都查不到重疊或重複。
     *
     * 因此改成：按鈕掛在 document.body、用 fixed 定位貼齊「選項」左側，
     * 完全不進入 Google 的渲染範圍，它就無從接管。代價是位置要自己維護。
     */
    function positionButton(btn, optionsBtn) {
        const r = optionsBtn.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) {
            btn.style.setProperty('display', 'none', 'important');
            return;
        }
        btn.style.setProperty('display', 'inline-flex', 'important');
        btn.style.setProperty('top', Math.round(r.top) + 'px', 'important');
        btn.style.setProperty('height', Math.round(r.height) + 'px', 'important');

        // 面板往下捲時「選項」會往上跑，按鈕跟著上去就會疊到搜尋框那一區。
        // 按鈕掛在 document.body、與 Google 面板是不同的堆疊脈絡，
        // 調 z-index 不保險（而且當初移到 body 正是為了避開它的渲染範圍）；
        // 改成把超出面板內容區上緣的部分裁掉，視覺上就是滑進上面那塊的下方。
        const panel = findPanel();
        const limit = panel ? panel.getBoundingClientRect().top : 0;
        const over = limit - r.top;
        if (over >= r.height) {
            // 整顆都在上緣之外，直接收起來
            btn.style.setProperty('display', 'none', 'important');
            return;
        }
        btn.style.setProperty('clip-path',
            over > 0 ? `inset(${Math.ceil(over)}px 0 0 0)` : 'none', 'important');
        // 開啟或關閉都固定在「選項」左邊，不蓋住它——使用者隨時能點「選項」修改路線，
        // 不需要先關掉我們的表格才能碰到它。（先前開啟時會蓋住選項模仿 Google 的
        // 「按下展開、原位變關閉」效果，但那樣使用者臨時想改路線就必須先關表格。）
        btn.style.removeProperty('min-width');
        btn.style.setProperty('background', 'transparent', 'important');
        btn.style.setProperty('left',
            Math.round(r.left - btn.offsetWidth - BUTTON_GAP_PX) + 'px', 'important');
    }

    /**
     * 以「選項」按鈕為範本，做出一顆樣式完全一致的按鈕。
     *
     * 直接沿用它的 class——class 帶著全部樣式，包含 hover、圓角、字色字重，
     * 不必逐項抄屬性，也不必去掃樣式表找 :hover 規則。三顆按鈕
     * （旅途中的雨／關閉／面板內的關閉）都用同一個範本，外觀自然一致。
     *
     * 先前不敢複製，是因為早期用 cloneNode 出過問題；但那次的真因是
     * 「插進 Google 的渲染範圍而被就地重用」，不是複製本身。
     * 現在按鈕掛在 body、又把 class 以外的屬性全部剝掉，複製結構是安全的。
     */
    function buildFromTemplate(referenceBtn, label) {
        const el = referenceBtn.cloneNode(true);
        // 只留 class：jsaction／jslog／aria-*／id 等一律移除，避免帶著別人的行為與識別
        const strip = n => {
            [...n.attributes].forEach(a => { if (a.name !== 'class') n.removeAttribute(a.name); });
        };
        strip(el);
        el.querySelectorAll('*').forEach(strip);

        // 清掉所有文字節點，再把新文字放進原本承載文字的那一層
        const refText = referenceBtn.textContent.trim();
        const holder = [...el.querySelectorAll('*')].reverse()
            .find(x => x.textContent.trim() === refText) || el;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        while (walker.nextNode()) textNodes.push(walker.currentNode);
        textNodes.forEach(n => { n.textContent = ''; });
        holder.insertBefore(document.createTextNode(label), holder.firstChild);

        el.type = 'button';
        el.setAttribute('aria-label', label);
        return el;
    }

    function ensureButton() {
        const optionsBtn = findOptionsButton();
        let btn = document.querySelector('[data-' + PREFIX + '-btn]');

        if (!optionsBtn) {
            if (btn) btn.style.setProperty('display', 'none', 'important');
            return false;
        }
        if (!btn) {
            btn = buildFromTemplate(optionsBtn, BUTTON_LABEL);
            btn.setAttribute('data-' + PREFIX + '-btn', '1');
            // 沿用了對方的 class，就可能連帶吃到它帶 !important 的定位或顯示規則。
            // 行內樣式若不加 !important 會輸給那些規則，按鈕就跑到看不見的地方。
            // 這幾項是「按鈕能不能被看到」的關鍵，一律用 important 鎖死。
            [
                ['position', 'fixed'], ['z-index', '2147483000'],
                ['display', 'inline-flex'], ['align-items', 'center'],
                ['visibility', 'visible'], ['opacity', '1'],
                ['margin', '0'], ['transform', 'none'], ['float', 'none'],
                ['inset', 'auto'], ['pointer-events', 'auto'],
            ].forEach(([k, v]) => btn.style.setProperty(k, v, 'important'));

            btn.addEventListener('click', ev => {
                ev.preventDefault();
                ev.stopPropagation();
                toggle('注入按鈕');
            }, true);

            document.body.appendChild(btn);
            log('按鈕已建立（沿用「選項」的 class）並掛在 document.body，避開 Google 的渲染範圍');
        }
        // 文字要更新時，改的是承載文字的那一層，不是整顆按鈕的 textContent
        setButtonLabel(btn, state.active ? CLOSE_LABEL : BUTTON_LABEL);
        positionButton(btn, optionsBtn);
        const br = btn.getBoundingClientRect();
        const cs = getComputedStyle(btn);
        log('按鈕狀態：文字=', JSON.stringify(btn.textContent.trim()),
            '｜rect=', Math.round(br.x) + ',' + Math.round(br.y),
            Math.round(br.width) + 'x' + Math.round(br.height),
            '｜position=', cs.position, 'display=', cs.display,
            'visibility=', cs.visibility, 'opacity=', cs.opacity,
            '｜在 body 底下=', btn.parentElement === document.body,
            '｜視窗=', innerWidth + 'x' + innerHeight);
        return true;
    }

    /** 只換文字、不動結構——直接改 textContent 會把內層的樣式節點一起清掉 */
    function setButtonLabel(btn, label) {
        const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
        let first = null;
        const rest = [];
        while (walker.nextNode()) {
            if (!first) first = walker.currentNode; else rest.push(walker.currentNode);
        }
        if (first) {
            if (first.textContent !== label) first.textContent = label;
            rest.forEach(n => { if (n.textContent) n.textContent = ''; });
        } else btn.appendChild(document.createTextNode(label));
        // 一樣也不要重寫：寫入同樣的值仍會產生一筆變動紀錄，而 boot() 有看 aria-label——
        // 每一輪都寫就變成「寫→變動→重排→寫」的無限迴圈（v1.2.0 開發時踩到）
        if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
    }

    // ════════════════════════════════════════════════════════════════
    // Google 左側面板：打開時收起、關閉時展開回去
    // ════════════════════════════════════════════════════════════════

    const isShown = el => !!el && el.getClientRects().length > 0;

    function collapseGoogleSidebar() {
        const btn = document.querySelector(SITE_SELECTORS.sidebarCollapse);
        if (!isShown(btn)) return;
        btn.click();
        state.sidebarCollapsedByUs = true;
        log('已收起 Google 左側面板');
    }

    /** 只展開我們自己收起來的；使用者自己收的不動 */
    function restoreGoogleSidebar() {
        if (!state.sidebarCollapsedByUs) return;
        state.sidebarCollapsedByUs = false;
        const btn = document.querySelector(SITE_SELECTORS.sidebarExpand);
        if (isShown(btn)) { btn.click(); log('已展開 Google 左側面板'); }
    }

    // ════════════════════════════════════════════════════════════════
    // 自動隱藏、暫停膠囊、點地點自動收合
    // ════════════════════════════════════════════════════════════════

    /**
     * 目前是哪一種畫面。判斷用網址＋地標元素兩者（12 第⑤節）：只看網址會把「同一個情境裡
     * 網址暫時換格式」誤判成離開；只看元素又分不出地點卡是「路線旁並排的」還是「另外搜尋的」。
     *   route ：路線地圖（/maps/dir/，不是街景）
     *   place ：點了地圖上的地點——Google 把「路線」和「地點卡」並排打開，路線還在地圖上
     *           （/maps/place/ 而且路線面板的「選項」還在）
     *   street：街景（網址的 @ 那段有 ,3a,）
     *   other ：其他（另外搜尋了地點、首頁…），路線不在地圖上
     */
    function detectPageMode() {
        const href = location.href;
        if (/\/@[^/]*,3a,/.test(href)) return 'street';
        const toggleBtn = document.querySelector(SITE_SELECTORS.sidebarCollapse) ||
            document.querySelector(SITE_SELECTORS.sidebarExpand);
        if (toggleBtn) state.sawSidebarToggle = true;
        // 地標：左側面板的開關鈕。只在這次打開後看過它時才要求——
        // Google 改了 aria-label 的話，寧可只靠網址，也不要整個面板永遠被藏起來
        const landmark = !state.sawSidebarToggle || !!toggleBtn;
        if (href.includes('/maps/dir/') && landmark) return 'route';
        if (href.includes('/maps/place/') && landmark && findOptionsButton()) return 'place';
        return 'other';
    }

    /** 路線還畫在地圖上（色帶才有意義） */
    const mapShowsRoute = () => state.pageMode === 'route' || state.pageMode === 'place';

    function applyPageMode(mode) {
        if (mode === state.pageMode) return;
        const prev = state.pageMode;
        state.pageMode = mode;
        state.forceShown = false;
        // 離開路線地圖：正在跑的「點格子移動地圖」作廢。只在 alive() 檢查時看畫面不夠——
        // 街景只待一下就回來的話，檢查時又是路線地圖，舊的那趟會接著拖（v1.4.0 無頭測試抓到）
        if (mode !== 'route') state.focusSeq++;
        // 點地點自動收合；回到路線自動展開（使用者自己按〔收合〕的 state.collapsed 不動）
        state.autoCollapsed = mode === 'place';
        log('畫面切換', prev, '→', mode);
        applyCollapsed();
        applyVisibility();
        drawRibbon();
    }

    function applyVisibility() {
        if (!state.panel) return;
        const hidden = !mapShowsRoute() && !state.forceShown;
        state.panel.classList.toggle(PREFIX + '-autohide', hidden);
        if (hidden) { hideTip(); toggleInfo(false); }
        const cap = ensureCapsule();
        cap.classList.toggle(PREFIX + '-on', hidden);
        // 街景左下沒有「圖層」縮圖；其他畫面有，要讓開
        cap.style.left = (state.pageMode === 'street' ? CAPSULE_LEFT_PX : CAPSULE_LEFT_LAYERS_PX) + 'px';
    }

    function ensureCapsule() {
        if (state.capsule && state.capsule.isConnected) return state.capsule;
        const P = PREFIX;
        const cap = document.createElement('button');
        cap.type = 'button';
        cap.className = P + '-cap';
        cap.title = '叫回「旅途中的雨」面板';
        cap.innerHTML = `<span class="${P}-pz"><svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">` +
            '<rect x="1" y="0" width="2" height="8" fill="#1a73e8"/><rect x="5" y="0" width="2" height="8" fill="#1a73e8"/>' +
            `</svg></span>${BUTTON_LABEL}<span class="${P}-s">・暫停</span>`;
        cap.addEventListener('click', () => {
            state.forceShown = true;
            applyVisibility();
            layoutPanel();
        });
        document.body.appendChild(cap);
        state.capsule = cap;
        return cap;
    }

    // ════════════════════════════════════════════════════════════════
    // 面板切換
    // ════════════════════════════════════════════════════════════════

    function toggle(source) {
        log('toggle 被呼叫，來源=', source || '未標示', '目前狀態=', state.active ? '開啟' : '關閉');
        if (state.active) { deactivate(); return; }
        activate();
    }

    /**
     * 路線的簽章：停靠站與控制點的座標序列，加上交通方式。
     *
     * 不用整段 data= 字串比對——那會把「跟路線無關的變動」也算成換了路線。
     * 實測：點一下地圖上的景點，Google 會導覽到該地點頁面，網址從 /maps/dir/
     * 變成 /maps/place/、data= 也多出名稱與該景點的段落，但**路線完全沒變**。
     * 拿字串比就會判定成換了路線而重算，然後因為解析不到而顯示錯誤，
     * 把原本正常的表格洗掉。
     *
     * 改看路線本身之後，視野位移、網址尾巴多出參數、切換到地點檢視，
     * 全都不會誤觸重算——只有真的改了起訖、停靠站、拖曳路徑或交通方式才會。
     */
    /** 路線資料的身分：停靠點＋交通方式。換這兩個 Google 會重新請求資料 */
    function routeDataKey(href) {
        const parsed = parseRouteFromUrl(href);
        if (!parsed || !parsed.points.length) return '';
        return parsed.points
            .map(p => `${p.kind}:${p.lat.toFixed(6)},${p.lon.toFixed(6)}`)
            .join('|') + '|3e' + (parsed.urlTravelCode || '');
    }

    /** 畫面上的路線：資料身分＋選第幾條（!5i）。點清單別條只改 !5i、不重新請求，也要重算 */
    function routeSignature(href) {
        const key = routeDataKey(href);
        return key ? key + '|5i' + selectedIndexFromUrl(href) : '';
    }

    /** 開著面板時偵測到路線改變（例如切換交通方式）就重跑一次 */
    function scheduleRerunIfRouteChanged() {
        if (!state.active || !state.body) return;
        const key = routeSignature(location.href);
        if (!key || key === state.lastRouteKey) return;
        log('偵測到路線改變，重新計算');
        state.lastRouteKey = key;
        state.lastRouteKeyHref = location.href;
        clearTimeout(state.rerunTimer);
        // 切換交通方式時網址可能連續變動幾次，等安定下來再跑，避免重複請求
        state.rerunTimer = setTimeout(rerun, ROUTE_CHANGE_DEBOUNCE_MS);
    }

    function rerun() {
        if (!state.active || !state.body) return;
        const body = state.body;
        clearBody(body);
        run(body).catch(err => {
            warn(err);
            clearBody(body);
            showMessage(body, '出錯了：' + err.message);
        });
    }

    const ICON_INFO = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">' +
        '<circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
        '<rect x="6.3" y="6" width="1.4" height="4.5" rx=".7" fill="currentColor"/>' +
        '<circle cx="7" cy="4" r=".9" fill="currentColor"/></svg>';
    const ICON_PIN = '<svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true">' +
        '<path d="M1 0h10L6 7z" fill="#202124"/></svg>';

    function buildPanel() {
        const P = PREFIX;
        const panel = document.createElement('div');
        panel.id = P + '-panel';
        panel.className = P + '-panel';
        // 滑鼠在面板上 → 地圖上的路線改畫粗色帶（光暈＋掃描線）；離開 → 只換色（地圖移動中一律只換色，見 markMapMoving）
        panel.addEventListener('pointerenter', () => { rt.hover = true; updateEmph(); });
        panel.addEventListener('pointerleave', () => { rt.hover = false; updateEmph(); });
        panel.innerHTML =
            `<div class="${P}-grip" title="拖拉調整高度"></div>` +
            `<div class="${P}-title">` +
            `<span class="${P}-name">${BUTTON_LABEL}</span>` +
            `<span class="${P}-sel"></span>` +
            `<span class="${P}-max"></span>` +
            `<span class="${P}-sp"></span>` +
            `<button type="button" class="${P}-ib" data-${P}-act="info" aria-expanded="false" ` +
            `title="圖例與資料來源">${ICON_INFO}</button>` +
            `<button type="button" class="${P}-tb" data-${P}-act="collapse">收合</button>` +
            `<button type="button" class="${P}-tb" data-${P}-act="settings">設定</button>` +
            `<button type="button" class="${P}-tb" data-${P}-act="close">關閉</button>` +
            `</div>` +
            `<div class="${P}-body"></div>` +
            `<div class="${P}-pop" role="dialog"></div>`;
        panel.addEventListener('click', ev => {
            const b = ev.target.closest('[data-' + P + '-act]');
            if (!b) return;
            const act = b.getAttribute('data-' + P + '-act');
            if (act === 'close') deactivate();
            else if (act === 'collapse') setCollapsed(!isCollapsed());
            else if (act === 'settings') openSettings();
            else if (act === 'info') toggleInfo();
        });
        bindGrip(panel);
        return panel;
    }

    function toggleInfo(force) {
        const pop = state.panel && state.panel.querySelector('.' + PREFIX + '-pop');
        const ib = state.panel && state.panel.querySelector('.' + PREFIX + '-ib');
        if (!pop || !ib) return;
        const open = force !== undefined ? force : !pop.classList.contains(PREFIX + '-open');
        pop.classList.toggle(PREFIX + '-open', open);
        ib.setAttribute('aria-expanded', String(open));
    }

    /**
     * 〔收合〕〔展開〕。看起來收著（不管是使用者收的、還是點地點自動收的）時按下去就是展開，
     * 自動收合也一併取消——使用者明確要看，就不要在他看的時候又收回去。
     */
    function setCollapsed(on) {
        state.collapsed = on;
        if (!on) state.autoCollapsed = false;
        applyCollapsed();
    }

    const isCollapsed = () => state.collapsed || state.autoCollapsed;

    function applyCollapsed() {
        if (!state.panel) return;
        const on = isCollapsed();
        state.panel.classList.toggle(PREFIX + '-collapsed', on);
        const b = state.panel.querySelector('[data-' + PREFIX + '-act="collapse"]');
        if (b) b.textContent = on ? '展開' : '收合';
        hideTip();
        layoutPanel();
    }

    /** 格線完整畫出來要多高（標題列＋標頭＋全部列＋留白） */
    function contentHeight() {
        const v = state.view;
        if (!v) return PANEL_DEFAULT_H_PX;
        return PANEL_TITLE_H_PX + HEAD_H_PX + v.nodes.length * ROW_PITCH_PX + END_ROW_H_PX + GRID_BOTTOM_PAD_PX +
            (v.scrollbarH || 0);
    }

    function heightBounds() {
        const full = contentHeight();
        const v = state.view;
        const minRows = v ? Math.min(PANEL_MIN_ROWS, v.nodes.length) : PANEL_MIN_ROWS;
        const min = Math.min(full, PANEL_TITLE_H_PX + HEAD_H_PX + minRows * ROW_PITCH_PX);
        const max = Math.max(min, Math.min(full, innerHeight - PANEL_MAP_MIN_PX));
        return { min, max };
    }

    /** 依視窗、使用者拖拉的高度、收合狀態排面板；可以重複呼叫 */
    function layoutPanel() {
        const panel = state.panel;
        if (!panel) return;
        // Google 左側面板開著（使用者自己按展開、或點了地點）：左緣讓到它的開關鈕右邊
        const left = sidebarRightEdge();
        panel.style.left = left + 'px';
        panel.style.width = Math.max(0, innerWidth - PANEL_RIGHT_GAP_PX - left) + 'px';
        fitTitle();
        if (panel.classList.contains(PREFIX + '-dragging')) return;   // 拖拉中由 bindGrip 自己設高度
        if (isCollapsed()) { panel.style.height = PANEL_TITLE_H_PX + 'px'; return; }
        // 還在顯示訊息（處理中、錯誤）時不撐高，只要訊息放得下
        if (!state.view) { panel.style.height = 'auto'; return; }
        const { min, max } = heightBounds();
        const want = GM_getValue(KEY_PANEL_HEIGHT, PANEL_DEFAULT_H_PX);
        panel.style.height = Math.round(Math.max(min, Math.min(max, want))) + 'px';
    }

    /** Google 左側面板開著時它的右緣（開關鈕右邊再空一點）；收著時回 0 */
    function sidebarRightEdge() {
        const btn = document.querySelector(SITE_SELECTORS.sidebarCollapse);
        if (!isShown(btn)) return 0;
        const r = btn.getBoundingClientRect();
        // 開關鈕在面板右緣外側。量到離譜的位置（地圖剩不到 200px）多半是量錯，不讓
        return r.right > 0 && r.right < innerWidth - PANEL_RIGHT_GAP_PX - 200 ? Math.round(r.right) + SIDEBAR_GAP_PX : 0;
    }

    /**
     * 標題列放不下時依序退讓：先藏「沿路最高」（mockup 第 7 區），再把間距從 14 縮成 8，
     * 最後才藏「出發→抵達」。名稱與按鈕一定留著——按鈕被擠出去就關不掉了。
     * （mockup 第 7 區的 496px 實際放不下「名稱＋出發→抵達＋四顆按鈕」，要縮到第三步）
     */
    function fitTitle() {
        const panel = state.panel;
        const title = panel && panel.querySelector('.' + PREFIX + '-title');
        if (!title) return;
        const steps = [PREFIX + '-nomax', PREFIX + '-tight', PREFIX + '-nosel'];
        panel.classList.remove(...steps);
        for (const cls of steps) {
            if (title.scrollWidth <= title.clientWidth) break;
            panel.classList.add(cls);
        }
    }

    function bindGrip(panel) {
        const grip = panel.querySelector('.' + PREFIX + '-grip');
        grip.addEventListener('pointerdown', ev => {
            if (ev.button !== 0) return;
            ev.preventDefault();
            grip.setPointerCapture(ev.pointerId);
            panel.classList.add(PREFIX + '-dragging');
            const startY = ev.clientY;
            const startH = panel.getBoundingClientRect().height;
            const { min, max } = heightBounds();
            let h = startH;
            const move = e => {
                h = Math.round(Math.max(min, Math.min(max, startH + (startY - e.clientY))));
                panel.style.height = h + 'px';
            };
            const up = () => {
                grip.removeEventListener('pointermove', move);
                grip.removeEventListener('pointerup', up);
                grip.removeEventListener('pointercancel', up);
                panel.classList.remove(PREFIX + '-dragging');
                // 拖到底（整張都放得下）就記成「放得下就全放」，下次換一條更長的路線也是滿的
                GM_setValue(KEY_PANEL_HEIGHT, h >= max ? 99999 : h);
            };
            grip.addEventListener('pointermove', move);
            grip.addEventListener('pointerup', up);
            grip.addEventListener('pointercancel', up);
        });
    }

    function deactivate() {
        clearTimeout(state.rerunTimer);
        const btn = document.querySelector('[data-' + PREFIX + '-btn]');
        if (btn) btn.removeAttribute('data-' + PREFIX + '-on');
        if (state.panel) state.panel.remove();
        state.panel = null;
        state.body = null;
        state.view = null;
        hideTip();
        removeRibbon();
        if (state.capsule) { state.capsule.remove(); state.capsule = null; }
        restoreGoogleSidebar();
        state.active = false;
        ensureButton();
        log('已關閉');
    }

    function activate() {
        injectStyle();
        applyPalette(getPaletteKey());
        if (!findPanel()) { alert('找不到路線面板，請先在 Google Maps 規劃好路線。'); return; }

        state.lastRouteKey = routeSignature(location.href);
        state.lastRouteKeyHref = location.href;
        state.sidebarCollapseDone = false;
        state.collapsed = false;
        state.autoCollapsed = false;
        state.forceShown = false;
        state.sawSidebarToggle = false;
        state.pageMode = 'route';
        const panel = buildPanel();
        document.body.appendChild(panel);
        state.panel = panel;
        state.body = panel.querySelector('.' + PREFIX + '-body');
        state.view = null;
        state.active = true;
        state.needFit = true;
        layoutPanel();
        const btn = document.querySelector('[data-' + PREFIX + '-btn]');
        if (btn) btn.setAttribute('data-' + PREFIX + '-on', '1');
        ensureButton();
        rerun();
    }

    function clearBody(wrap) {
        wrap.innerHTML = '';
        if (wrap === state.body) { state.view = null; hideTip(); layoutPanel(); }
    }

    function showMessage(wrap, html) {
        const d = document.createElement('div');
        d.className = PREFIX + '-msg';
        d.innerHTML = html;
        wrap.appendChild(d);
        if (wrap === state.body) layoutPanel();
    }

    // ════════════════════════════════════════════════════════════════
    // 主流程
    // ════════════════════════════════════════════════════════════════

    async function run(wrap) {
        const routeKey = routeSignature(location.href);
        const keys = getKeys();
        const sourceMode = getSourceMode();
        if (sourceMode === 'api' && !keys.cwa) {
            showMessage(wrap,
                '目前設定為「直連中央氣象署 API」，但還沒設定授權碼。<br><br>' +
                '到 opendata.cwa.gov.tw 免費註冊即可取得，格式為 <b>CWA-…</b><br>' +
                '路線資料直接取自頁面，不需要 Google 金鑰。<br><br>' +
                '授權碼只會存在你自己的瀏覽器裡，不會出現在腳本原始碼中。<br><br>' +
                '請從 Tampermonkey 選單的「設定」填入，或按下方按鈕；也可以改選 GitHub 快取來源，不需要授權碼。');
            const openBtn = document.createElement('button');
            openBtn.className = PREFIX + '-mbtn ' + PREFIX + '-primary';
            openBtn.textContent = '開啟設定';
            openBtn.style.margin = '0 12px';
            openBtn.addEventListener('click', () => { injectStyle(); openSettings(); });
            wrap.appendChild(openBtn);
            return;
        }

        // 中間各階段統一顯示「處理中」，唯獨向氣象署取資料時換成專屬訊息——
        // 這樣畫面上出現那行字，就等於「這次真的動用了氣象署 API」，可以直接用來判斷有沒有走快取
        showMessage(wrap, '處理中…');
        const parsed = parseRouteFromUrl(location.href);
        if (!parsed || parsed.points.length < 2) {
            clearBody(wrap);
            showMessage(wrap, '從網址讀不到路線。請確認已經規劃好路線（網址裡要有 <code>/data=</code> 那一段）。');
            return;
        }
        // 左側面板收著時讀不到地點名稱（尺寸是 0），同一條路線（停靠點＋交通方式）沿用上次讀到的
        const dataKey = routeDataKey(location.href);
        const cachedSel = state.lastSelected && state.lastSelected.key === dataKey ? state.lastSelected : null;
        const index = selectedIndexFromUrl(location.href);
        const modeInfo = detectTravelMode(parsed.urlTravelCode);
        log('網址解析：停靠站/控制點共', parsed.points.length, '個；網址選中第', index, '條（!5i）');
        if (modeInfo.mode === null) {
            clearBody(wrap);
            showMessage(wrap, `目前選的交通方式（<b>${modeInfo.label || '未知'}</b>）` +
                'Routes API 不支援，無法計算沿途座標與時間。<br><br>' +
                '可用的有：開車、機車、單車、步行、大眾運輸。');
            return;
        }

        clearBody(wrap);
        showMessage(wrap, '處理中…');
        let data = await directionsFor(dataKey);
        if (!data) {
            clearBody(wrap);
            showMessage(wrap,
                '還沒拿到這條路線的資料。\n\n' +
                '本工具直接讀取 Google Maps 自己算好的路線，不另外呼叫 API，' +
                '因此必須在 Google 取得路線時就在場。\n\n' +
                '請重新整理頁面後再按一次；若剛安裝或更新腳本，也需要重新整理。');
            return;
        }
        // 不能先濾掉不可用的再取編號：編號對的是 Google 清單的順序
        let all = parseDirections(data.text);
        let chosen = all[index];
        if (!chosen || chosen.points.length < 2 || !chosen.steps.length) {
            clearBody(wrap);
            showMessage(wrap, chosen
                ? `Google 選中的這條（第 ${index + 1} 條）沒有沿途路段資料，例如大眾運輸，算不出沿途的雨。`
                : `Google 選中第 ${index + 1} 條，但路線資料裡只有 ${all.length} 條，請重新整理頁面後再試。`);
            return;
        }
        // 核對：Google 清單上選中那列的距離與時間要跟這條一樣；對不上就不畫色帶（寧可不畫，也不畫錯的）
        const row = readSelectedRowText();
        let mismatch = routeMismatchReason(chosen, row);
        if (mismatch) {
            // 手上的資料可能比 Google 畫面舊（它換清單時不一定經過我們看得到的請求）：
            // 用同一個網址重抓一次「現在」的規劃，再核對一次
            log('選中的路線跟清單對不上（', mismatch, '），重抓一次再核對');
            const fresh = await refetchDirections(data.url);
            const again = fresh && parseDirections(fresh.text)[index];
            if (again && again.points.length > 1 && again.steps.length &&
                routeMismatchReason(again, row) === '') {
                data = fresh; all = parseDirections(fresh.text); chosen = again; mismatch = '';
            }
        }
        state.routeMismatch = mismatch || '';
        state.usedCaptureAt = data.at;
        if (mismatch) log('選中的路線跟清單對不上：', mismatch);
        const matchNote = `網址選中第 ${index + 1} 條（共 ${all.length} 條）` +
            (mismatch === null ? '，清單讀不到、未核對' : mismatch ? `，跟清單對不上（${mismatch}）` : '，跟清單一致');
        const alt = applyPanelTiming(chosen, row);
        log('時間依據：', alt.timeBasis, '｜總時程', Math.round(alt.totalSec / 60), '分',
            row && row.durationText ? `｜清單 ${row.durationText}` : '');

        state.routePoints = alt.points;   // 供計算安全按下點
        const { timeline, steps, totalSec } = buildTimeline(alt);
        if (!timeline.length) throw new Error('Routes API 回傳的路徑沒有可用的座標');
        // 起點、使用者設定的停靠點、目的地——這三類是使用者自己規劃的位置，
        // 一定要出現在表格裡，不能因為「取中點」而被略過
        let names = readEndpointNames();
        if (!names.length && cachedSel) names = cachedSel.names;
        state.lastSelected = { key: dataKey, names };
        // 資料都讀完了才收 Google 的左側面板：收起後路線面板尺寸變 0，起訖名稱讀不到（2026-11-24 實測）。
        // 只在按開「旅途中的雨」後的第一次收：之後的重算多半是使用者打開左側面板選別條路線觸發的，
        // 再收回去他就得重開一次（2026-11-25 實機，使用者決定）
        if (!state.sidebarCollapseDone) {
            state.sidebarCollapseDone = true;
            collapseGoogleSidebar();
        }
        if (names.length) {
            log('面板讀到的地點名稱：', names.join(' ／ '));
        } else {
            log('讀不到地點名稱。頁面上所有可見輸入框：',
                [...document.querySelectorAll('input')]
                    .filter(el => el.offsetParent !== null)
                    .map(el => {
                        const r = el.getBoundingClientRect();
                        return `[${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x` +
                            `${Math.round(r.height)}] "${(el.value || '').slice(0, 20)}"`;
                    }).join('　') || '（一個都沒有）');
        }
        const anchors = [{ sec: 0, kind: 'origin', name: names[0] || null }];
        // 中途停靠站取自網址：kind==='stop' 才是使用者加的停靠點，
        // 'via' 是拖曳路線產生的控制點，不算。首尾兩個 stop 是起點與目的地，排除。
        const stops = parsed.points.filter(p => p.kind === 'stop').slice(1, -1);
        stops.forEach((s, i) => {
            const sec = nearestSecOnTimeline(timeline, s.lat, s.lon);
            if (sec !== null) anchors.push({ sec, kind: 'waypoint', name: names[i + 1] || null });
        });
        // 時間軸已在 buildTimeline 拉伸對齊，終點即為總時程
        anchors.push({
            sec: totalSec, kind: 'destination',
            name: names.length > 1 ? names[names.length - 1] : null,
        });
        const nodes = buildNodes(timeline, totalSec, anchors);
        const snap = snapToGoogleNodes(nodes, timeline, steps, nodes.townAt);
        if (snap.snapped || snap.removed) {
            log('吸附到 Google 節點：', snap.snapped, '個中途節點改用 Google 的節點' +
                (snap.removed ? `，並移除 ${snap.removed} 個重複` : ''));
        }
        if (!nodes.length) {
            clearBody(wrap);
            showMessage(wrap, '這條路線沒有落在台灣任何鄉鎮界線內，目前只支援台灣本島與外島的路線。');
            return;
        }
        for (const n of nodes) {
            const r = resolveRoadName(steps, n.sec);
            n.road = r.name;
            n.roadBorrowed = r.borrowed;


        }

        // 出發時間欄：從現在往後對齊到 DEPART_STEP_MIN 的整數倍，到預報上限為止
        const now = new Date();
        const first = new Date(now.getTime());
        first.setSeconds(0, 0);
        first.setMinutes(Math.ceil(first.getMinutes() / DEPART_STEP_MIN) * DEPART_STEP_MIN);
        const horizonEnd = new Date(now.getTime() + FORECAST_HORIZON_HOURS * 3600 * 1000);
        const departures = [];
        for (let t = first.getTime(); t + totalSec * 1000 <= horizonEnd.getTime();
            t += DEPART_STEP_MIN * 60 * 1000) {
            departures.push(new Date(t));
            if (departures.length >= DEPART_COLUMNS_MAX) break;
        }
        if (!departures.length) {
            clearBody(wrap);
            showMessage(wrap, '這條路線的行程時間超過預報可涵蓋的範圍（' +
                FORECAST_HORIZON_HOURS + ' 小時），無法產生時間軸。');
            return;
        }

        clearBody(wrap);
        const lastArrive = new Date(departures[departures.length - 1].getTime() + totalSec * 1000);
        const { forecast, failures, callCount, fetchedAt, fromCache, source } =
            await getForecast(keys.cwa, nodes,
                (sourceLabel) => { clearBody(wrap); showMessage(wrap, `正在向${sourceLabel}取得降雨預報…`); });

        log('即將繪製的前 3 列：', nodes.slice(0, 3).map(n =>
            `+${Math.round(n.sec / 60)}分 ${n.county || '?'}${n.town || '?'}` +
            `${n.kind ? '[' + n.kind + ']' : ''}`).join('　│　'),
            '／總列數', nodes.length);
        clearBody(wrap);
        render(wrap, {
            nodes, departures, forecast, totalSec, timeline,
            meta: {
                matchNote,
                timeBasis: alt.timeBasis,
                routeDistanceMeters: alt.totalMeters,
                capturedAt: state.capturedDirections.at,
                mode: modeInfo,
                selected: row,
                callCount,
                failures,
                fetchedAt,
                fromCache,
                source,
                altCount: all.length,
            },
        });
        // 格線先出現，地點名稱在背景陸續補上——36 個節點要十幾秒，
        // 讓使用者盯著「處理中」等那麼久沒有必要。名稱寫進節點物件，
        // 每補一批就重寫地點欄的文字（只動文字，不重畫格子）。
        const view = state.view;
        // 每次打開只移一次：之後換路線重算時，使用者多半正在看地圖的某一處
        if (state.needFit) {
            state.needFit = false;
            fitRouteIntoView().catch(err => warn('移動地圖失敗：', err.message));
        }
        const prog = wrap.querySelector('.' + PREFIX + '-prog');
        if (prog) prog.textContent = `地名 0／${nodes.length}`;
        fillPlaceNames(nodes, (done, total) => {
            if (!view || state.view !== view) return;          // 已經重算過，這批是舊的
            refreshRowLabels(view);
            if (!prog || !prog.isConnected) return;
            prog.textContent = `地名 ${done}／${total}`;
            if (done >= total) {
                prog.classList.add(PREFIX + '-done');
                setTimeout(() => { if (prog.isConnected) prog.textContent = ''; }, 600);
            }
        }).catch(err => warn('地點名稱查詢失敗：', err.message));

    }

    // ════════════════════════════════════════════════════════════════
    // 呈現
    // ════════════════════════════════════════════════════════════════

    // 判斷「交通方式是否搞錯」要用距離而不是時間：
    // 我們沒有指定 routingPreference，拿到的是不含即時路況的時間；
    // 面板顯示的則是含路況的時間，開車在尖峰時段差 25% 以上很正常，那不是錯誤。
    // 距離不受路況影響，交通方式若判斷錯（例如把步行算成開車）距離一定也會差很多。

    const pad2 = n => String(n).padStart(2, '0');
    const clockOf = d => pad2(d.getHours()) + ':' + pad2(d.getMinutes());

    /**
     * 節點要顯示的名稱：使用者自己設的名稱 ＞ Google 反向地理編碼 ＞ 鄉鎮名。
     * 第二行（addr）照 Google 彈窗的排法放行政區；查不到才退回導航指示的路名。
     */
    function nodeTitle(n) {
        let title, addr = '';
        if (n.placeName) {
            // 面板輸入框的內容是「名稱＋地址」連在一起（例如
            // 「乾華十八王公廟 253新北市石門區乾華里阿里磅1-1號」），以郵遞區號為界拆開。
            // 只在「名稱 空白 郵遞區號…」這種形式才拆：像「住家（103臺北市…）」
            // 的地址是包在括號裡的別名，拆了會變成「住家（」這種殘缺的標題。
            const m = /[（(]/.test(n.placeName)
                ? null
                : n.placeName.match(/^(.+?)\s+(\d{3}\s*[一-龥]{2,3}[市縣].*)$/);
            if (m) { title = m[1].trim(); addr = m[2].trim(); }
            else { title = n.placeName; addr = (n.county || '') + (n.town || ''); }
        } else if (n.place && n.place.title) {
            title = n.place.title;
            addr = n.place.area || '';
        } else {
            title = (n.county || '') + (n.town || '（未知區域）');
            addr = n.road ? n.road + (n.roadBorrowed ? '（附近）' : '') : '';
        }
        return { title, addr };
    }

    /**
     * 地點欄（寬度有限）用的短名稱：路名開頭最重要，把前面的郵遞區號、縣市、區、里拿掉，
     * 括號裡的地址（「住家（103臺北市…）」）也拿掉。浮動卡片仍用完整名稱（使用者 2026-12-02 要求）。
     * 例：「10491臺北市中山區XX里YY路1號」→「YY路1號」；拿光了就用原名。
     */
    function shortRowTitle(t) {
        if (!t) return t;
        let s = t.replace(/\s*[（(][^）)]*\d[^）)]*[）)]\s*/g, '').trim() || t;
        const admin = /^\d{3,6}\s*/.test(s) || /^[一-龥]{1,3}[縣市](?=[一-龥])/.test(s);
        if (admin) {
            s = s.replace(/^\d{3,6}\s*/, '')
                .replace(/^(?:臺灣|台灣)/, '')
                .replace(/^[一-龥]{1,3}?[縣市](?=[一-龥])/, '')
                .replace(/^[一-龥]{1,3}?[區鄉鎮市](?=[一-龥])/, '');
            // 里／村：後面接的是路街巷號才拿掉（「萬里」「雙連里」這類要看後面）
            s = s.replace(/^[一-龥]{1,3}?[里村](?=[一-龥0-9\-]*?[路街道巷弄號段])/, '');
        }
        return s.trim() || t;
    }

    /** 地點欄右側的時間：起點寫「出發」、終點寫「抵達」，中間寫出發後幾分 */
    function nodeTimeLabel(n) {
        if (n.kind === 'origin') return KIND_LABEL.origin;
        if (n.kind === 'destination') return KIND_LABEL.destination;
        return '+' + Math.round(n.sec / 60) + '分';
    }

    function refreshRowLabels(view) {
        view.rowEls.forEach((rowEl, ri) => {
            const p = rowEl.querySelector('.' + PREFIX + '-p');
            const full = nodeTitle(view.nodes[ri]).title, t = shortRowTitle(full);
            if (p.textContent !== t) { p.textContent = t; p.title = full; }
        });
    }

    function render(wrap, data) {
        const P = PREFIX;
        const { nodes, departures, forecast, totalSec, timeline, meta } = data;
        const cols = departures.length;
        const colX = ci => LABEL_W_PX + ci * COL_PITCH_PX;       // 第 ci 欄色塊的左緣

        // 先算好每一格的級數，互動時只查表
        const cells = nodes.map(n => departures.map(d =>
            rainOf(lookupForecast(forecast, n.county, n.town, d.getTime() + n.sec * 1000))));
        // 每欄「沿路最濕」：提高級數之後最濕的那一格（同級取機率較高的）
        const wettest = departures.map((_, ci) => {
            let best = null, bestRow = -1;
            cells.forEach((row, ri) => {
                const c = row[ci];
                if (c && (!best || c.eff > best.eff || (c.eff === best.eff && c.pop > best.pop))) {
                    best = c; bestRow = ri;
                }
            });
            return { rain: best, row: bestRow };
        });

        const innerW = colX(cols) + GRID_BOTTOM_PAD_PX;
        const rowsH = nodes.length * ROW_PITCH_PX;
        const parts = [];
        parts.push(`<div class="${P}-scroll"><div class="${P}-inner" style="width:${innerW}px">`);
        // 標頭：摘要條、時間刻度、▼、標頭那一段的欄框
        parts.push(`<div class="${P}-head" style="width:${innerW}px"><div class="${P}-marks" style="width:${innerW}px">`);
        wettest.forEach((w, ci) => {
            parts.push(`<div class="${P}-sum ${levelClass(w.rain)}" style="left:${colX(ci)}px"></div>`);
        });
        parts.push(`<div class="${P}-axis" style="left:${colX(0)}px;width:${cols * COL_PITCH_PX - 1}px"></div>`);
        departures.forEach((d, ci) => {
            // 色塊 11 是奇數，中心落在半像素：刻度取整數像素（差 0.5 px，看不出來；落在半像素會糊）
            const cx = colX(ci) + CELL_PX / 2;
            parts.push(d.getMinutes() === 0
                ? `<div class="${P}-hour" style="left:${Math.round(cx - HOUR_DOT_PX / 2)}px">${d.getHours()}</div>`
                : `<div class="${P}-q" style="left:${Math.round(cx - QUARTER_DOT_PX / 2)}px"></div>`);
        });
        parts.push(`<div class="${P}-pin">${ICON_PIN}</div>`);
        parts.push(`<div class="${P}-cbh ${P}-pinbox"></div><div class="${P}-cbh ${P}-hov"></div>`);
        parts.push(`</div><div class="${P}-corner"><span class="${P}-sumlab">沿路最濕</span>` +
            `<span class="${P}-prog"></span></div></div>`);
        // 格線
        parts.push(`<div class="${P}-rows" style="height:${rowsH}px">`);
        nodes.forEach((n, ri) => {
            const full = nodeTitle(n).title, t = shortRowTitle(full);
            parts.push(`<div class="${P}-row"><div class="${P}-lab">` +
                `<span class="${P}-p" title="${escapeHtml(full)}">${escapeHtml(t)}</span>` +
                `<span class="${P}-m">${nodeTimeLabel(n)}</span></div>`);
            for (let ci = 0; ci < cols; ci++) {
                const c = cells[ri][ci];
                parts.push(`<span class="${P}-c ${levelClass(c)}"></span>`);
            }
            parts.push('</div>');
        });
        parts.push(`<div class="${P}-cbr ${P}-pinbox" style="height:${rowsH + COLBOX_PAD_PX}px"></div>` +
            `<div class="${P}-cbr ${P}-hov" style="height:${rowsH + COLBOX_PAD_PX}px"></div>`);
        // 「下面沒有資料了」置中在方塊表格那一塊（不含地點欄）的正下方（使用者 2026-12-09）
        parts.push(`</div><div class="${P}-end" style="width:${cols * COL_PITCH_PX - (COL_PITCH_PX - CELL_PX)}px">下面沒有資料了</div></div></div>`);
        wrap.innerHTML = parts.join('');

        const scroll = wrap.querySelector('.' + P + '-scroll');
        const view = {
            nodes, departures, forecast, totalSec, timeline, meta, cells, wettest,
            pointNode: assignPointsToNodes(timeline || [], nodes),
            scroll,
            rowEls: [...wrap.querySelectorAll('.' + P + '-row')],
            hoverCol: null, hoverRow: null,
            pinnedCol: null,
            scrollbarH: 0,
        };
        // 已釘住的欄重算後找回同一個出發時刻；不在新的範圍內就取消
        if (state.pinnedMs != null) {
            const ci = departures.findIndex(d => d.getTime() === state.pinnedMs);
            if (ci >= 0) view.pinnedCol = ci; else state.pinnedMs = null;
        }
        state.view = view;
        fillInfo(view);
        layoutPanel();
        // 橫向放不下時會多一條捲軸，高度要把它算進去，不然最後一列被捲軸蓋住
        view.scrollbarH = scroll.offsetHeight - scroll.clientHeight;
        if (view.scrollbarH) layoutPanel();
        updateShownColumn();
        bindInteractions(view);
    }

    const escapeHtml = s => String(s).replace(/[&<>"]/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    /** 目前顯示哪一欄：滑鼠指到的 ＞ 已釘住的 ＞ 最早一欄 */
    function shownColumn(view) {
        if (view.hoverCol != null) return view.hoverCol;
        if (view.pinnedCol != null) return view.pinnedCol;
        return 0;
    }

    function updateShownColumn() {
        const view = state.view;
        if (!view || !state.panel) return;
        const P = PREFIX;
        const ci = shownColumn(view);
        const dep = view.departures[ci];
        const arrive = new Date(dep.getTime() + view.totalSec * 1000);
        state.panel.querySelector('.' + P + '-sel').textContent =
            `${clockOf(dep)} 出發 → ${clockOf(arrive)} 抵達`;
        const w = view.wettest[ci].rain;
        state.panel.querySelector('.' + P + '-max').innerHTML = w
            ? `<i class="${levelClass(w)}"></i>沿路最高 ${w.pop}%${w.reason ? '・' + w.reason : ''}`
            : '';
        fitTitle();
        const place = (sel, col) => {
            view.scroll.querySelectorAll(sel).forEach(el => {
                if (col == null) { el.style.display = 'none'; return; }
                el.style.display = 'block';
                el.style.left = (LABEL_W_PX + col * COL_PITCH_PX - COLBOX_PAD_PX) + 'px';
            });
        };
        place('.' + P + '-pinbox', view.pinnedCol);
        place('.' + P + '-hov', view.hoverCol);
        const pin = view.scroll.querySelector('.' + P + '-pin');
        if (view.pinnedCol == null) pin.style.display = 'none';
        else {
            pin.style.display = 'block';
            pin.style.left = (LABEL_W_PX + view.pinnedCol * COL_PITCH_PX) + 'px';
        }
        drawRibbon();
    }

    /** ⓘ 的內容：圖例、資料來源、警告（有警告時 ⓘ 變紅） */
    function fillInfo(view) {
        const P = PREFIX;
        const { nodes, totalSec, meta } = view;
        const pop = state.panel.querySelector('.' + P + '-pop');
        const ib = state.panel.querySelector('.' + P + '-ib');
        const chip = (cls, text) => `<span><i class="${cls}"></i>${text}</span>`;
        const lines = [
            `節點 ${nodes.length} 個，涵蓋 ${new Set(nodes.map(n => n.county + n.town)).size} 個鄉鎮，` +
                `總行程 ${Math.round(totalSec / 60)} 分`,
            `路徑資料：取自頁面本身（${Math.round((Date.now() - meta.capturedAt) / 1000)} 秒前攔截），未呼叫任何 API`,
            meta.fromCache
                ? `氣象資料：沿用本機快取（${Math.round((Date.now() - meta.fetchedAt) / 60000)} 分鐘前取得）`
                : `氣象資料：從${{
                    github: 'GitHub 快取',
                    api: '中央氣象署 API（直連）',
                    'api-fallback': '中央氣象署 API（GitHub 失敗，改直連）',
                }[meta.source] || meta.source || '未知來源'}取得，呼叫 ${meta.callCount} 次`,
            `交通方式 ${meta.mode.mode}（判斷依據：${meta.mode.via}）`,
            `路線比對：${meta.matchNote}`,
            `時間依據：${meta.timeBasis || '不含路況'}`,
            glLive() ? '地圖色帶：畫在地圖裡（在地名、圖示底下，縮放時同步）'
                : `地圖色帶：疊在地圖上（${mapOffscreen() ? 'Google 改在背景執行緒繪製地圖，攔不到' : glr.broken || '還沒接上地圖的繪製'}）`,
        ];
        const warnings = [];
        // 選出來的路線跟 Google 清單上選中那列對不上：色帶不畫（drawRibbon 看 state.routeMismatch）
        if (state.routeMismatch) {
            warnings.push(`⚠ 這條路線跟 Google 清單上選中的那條對不上（${state.routeMismatch}），` +
                '地圖色帶先不畫，表格的時間也可能不對。');
        }
        if (rt.colorMiss >= RT_COLOR_MISS_MAX && !rt.colorHits) {
            warnings.push('⚠ 認不出 Google 選中路線的顏色（配色可能改了），地圖換色改用形狀判斷，替代路線可能也被塗色。');
        }
        if (meta.failures && meta.failures.length) warnings.push(`取得失敗：${meta.failures.join('、')}`);
        pop.innerHTML =
            `<h4>降雨機率</h4><div class="${P}-lg">` +
            chip(P + '-l0', '0～20%') + chip(P + '-l1', '30・40%') +
            chip(P + '-l2', '50・60%') + chip(P + '-l3', '70% 以上') +
            chip(P + '-na', '無資料') + '</div>' +
            `<div>有雷陣雨、大雨或豪雨時，顏色提高一級（最深一級封頂）。</div>` +
            `<div>每一列是路線上的一個點、每一欄是一個出發時間；「沿路最濕」是那個出發時間沿路最濕的一格。</div>` +
            warnings.map(w => `<div class="${P}-warn">${w}</div>`).join('') +
            `<div class="${P}-note">${lines.map(l => `<div>${l}</div>`).join('')}</div>`;
        ib.classList.toggle(P + '-has-warn', warnings.length > 0);
    }

    function hideTip() {
        const tip = document.getElementById(PREFIX + '-tip');
        if (tip) tip.style.display = 'none';
    }

    /** 指到、點擊：全部掛在捲動容器上委派，格子本身不掛任何 listener */
    function bindInteractions(view) {
        const P = PREFIX;
        let tip = document.getElementById(P + '-tip');
        if (!tip) {
            tip = document.createElement('div');
            tip.id = P + '-tip';
            tip.className = P + '-tip';
            document.body.appendChild(tip);
        }
        const scroll = view.scroll;
        const inner = scroll.firstElementChild;

        /** 游標落在哪一欄、哪一列（標頭與地點欄是 sticky，要用可見位置判斷） */
        const hit = ev => {
            const sr = scroll.getBoundingClientRect();
            const ir = inner.getBoundingClientRect();
            const vx = ev.clientX - sr.left, vy = ev.clientY - sr.top;
            if (vx < LABEL_W_PX || vx >= scroll.clientWidth || vy >= scroll.clientHeight) return null;
            const x = ev.clientX - ir.left - LABEL_W_PX;
            const ci = Math.floor(x / COL_PITCH_PX);
            if (ci < 0 || ci >= view.departures.length) return null;
            if (vy < HEAD_H_PX) return { ci, ri: null, onCell: false };
            const ri = Math.floor((ev.clientY - ir.top - HEAD_H_PX) / ROW_PITCH_PX);
            if (ri < 0 || ri >= view.nodes.length) return { ci, ri: null, onCell: false };
            // 色塊之間的 1px 間距也算同一格，免得滑過去 tooltip 一閃一閃
            return { ci, ri, onCell: true };
        };

        const setHover = (ci, ri) => {
            if (view.hoverRow !== ri) {
                if (view.hoverRow != null) view.rowEls[view.hoverRow].firstElementChild.classList.remove(P + '-hl');
                if (ri != null) view.rowEls[ri].firstElementChild.classList.add(P + '-hl');
                view.hoverRow = ri;
                if (view.hoverCol === ci) drawRibbon();   // 只換列：標記點要跟著移
            }
            if (view.hoverCol !== ci) { view.hoverCol = ci; updateShownColumn(); }
        };

        const showTip = (ci, ri, ev) => {
            const n = view.nodes[ri];
            const dep = view.departures[ci];
            const arrive = new Date(dep.getTime() + n.sec * 1000);
            const row = lookupForecast(view.forecast, n.county, n.town, arrive.getTime());
            const rain = view.cells[ri][ci];
            const k = s => `<span class="${P}-k">${s}</span>`;
            const { title, addr } = nodeTitle(n);
            tip.innerHTML =
                `<div class="${P}-ttl">` + (n.kind ? `<em>${KIND_LABEL[n.kind]}</em>` : '') +
                escapeHtml(title) + '</div>' +
                (addr ? `<div class="${P}-sub">${escapeHtml(addr)}</div>` : '') +
                k('出發時間') + clockOf(dep) + '<br>' +
                k('抵達時刻') + clockOf(arrive) + `（出發後 ${Math.round(n.sec / 60)} 分）<br>` +
                k('降雨機率') + (rain
                    ? rain.pop + '%' + (rain.reason ? '・' + rain.reason +
                        (rain.level > rain.baseLevel ? '（顏色提高一級）' : '') : '')
                    : '無資料') + '<br>' +
                k('天氣現象') + (row && row.weather ? escapeHtml(row.weather) : '—') +
                (n.part[1] > 1 ? `<br>${k('本鄉鎮')}第 ${n.part[0]}／${n.part[1]} 個取樣點` : '') +
                (n.isFlap ? `<br>${k('備註')}此處為行政區交界，來回穿越` : '');
            tip.style.display = 'block';
            const off = 14;
            const r = tip.getBoundingClientRect();
            let x = ev.clientX + off, y = ev.clientY + off;
            if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - off;
            if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - off;
            tip.style.left = x + 'px';
            tip.style.top = y + 'px';
        };

        scroll.addEventListener('mousemove', ev => {
            const h = hit(ev);
            if (!h) { setHover(null, null); tip.style.display = 'none'; return; }
            setHover(h.ci, h.ri);
            if (h.onCell) showTip(h.ci, h.ri, ev); else tip.style.display = 'none';
        });
        scroll.addEventListener('mouseleave', () => { setHover(null, null); tip.style.display = 'none'; });
        // 捲動時游標下的格子換了，但不會有 mousemove：先收起來，等下一次移動
        scroll.addEventListener('scroll', () => { setHover(null, null); tip.style.display = 'none'; });
        scroll.addEventListener('click', ev => {
            const h = hit(ev);
            if (!h) return;
            // 點一下釘住這一欄，再點同一欄取消。
            // 點在格子上（不是摘要條、刻度）而且是釘住，就把地圖移到那個點並拉近（使用者選 C1，2026-11-25）；
            // 取消釘住不動地圖
            view.pinnedCol = view.pinnedCol === h.ci ? null : h.ci;
            state.pinnedMs = view.pinnedCol == null ? null : view.departures[h.ci].getTime();
            updateShownColumn();
            const node = h.onCell && view.pinnedCol === h.ci ? view.nodes[h.ri] : null;
            if (node && Number.isFinite(node.lat) && Number.isFinite(node.lon)) {
                log('點格子，地圖移到', (node.county || '') + (node.town || ''));
                focusMapOn(node.lat, node.lon).catch(err => warn('移動地圖失敗｜', err.message));
            }
        });
    }

    // ── 把地圖視野移到指定座標 ──
    //
    // 為什麼不用改網址：實測發現 Google 是「把內部狀態寫進網址」，不是從網址讀視野。
    // 我們改了網址，它的路由發現與內部狀態不一致，隨即改回去——網址是結果不是輸入。
    // 也找不到可呼叫的地圖物件（window 上沒有任何具備 panTo/setCenter 的東西，
    // google.maps 也不存在）。可行的是對畫布送出滑鼠事件模擬拖曳，實測有效。

    // ════════════════════════════════════════════════════════════════
    // 地圖上的路線色帶
    // ════════════════════════════════════════════════════════════════

    /**
     * 路線上每一點歸給時間最近的那一列（取樣點），色帶就用那一列在這一欄的顏色。
     * 分界取相鄰兩列時間的中點，跟格線「一列代表一段路」的意思一致。
     */
    function assignPointsToNodes(timeline, nodes) {
        const out = new Int32Array(timeline.length);
        let k = 0;
        for (let i = 0; i < timeline.length; i++) {
            while (k < nodes.length - 1 && timeline[i].sec > (nodes[k].sec + nodes[k + 1].sec) / 2) k++;
            out[i] = k;
        }
        return out;
    }

    /** 目前視野下「經緯度 → 視窗座標」。地圖畫布一直是整個視窗，左側面板開關都不影響 */
    function screenProjector() {
        const canvas = findMapCanvas();
        const vp = readViewport();
        if (!canvas || !vp) return null;
        const r = canvas.getBoundingClientRect();
        const c = projectToPixel(vp.lat, vp.lon, vp.zoom);
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        return (lat, lon) => {
            const p = projectToPixel(lat, lon, vp.zoom);
            return { x: cx + p.x - c.x, y: cy + p.y - c.y };
        };
    }

    /**
     * 色帶插在地圖畫布的正後面，當它的兄弟節點（只新增、不搬動 Google 的節點，01 第⑤條）。
     * 2026-11-24 真實頁面實測：畫布所在的容器是 z-index:0 的堆疊脈絡，後面還有地名那層畫布、
     * 路線時間小卡等 DOM——插在畫布後面，地名、側邊面板、縮放鈕、圖層縮圖自然都疊在色帶上面。
     * 掛在 body 用 fixed 的話，色帶會蓋過 Google 的側邊面板與所有控制項。拖動地圖後節點仍在。
     */
    // ── 畫進 Google 地圖自己的 WebGL 畫面（v1.6.0）──
    // 疊在畫布外面的 SVG 一定蓋在整張地圖（含地名、圖示）上面，拖動縮放時也只能先淡出再重畫。
    // 實測（知識庫 12）：整張地圖只有一張 WebGL1 畫布，每一幀依序畫 底圖與路線 → 文字 → 圖示 → 文字。
    // 在「文字那組繪圖程式每一幀第一次被 useProgram」之前插進我們自己的繪製，色帶就剛好在路線之上、
    // 文字與圖示之下，而且 Google 每畫一幀我們就跟著畫一幀＝縮放平移即時同步。
    // 辨認繪圖程式靠 shader 原始碼長度（壓縮過的程式碼裡沒有穩定名稱；useProgram 的先後順序每次開頁都不同）。
    // 認不出來、讀不到視野、出錯 → 自動退回 SVG 疊加，畫面不會壞。
    const GL_SIG_CAM = '3457/1628';    // 每幀最先上傳相機參數的程式（畫離屏緩衝，不是可見底圖）
    const GL_SIG_TEXT = '1111/1069';   // 地名文字
    // 畫在底圖之上的那幾組（路線上的小標記、文字、圖示…）：注入要在它們「任何一組」每幀第一次出現之前，
    // 只看文字（1111/1069）的話，文字之前先畫的路線小標記（使用者實機截圖：路上的白色小方塊）會被色帶蓋住。
    // 實測靜止幀順序：174/152（貼底圖）→ 1480/548 → 1111/1069 → 548/378 → 1111/1069 → 2506/739
    const GL_SIG_OVERLAYS = new Set(['1480/548', GL_SIG_TEXT, '548/378', '2506/739']);
    const GL_SIG_BLIT = '174/152';     // 靜止時把畫好的底圖貼上來（這種幀不會重算相機）
    const GL_SIG_ROUTE = '3092/964';   // 線條（道路＋導航路線）：每幀第二次上傳相機後的那幾次繪製＝導航路線
    const GL_BUSY_MS = 100;            // Google 這麼久內自己畫過，就不另外請它重畫
    const GL_GLOW_HALF_PX = 19;        // 光暈往外擴到離中心這麼遠（SVG 版：寬 24 的線再模糊 5）
    const GL_GLOW_FADE_FROM_PX = 4;    // 光暈從離中心這麼遠開始淡出
    const GL_SCAN_DARKEN = RIBBON_SCAN_ALPHA;
    const GL_STALE_MS = 1000;          // 這麼久沒有一幀成功注入，就當作 WebGL 模式失效
    const GL_REDRAW_WAIT_MS = 150;     // 要求 Google 重畫後等這麼久，沒有新的一幀就先用 SVG 頂著

    const glr = { attrs: new WeakMap(), u4: new WeakMap(),
        armed: false, broken: '',       // broken：出錯原因（有值就不再注入）
        sig: new WeakMap(),             // program → 'vs長度/fs長度'
        cam: null, pend: null,          // 最近一幀的相機參數
        frame: 0, injectedAt: 0,        // 成功注入的幀數、時間
        scene: null,                    // drawRibbon 交來的世界座標色帶
        prog: null, vao: null, buf: null, loc: null, gl: null,
        tick: null, nativeRaf: null,    // 會畫地圖的那個 rAF 回呼，拿來要求重畫
        svgHold: false,                 // 靜止時內容變了、Google 沒重畫 → 暫時用 SVG 頂著
        srcLen: new WeakMap(),          // 改寫過的 shader → 改寫前的長度
    };

    /** WebGL 模式目前能用嗎（最近 GL_STALE_MS 內注入成功過，或至少拿到過相機且沒壞） */
    function glLive() {
        return !glr.broken && glr.frame > 0 && !!glr.cam;
    }

    // 效能統計（v1.13.1）：各掛勾累計花的時間，window.__rrRoute.prof 讀得到（ms、次數）
    const PROF = {};
    const pf = (k, t0) => { const e = PROF[k] || (PROF[k] = [0, 0]); e[0] += performance.now() - t0; e[1]++; };
    function armGlHook() {
        const w = pageWindow();
        const GL = w.WebGLRenderingContext;
        if (!GL || !GL.prototype || glr.armed) return;
        if (!GM_getValue(KEY_GL, true)) { glr.broken = '已在設定關閉'; return; }
        glr.armed = true;
        // v1.13.0：Google 2026-12 起把地圖搬到背景執行緒畫（canvas.transferControlToOffscreen → Worker 裡的 WebGL），
        // 主執行緒的攔截全部碰不到。Google 會先偵測瀏覽器支不支援，不支援就退回主執行緒畫（實測 2026-12-09：
        // 載入前藏起 transferControlToOffscreen 與 OffscreenCanvas，地圖畫布就回到主執行緒的 WebGL）。
        try {
            const CP = w.HTMLCanvasElement && w.HTMLCanvasElement.prototype;
            if (CP && 'transferControlToOffscreen' in CP) { delete CP.transferControlToOffscreen; glr.hidOffscreen = !('transferControlToOffscreen' in CP); }
            if (typeof w.OffscreenCanvas === 'function') Object.defineProperty(w, 'OffscreenCanvas', { value: undefined, configurable: true, writable: true });
        } catch (e) { glr.hidOffscreen = false; }
        const P = GL.prototype;
        const orig = {};
        for (const n of ['useProgram', 'uniform3fv', 'uniformMatrix4fv', 'uniform1f']) orig[n] = P[n];
        glr.orig = orig;
        let cur = null, injected = false;
        const sigOf = (gl, p) => {
            if (!p) return '';
            let s = glr.sig.get(p);
            if (s === undefined) {
                try {
                    // 改寫過的路線 shader 用改寫前的長度（簽名不變）
                    s = gl.getAttachedShaders(p)
                        .map(sh => glr.srcLen.get(sh) || (gl.getShaderSource(sh) || '').length).join('/');
                } catch (e) { s = '?'; }
                glr.sig.set(p, s);
            }
            return s;
        };
        // 頁面上另有隱藏的畫布（display:none）也跑同一批繪圖程式（推測是點擊判定用）。
        // 只處理看得見的那張：否則注入會用在隱藏畫布上、這一幀就不再注入（v1.6.5 實機：色帶整條不見）
        // 每個 context 只判斷一次（讀 clientWidth 可能觸發排版，不能每次 useProgram 都讀）
        const visCache = new WeakMap();
        const visible = gl => {
            let v = visCache.get(gl);
            if (v === undefined) { const cv = gl.canvas; v = !!cv && cv.clientWidth > 0; visCache.set(gl, v); }
            return v;
        };
        P.useProgram = function (p) {
            const t0 = performance.now();
            if (p !== glr.prog && !glr.broken && visible(this)) {
                try {
                    const s = sigOf(this, p);
                    // 每一幀都要畫一次：重算相機的幀、只貼底圖的幀、或新的 rAF 回呼開始，都算新的一幀
                    // 相機程式一幀可能用兩次（長路線實測：圖磚一批、路線前又一次），所以不拿它當「新的一幀」重數路線相機
                    if (s === GL_SIG_CAM) { injected = false; glr.pend = {}; if (rt.sawOverlay) rt.newFrame(); }
                    if (GL_SIG_OVERLAYS.has(s)) rt.sawOverlay = true;
                    else if (s === GL_SIG_BLIT) { injected = false; rt.newFrame(); }
                    if (glr.newFrame) { glr.newFrame = false; injected = false; rt.newFrame(); }
                    if (GL_SIG_OVERLAYS.has(s) && !injected) {
                        injected = true;
                        try {
                            let m = rt.overlayMode();
                            if (m === 'redraw') { let ok = false; try { ok = routeRedraw(this); } catch (e2) { rt.env = null; warn('重畫路線：' + e2.message); } m = ok || rt.everOk ? 'marker' : 'all'; }
                            glInject(this, m);
                        } catch (err) { glBreak('注入：' + err.message); }
                    }
                } catch (err) { glBreak('useProgram：' + err.message); }
            }
            pf('useProgram', t0);
            cur = p; this.__rrProg = p;
            if (p !== glr.prog) rt.curSig = (p && visible(this)) ? sigOf(this, p) : '';
            return orig.useProgram.call(this, p);
        };
        // 相機：圖磚程式每幀依序上傳 中心高位(3fv) → 中心低位(3fv) → 投影矩陣(Matrix4fv) → 倍率(1f)
        P.uniform3fv = function (loc, v) {
            const p = glr.pend;
            if (p && cur && glr.sig.get(cur) === GL_SIG_CAM && !p.M && visible(this)) {
                if (!p.c) p.c = [v[0], v[1], v[2]]; else if (!p.v) p.v = [v[0], v[1], v[2]];
            }
            return orig.uniform3fv.apply(this, arguments);
        };
        P.uniformMatrix4fv = function (loc, tr, m) {
            const p = glr.pend;
            if (p && cur && glr.sig.get(cur) === GL_SIG_CAM && !p.M && p.v && visible(this)) p.M = Float32Array.from(m);
            return orig.uniformMatrix4fv.apply(this, arguments);
        };
        P.uniform1f = function (loc, x) {
            const p = glr.pend;
            if (p && cur && glr.sig.get(cur) === GL_SIG_CAM && p.M && p.S === undefined && visible(this)) {
                p.S = x;
                glr.cam = { cx: p.c[0] + p.v[0], cy: p.c[1] + p.v[1], M: p.M, S: x, hi: p.c, lo: p.v };
            }
            return orig.uniform1f.apply(this, arguments);
        };
        // 混色與遮罩狀態自己記：getParameter(BLEND_*／COLOR_WRITEMASK／DEPTH_WRITEMASK) 在 Chrome 每次約 120 µs
        // （要跟 GPU 行程同步，實測），每幀問 8 次就多 1 ms。腳本是 document-start，Google 每次設定都會經過這裡。
        const track = (n, f) => { const o = P[n]; P[n] = function () { f.apply(null, arguments); return o.apply(this, arguments); }; };
        track('blendFunc', (s, d) => { glr.bs = [s, d, s, d]; });
        track('blendFuncSeparate', (a, b, c2, d) => { glr.bs = [a, b, c2, d]; });
        track('blendEquation', m => { glr.be = [m, m]; });
        track('blendEquationSeparate', (a, b) => { glr.be = [a, b]; });
        track('colorMask', (r, g, b, a) => { glr.cm = [r, g, b, a]; });
        track('depthMask', m => { glr.dm = m; });
        armRouteHook(P, visible);
        try { w.__rrRoute = { get state() { return { ver: typeof GM_info !== "undefined" ? GM_info.script.version : "", patched: !!rt.patched, broken: rt.broken, glow: rt.glowBroken, subs: rt.subs.size, why: rt.why, diag: rt.diag, colorHits: rt.colorHits, colorMiss: rt.colorMiss, hover: rt.hover, moving: rt.moving, emph: rt.emph, everOk: rt.everOk }; }, get prof() { const o = {}; for (const k in PROF) o[k] = [Math.round(PROF[k][0]), PROF[k][1]]; return o; }, resetProf() { for (const k in PROF) delete PROF[k]; }, trace(on) { const t = glr.trace; glr.trace = on ? [] : null; return t; } }; } catch (e) { /* 只是診斷 */ }
        // 要求重畫：記下「執行時有畫地圖」的那個 rAF 回呼，之後再排一次。
        // 腳本是 document-start，Google 拿到的就是包過的這個 rAF。
        const raf = w.requestAnimationFrame;
        if (typeof raf === 'function') {
            glr.nativeRaf = raf.bind(w);
            w.requestAnimationFrame = function (cb) {
                return glr.nativeRaf(function (t) {
                    glr.newFrame = true;
                    const before = glr.frame;
                    const r = cb(t);
                    if (glr.frame !== before) glr.tick = cb;
                    return r;
                });
            };
        }
        log('WebGL 注入已架設');
    }

    // ── 導航路線本體與光暈都用 Google 自己的線段（v1.7.0 本體、v1.9.0 光暈）──
    // 改寫線條程式（3092/964）的 shader（document-start 攔 shaderSource）：
    //  rrOn＝1：本體換色。多一個「每段線段一個值」的屬性 rrL（雨勢級數，4＝無資料），顏色查 rrF／rrO。
    //  rrOn＝2：光暈。同一批線段再畫一次，寬度 ×rrGS、顏色 rrGC、不透明度依級數查 rrGA，片段 shader 從中線往外淡出。
    //   線段一段一段拼成，接頭會重疊；光暈半透明，重疊處會變深 → 用模板緩衝的一個位元，每個像素只畫一次。
    // 光暈形狀＝Google 的線（含轉角、接頭），不會像我們自己拉的帶子在急彎戳出尖刺（v1.6.x～1.8.x 的蜈蚣腳）。
    // 每段線段的端點：攔 Google 上傳線段資料的 bufferSubData（每筆 20 bytes，int16×4＝起訖點，世界座標＝k.xy＋D·k.w/16）。
    // 哪些線段是導航路線：每批依線段樣式（w.xy）分組，每組看是否貼著我們的路線、是不是一條連續的線（routeMask）；
    // 同一批裡的替代路線、街道照 Google 原色（每段級數 RT_LV_SKIP）。
    // 任何一步拿不到 → 那一幀照舊在上層畫整條自己的色帶，不會變成錯的顏色。
    const RT_ANCHOR = 's=texture2D(e,(G?S:R)+T*Q);';
    // rrL＞4.5（RT_LV_SKIP）＝同一批裡不是我們路線的線段（替代路線、街道）：本體照 Google 原色，光暈那趟 s＝0（頂點 shader 後面看 s.a＝0 就收成一點）
    const RT_PATCH = 'float rl=clamp(rrL,0.,4.);int i0=int(floor(rl));int i1=int(min(floor(rl)+1.,4.));float rt=fract(rl);bool rk=rrL>4.5;' +
        'if(rrOn>1.5){s=rk?vec4(0.):vec4(rrGC,mix(rrGA[i0],rrGA[i1],rt));}' +
        'else if(rrOn>.5&&!rk){s.rgb=G?mix(rrO[i0],rrO[i1],rt):mix(rrF[i0],rrF[i1],rt);}';
    const RT_LV_SKIP = 5;
    const RT_W_ANCHOR = 'Z=V*.5;';      // X＝線寬、Y＝半寬（之後用來撐開四邊形、算覆蓋率）
    const RT_W_PATCH = 'if(rrOn>1.5){X*=rrGS;Y=X*.5;}';
    const RT_VS_DECL = 'attribute float rrL;uniform float rrOn,rrGS;uniform vec3 rrF[5],rrO[5],rrGC;uniform float rrGA[5];void main(){';
    const RT_FS_ANCHOR = 'gl_FragColor=s;gl_FragColor.a*=J;';
    // 片段：G＝離中線（負的裝置 px）、F＝.5－半寬（實測讀頂點 shader 推得）。光暈從中線往外淡出，輸出預乘色
    const RT_FS_PATCH = RT_FS_ANCHOR + 'if(rrOn>1.5){float rd=clamp(-G/max(.5-F,1.),0.,1.);float ra=s.a*J*(1.-smoothstep(.12,1.,rd));' +
        'if(ra<=.003)discard;gl_FragColor=vec4(s.rgb*ra,ra);}';
    const RT_GLOW_SCALE = 3.2;         // 光暈寬＝Google 線寬 × 這個（15 級時約 38 px，跟原本 SVG 光暈差不多）
    const RT_STENCIL_BIT = 0x80;       // 光暈「每個像素只畫一次」借用的模板位元（畫完清掉）
    const RT_MAX_COPY = 400000;        // 只複製這麼大以內的上傳（路線一次幾 KB；圖磚也會經過）
    const rt = {
        curSig: '', glowDone: false, colorOk: true, routeDraws: 0, broken: '', glowBroken: '', emph: false, everOk: false, hover: false, moving: false, moveTimer: 0, lastCam: null,
        subs: new Map(),                // 上傳的 offset → { bytes, ver }
        slices: new Map(),              // 繪製的 offset → 找到的那一段（快取）
        cls: new Map(),                 // offset → { ver, geo, k, mask }（mask：每段線段是不是我們的路線，null＝整批都不是）
        ver: 0, bufs: new Map(), locs: new WeakMap(), lastIdx: 0,
        batches: new Map(),             // 最近看到的導航路線批次 offset → { n, k, frame }（下一幀先畫它們的光暈）
        frameNo: 0,
        why: {},                        // 診斷：次數（頁面上 window.__rrRoute 讀得到）
        style: null,                    // Google 的兩張樣式貼圖（讀出來的像素，見 routeStyle）
        pairs: new Map(),               // 樣式代號（貼圖、w.xy）→ 「本體色/外框色」
        colorHits: 0,                   // 本體色對上選中路線顏色的次數
        colorMiss: 0,                   // 顏色沒對上、幾何卻像路線的組數（只在 colorHits 為 0 時累積）
        styleVer: 0,                    // 改成退回幾何判斷、或樣式貼圖重讀時加一 → 每批重判
        diag: [],                       // 診斷：最近 RT_DIAG_MAX 次「判斷一批是不是路線」的細節（每組段數、斷點、沿著幾段）
        cacheScene: null,               // 最近一次路線全部換色成功時的色帶內容（靜止時 Google 貼的就是那張）
        stencil: { func: [0x0207, 0, 0xff], op: [0x1E00, 0x1E00, 0x1E00], mask: 0xff },   // 追蹤 Google 的模板狀態（預設值）
        newFrame() {
            this.sawOverlay = false;
            if (this.routeDraws > 0) this.cacheScene = this.colorOk ? glr.scene : null;
            this.glowDone = false; this.colorOk = true; this.routeDraws = 0; this.lastIdx = 0; this.frameNo++;
        },
        /** 這一幀可以走取代模式嗎（shader 改寫成功、有色帶要畫、拿得到相機） */
        ready(gl) {
            return !this.broken && !glr.broken && !!glr.scene && glr.scene.runs.length > 0 && !!glr.cam &&
                this.patched && glEnsure(gl);
        },
        overlayMode() {
            // v1.14.0：滑鼠在底部面板上（含收合成一條時）＝整條蓋上粗色帶（光暈＋掃描線），方便對照格子；
            // 不在面板上＝只換 Google 路線的顏色，粗細跟 Google 一樣，不畫粗色帶
            if (this.emph) { if (this.routeDraws > 0 && this.colorOk) this.cacheScene = glr.scene; return 'all'; }
            if (this.routeDraws > 0 && this.colorOk) {
                this.cacheScene = glr.scene;
                // 第一次換色成功：開面板時用來頂著的粗 SVG 色帶收掉
                if (!this.everOk) { this.everOk = true; if (glr.svgHold) { glr.svgHold = false; setTimeout(clearSvgRibbon, 0); } }
                return 'marker';
            }
            // 靜止幀（只貼快取底圖）：快取裡的路線已經是這份色帶的顏色 → 只畫標記點；
            // 色帶換了（例如指到別欄）但 Google 還沒重畫 → 整條蓋上去頂著
            if (this.routeDraws === 0 && this.cacheScene && this.cacheScene === glr.scene) return 'marker';
            // 色帶換了但 Google 沒重畫（靜止）：用 Google 的路線程式自己重畫，形狀粗細跟 Google 一樣
            if (this.routeDraws === 0 && this.env) return 'redraw';
            // 換色成功過（只是這一幀沒跟上）就不整條蓋粗色帶，免得縮放時一閃一閃；從沒成功過（換色失效）才用粗色帶頂著
            return this.everOk ? 'marker' : 'all';
        },
        count(w) { this.why[w] = (this.why[w] || 0) + 1; },
    };

    function armRouteHook(P, visible) {
        const o = { shaderSource: P.shaderSource, compileShader: P.compileShader, bindBuffer: P.bindBuffer,
            bufferSubData: P.bufferSubData, getExtension: P.getExtension, texImage2D: P.texImage2D, texSubImage2D: P.texSubImage2D };
        // 樣式貼圖被 Google 改寫 → 下次判斷時重讀（只看目前綁的是不是我們讀過的那兩張）
        const texTouched = function () {
            const t0 = performance.now();
            try {
                const st = rt.style;
                if (st && visible(this)) {
                    const tt = this.__rrTex, act = this.__rrAct === undefined ? this.TEXTURE0 : this.__rrAct;
                    const t = tt && act in tt ? tt[act] : this.getParameter(this.TEXTURE_BINDING_2D);
                    if (t === st.tg || t === st.te) st.dirty = true;
                }
            } catch (e) { /* 只是記錄 */ }
            pf('texTouched', t0);
        };
        // 樣式貼圖被局部改寫（texSubImage2D 帶 RGBA 位元組陣列）：直接把同一塊資料抄進我們的副本，不必整張 readPixels 重讀
        // （整張重讀在縮放時一輪約 55 次、占判斷時間九成，v1.14.0 雲端量）。抄不了的形式才標 dirty 整張重讀
        const texPatched = function (args) {
            const st = rt.style;
            if (!st) return;
            // 目前綁的貼圖用我們自己記的（bindTexture／activeTexture 掛勾），不問 GPU：getParameter 是同步的，
            // Google 縮放時每秒上百次 texSubImage2D（圖磚、字形），每次問一下累計就好幾秒（v1.14.0 雲端量）
            const tt = this.__rrTex, act = this.__rrAct === undefined ? this.TEXTURE0 : this.__rrAct;
            const t = tt && act in tt ? tt[act] : this.getParameter(this.TEXTURE_BINDING_2D);
            if ((t !== st.tg && t !== st.te) || !visible(this)) return;
            const isG = t === st.tg, isE = t === st.te;
            if (!isG && !isE) return;
            const [target, level, x, y, w, h, format, type, px] = args;
            const W = isG ? st.gw : st.ew, H = isG ? st.gh : st.eh, dst = isG ? st.G : st.E;
            if (args.length !== 9 || target !== this.TEXTURE_2D || level !== 0 || format !== this.RGBA ||
                type !== this.UNSIGNED_BYTE || !(px instanceof Uint8Array) || px.length < w * h * 4 ||
                x < 0 || y < 0 || x + w > W || y + h > H || this.__rrFlipY) { st.dirty = true; return; }
            for (let r = 0; r < h; r++) dst.set(px.subarray(r * w * 4, (r + 1) * w * 4), ((y + r) * W + x) * 4);
            // 只有已經查過的樣式真的變了才每批重判（Google 縮放時常補新樣式，舊的大多不動；每次都重判會比整張重讀還慢）
            let changed = false;
            for (const [key, pOld] of rt.pairs) {
                const kx = key >>> 16, ky = key & 65535;
                // 先用座標篩掉沒被這次改到的樣式，只有可能變的才重組顏色字串（每秒上百次，逐一重算太慢）
                if (isG) { if (kx < x || kx >= x + w || ky < y || ky >= y + h) continue; }
                else {
                    if (kx >= st.gw || ky >= st.gh) continue;
                    const i = (ky * st.gw + kx) * 4, ppx = st.G[i + 1] + st.G[i + 2] * 256, r7 = 18 * st.G[i + 3] + 7;
                    if (ppx < x || ppx >= x + w || ((r7 < y || r7 >= y + h) && (r7 + 3 < y || r7 + 3 >= y + h))) continue;
                }
                const pNew = stylePairAt(st, kx, ky);
                if (pNew !== pOld) { rt.pairs.set(key, pNew); changed = true; }
            }
            if (changed) rt.styleVer++;
        };
        P.texImage2D = function () { texTouched.call(this); return o.texImage2D.apply(this, arguments); };
        P.texSubImage2D = function () {
            const t0 = performance.now();
            try { texPatched.call(this, arguments); } catch (e) { try { if (rt.style) rt.style.dirty = true; } catch (e2) { /* 只是記錄 */ } }
            pf('texSubPatch', t0);
            return o.texSubImage2D.apply(this, arguments);
        };
        // UNPACK_FLIP_Y 開著時上傳的列順序是反的，抄的位置會錯 → 那種情況改回整張重讀
        const oPs = P.pixelStorei;
        P.pixelStorei = function (pn, v) { if (pn === this.UNPACK_FLIP_Y_WEBGL) this.__rrFlipY = !!v; return oPs.apply(this, arguments); };
        const orig = new WeakMap();      // shader → 原始碼（改寫失敗時改回）
        let ab = null;
        P.shaderSource = function (sh, src) {
            if (!rt.broken && typeof src === 'string') {
                if (src.length === 3092 && src.split(RT_ANCHOR).length === 2 && src.split('void main(){').length === 2 &&
                    src.split(RT_W_ANCHOR).length === 2) {
                    glr.srcLen.set(sh, src.length); orig.set(sh, src);
                    src = src.replace('void main(){', RT_VS_DECL).replace(RT_ANCHOR, RT_ANCHOR + RT_PATCH)
                        .replace(RT_W_ANCHOR, RT_W_ANCHOR + RT_W_PATCH);
                } else if (src.length === 964 && src.split(RT_FS_ANCHOR).length === 2 && src.split('void main(){').length === 2) {
                    glr.srcLen.set(sh, src.length); orig.set(sh, src);
                    src = src.replace('void main(){', 'uniform float rrOn;void main(){').replace(RT_FS_ANCHOR, RT_FS_PATCH);
                }
            }
            return o.shaderSource.call(this, sh, src);
        };
        P.compileShader = function (sh) {
            const r = o.compileShader.call(this, sh);
            const src = orig.get(sh);
            if (src) {
                if (this.getShaderParameter(sh, this.COMPILE_STATUS)) { if (src.length === 3092) rt.patched = true; }
                else {
                    rt.broken = '路線 shader 改寫失敗：' + this.getShaderInfoLog(sh);
                    warn(rt.broken);
                    glr.srcLen.delete(sh); orig.delete(sh);
                    o.shaderSource.call(this, sh, src);
                    return o.compileShader.call(this, sh);
                }
            }
            return r;
        };
        P.bindBuffer = function (t, b) {
            if (t === this.ARRAY_BUFFER) { ab = b; this.__rrAb = b; }
            return o.bindBuffer.apply(this, arguments);
        };
        // 整個緩衝重新配置／重寫（bufferData）：這個緩衝先前記的內容全部作廢；有給資料就當成從 0 開始的一段記下
        const oBd = P.bufferData;
        P.bufferData = function (t, data) {
            try {
                if (t === this.ARRAY_BUFFER && rt.subs.has(ab)) { rt.subs.delete(ab); rt.ver++; }   // findSub 的切片快取看 rt.ver，作廢時要一起換代
                if (!rt.broken && t === this.ARRAY_BUFFER && data && typeof data === 'object' && data.byteLength && data.byteLength % 20 === 0 &&
                    data.byteLength <= RT_MAX_COPY && visible(this)) {
                    const m = new Map(); rt.subs.set(ab, m);
                    m.set(0, { ver: ++rt.ver, bytes: new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength).slice() });
                }
            } catch (e) { /* 只是記錄 */ }
            return oBd.apply(this, arguments);
        };
        P.bufferSubData = function (t, off, data) {
            const t0 = performance.now();
            try {
                // 不管這次要不要記，被覆寫的範圍先作廢：只用起點當 key 的話，起點不同、範圍重疊的舊紀錄會留著，
                // 之後繪製讀到的是同一位置的舊內容（大段或混了別的資料的上傳不記，但也會蓋掉舊紀錄）
                const mOld = t === this.ARRAY_BUFFER && data && data.byteLength ? rt.subs.get(ab) : null;
                if (mOld) { const e2 = off + data.byteLength; for (const [o2, r2] of mOld) if (o2 < e2 && o2 + r2.bytes.byteLength > off) { mOld.delete(o2); rt.ver++; } }
                if (!rt.broken && t === this.ARRAY_BUFFER && data && data.byteLength && data.byteLength % 20 === 0 &&
                    data.byteLength <= RT_MAX_COPY && visible(this)) {
                    // 依緩衝分開記：Google 有好幾個緩衝，offset 會重複（v1.9.2 實機：拿到別的緩衝的資料、認不出路線）
                    let m = rt.subs.get(ab);
                    if (!m) { m = new Map(); rt.subs.set(ab, m); }
                    m.set(off, { ver: ++rt.ver, bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() });
                    if (m.size > 2000) m.delete(m.keys().next().value);
                }
            } catch (e) { /* 只是記錄 */ }
            pf('bufferSubData', t0);
            return o.bufferSubData.apply(this, arguments);
        };
        // v1.13.1：頂點屬性指向哪個緩衝、offset 自己記（依目前的 VAO 分開）。路線程式每次 instanced 繪製都要知道，
        // 用 getVertexAttrib／getParameter 問要跟 GPU 同步（長路線縮放時 3 千次、累計約 0.7 秒，實測）
        const oBfb = P.bindFramebuffer;
        P.bindFramebuffer = function (t, fb) { this.__rrFb = fb || null; return oBfb.apply(this, arguments); };
        const oVap = P.vertexAttribPointer;
        P.vertexAttribPointer = function (idx, size, type, norm, stride, off) {
            const key = this.__rrVao || this;
            let m = glr.attrs.get(key);
            if (!m) { m = []; glr.attrs.set(key, m); }
            m[idx] = { buf: this.__rrAb || null, off, size, type, norm, stride };
            return oVap.apply(this, arguments);
        };
        // 其他畫光暈時要問的狀態也自己記：開關（STENCIL／BLEND）、目前貼圖單元、各單元綁的貼圖、uniform4fv 的值
        const wrapThis = (n, f) => { const fn = P[n]; P[n] = function () { f(this, arguments); return fn.apply(this, arguments); }; };
        wrapThis('enable', (g, a) => { (g.__rrOn || (g.__rrOn = {}))[a[0]] = true; });
        wrapThis('disable', (g, a) => { (g.__rrOn || (g.__rrOn = {}))[a[0]] = false; });
        wrapThis('activeTexture', (g, a) => { g.__rrAct = a[0]; });
        wrapThis('bindTexture', (g, a) => { if (a[0] === g.TEXTURE_2D) (g.__rrTex || (g.__rrTex = {}))[g.__rrAct === undefined ? g.TEXTURE0 : g.__rrAct] = a[1]; });
        wrapThis('uniform4fv', (g, a) => { if (a[0]) glr.u4.set(a[0], Float32Array.from(a[1])); });
        // 模板狀態自己記（光暈借一個位元，畫完要還原；getParameter 問 GPU 每次約 120 µs）
        const st = rt.stencil;
        const track = (n, f) => { const fn = P[n]; P[n] = function () { f.apply(null, arguments); return fn.apply(this, arguments); }; };
        track('stencilFunc', (f, r, m) => { st.func = [f, r, m]; });
        track('stencilFuncSeparate', (face, f, r, m) => { if (face !== 0x0405) st.func = [f, r, m]; });
        track('stencilOp', (a, b, c) => { st.op = [a, b, c]; });
        track('stencilOpSeparate', (face, a, b, c) => { if (face !== 0x0405) st.op = [a, b, c]; });
        track('stencilMask', m => { st.mask = m; });
        track('stencilMaskSeparate', (face, m) => { if (face !== 0x0405) st.mask = m; });
        P.getExtension = function (name) {
            const ext = o.getExtension.apply(this, arguments);
            if (ext && name === 'OES_vertex_array_object' && !ext.__rr) {
                ext.__rr = true;
                const gl = this, bind = ext.bindVertexArrayOES;
                ext.bindVertexArrayOES = function (vao) { gl.__rrVao = vao || null; return bind.apply(this, arguments); };
            }
            if (ext && name === 'ANGLE_instanced_arrays' && !ext.__rr) {
                ext.__rr = true;
                const gl = this, draw = ext.drawArraysInstancedANGLE;
                ext.drawArraysInstancedANGLE = function (mode, first, count, n) {
                    const tr = glr.trace;   // 診斷：window.__rrRoute.trace(true) 開始記每次 instanced 繪製
                    if (rt.curSig === GL_SIG_ROUTE && visible(gl) && rt.ready(gl)) {
                        let r = 'fail';
                        const t0 = performance.now();
                        try { r = routeDraw(gl, ext, draw, mode, first, count, n); }
                        catch (err) { rt.broken = '路線換色：' + err.message; warn(rt.broken); }
                        pf('routeDraw', t0);
                        if (tr && tr.length < 3000) { const am = glr.attrs.get(gl.__rrVao || gl), L = rt.locs.get(gl.__rrProg); tr.push(['R', r, n, L && am && am[L.v] ? am[L.v].off : -1, gl.__rrFb ? 'fb' : 'scr', rt.frameNo]); }
                        if (r === 'done') return undefined;
                        if (r === 'fail') rt.colorOk = false;
                    }
                    else if (tr && tr.length < 3000 && visible(gl)) tr.push(['o', rt.curSig, n, gl.__rrFb ? 'fb' : 'scr', rt.frameNo]);
                    return draw.call(this, mode, first, count, n);
                };
            }
            return ext;
        };
    }

    /**
     * 找出含有 [off, off+len) 的那次上傳，切出這一段。Google 常把好幾塊圖磚的線段（含導航路線）一次上傳，
     * 繪製時的 offset 落在某次上傳的中間（v1.9.0 實機：短路線西段整批「沒有資料」、留著 Google 藍色）。
     * 有好幾次上傳蓋到同一段時用最新的。結果依 offset 快取，上傳有變（版本號增加）才重找。
     */
    function findSub(buf, off, len) {
        const c = rt.slices.get(off);
        if (c && c.at === rt.ver && c.len === len && c.buf === buf) return c.sub;
        let best = null, bestOff = 0;
        for (const [o, e] of (rt.subs.get(buf) || [])) {
            if (o <= off && off + len <= o + e.bytes.length && (!best || e.ver > best.ver)) { best = e; bestOff = o; }
        }
        const sub = best ? { ver: best.ver, bytes: best.bytes.subarray(off - bestOff, off - bestOff + len) } : null;
        if (rt.slices.size > 2000) rt.slices.clear();
        rt.slices.set(off, { at: rt.ver, len, sub, buf });
        return sub;
    }

    /** 程式裡要用到的位置（每個程式查一次） */
    function routeLocs(gl, prog) {
        let L = rt.locs.get(prog);
        if (!L) {
            const u = n => gl.getUniformLocation(prog, n), a = n => gl.getAttribLocation(prog, n);
            L = { v: a('v'), w: a('w'), x: a('x'), l: a('rrL'), on: u('rrOn'), F: u('rrF'), O: u('rrO'), k: u('k'),
                GC: u('rrGC'), GA: u('rrGA'), GS: u('rrGS'), pal: null };
            rt.locs.set(prog, L);
        }
        return L;
    }

    /** 換色（rrOn＝1）或畫光暈（rrOn＝2）前，設好這個程式的配色 uniform（配色換了才重設） */
    function routeUniforms(gl, L, pal) {
        if (L.pal === pal) return;
        const cols = (arr, na) => { const f = []; arr.forEach(h => f.push(...rgb01(h))); f.push(...rgb01(na)); return f; };
        gl.uniform3fv(L.F, cols(pal.fill, RAIN_NA_COLOR));
        gl.uniform3fv(L.O, cols(pal.out, RAIN_NA_OUT));
        if (L.GC) gl.uniform3fv(L.GC, rgb01(pal.fill[2]));
        if (L.GA) gl.uniform1fv(L.GA, [...RIBBON_GLOW_ALPHA, 0]);
        if (L.GS) glr.orig.uniform1f.call(gl, L.GS, RT_GLOW_SCALE);
        L.pal = pal;
    }

    /**
     * Google 畫一批線段時：是導航路線就換色畫（回 'done'），不是就回 'skip'（照原樣畫），出狀況回 'fail'。
     * 這一幀第一次認出路線時，先把上一幀記下的所有路線批次畫一次光暈（都在本體底下）。
     */
    function routeDraw(gl, ext, draw, mode, first, count, n) {
        let T = performance.now();
        const lap = k => { pf('rd.' + k, T); T = performance.now(); };
        const prog = gl.__rrProg !== undefined ? gl.__rrProg : gl.getParameter(gl.CURRENT_PROGRAM);
        const L = routeLocs(gl, prog);
        if (L.v < 0 || L.l < 0 || !L.on) { rt.count('noLoc'); return 'fail'; }
        const am = glr.attrs.get(gl.__rrVao || gl), rec = am && am[L.v];
        const off = rec ? rec.off : gl.getVertexAttribOffset(L.v, gl.VERTEX_ATTRIB_ARRAY_POINTER);
        const vbuf = rec ? rec.buf : gl.getVertexAttrib(L.v, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
        const sub = findSub(vbuf, off, n * 20);
        lap('find');
        if (!sub) { rt.count('noData'); rtDiag({ off, n, noData: true }); return 'skip'; }
        const sc = glr.scene, geo = routeGeo(sc);
        lap('geo');
        // 這批是不是我們的路線：只看形狀（同一條路線換欄不用重判）；每批資料（offset＋版本）只判一次
        let c = rt.cls.get(off);
        if (!c || c.ver !== sub.ver || c.geo !== geo || c.sv !== rt.styleVer) {
            const k = (c && c.ver === sub.ver) ? c.k : Array.from(gl.getUniform(prog, L.k));
            const info = {};
            const style = routeStyle(gl, prog, L);
            c = { ver: sub.ver, geo, k, mask: routeMask(sub.bytes, n, k, geo, info, style), sv: rt.styleVer };
            rtDiag({ off, n, route: !!c.mask, ...info });
            rt.cls.set(off, c);
            lap('classify');
        }
        if (!c.mask) { rt.count('notRoute'); lap('skip'); return 'skip'; }
        const e = routeLevelBuf(gl, off, sub, n, c.k, sc, geo, c.mask);
        lap('levels');
        rt.batches.set(off, { n, k: c.k, mask: c.mask, frame: rt.frameNo, buf: vbuf });
        routeUniforms(gl, L, sc.pal);
        lap('uniforms');
        // 畫進 Google 的暫存畫布（framebuffer，圖磚快取）時不畫光暈：光暈一次畫所有批次、用的是畫面上的位置，
        // 畫進暫存畫布會變成貼錯位置的光暈片段（2026-12-09 實機：縮放到某些級數出現只有光暈、沒有本體的一段）
        if (!rt.glowDone && !gl.__rrFb) {
            rt.glowDone = true;
            try { captureRouteEnv(gl, ext, draw, prog, L, mode, count); } catch (err) { rt.env = null; }
            // v1.14.0 起不再替 Google 的路線畫光暈：滑鼠不在面板上只換顏色、粗細跟 Google 一樣；
            // 在面板上時整條蓋上我們自己的粗色帶（本身就有光暈＋掃描線）。縮放時光暈常只跟上部分批次 → 一小段粗線閃一下（使用者回報）
        }
        lap('glow');
        const saved = gl.__rrAb !== undefined ? gl.__rrAb : gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        bindLevels(gl, ext, L, e.buf);
        glr.orig.uniform1f.call(gl, L.on, 1);
        try { draw.call(ext, mode, first, count, n); }
        finally { unbindLevels(gl, ext, L, saved); glr.orig.uniform1f.call(gl, L.on, 0); }
        lap('draw');
        rt.routeDraws++;
        rt.count('ok');
        return 'done';
    }

    // 自己記的狀態（v1.13.1）：記不到才問 GPU
    const isOn = (gl, cap) => (gl.__rrOn && cap in gl.__rrOn) ? gl.__rrOn[cap] : gl.isEnabled(cap);
    const curAB = gl => gl.__rrAb !== undefined ? gl.__rrAb : gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const curVao = (gl, vx) => gl.__rrVao !== undefined ? gl.__rrVao : gl.getParameter(vx.VERTEX_ARRAY_BINDING_OES);
    const curAct = gl => gl.__rrAct !== undefined ? gl.__rrAct : gl.getParameter(gl.ACTIVE_TEXTURE);
    function bindLevels(gl, ext, L, buf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(L.l);
        gl.vertexAttribPointer(L.l, 1, gl.FLOAT, false, 0, 0);
        ext.vertexAttribDivisorANGLE(L.l, 1);
    }
    function unbindLevels(gl, ext, L, saved) {
        ext.vertexAttribDivisorANGLE(L.l, 0);
        gl.disableVertexAttribArray(L.l);
        gl.bindBuffer(gl.ARRAY_BUFFER, saved);
    }

    /** 每批線段的級數緩衝：線段對到路線哪個點只算一次（跟形狀有關），換欄只重查級數 */
    function routeLevelBuf(gl, off, sub, n, k, sc, geo, mask) {
        let e = rt.bufs.get(off);
        if (!e) { e = { buf: gl.createBuffer() }; rt.bufs.set(off, e); }
        if (e.ver !== sub.ver || e.geo !== geo || e.n !== n || e.start !== rt.lastIdx || e.mask !== mask) {
            const m = matchSegments(sub.bytes, n, k, geo, rt.lastIdx, mask);
            Object.assign(e, { ver: sub.ver, geo, n, mask, start: rt.lastIdx, idx: m.idx, end: m.end, sc: null });
        }
        rt.lastIdx = e.end;
        if (e.sc !== sc) {
            const lv = levelsOfPoints(sc, geo), levels = new Float32Array(n);
            for (let i = 0; i < n; i++) levels[i] = e.idx[i] < 0 ? RT_LV_SKIP : lv[e.idx[i]];
            const saved = gl.__rrAb !== undefined ? gl.__rrAb : gl.getParameter(gl.ARRAY_BUFFER_BINDING);
            gl.bindBuffer(gl.ARRAY_BUFFER, e.buf);
            gl.bufferData(gl.ARRAY_BUFFER, levels, gl.DYNAMIC_DRAW);
            gl.bindBuffer(gl.ARRAY_BUFFER, saved);
            e.sc = sc;
        }
        return e;
    }

    /**
     * 用 Google 的路線程式，把最近看到的每一批導航路線線段（含這一批）再畫一次。
     * pass＝2：光暈（模板位元讓每像素只畫一次，接頭重疊不會變深，畫完清掉這個位元）；pass＝1：本體換色。
     * 每批的線段資料在同一個緩衝裡、只差 offset：暫時把 v／w／x 三個屬性指到那一批、k 換成那一批的，畫完還原。
     */
    function drawRouteBatches(gl, ext, draw, prog, L, mode, count, pass) {
        for (const [off, b] of rt.batches) if (rt.frameNo - b.frame > 2 && pass === 2 && !rt.inRedraw) rt.batches.delete(off);
        const list = [...rt.batches.entries()];
        if (!list.length) return 0;
        const savedIdx = rt.lastIdx;
        const sc = glr.scene, geo = routeGeo(sc);
        const am = glr.attrs.get(gl.__rrVao || gl);
        const ptr = l => (am && am[l]) ? { b: am[l].buf, o: am[l].off, s: am[l].size, t: am[l].type, n: am[l].norm, st: am[l].stride } : ({ b: gl.getVertexAttrib(l, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING),
            o: gl.getVertexAttribOffset(l, gl.VERTEX_ATTRIB_ARRAY_POINTER),
            s: gl.getVertexAttrib(l, gl.VERTEX_ATTRIB_ARRAY_SIZE), t: gl.getVertexAttrib(l, gl.VERTEX_ATTRIB_ARRAY_TYPE),
            n: gl.getVertexAttrib(l, gl.VERTEX_ATTRIB_ARRAY_NORMALIZED), st: gl.getVertexAttrib(l, gl.VERTEX_ATTRIB_ARRAY_STRIDE) });
        const P = [L.v, L.w, L.x].map(l => (l >= 0 ? { l, ...ptr(l) } : null));
        if (P[0] === null || !P[0].b) throw new Error('讀不到線段屬性');
        const kNow = glr.u4.get(L.k) || gl.getUniform(prog, L.k);
        const savedAB = curAB(gl);
        const S = rt.stencil, sOn = isOn(gl, gl.STENCIL_TEST), bOn = isOn(gl, gl.BLEND);
        const bs = glr.bs || [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO], be = glr.be || [gl.FUNC_ADD, gl.FUNC_ADD];
        let drawn = 0;
        try {
            if (pass === 2) {
                gl.enable(gl.STENCIL_TEST);
                gl.stencilMask(RT_STENCIL_BIT);
                gl.stencilFunc(gl.NOTEQUAL, RT_STENCIL_BIT, RT_STENCIL_BIT);
                gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
                gl.enable(gl.BLEND);
                gl.blendEquation(gl.FUNC_ADD);
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            }
            glr.orig.uniform1f.call(gl, L.on, pass);
            rt.lastIdx = 0;
            for (const [off, b] of list) {
                const sub = findSub(b.buf, off, b.n * 20);
                if (!sub) continue;
                const e = routeLevelBuf(gl, off, sub, b.n, b.k, sc, geo, b.mask);
                // 用這一批自己的緩衝：offset 在不同緩衝會重複，拿目前綁的緩衝去畫別批的 offset 會畫出別的線段
                // （2026-12-09 實機：光暈畫到山上的溪流、沒有本體的光暈片段）
                P.forEach(p => {
                    if (!p) return;
                    gl.bindBuffer(gl.ARRAY_BUFFER, b.buf || p.b);
                    gl.vertexAttribPointer(p.l, p.s, p.t, p.n, p.st, off + (p.o - P[0].o));
                });
                gl.uniform4fv(L.k, b.k);
                bindLevels(gl, ext, L, e.buf);
                draw.call(ext, mode, 0, count, b.n);
                ext.vertexAttribDivisorANGLE(L.l, 0);
                gl.disableVertexAttribArray(L.l);
                drawn++;
            }
            if (pass === 2) gl.clear(gl.STENCIL_BUFFER_BIT);       // stencilMask 只開這個位元，只清它
        } finally {
            glr.orig.uniform1f.call(gl, L.on, 0);
            P.forEach(p => {
                if (!p) return;
                gl.bindBuffer(gl.ARRAY_BUFFER, p.b);
                gl.vertexAttribPointer(p.l, p.s, p.t, p.n, p.st, p.o);
            });
            gl.bindBuffer(gl.ARRAY_BUFFER, savedAB);
            gl.uniform4fv(L.k, kNow);
            if (pass === 2) {
                gl.stencilMask(S.mask);
                gl.stencilFunc(S.func[0], S.func[1], S.func[2]);
                gl.stencilOp(S.op[0], S.op[1], S.op[2]);
                (sOn ? gl.enable : gl.disable).call(gl, gl.STENCIL_TEST);
                (bOn ? gl.enable : gl.disable).call(gl, gl.BLEND);
                gl.blendFuncSeparate(bs[0], bs[1], bs[2], bs[3]);
                gl.blendEquationSeparate(be[0], be[1]);
            }
            rt.lastIdx = savedIdx;
        }
        return drawn;
    }

    function routeGlow(gl, ext, draw, prog, L, mode, count) {
        return drawRouteBatches(gl, ext, draw, prog, L, mode, count, 2);
    }

    /** 記下 Google 畫導航路線時的環境（程式、VAO、貼圖），靜止幀要自己用它重畫 */
    function captureRouteEnv(gl, ext, draw, prog, L, mode, count) {
        const vx = glr.vaoExt;
        if (!vx) return;
        if (!L.units) {
            const u = n => { const l = gl.getUniformLocation(prog, n); return l ? gl.getUniform(prog, l) : null; };
            L.units = [u('e'), u('g')].filter(x => typeof x === 'number');
        }
        const tt = gl.__rrTex;
        const tex = (tt && L.units.every(un => (gl.TEXTURE0 + un) in tt)) ? L.units.map(un => [un, tt[gl.TEXTURE0 + un]]) : (() => {
            const act = curAct(gl);
            const r = L.units.map(un => { gl.activeTexture(gl.TEXTURE0 + un); return [un, gl.getParameter(gl.TEXTURE_BINDING_2D)]; });
            gl.activeTexture(act);
            return r;
        })();
        rt.env = { gl, ext, draw, prog, L, mode, count, vao: curVao(gl, vx), tex };
    }

    /**
     * 靜止幀（Google 只貼快取底圖、沒重畫路線）而色帶換了（例如指到別欄）：
     * 用 Google 的路線程式和形狀，自己在貼上的底圖上重畫一次光暈＋本體。相機沒動，程式裡的相機 uniform 還是對的。
     * 成功回 true；畫不了（還沒記到環境）回 false，改用自己的色帶頂著。
     */
    function routeRedraw(gl) {
        const E = rt.env;
        if (!E || E.gl !== gl || !rt.batches.size || rt.broken) return false;
        const vx = glr.vaoExt;
        const sv = { prog: gl.getParameter(gl.CURRENT_PROGRAM), vao: gl.getParameter(vx.VERTEX_ARRAY_BINDING_OES),
            act: gl.getParameter(gl.ACTIVE_TEXTURE), depth: gl.isEnabled(gl.DEPTH_TEST), blend: gl.isEnabled(gl.BLEND),
            cull: gl.isEnabled(gl.CULL_FACE), scissor: gl.isEnabled(gl.SCISSOR_TEST) };
        const bs = glr.bs || [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO], be = glr.be || [gl.FUNC_ADD, gl.FUNC_ADD];
        const texSaved = E.tex.map(([un]) => { gl.activeTexture(gl.TEXTURE0 + un); return [un, gl.getParameter(gl.TEXTURE_BINDING_2D)]; });
        rt.inRedraw = true;
        let camSaved = null;
        try {
            glr.orig.useProgram.call(gl, E.prog);
            vx.bindVertexArrayOES(E.vao);
            E.tex.forEach(([un, t]) => { gl.activeTexture(gl.TEXTURE0 + un); gl.bindTexture(gl.TEXTURE_2D, t); });
            gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
            routeUniforms(gl, E.L, glr.scene.pal);
            // 路線程式裡的相機是 Google 上次畫「快取底圖」時的（離屏、範圍不同），直接用會畫到看不見的地方
            // （v1.9.1 實機：靜止時換欄路線不換色）→ 換成畫面這一幀的相機（跟我們自己注入色帶用的同一組），畫完還原
            const cam = glr.cam, U = E.L.cam || (E.L.cam = { l: gl.getUniformLocation(E.prog, 'l'),
                m: gl.getUniformLocation(E.prog, 'm'), n: gl.getUniformLocation(E.prog, 'n'), p: gl.getUniformLocation(E.prog, 'p') });
            if (!cam || !cam.hi || !U.l || !U.m || !U.n || !U.p) return false;
            camSaved = { l: gl.getUniform(E.prog, U.l), m: gl.getUniform(E.prog, U.m), n: gl.getUniform(E.prog, U.n), p: gl.getUniform(E.prog, U.p) };
            gl.uniform3fv(U.l, cam.hi); gl.uniform3fv(U.m, cam.lo);
            glr.orig.uniformMatrix4fv.call(gl, U.n, false, cam.M); glr.orig.uniform1f.call(gl, U.p, cam.S);
            gl.enable(gl.BLEND);
            gl.blendEquation(gl.FUNC_ADD);
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            drawRouteBatches(gl, E.ext, E.draw, E.prog, E.L, E.mode, E.count, 1);
            rt.count('redraw');
            return true;
        } finally {
            rt.inRedraw = false;
            if (camSaved) {
                const U = E.L.cam;
                gl.uniform3fv(U.l, camSaved.l); gl.uniform3fv(U.m, camSaved.m);
                glr.orig.uniformMatrix4fv.call(gl, U.n, false, camSaved.n); glr.orig.uniform1f.call(gl, U.p, camSaved.p);
            }
            texSaved.forEach(([un, t]) => { gl.activeTexture(gl.TEXTURE0 + un); gl.bindTexture(gl.TEXTURE_2D, t); });
            gl.activeTexture(sv.act);
            vx.bindVertexArrayOES(sv.vao);
            glr.orig.useProgram.call(gl, sv.prog);
            (sv.depth ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST);
            (sv.cull ? gl.enable : gl.disable).call(gl, gl.CULL_FACE);
            (sv.scissor ? gl.enable : gl.disable).call(gl, gl.SCISSOR_TEST);
            (sv.blend ? gl.enable : gl.disable).call(gl, gl.BLEND);
            gl.blendFuncSeparate(bs[0], bs[1], bs[2], bs[3]);
            gl.blendEquationSeparate(be[0], be[1]);
        }
    }

    // ── 路線形狀（跟哪一欄無關，換欄不用重算）──
    const RT_NEAR = 5e-6;              // 線段中點離路線折線這麼近（世界單位，約 200 m）算「貼著」
    const RT_NEAR_SHARE = 0.75;        // 抽樣裡這麼多貼著就算導航路線
    const RT_SAMPLES = 12;
    const RT_PARALLEL = 0.7;           // 線段跟最近那段路線的夾角 cos 至少這麼多（約 45° 以內）才算沿著路線
    const RT_MAX_BREAKS = 3;           // 路線批每組（同一個 w.xy）最多幾個斷點（實測都是 1＝外框＋本體兩趟；留餘裕給跨出圖磚再進來）
    const RT_CELL = 2e-5;              // 格網邊長（約 800 m）：找附近的路線點只看自己和周圍 8 格
    const geoCache = new WeakMap();

    /** 這條路線的點（去掉接頭重複）＋格網。key＝時間軸陣列（同一條路線換欄時不變） */
    function routeGeo(sc) {
        const key = sc.geo || sc;
        let g = geoCache.get(key);
        if (!g) {
            const pts = [];
            sc.runs.forEach((r, ri) => r.pts.forEach((p, j) => { if (ri > 0 && j === 0) return; pts.push(p); }));
            const grid = new Map();
            pts.forEach((p, i) => {
                const kk = Math.floor(p[0] / RT_CELL) + ',' + Math.floor(p[1] / RT_CELL);
                let a = grid.get(kk); if (!a) grid.set(kk, a = []); a.push(i);
            });
            g = { pts, grid };
            geoCache.set(key, g);
        }
        return g;
    }

    /** 附近的路線點序號（自己＋周圍 8 格） */
    function nearIdx(geo, x, y) {
        const cx = Math.floor(x / RT_CELL), cy = Math.floor(y / RT_CELL), out = [];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            const a = geo.grid.get((cx + dx) + ',' + (cy + dy));
            if (a) for (const i of a) out.push(i);
        }
        return out;
    }

    const segMid = (dv, i, k) => {
        const b = i * 20, f = k[3] / 16;
        return [k[0] + (dv.getInt16(b, true) + dv.getInt16(b + 4, true)) / 2 * f,
            k[1] + (dv.getInt16(b + 2, true) + dv.getInt16(b + 6, true)) / 2 * f];
    };

    // 選中路線的本體色（樣式貼圖第 7 列）：深藍紫色系。實測（2026-11-25～12-02）：
    //   選中 14 級 #23038e（亮度 28）、16 級 #0e0158（亮度 15）——會隨縮放級數變，不能寫死單色（v1.11.2 的錯）；
    //   替代路線 #3331f3／#302ff7（亮度約 70）；路況（紅 #bd2b2b、橘 #ffb33f）只改第 10 列；街道灰色系。
    // → 「藍紫色調（B 比 R、G 都高 SEL_HUE_GAP 以上）而且亮度 < SEL_MAX_LUM」才算選中路線。
    // 不能「邊用邊學」：v1.11.0～1.11.1 用投票學，只有替代路線的批次裡「最深」的就是替代色，被學進去、三條全塗。
    const SEL_HUE_GAP = 50;
    const SEL_MAX_LUM = 45;           // 選中 15～28、替代約 70，取中間
    // 本體色要看得見才算：17 級山上溪流、小路的樣式本體是 #0e0158 但透明（a＝0，只畫外框），色調亮度都像選中路線
    // （2026-12-09 實機：點格子飛到 17 級，這類組 63 組被當成路線、整片塗成雨勢色）。選中路線 a＝255
    const SEL_MIN_ALPHA = 128;
    const RT_COLOR_MISS_MAX = 20;     // 幾何判斷像路線、但顏色一次都沒對上的組累積這麼多 → Google 換配色了，退回幾何判斷並在 ⓘ 警告

    /** 「r.g.b.a/r.g.b.a」（本體/外框）的本體色是不是選中路線的顏色 */
    function isSelFill(pair) {
        const [r, g, b, a] = pair.split('/')[0].split('.').map(Number);
        return a >= SEL_MIN_ALPHA && b - r >= SEL_HUE_GAP && b - g >= SEL_HUE_GAP && 0.299 * r + 0.587 * g + 0.114 * b < SEL_MAX_LUM;
    }

    /**
     * 讀 Google 的線條樣式：每段線段的 w.xy 查貼圖 g 得到樣式位置 P（Ba：g＋b·256、a），
     * 再查貼圖 e 的第 18·P.y＋7 列（本體色，shader 的 _k）、＋10 列（外框色，_j）。跟頂點 shader 的 Ca／Aa 一樣。
     * 選中路線（2026-11-25 實測，自行車與汽車相同）本體 #23038e、外框 #450efb；替代路線 #3331f3／#b8c9fd；街道灰色系。
     * 本體色是深藍紫（isSelFill）就是選中路線（不看形狀）；路況只改外框色（第 10 列），所以只比本體色。
     * 讀一次兩張貼圖約 9 ms（1024×64＋16384×18），只在第一次或 Google 改了貼圖（texSubImage2D／texImage2D）時重讀。
     */
    function routeStyle(gl, prog, L) {
        try {
            if (!L.su) {
                const u = x => { const l = gl.getUniformLocation(prog, x); return l ? gl.getUniform(prog, l) : null; };
                L.su = { e: u('e'), g: u('g'), f: Array.from(u('f') || []), d: Array.from(u('d') || []) };
            }
            const S = L.su;
            if (typeof S.e !== 'number' || typeof S.g !== 'number' || S.f.length < 2 || S.d.length < 2) return null;
            const tt = gl.__rrTex || {};
            let te = tt[gl.TEXTURE0 + S.e], tg = tt[gl.TEXTURE0 + S.g];
            if (te === undefined || tg === undefined) {
                const act = curAct(gl);
                gl.activeTexture(gl.TEXTURE0 + S.e); te = gl.getParameter(gl.TEXTURE_BINDING_2D);
                gl.activeTexture(gl.TEXTURE0 + S.g); tg = gl.getParameter(gl.TEXTURE_BINDING_2D);
                gl.activeTexture(act);
            }
            let st = rt.style;
            // 整張讀回很貴（e 16384×18＋g 1024×64，約 1.4 MB，一次幾 ms）。v1.13.1 曾假設「Google 只補新樣式、舊格子不會改」，
            // 只在查到沒見過的樣式才重讀——實測不成立（v1.13.4）：同一格會換成別的樣式，GPU 照新貼圖把路線畫出來，
            // 我們照舊對照表查成道路 → 路線一段沒換色；反過來溪流、山路被當成路線塗色。所以貼圖一改（dirty）就整張重讀、對照表作廢、每批重判。
            const load = () => {
                const gw = S.f[0], gh = S.f[1], ew = S.d[0], eh = S.d[1];
                const t0 = performance.now();
                const G = readTex(gl, tg, gw, gh), E = readTex(gl, te, ew, eh);
                pf('readTex', t0);
                if (!G || !E) return null;
                return (rt.style = { tg, te, G, E, gw, gh, ew, eh, dirty: false });
            };
            if (!st || st.tg !== tg || st.te !== te || st.dirty) { st = load(); rt.pairs.clear(); rt.styleVer++; if (!st) return null; }
            return {
                pairOf(x, y) {
                    const key = x * 65536 + y;
                    let p = rt.pairs.get(key);
                    if (p !== undefined) return p;
                    p = stylePairAt(st, x, y);
                    rt.pairs.set(key, p);
                    return p;
                },
                isRoute(pair) { const y = isSelFill(pair); if (y) rt.colorHits++; return y; },
                // 顏色從沒對上、幾何卻一直像路線：Google 換了配色 → 退回幾何判斷
                known() { return rt.colorHits > 0; },
                fallback() { return !rt.colorHits && rt.colorMiss >= RT_COLOR_MISS_MAX; },
                miss() { if (!rt.colorHits && ++rt.colorMiss === RT_COLOR_MISS_MAX) rt.styleVer++; },
            };
        } catch (e) { rt.count('styleErr'); return null; }
    }

    /** 把一張貼圖整張讀出來（掛到暫時的 framebuffer 上 readPixels；畫面的 framebuffer 綁定會還原） */
    /** 樣式 (x,y) 在貼圖副本裡的「本體色/外框色」（同 shader：g 的像素 → e 第 18·P.y＋7、＋10 列） */
    function stylePairAt(st, x, y) {
        if (!(x < st.gw && y < st.gh)) return null;
        const i = (y * st.gw + x) * 4, px = st.G[i + 1] + st.G[i + 2] * 256, py = st.G[i + 3];
        if (!(px < st.ew && 18 * py + 10 < st.eh)) return null;
        const row = r => { const j = ((18 * py + r) * st.ew + px) * 4; return st.E.slice(j, j + 4).join('.'); };
        return row(7) + '/' + row(10);
    }

    function readTex(gl, tex, w, h) {
        if (!tex || !(w > 0) || !(h > 0)) return null;
        const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING), fb = gl.createFramebuffer();
        try {
            gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
            const px = new Uint8Array(w * h * 4);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
            return px;
        } finally {
            gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
            gl.deleteFramebuffer(fb);
        }
    }

    const RT_DIAG_MAX = 200;
    /** 記一筆判斷細節（只給 window.__rrRoute.state.diag 看；時間是頁面載入後的毫秒） */
    function rtDiag(d) {
        d.t = Math.round(performance.now());
        rt.diag.push(d);
        if (rt.diag.length > RT_DIAG_MAX) rt.diag.splice(0, rt.diag.length - RT_DIAG_MAX);
    }

    /**
     * 這一段線段是不是「沿著」路線：中點離路線折線夠近（RT_NEAR），而且跟那一段路線方向差不多（|cos| ≥ RT_PARALLEL）。
     * 只看距離不夠（v1.10.1 實機 17 級）：替代路線在終點附近往南岔出去那一截，圖磚裡只剩離路線 200 m 內的部分，
     * 整組都「貼著」→ 被塗色。岔出去的線跟路線垂直，方向一比就分得出來。(ux, uy)＝線段方向（不用單位化）。
     */
    function nearRoute(geo, x, y, ux, uy) {
        const pts = geo.pts, T2 = RT_NEAR * RT_NEAR, U2 = ux * ux + uy * uy;
        for (const j of nearIdx(geo, x, y)) {
            for (const q of [j - 1, j]) {
                if (q < 0 || q + 1 >= pts.length) continue;
                const a = pts[q], c = pts[q + 1], dx = c[0] - a[0], dy = c[1] - a[1], L2 = dx * dx + dy * dy;
                const t = L2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2)) : 0;
                const ex = a[0] + dx * t - x, ey = a[1] + dy * t - y;
                if (ex * ex + ey * ey > T2) continue;
                const dot = ux * dx + uy * dy;
                if (!U2 || !L2 || dot * dot >= RT_PARALLEL * RT_PARALLEL * U2 * L2) return true;
            }
        }
        return false;
    }

    /**
     * 這批線段裡哪些是我們的路線（純函式）。回傳每段一個 0／1 的 Uint8Array；一段都不是回 null。
     * 不能整批判斷（v1.8.0～1.9.4 的做法），實機量到兩種錯（v1.9.4，自行車短路線）：
     *  ①同一批裡有好幾條路線：選中的、兩條替代路線一起畫，各占三分之一，整批「貼著」的比例不到門檻 → 低級數整條沒換色。
     *  ②路線旁的圖磚街道也貼著路線（RT_NEAR 約 200 m，因為取樣折線在彎路抄捷徑，不能再收緊）→ 高級數整塊街道塗成雨勢色。
     * 線段資料 byte 8～11 是 w.xy（樣式；頂點 shader 用它查樣式貼圖），同一條線用同一個值：選中路線、每條替代路線、
     * 每一類街道各自一組。所以依 w.xy 分組，每組自己判斷：
     *  - 整批先看：任何一組的斷點（前一段終點≠下一段起點）> RT_MAX_BREAKS 就是圖磚資料，整批不算。
     *    導航路線那幾批只有路線（選中＋替代），每組在一塊圖磚裡是一條線、畫外框＋本體兩趟＝1 個斷點；
     *    圖磚那幾批一定有很多條路的街道類、建築輪廓，斷點很多。v1.10.0 只看單組的斷點，
     *    17 級時路線旁的短街、建築輪廓、路線底下那條路本身（各自斷點少）還是被塗色（實機量：圖磚批 35 批全部有 >3 斷點的組，路線批全部 ≤1）。
     *  - 再每組判斷：均勻抽 RT_SAMPLES 段，「沿著」路線（nearRoute：夠近且方向相近）的比例 ≥ RT_NEAR_SHARE 才是選中路線。
     */
    function routeMask(bytes, n, k, geo, info, style) {
        if (geo.pts.length < 2 || n < 1) return null;
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const groups = new Map();
        for (let i = 0; i < n; i++) {
            const b = i * 20, key = dv.getUint16(b + 8, true) * 65536 + dv.getUint16(b + 10, true);
            let g = groups.get(key);
            if (!g) groups.set(key, g = { segs: [], breaks: 0, ex: 0, ey: 0 });
            const sx = dv.getInt16(b, true), sy = dv.getInt16(b + 2, true);
            if (g.segs.length && (Math.abs(sx - g.ex) > 1 || Math.abs(sy - g.ey) > 1)) g.breaks++;
            g.ex = dv.getInt16(b + 4, true); g.ey = dv.getInt16(b + 6, true);
            g.segs.push(i);
        }
        const pairOf = key => (style ? style.pairOf(key >>> 16, key & 65535) : null);
        if (info) info.groups = [...groups.entries()].map(([key, g]) => [(key >>> 16) + ',' + (key & 65535), g.segs.length, g.breaks, pairOf(key)]);
        const tile = [...groups.values()].some(g => g.breaks > RT_MAX_BREAKS);
        let mask = null;
        const take = g => { if (!mask) mask = new Uint8Array(n); for (const i of g.segs) mask[i] = 1; };
        for (const [key, g] of groups) {
            // 讀得到顏色就只看顏色：選中路線的本體色不管在哪一批、形狀怎樣都算——跟使用者看的是同一個東西
            const pair = pairOf(key);
            if (pair && style.isRoute(pair)) { take(g); continue; }
            if (pair && !style.fallback()) { if (tile || style.known()) continue; g.colorOnly = true; }
            if (tile) continue;
            g.pair = pair;
            const m = Math.min(g.segs.length, RT_SAMPLES);
            let hit = 0;
            for (let s = 0; s < m; s++) {
                const i = g.segs[Math.floor((s + 0.5) * g.segs.length / m)], b = i * 20;
                const [x, y] = segMid(dv, i, k);
                if (nearRoute(geo, x, y, dv.getInt16(b + 4, true) - dv.getInt16(b, true), dv.getInt16(b + 6, true) - dv.getInt16(b + 2, true))) hit++;
            }
            if (info) (info.hits || (info.hits = [])).push(hit + '/' + m);
            if (hit < m * RT_NEAR_SHARE) continue;
            // 顏色讀得到但不是選中色：不算路線（替代路線共用國道時也「沿著」），只記一筆給 fallback 判斷
            if (g.colorOnly) { style.miss(); continue; }
            take(g);
        }
        return mask;
    }

    /**
     * 每段線段對到路線的哪個點（純函式）。取「離線段中點最近的點」；來回走同一條路時最近點有兩個，
     * 所以從上一段對到的位置往後找、差不多近就用後面的（線段照路線順序排）。
     */
    function matchSegments(bytes, n, k, geo, startIdx, mask) {
        const pts = geo.pts, dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const idx = new Int32Array(n);
        let last = Math.min(startIdx || 0, pts.length - 1);
        for (let i = 0; i < n; i++) {
            if (mask && !mask[i]) { idx[i] = -1; continue; }      // 不是我們的路線：不對點、也不影響「往後找」的位置
            const [x, y] = segMid(dv, i, k);
            const d2 = j => (pts[j][0] - x) * (pts[j][0] - x) + (pts[j][1] - y) * (pts[j][1] - y);
            let cand = nearIdx(geo, x, y);
            if (!cand.length) cand = pts.map((p, j) => j);
            let best = Infinity, bi = cand[0];
            for (const j of cand) { const d = d2(j); if (d < best) { best = d; bi = j; } }
            const tol = Math.max(best * 2.25, 1e-16);
            let fwd = -1;
            for (const j of cand) if (j >= last && d2(j) <= tol && (fwd < 0 || j < fwd)) fwd = j;
            if (fwd >= 0) bi = fwd;
            last = bi;
            idx[i] = bi;
        }
        return { idx, end: last };
    }

    /** 路線每個點的級數（4＝無資料），跟 routeGeo 的點一一對應 */
    function levelsOfPoints(sc, geo) {
        if (sc.lvPts && sc.lvGeo === geo) return sc.lvPts;
        const lv = new Float32Array(geo.pts.length);
        let i = 0;
        sc.runs.forEach((r, ri) => r.pts.forEach((p, j) => { if (ri > 0 && j === 0) return; lv[i++] = r.level == null ? 4 : r.level; }));
        sc.lvPts = lv; sc.lvGeo = geo;
        return lv;
    }

    function glBreak(why) {
        if (glr.broken) return;
        glr.broken = why;
        warn('WebGL 模式停用，改回 SVG 疊加：' + why);
        setTimeout(() => { try { drawRibbon(); } catch (e) { /* 面板可能已關 */ } }, 0);
    }

    function glEnsure(gl) {
        if (glr.prog && glr.gl === gl) return true;
        const vaoExt = gl.getExtension('OES_vertex_array_object');
        if (!vaoExt) { glBreak('沒有 OES_vertex_array_object'); return false; }
        const sh = (type, src) => {
            const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
            return s;
        };
        const prog = gl.createProgram();
        gl.attachShader(prog, sh(gl.VERTEX_SHADER, GL_VS));
        gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, GL_FS));
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
        glr.sig.set(prog, 'mine');
        const loc = { M: gl.getUniformLocation(prog, 'M'), k: gl.getUniformLocation(prog, 'k'),
            dpr: gl.getUniformLocation(prog, 'dpr'), a: gl.getUniformLocation(prog, 'a'), off: gl.getUniformLocation(prog, 'off') };
        for (const a of ['aP', 'aN', 'aQ', 'aK', 'aF', 'aO', 'aG']) loc[a] = gl.getAttribLocation(prog, a);
        const buf = gl.createBuffer();
        const vao = vaoExt.createVertexArrayOES();
        const savedVao = gl.getParameter(vaoExt.VERTEX_ARRAY_BINDING_OES);
        const savedBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        vaoExt.bindVertexArrayOES(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        const F = 4, stride = GL_VERT_FLOATS * F;
        const attr = (l, n, off) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride, off * F); };
        attr(loc.aP, 2, 0); attr(loc.aN, 2, 2); attr(loc.aQ, 2, 4); attr(loc.aK, 1, 6); attr(loc.aF, 3, 7); attr(loc.aO, 3, 10); attr(loc.aG, 1, 13);
        vaoExt.bindVertexArrayOES(savedVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, savedBuf);
        Object.assign(glr, { gl, prog, buf, vao, vaoExt, loc });
        return true;
    }

    /** 在 Google 畫文字之前畫我們的色帶；所有改過的 GL 狀態都還原 */
    function glInject(gl, mode = 'all') {
        const cam = glr.cam;
        // 只比畫到螢幕上的那幾幀：Google 載圖磚時會用別的相機畫進暫存畫布（framebuffer），拿來比會誤判成地圖在動
        if (cam && !gl.__rrFb) {
            const lc = rt.lastCam;
            if (lc && (lc.cx !== cam.cx || lc.cy !== cam.cy || lc.S !== cam.S)) markMapMoving();
            rt.lastCam = cam;
        }
        glr.frame++;
        glr.injectedAt = performance.now();
        if (glr.svgHold) { glr.svgHold = false; setTimeout(clearSvgRibbon, 0); }
        if (mode === 'glow') rt.glowDone = true;
        const sc = glr.scene;
        if (!cam || !sc || !sc.runs.length) return;
        if (!glEnsure(gl)) return;
        const canvas = gl.canvas;
        const cssW = canvas.clientWidth || canvas.width;
        // 相機單位／CSS px（不傾斜時）：clip_x = M0·X / M15，畫面半寬 = cssW/2
        const k = cam.M[15] / (cssW / 2) / cam.M[0];
        if (!(k > 0) || Math.abs(cam.M[4]) > 1e-6 || Math.abs(cam.M[1]) > 1e-6) return;   // 有旋轉或傾斜：先不畫
        // 縮放差超過半級、畫布大小變了、或內容換了才重建網格；平移與小幅縮放只改 uniform
        const z = Math.log2(cam.S);
        const bm = glr.built;
        let verts;
        const same = bm && bm.sc === sc && bm.pal === sc.pal && bm.marker === sc.marker && bm.k === k;
        // 連續縮放中跨過半級：250 ms 內重建過就先沿用（放大縮小只是線段間距跟著變，看不出來），停下來再重建，
        // 免得縮放途中卡一下（長路線重建一次可達上百 ms）
        if (same && (Math.abs(z - bm.z) <= 0.5 || performance.now() - bm.at < 250)) {
            if (Math.abs(z - bm.z) > 0.5) glRequestRedraw();
            verts = bm.verts;
        } else {
            const o = sc.runs[0].pts[0];
            const f = cam.S / k;                                     // 建網格這時的 px／世界單位
            const toPx = ([wx, wy]) => ({ x: (wx - o[0]) * f, y: (wy - o[1]) * f });
            // 投影後離上一個保留點不到 RIBBON_MIN_STEP_PX 就略過（每段頭尾一定保留）：
            // 縮小時一整條路線幾千個點擠在幾百 px 裡，不略過的話網格上千段（v1.6.2 實測長路線注入一次 400 ms），
            // 而且相鄰點近到不到 1 px 時斜接法線會亂翻，帶子自己折疊成一節一節（使用者實機看到的蜈蚣條紋）
            const runs = sc.runs.map(r => {
                const pts = [];
                r.pts.forEach((w, i) => {
                    const p = toPx(w), last = pts[pts.length - 1];
                    if (last && i < r.pts.length - 1 && Math.abs(p.x - last.x) < RIBBON_MIN_STEP_PX &&
                        Math.abs(p.y - last.y) < RIBBON_MIN_STEP_PX) return;
                    pts.push(p);
                });
                return { level: r.level, pts: simplifyPx(pts, GL_SIMPLIFY_PX) };
            });
            verts = buildRibbonMesh(runs, sc.pal, sc.marker && toPx(sc.marker));
            glr.built = { sc, pal: sc.pal, marker: sc.marker, k, z, S: cam.S, o, verts, uploaded: false, at: performance.now() };
        }
        if (!verts.length) return;
        const { prog, buf, vao, vaoExt, loc } = glr;
        const st = {
            vao: gl.getParameter(vaoExt.VERTEX_ARRAY_BINDING_OES),
            ab: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
            blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST),
            stencil: gl.isEnabled(gl.STENCIL_TEST), cull: gl.isEnabled(gl.CULL_FACE), scissor: gl.isEnabled(gl.SCISSOR_TEST),
            // 沒記到（例如頁面載入後才架設）才問 GPU，問一次就記住
            bs: glr.bs || (glr.bs = [gl.getParameter(gl.BLEND_SRC_RGB), gl.getParameter(gl.BLEND_DST_RGB),
                gl.getParameter(gl.BLEND_SRC_ALPHA), gl.getParameter(gl.BLEND_DST_ALPHA)]),
            be: glr.be || (glr.be = [gl.getParameter(gl.BLEND_EQUATION_RGB), gl.getParameter(gl.BLEND_EQUATION_ALPHA)]),
            dm: glr.dm !== undefined ? glr.dm : (glr.dm = gl.getParameter(gl.DEPTH_WRITEMASK)),
            cm: glr.cm || (glr.cm = Array.from(gl.getParameter(gl.COLOR_WRITEMASK))),
        };
        try {
            glr.orig.useProgram.call(gl, prog);
            vaoExt.bindVertexArrayOES(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            if (!glr.built.uploaded || glr.uploadedTo !== glr.buf) {
                gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
                glr.built.uploaded = true; glr.uploadedTo = glr.buf;
            }
            const B = glr.built;
            glr.orig.uniform1f.call(gl, loc.a, k * cam.S / B.S);             // 建網格時的 1 px → 現在的相機單位
            gl.uniform2f(loc.off, (B.o[0] - cam.cx) * cam.S, (B.o[1] - cam.cy) * cam.S);
            glr.orig.uniformMatrix4fv.call(gl, loc.M, false, cam.M);
            glr.orig.uniform1f.call(gl, loc.k, k);
            glr.orig.uniform1f.call(gl, loc.dpr, canvas.width / cssW);
            gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
            gl.enable(gl.BLEND);
            gl.blendEquation(gl.FUNC_ADD);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);     // 畫布是 premultipliedAlpha
            gl.depthMask(false); gl.colorMask(true, true, true, true);
            // glow：只畫光暈（取代模式，在 Google 路線底下）；body：本體＋標記（已畫過光暈、但路線沒換到色）；
            // marker：只畫標記點（路線已換色）；all：全部（舊做法）
            const nAll = verts.length / GL_VERT_FLOATS, g = verts.glowVerts || 0, b = verts.bodyEnd || nAll;
            const [from, to] = mode === 'glow' ? [0, g] : mode === 'body' ? [g, nAll] : mode === 'marker' ? [b, nAll] : [0, nAll];
            if (to > from) gl.drawArrays(gl.TRIANGLES, from, to - from);
        } finally {
            vaoExt.bindVertexArrayOES(st.vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, st.ab);
            (st.blend ? gl.enable : gl.disable).call(gl, gl.BLEND);
            (st.depth ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST);
            (st.stencil ? gl.enable : gl.disable).call(gl, gl.STENCIL_TEST);
            (st.cull ? gl.enable : gl.disable).call(gl, gl.CULL_FACE);
            (st.scissor ? gl.enable : gl.disable).call(gl, gl.SCISSOR_TEST);
            gl.blendFuncSeparate(st.bs[0], st.bs[1], st.bs[2], st.bs[3]);
            gl.blendEquationSeparate(st.be[0], st.be[1]);
            gl.depthMask(st.dm); gl.colorMask(st.cm[0], st.cm[1], st.cm[2], st.cm[3]);
            // CURRENT_PROGRAM 由接下來 Google 自己的 useProgram 設回去（注入就發生在它之前）
        }
    }

    // 每個頂點：aP 位置(px，相對畫面中心) aQ 局部座標(px：x＝離中心線、y＝標記用) aK 種類 aF 填色 aO 外框色 aG 光暈強度
    // 網格跟縮放無關：aP 是建網格那時的 px（相對網格原點），每幀只換 uniform（off、a、k）就跟著縮放平移，
    // 不用每幀重算、重新上傳（v1.6.2 每幀重算，長路線一幀十幾 ms，縮放卡頓）。縮放差超過半級才重建。
    // aN 是斜接法線、aQ.x 是離中心線的 px（帶正負號）、aQ 也是標記點的局部 px
    const GL_VERT_FLOATS = 14;
    const GL_VS = `attribute vec2 aP,aN,aQ;attribute float aK,aG;attribute vec3 aF,aO;
uniform mat4 M;uniform float k,a;uniform vec2 off;varying vec2 vQ;varying float vK,vG;varying vec3 vF,vO;
void main(){vQ=aQ;vK=aK;vG=aG;vF=aF;vO=aO;vec2 px=aK>1.5?aQ:aN*aQ.x;
gl_Position=M*vec4(off+aP*a+px*k,0.0,1.0);}`;
    const GL_FS = `precision mediump float;varying vec2 vQ;varying float vK,vG;varying vec3 vF,vO;uniform float dpr;
void main(){
 if(vK<0.5){float d=abs(vQ.x);float a=vG*(1.0-smoothstep(${GL_GLOW_FADE_FROM_PX.toFixed(1)},${GL_GLOW_HALF_PX.toFixed(1)},d));
  if(a<=0.002)discard;gl_FragColor=vec4(vF*a,a);return;}
 if(vK<1.5){float d=abs(vQ.x);vec3 c;if(d<=${(RIBBON_W_PX / 2).toFixed(1)})c=vF;else if(d<=${(RIBBON_FRAME_W_PX / 2).toFixed(1)})c=vO;else discard;
  if(mod(floor(gl_FragCoord.y/dpr),${RIBBON_SCAN_PITCH_PX.toFixed(1)})<1.0)c*=${(1 - GL_SCAN_DARKEN).toFixed(3)};
  gl_FragColor=vec4(c,1.0);return;}
 float r=length(vQ);vec4 c;
 if(r<=4.0)c=vec4(0.125,0.129,0.141,1.0);else if(r<=${(MARK_R_PX - 1.5).toFixed(1)})c=vec4(0.85,0.85,0.85,0.85);
 else if(r<=${(MARK_R_PX + 1.5).toFixed(1)})c=vec4(0.125,0.129,0.141,1.0);else discard;
 gl_FragColor=c;}`;

    const GL_SIMPLIFY_PX = 0.75;       // 折線簡化容許誤差（px）：再細看不出差別，點數卻差好幾倍

    /** Douglas–Peucker 折線簡化（頭尾保留），非遞迴版 */
    function simplifyPx(pts, eps) {
        if (pts.length < 3) return pts;
        const keep = new Uint8Array(pts.length);
        keep[0] = keep[pts.length - 1] = 1;
        const stack = [[0, pts.length - 1]];
        while (stack.length) {
            const [a, b] = stack.pop();
            const A = pts[a], B = pts[b], dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1e-9;
            let worst = -1, wi = -1;
            for (let i = a + 1; i < b; i++) {
                const d = Math.abs((pts[i].x - A.x) * dy - (pts[i].y - A.y) * dx) / L;
                if (d > worst) { worst = d; wi = i; }
            }
            if (worst > eps) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
        }
        return pts.filter((p, i) => keep[i]);
    }

    const rgbCache = new Map();
    const rgb01 = h => { let v = rgbCache.get(h); if (!v) { v = hexRgb(h).map(x => x / 255); rgbCache.set(h, v); } return v; };
    const mix01 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    const colAt = (cols, x) => {
        const i = Math.min(cols.length - 2, Math.floor(x));
        return mix01(rgb01(cols[i]), rgb01(cols[i + 1]), Math.min(1, Math.max(0, x - i)));
    };

    /**
     * 色帶的三角形（純函式，可單獨測）。runs：[{pts:[{x,y}], level:0～3｜null}]，px、相對畫面中心。
     * 先光暈（平頭，免得半透明疊出亮斑）、再本體（頭尾各延伸半個外框寬，補轉角的缺口）、最後標記點。
     * 交界前後 RIBBON_BLEND_PX/2 內切 RIBBON_PIECE_PX 小段內插顏色，規則同 SVG 版 ribbonLayers()。
     */
    function buildRibbonMesh(runs, pal, marker) {
        const pts = [], lv = [], bounds = [];
        let s = 0;
        runs.forEach((r, ri) => {
            if (ri > 0 && pts.length && runs[ri - 1].level !== r.level) bounds.push({ s, from: runs[ri - 1].level, to: r.level });
            r.pts.forEach((p, k) => {
                if (ri > 0 && k === 0 && pts.length) return;
                if (pts.length) s += Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y);
                pts.push({ x: p.x, y: p.y, s }); lv.push(r.level);
            });
        });
        const half = RIBBON_BLEND_PX / 2;
        const levelAt = (d, own) => {
            for (const b of bounds) {
                if (b.from == null || b.to == null) continue;
                if (Math.abs(d - b.s) < half) return b.from + (b.to - b.from) * (d - (b.s - half)) / RIBBON_BLEND_PX;
            }
            return own;
        };
        // 沿線取樣成「連續的帶子」：交界附近每 RIBBON_PIECE_PX 一點，各點帶自己的級數（GPU 在點與點之間內插顏色）。
        // 前後相鄰的點顏色接不起來（只有碰到「無資料」才會）就斷開另起一條。
        // v1.6.0 是每小段各畫一個四邊形，轉彎內側相鄰兩段的半透明光暈互相重疊、外側留缺口，
        // 路線點很密時排成一節一節像蜈蚣腳（使用者實機看到）；連續帶子共用轉角的頂點就沒有這個問題。
        const strips = [];
        let strip = null, lastKey = null;
        const push = (x, y, val) => {
            const key = val == null ? 'na' : 'ok';
            const prev = strip && strip[strip.length - 1];
            if (prev && Math.abs(prev.x - x) < 1e-6 && Math.abs(prev.y - y) < 1e-6) {
                if (key === lastKey) return;
                strip = [{ x, y, val }]; strips.push(strip); lastKey = key; return;
            }
            if (!strip || key !== lastKey) { strip = [{ x, y, val }]; strips.push(strip); lastKey = key; return; }
            strip.push({ x, y, val });
        };
        for (let i = 1; i < pts.length; i++) {
            const p0 = pts[i - 1], p1 = pts[i], len = p1.s - p0.s;
            if (len <= 0) continue;
            const own = lv[i];
            const near = own != null && bounds.some(b => b.from != null && b.to != null && p0.s < b.s + half && p1.s > b.s - half);
            const n = near ? Math.max(1, Math.ceil(len / RIBBON_PIECE_PX)) : 1;
            for (let k = 0; k <= n; k++) {
                const t = k / n;
                push(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t, own == null ? null : levelAt(p0.s + len * t, own));
            }
        }
        const out = [];
        const glowCol = rgb01(pal.fill[2]);
        const naF = rgb01(RAIN_NA_COLOR), naO = rgb01(RAIN_NA_OUT);
        const alphaAt = x => {
            const i = Math.min(2, Math.floor(x));
            return RIBBON_GLOW_ALPHA[i] + (RIBBON_GLOW_ALPHA[i + 1] - RIBBON_GLOW_ALPHA[i]) * Math.min(1, x - i);
        };
        const v = (x, y, nx, ny, qx, qy, kind, f, o, g) => out.push(x, y, nx, ny, qx, qy, kind, f[0], f[1], f[2], o[0], o[1], o[2], g);
        // 每一點的法線：前後兩段法線的平均（斜接），長度補成讓帶子寬度不變，最多 2 倍免得尖角炸開
        const normals = (st, limit) => st.map((p, j) => {
            const a0 = st[j - 1] || p, a1 = st[j + 1] || p;
            const seg = (u, w) => { const dx = w.x - u.x, dy = w.y - u.y, L = Math.hypot(dx, dy); return L ? [-dy / L, dx / L] : null; };
            const n0 = j > 0 ? seg(a0, p) : null, n1 = j < st.length - 1 ? seg(p, a1) : null;
            const A = n0 || n1, B = n1 || n0;
            if (!A) return [0, 0];
            let mx = A[0] + B[0], my = A[1] + B[1];
            const mL = Math.hypot(mx, my);
            if (mL < 1e-6) return A;
            mx /= mL; my /= mL;
            const scale = Math.min(limit, 1 / Math.max(0.5, mx * A[0] + my * A[1]));
            return [mx * scale, my * scale];
        });
        const band = (st, nm, hw, kind, colF, colO, g) => {
            for (let j = 1; j < st.length; j++) {
                const p = st[j - 1], q = st[j], np = nm[j - 1], nq = nm[j];
                const fp = colF(p), fq = colF(q), op = colO(p), oq = colO(q), gp = g(p), gq = g(q);
                v(p.x, p.y, np[0], np[1], hw, 0, kind, fp, op, gp);
                v(p.x, p.y, np[0], np[1], -hw, 0, kind, fp, op, gp);
                v(q.x, q.y, nq[0], nq[1], hw, 0, kind, fq, oq, gq);
                v(q.x, q.y, nq[0], nq[1], hw, 0, kind, fq, oq, gq);
                v(p.x, p.y, np[0], np[1], -hw, 0, kind, fp, op, gp);
                v(q.x, q.y, nq[0], nq[1], -hw, 0, kind, fq, oq, gq);
            }
        };
        const good = strips.filter(st => st.length >= 2);
        // 光暈寬（離中心 19 px），急轉彎時斜接延伸會變成往外戳的尖刺（使用者實機：轉角像蜈蚣腳），
        // 所以光暈的延伸上限壓到 1.15 倍；本體窄，維持 2 倍才不會在轉角變細
        const nms = good.map(st => normals(st, 2));
        const nmsGlow = good.map(st => normals(st, 1.15));
        good.forEach((st, i) => {
            if (st[0].val == null) return;
            band(st, nmsGlow[i], GL_GLOW_HALF_PX, 0, () => glowCol, () => glowCol, p => alphaAt(p.val));
        });
        const glowEnd = out.length / GL_VERT_FLOATS;
        const oh = RIBBON_FRAME_W_PX / 2;
        good.forEach((st, i) => {
            const na = st[0].val == null;
            band(st, nms[i], oh, 1, p => na ? naF : colAt(pal.fill, p.val), p => na ? naO : colAt(pal.out, p.val), () => 1);
        });
        const bodyEnd = out.length / GL_VERT_FLOATS;
        if (marker) {
            const R = MARK_R_PX + 2, z = [0, 0, 0];
            const c = (qx, qy) => v(marker.x, marker.y, 0, 0, qx, qy, 2, z, z, 1);
            c(-R, -R); c(R, -R); c(R, R); c(-R, -R); c(R, R); c(-R, R);
        }
        const arr = new Float32Array(out);
        arr.glowVerts = glowEnd; arr.bodyEnd = bodyEnd;
        return arr;
    }

    /** 要 Google 重畫一幀（色帶內容變了但地圖沒動時）；等不到就先用 SVG 頂著 */
    /**
     * 粗色帶要不要畫＝滑鼠在面板上、而且地圖沒在移動（v1.14.1 使用者要求：縮放、飛到某點的過程中只換色，
     * 停下來、滑鼠還在面板上才再顯示光暈＋掃描線）
     */
    function updateEmph() {
        const on = !!rt.hover && !rt.moving;
        if (rt.emph === on) return;
        rt.emph = on;
        try {
            // 收掉頂著的粗 SVG 色帶（換色成功過才收：換色從沒成功時 SVG 是唯一的色帶，收了會整條不見——test_ribbon 抓到）
            // 移動中的那種錯位殘影由 markMapMoving 負責收（v1.14.2 使用者截圖）
            if (!on && rt.everOk && glr.svgHold) { glr.svgHold = false; clearSvgRibbon(); }
            glRequestRedraw();
            // Google 剛畫過時 glRequestRedraw 會略過（等它自然的下一幀）；地圖剛停下常常就沒有下一幀了 → 補請一次
            const f0 = glr.frame;
            setTimeout(() => { if (glr.frame === f0) glRequestRedraw(); }, GL_BUSY_MS + 50);
        } catch (e) { /* 只影響重畫時機 */ }
    }

    /** 地圖開始／仍在移動：粗色帶先關，停下 MOVE_SETTLE_MS 後才依滑鼠位置決定要不要開回來 */
    function markMapMoving() {
        clearTimeout(rt.moveTimer);
        rt.moveTimer = setTimeout(() => { rt.moving = false; updateEmph(); }, MOVE_SETTLE_MS);
        if (!rt.moving) {
            rt.moving = true;
            if (glr.svgHold) { glr.svgHold = false; clearSvgRibbon(); }   // 不管滑鼠在哪，移動中一律不留 SVG 色帶
            updateEmph();
        }
    }

    /** 我們自己要移動地圖前：先關粗色帶，等 Google 畫出一幀不含粗色帶的畫面（最多 GL_REDRAW_WAIT_MS）再動 */
    async function quietBeforeMove() {
        markMapMoving();
        if (!glLive()) return;
        const f0 = glr.frame;
        glRequestRedraw();
        for (let t = 0; t < GL_REDRAW_WAIT_MS && glr.frame === f0; t += 16) await wait(16);
    }

    function glRequestRedraw() {
        // 同一幀只請一次；Google 最近才自己畫過（地圖在動）就不請——它下一幀自然會畫新內容。
        // 在 Google 自己的幀之外多叫它畫，會讓它的縮放動畫走太快、定位跑掉（v1.6.0 實機）。
        if (glr.redrawPending || !glr.nativeRaf) return;
        glr.redrawPending = true;
        glr.nativeRaf(t => {
            glr.redrawPending = false;
            if (performance.now() - glr.injectedAt < GL_BUSY_MS) return;
            const before = glr.frame;
            if (glr.tick) { glr.newFrame = true; glr.tick(t); }
            clearTimeout(glr.holdTimer);
            glr.holdTimer = setTimeout(() => {
                if (glr.frame !== before || !state.active) return;
                // 滑鼠不在面板上、而且換色成功過：不拿粗的 SVG 色帶頂著（使用者要平常只看到換色、跟 Google 一樣粗）
                if (rt.moving || (!rt.emph && rt.everOk)) return;
                glr.svgHold = true;
                drawSvgRibbon();
            }, GL_REDRAW_WAIT_MS);
        });
    }

    function clearSvgRibbon() {
        if (state.ribbon) state.ribbon.el.innerHTML = '';
    }

    /** drawRibbon 在 WebGL 模式下：把要畫的東西換成世界座標交給注入那邊 */
    function glSetScene(view) {
        const toW = (lat, lon) => {
            const s = Math.sin(lat * Math.PI / 180);
            return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
        };
        const ci = shownColumn(view);
        const tl = view.timeline;
        const runs = [];
        let cur = null, last = null;
        for (let i = 0; i < tl.length; i++) {
            const node = view.pointNode[i];
            const p = toW(tl[i].lat, tl[i].lon);
            if (!cur || cur.node !== node) {
                const c = view.cells[node][ci];
                cur = { node, level: c ? c.level : null, pts: last ? [last] : [] };
                runs.push(cur);
            }
            cur.pts.push(p);
            last = p;
        }
        let marker = null;
        if (view.hoverRow != null && view.hoverCol != null) {
            const n = view.nodes[view.hoverRow];
            marker = toW(n.lat, n.lon);
        }
        glr.scene = { runs, pal: currentPalette(), marker, geo: tl };
    }

    function ensureRibbon() {
        const canvas = findMapCanvas();
        const rb = state.ribbon;
        if (rb && rb.el.isConnected && (!canvas || rb.el.parentElement === canvas.parentElement)) return rb;
        const el = rb ? rb.el : document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        el.id = PREFIX + '-ribbon';
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = 'left:0;top:0;pointer-events:none;overflow:visible;' +
            `transition:opacity ${RIBBON_FADE_MS}ms ease;opacity:${rb && rb.faded ? 0 : 1};` +
            (canvas ? 'position:absolute' : 'position:fixed;z-index:1');
        if (canvas) canvas.after(el); else document.body.appendChild(el);
        if (rb) { rb.cache = null; return rb; }
        state.ribbon = { el, drawnKey: null, seenKey: null, cache: null, faded: false, pressed: false, lastActivity: 0,
            pollKey: null, pollTimer: null };
        return state.ribbon;
    }

    function removeRibbon() {
        if (glr.scene) { glr.scene = null; glr.svgHold = false; if (glr.tick && glr.nativeRaf) glr.nativeRaf(glr.tick); }
        if (!state.ribbon) return;
        clearTimeout(state.ribbon.pollTimer);
        state.ribbon.el.remove();
        state.ribbon = null;
    }

    /** 路線投影到螢幕的點，依「這一段屬於哪一列」切成幾條；同一個視野只算一次 */
    function projectedRuns(view, rb) {
        const key = viewportKey() + '|' + innerWidth + 'x' + innerHeight;
        if (rb.cache && rb.cache.key === key && rb.cache.view === view) return rb.cache.runs;
        const proj = screenProjector();
        if (!proj) return null;
        const tl = view.timeline;
        const runs = [];
        let cur = null, last = null;
        for (let i = 0; i < tl.length; i++) {
            const node = view.pointNode[i];
            const p = proj(tl[i].lat, tl[i].lon);
            if (!cur || cur.node !== node) {
                // 新的一段從上一段的最後一點接起，兩段之間才不會斷開
                cur = { node, pts: last ? [last] : [] };
                runs.push(cur);
            } else if (i < tl.length - 1 && last &&
                Math.abs(p.x - last.x) < RIBBON_MIN_STEP_PX && Math.abs(p.y - last.y) < RIBBON_MIN_STEP_PX) {
                continue;
            }
            cur.pts.push(p);
            last = p;
        }
        rb.cache = { key, view, runs };
        return runs;
    }

    const svgPath = pts => pts.map((p, i) => (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join('');


    const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const mixHex = (a, b, t) => {
        const A = hexRgb(a), B = hexRgb(b);
        return 'rgb(' + A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',') + ')';
    };
    /** 連續級數 x（0～3，可有小數）在色票上的顏色：相鄰兩級之間線性內插 */
    const colorAtLevel = (cols, x) => {
        const i = Math.min(cols.length - 2, Math.floor(x));
        return mixHex(cols[i], cols[i + 1], Math.min(1, Math.max(0, x - i)));
    };

    /**
     * 色帶的 SVG 圖層：光暈 → 外框 → 填色 → 掃描線。
     * runs：[{ pts:[{x,y}], level:0～3｜null(無資料) }]，相鄰兩段共用接點。
     *
     * 交界前後 RIBBON_BLEND_PX/2 內把級數當連續值內插，切成 RIBBON_PIECE_PX 小段各自上色；
     * 交界以外整段同色，合成一條 path（點數少，接縫也不會有圓頭疊出的深淺）。
     * 外框全部畫完才畫填色：外框的圓頭才不會壓到前一段的填色。
     * 無資料那段不內插（灰色混紫色沒有意義），也不發光。
     */
    function ribbonLayers(runs) {
        const pal = currentPalette();
        // 攤平成一條折線，記下每個點的累積長度與交界位置
        const pts = [], lv = [];
        const bounds = [];            // { s, from, to }
        let s = 0;
        runs.forEach((r, ri) => {
            // 交界＝這一段的第一個點，也就是上一段的最後一點
            if (ri > 0 && pts.length && runs[ri - 1].level !== r.level) {
                bounds.push({ s, from: runs[ri - 1].level, to: r.level });
            }
            r.pts.forEach((p, k) => {
                if (ri > 0 && k === 0 && pts.length) return;   // 接點跟上一段重複
                if (pts.length) s += Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y);
                pts.push({ x: p.x, y: p.y, s });
                lv.push(r.level);
            });
        });
        const half = RIBBON_BLEND_PX / 2;
        // 某距離的級數：交界附近線性過渡；有一邊是無資料就硬接
        const levelAt = (d, own) => {
            for (const b of bounds) {
                if (b.from == null || b.to == null) continue;
                if (Math.abs(d - b.s) < half) return b.from + (b.to - b.from) * (d - (b.s - half)) / RIBBON_BLEND_PX;
            }
            return own;
        };
        // 切小段：交界附近每 RIBBON_PIECE_PX 一段，其他整條線段一段
        const pieces = [];            // { a:{x,y}, b:{x,y}, x }
        for (let i = 1; i < pts.length; i++) {
            const p0 = pts[i - 1], p1 = pts[i];
            const len = p1.s - p0.s;
            if (len <= 0) continue;
            const own = lv[i];
            const near = bounds.some(b => b.from != null && b.to != null && p0.s < b.s + half && p1.s > b.s - half);
            const n = near ? Math.max(1, Math.ceil(len / RIBBON_PIECE_PX)) : 1;
            for (let k = 0; k < n; k++) {
                const t0 = k / n, t1 = (k + 1) / n;
                const a = { x: p0.x + (p1.x - p0.x) * t0, y: p0.y + (p1.y - p0.y) * t0 };
                const b = { x: p0.x + (p1.x - p0.x) * t1, y: p0.y + (p1.y - p0.y) * t1 };
                pieces.push({ a, b, x: own == null ? null : levelAt(p0.s + len * (t0 + t1) / 2, own) });
            }
        }
        // 相鄰同色的小段合成一條 path
        const groups = [];
        for (const pc of pieces) {
            const key = pc.x == null ? 'na' : pc.x.toFixed(2);
            const g = groups[groups.length - 1];
            if (g && g.key === key) g.d.push('L' + pc.b.x.toFixed(1) + ' ' + pc.b.y.toFixed(1));
            else groups.push({ key, x: pc.x, d: ['M' + pc.a.x.toFixed(1) + ' ' + pc.a.y.toFixed(1),
                'L' + pc.b.x.toFixed(1) + ' ' + pc.b.y.toFixed(1)] });
        }
        const cap = 'fill="none" stroke-linecap="round" stroke-linejoin="round"';
        // 光暈的小段用平頭：半透明的圓頭彼此重疊會疊出更亮的點（交界處一顆顆亮斑），模糊後看不出缺角
        const capButt = 'fill="none" stroke-linecap="butt" stroke-linejoin="round"';
        const layer = (w, colFn, extra, caps = cap) => groups.map(g => {
            const col = colFn(g.x);
            return col ? `<path d="${g.d.join('')}" stroke="${col}" stroke-width="${w}" ${caps} ${extra(g.x) || ''}/>` : '';
        }).join('');
        const out = [];
        const id = PREFIX + '-rb';
        out.push(`<defs><filter id="${id}-glow" x="-50%" y="-50%" width="200%" height="200%">` +
            `<feGaussianBlur stdDeviation="${RIBBON_GLOW_BLUR_PX}"/></filter>` +
            `<pattern id="${id}-scan" width="4" height="${RIBBON_SCAN_PITCH_PX}" patternUnits="userSpaceOnUse">` +
            `<rect width="4" height="1" fill="#000" fill-opacity="${RIBBON_SCAN_ALPHA}"/></pattern>` +
            `<mask id="${id}-mask"><path d="${svgPath(pts)}" stroke="#fff" stroke-width="${RIBBON_FRAME_W_PX}" ${cap}/></mask></defs>`);
        // 光暈：強度依連續級數內插（第 1 級也有）
        const alphaAt = x => {
            const i = Math.min(2, Math.floor(x));
            return RIBBON_GLOW_ALPHA[i] + (RIBBON_GLOW_ALPHA[i + 1] - RIBBON_GLOW_ALPHA[i]) * Math.min(1, x - i);
        };
        out.push(`<g filter="url(#${id}-glow)">` + layer(RIBBON_FRAME_W_PX + RIBBON_GLOW_EXTRA_PX,
            x => x == null ? null : pal.fill[2], x => `stroke-opacity="${alphaAt(x).toFixed(2)}"`, capButt) + '</g>');
        out.push(layer(RIBBON_FRAME_W_PX, x => x == null ? RAIN_NA_OUT : colorAtLevel(pal.out, x), () => ''));
        out.push(layer(RIBBON_W_PX, x => x == null ? RAIN_NA_COLOR : colorAtLevel(pal.fill, x), () => ''));
        // S1 掃描線：整片橫線，只留色帶範圍內
        if (pts.length > 1) {
            const xs = pts.map(p => p.x), ys = pts.map(p => p.y), pad = RIBBON_FRAME_W_PX;
            const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
            out.push(`<rect x="${x0.toFixed(0)}" y="${y0.toFixed(0)}" width="${(Math.max(...xs) + pad - x0).toFixed(0)}" ` +
                `height="${(Math.max(...ys) + pad - y0).toFixed(0)}" fill="url(#${id}-scan)" mask="url(#${id}-mask)"/>`);
        }
        return out;
    }

    /** 照目前顯示的那一欄重畫色帶；指到某格時另外標出那個點 */
    /**
     * 重畫色帶：WebGL 模式就把資料交給注入那邊並要求 Google 重畫一幀；否則畫 SVG 疊加。
     */
    function drawRibbon() {
        const view = state.view;
        const ok = state.active && view && view.timeline && view.timeline.length &&
            !state.routeMismatch && mapShowsRoute();
        if (glLive()) {
            glr.scene = null;
            if (ok) glSetScene(view);
            if (!glr.svgHold) clearSvgRibbon();
            glRequestRedraw();
            return;
        }
        drawSvgRibbon();
    }

    function drawSvgRibbon() {
        const view = state.view;
        if (!state.active || !view || !view.timeline || !view.timeline.length) {
            if (state.ribbon) state.ribbon.el.innerHTML = '';
            return;
        }
        const rb = ensureRibbon();
        // 對不上 Google 畫面上那條時寧可不畫，也不畫錯的
        if (state.routeMismatch) { rb.el.innerHTML = ''; return; }
        // 進了街景之類路線地圖不在的畫面：色帶收起來，資料留著
        rb.el.style.display = mapShowsRoute() ? '' : 'none';
        if (rb.faded) return;                      // 地圖操作中，等穩定後由 settleRibbon 重畫
        const runs = projectedRuns(view, rb);
        if (!runs) { rb.el.innerHTML = ''; return; }
        // 投影出來的是視窗座標；色帶在畫布的容器裡，要扣掉容器的位置（實測是 0,0，但不寫死）
        const host = rb.el.parentElement.getBoundingClientRect();
        const ox = rb.el.style.position === 'fixed' ? 0 : host.left;
        const oy = rb.el.style.position === 'fixed' ? 0 : host.top;
        rb.el.setAttribute('width', Math.round(rb.el.style.position === 'fixed' ? innerWidth : host.width));
        rb.el.setAttribute('height', Math.round(rb.el.style.position === 'fixed' ? innerHeight : host.height));
        rb.el.setAttribute('viewBox', `${ox} ${oy} ${rb.el.getAttribute('width')} ${rb.el.getAttribute('height')}`);
        const ci = shownColumn(view);
        const parts = [];
        parts.push(...ribbonLayers(runs.map(r => {
            const c = view.cells[r.node][ci];
            return { pts: r.pts, level: c ? c.level : null };
        })));
        if (view.hoverRow != null && view.hoverCol != null) {
            const n = view.nodes[view.hoverRow];
            const proj = screenProjector();
            if (proj) {
                const p = proj(n.lat, n.lon);
                parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${MARK_R_PX}" fill="#fff" ` +
                    `fill-opacity=".85" stroke="#202124" stroke-width="3"/>` +
                    `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#202124"/>`);
            }
        }
        rb.el.innerHTML = parts.join('');
        rb.drawnKey = viewportKey();
    }

    /**
     * 地圖被操作了：先淡出，等網址穩定再重畫。
     * 網址是唯一讀得到的視野來源，拖動中它不會變——拿舊網址畫只會跟地圖錯開。
     * @param pressed 是按下（拖動可能還在進行，放開前都不重畫）
     */
    function noteMapActivity(pressed) {
        const rb = state.ribbon;
        if (!rb) return;
        if (glLive()) return;                      // 畫在地圖裡：每一幀都跟著畫，不用淡出
        if (pressed) rb.pressed = true;
        rb.lastActivity = Date.now();
        if (!rb.faded) { rb.faded = true; rb.el.style.opacity = '0'; }
        if (!rb.pollTimer) rb.pollTimer = setTimeout(settleRibbon, RIBBON_POLL_MS);
    }

    function settleRibbon() {
        const rb = state.ribbon;
        if (!rb) return;
        rb.pollTimer = null;
        const key = viewportKey();
        const quiet = !rb.pressed && Date.now() - rb.lastActivity >= RIBBON_IDLE_MS;
        if (!quiet || key !== rb.pollKey) {
            rb.pollKey = key;
            rb.pollTimer = setTimeout(settleRibbon, RIBBON_POLL_MS);
            return;
        }
        rb.faded = false;
        drawRibbon();
        rb.el.style.opacity = '1';
    }

    // ════════════════════════════════════════════════════════════════
    // 開啟時把整條路線移進面板上方的可見區
    // ════════════════════════════════════════════════════════════════

    /** 可見區：面板上緣以上、右側讓給 Google 控制項的那塊 */
    function visibleMapArea() {
        const top = FIT_MARGIN_PX;
        const panelTop = state.panel ? state.panel.getBoundingClientRect().top : innerHeight;
        return {
            left: FIT_MARGIN_PX, top,
            right: innerWidth - PANEL_RIGHT_GAP_PX - FIT_MARGIN_PX,
            bottom: Math.max(top + 100, panelTop - FIT_MARGIN_PX),
        };
    }

    /** 路線外框在目前視野下的螢幕範圍 */
    // ── 點格子：把地圖移到那個點並拉近（從 v0.77.0 照原樣搬回來）──
    //
    // 目標必須是「畫面（畫布）中心」，不能改成別的點：Google 的鍵盤 +／- 縮放以畫面中心為錨點，
    // 只有停在中心的點拉近時不會跑掉。改成別的點（例如底部面板上方的可見區中心），
    // 偏移在拉近 N 級時放大 2^N 倍——v1.4.0 就這樣改過，從 11 級拉到 17 級時偏了幾千 px、
    // 要點兩次才對準。面板蓋不到畫面中心（實測面板上緣 773、中心 476，視窗高 953）。
    /**
     * 自有的視野模型。
     *
     * 為什麼不每一步都讀網址：網址更新是非同步的，每次都要輪詢等它反映，
     * 實測那些等待佔掉整段動畫 31% 的時間，而且畫面在等待期間完全靜止——
     * 那正是「一段一段、不連續」的來源。
     *
     * 我們自己知道縮了幾級、拖了幾像素，可以直接推算新的視野，
     * 讓各階段無縫接續。累積的誤差在最後統一校正一次即可。
     */
    function makeViewModel(vp) {
        return {
            lat: vp.lat, lon: vp.lon, zoom: vp.zoom,
            /** 縮放以畫面中心為錨點，中心座標不變 */
            applyZoom(delta) { this.zoom += delta; },
            /** 拖曳 (dx, dy) 像素：地圖跟著游標走，等於中心往反方向移動 */
            applyPan(dx, dy) {
                const p = projectToPixel(this.lat, this.lon, this.zoom);
                const n = unprojectFromPixel(p.x - dx, p.y - dy, this.zoom);
                this.lat = n.lat; this.lon = n.lon;
            },
            /** 目標相對於畫面中心的像素位移（必須是畫面中心，見本段開頭：縮放錨點） */
            offsetTo(lat, lon) {
                const c = projectToPixel(this.lat, this.lon, this.zoom);
                const t = projectToPixel(lat, lon, this.zoom);
                return { dx: c.x - t.x, dy: c.y - t.y };
            },
        };
    }

    /** 目前視野下，目標相對於畫面中心的像素位移 */
    function offsetToTarget(lat, lon) {
        const vp = readViewport();
        if (!vp) return null;
        const c = projectToPixel(vp.lat, vp.lon, vp.zoom);
        const t = projectToPixel(lat, lon, vp.zoom);
        return { dx: c.x - t.x, dy: c.y - t.y, zoom: vp.zoom };
    }

    /** 整段動畫結束後才校正，而且只在誤差夠大時才動——這是流暢度的關鍵取捨 */
    /**
     * 最後校正：等視野真的停穩，量實際誤差，超過門檻就修，修完再量。
     * 迴圈直到到位或次數用盡——這是「結果一定要對」的保證。
     */
    /**
     * 最後校正：等視野確實反映出動作結果，量實際誤差，超過門檻才修，修完再量。
     *
     */
    /**
     * 最後校正：確保結果一定是對的。
     *
     * 關鍵前提是**先讓縮放到位再量位置**。像素距離會隨縮放層級改變，
     * 在還沒縮放完的狀態下量到的數字，跟縮放完之後的數字不能相比——
     * 實測踩過：同一個誤差在 zoom 11.04 量到 727px、在 15.83 量到 20109px，
     * 收斂保護就誤判成「越修越糟」而停手，其實誤差根本沒變。
     *
     */
    async function correctIfNeeded(canvas, lat, lon, alive = () => true) {
        // ── 第一步：確認縮放到位，不到就補 ──
        // 動作本身已經等過視野反映，這裡直接讀值即可
        let settled = lastSettled;
        for (let z = 0; z < 3; z++) {
            const vp = readViewport();
            if (!vp) break;
            const diff = MAP_FOCUS_ZOOM - vp.zoom;
            if (Math.abs(diff) <= ZOOM_TOLERANCE) break;
            writeDiag({ step: 'zoom-fix', round: z, realZoom: vp.zoom, need: +diff.toFixed(2) });
            if (!alive()) return null;   // 換了點、或離開路線地圖（例如進街景）就停手
            await smoothZoom(canvas, diff);
            settled = lastSettled;
        }

        // ── 第二步：縮放已固定，此時的像素距離才可以互相比較 ──
        let dist = null;
        let lastDist = Infinity;
        let lastApplied = Infinity;
        for (let i = 0; i < PAN_MAX_ITERATIONS; i++) {
            const off = offsetToTarget(lat, lon);
            if (!off) return dist;
            dist = Math.hypot(off.dx, off.dy);
            writeDiag({ step: 'correct', round: i, settled,
                zoom: off.zoom, distPx: Math.round(dist) });
            if (dist <= PAN_TOLERANCE_PX) return dist;      // 已經到位

            if (i > 0) {
                // 這次拖曳「能夠」貢獻的量：要嘛是整段誤差，要嘛被單次上限夾住
                const couldFix = Math.min(lastApplied, lastDist);
                const improved = lastDist - dist;
                if (improved < couldFix * CONVERGE_MIN_EFFECT) {
                    // 改善停滯。此時才判斷是「小到修不動的抖動」還是「真的有問題」
                    writeDiag({ step: 'correct-stall', round: i,
                        distPx: Math.round(dist), improvedPx: Math.round(improved),
                        couldFixPx: Math.round(couldFix),
                        verdict: dist <= DEAD_ZONE_PX ? '抖動，接受' : '無法收斂' });
                    return dist;
                }
            }
            lastDist = dist;

            const r = canvas.getBoundingClientRect();
            const dx = Math.max(-r.width * DRAG_MAX_SCREENS,
                Math.min(r.width * DRAG_MAX_SCREENS, off.dx));
            const dy = Math.max(-r.height * DRAG_MAX_SCREENS,
                Math.min(r.height * DRAG_MAX_SCREENS, off.dy));
            lastApplied = Math.hypot(dx, dy);
            if (!alive()) return null;   // 換了點、或離開路線地圖（例如進街景）就停手
            await smoothPan(canvas, dx, dy, PAN_MIN_MS, findPressPoint(canvas, dx, dy));
            settled = lastSettled;
        }
        const off = offsetToTarget(lat, lon);
        return off ? Math.hypot(off.dx, off.dy) : dist;
    }

    /**
     * 已經夠接近就什麼都不做。
     *
     * 沒有這道判斷的話，反覆點同一個節點會在兩個位置之間來回橫跳：
     * 每次都為了幾十像素的誤差再拖一次，而那次拖曳自己又留下差不多的誤差。
     * 對使用者來說那就是「程式有問題」，而不是「更精確」。
     */
    function withinDeadZone(lat, lon) {
        const vp = readViewport();
        if (!vp) return false;
        if (Math.abs(vp.zoom - MAP_FOCUS_ZOOM) > 0.3) return false;   // 縮放層級還不對
        const off = offsetToTarget(lat, lon);
        return off ? Math.hypot(off.dx, off.dy) <= DEAD_ZONE_PX : false;
    }


    // ── Google 原生鏡頭動畫（v1.12.0）──
    //
    // 點「詳細資料」的步驟卡片時，地圖會一個連續動作飛過去。2026-12-02 讀 Google 的程式找到：
    // 地圖畫面物件（壓縮名 _.YRc，extends _.YO）的 moveTo(目標鏡頭, 內容, 選項, flow, 完成回呼)；
    // 新舊畫面比例 ≤256 倍、中心偏移 ≤1.5 倍範圍才跑動畫（_.ERc：遠就先拉高再降、約 1 秒），否則瞬間跳。
    // 鏡頭是 [[高度m, 經度, 緯度], [方位,傾斜,0], [寬,高], 13.1, null, [0,0]]，每升一級高度減半。
    // 實例沒有掛全域：包住類別原型的方法，Google 每幀會呼叫（O4／fZ／oj），第一次就記下 this。
    // 名稱都是壓縮名、改版會換 → 用特徵找（原型自有 moveTo(5 參數)＋EB、實例 camera.get() 是上面那種陣列）；
    // 找不到或呼叫出錯就回 false，呼叫端退回舊的「拖曳＋鍵盤 +／-」。
    // 選項只會被讀 .H（≠2 才跑動畫），flow 只會被呼叫 tick／Qd／callback／done → 給最小替身。
    const NATIVE_CAM_TIMEOUT_MS = 4000;
    const nativeCam = { armed: false, view: null, broken: '' };

    function camArrayOf(v) {
        try {
            const c = v && v.camera && typeof v.camera.get === 'function' ? v.camera.get() : null;
            const a = c && JSON.parse(JSON.stringify(c));
            return Array.isArray(a) && Array.isArray(a[0]) && a[0].length === 3 &&
                a[0].every(Number.isFinite) && Array.isArray(a[2]) ? { cam: c, arr: a } : null;
        } catch (e) { return null; }
    }

    /** 包住地圖畫面類別的原型方法，等 Google 下一幀呼叫時記下實例。可重複呼叫 */
    function armNativeCamera() {
        if (nativeCam.armed) return true;
        const ns = pageWindow()._;
        if (!ns || typeof ns !== 'object') return false;
        const protos = new Set();
        for (const k of Object.keys(ns)) {
            let f;
            try { f = ns[k]; } catch (e) { continue; }
            if (typeof f !== 'function' || !f.prototype) continue;
            const P = f.prototype;
            // 不看其他方法的名字（壓縮名每次改版都換：2026-12-09 的版本已經沒有 EB）；
            // 長度 5 的 moveTo 可能不只一個類別，全部包，實例由 camArrayOf（鏡頭陣列的形狀）挑
            if (Object.prototype.hasOwnProperty.call(P, 'moveTo') && typeof P.moveTo === 'function' &&
                P.moveTo.length === 5) {
                protos.add(P);
                const parent = Object.getPrototypeOf(P);
                if (parent && parent !== Object.prototype) protos.add(parent);
            }
        }
        if (!protos.size) return false;
        for (const P of protos) {
            for (const m of Object.getOwnPropertyNames(P)) {
                if (m === 'constructor' || m === 'moveTo') continue;
                let o;
                try { o = P[m]; } catch (e) { continue; }
                if (typeof o !== 'function' || o.__rrCam) continue;
                const w = function (...a) {
                    if (!nativeCam.view && this && camArrayOf(this)) nativeCam.view = this;
                    return o.apply(this, a);
                };
                w.__rrCam = true;
                try { P[m] = w; } catch (e) { /* 唯讀就算了 */ }
            }
        }
        nativeCam.armed = true;
        return true;
    }

    /**
     * 用 Google 的鏡頭動畫把畫面中心移到 (lat, lon)、縮放到 zoom（可有小數）。
     * 成功（動畫跑完）回 true；拿不到實例或出錯回 false（呼叫端退回舊做法）。
     */
    async function nativeFlyTo(lat, lon, zoom) {
        if (nativeCam.broken) return false;
        armNativeCamera();
        // 實例要等 Google 畫下一幀才拿得到（載入時早就包好，通常已經有了）；還沒有就最多等 1 秒
        for (let i = 0; i < 20 && !nativeCam.view; i++) await wait(50);
        if (!nativeCam.view) writeDiag({ step: 'native-miss', armed: nativeCam.armed });
        const v = nativeCam.view;
        const vp = readViewport();
        const cur = v && camArrayOf(v);
        if (!cur || !vp || typeof v.moveTo !== 'function') return false;
        try {
            const arr = cur.arr;
            // 高度跟縮放級數的關係用「目前鏡頭高度 ↔ 網址級數」換算（每級一半）
            arr[0] = [arr[0][0] * Math.pow(2, vp.zoom - zoom), lon, lat];
            const target = new cur.cam.constructor(arr);
            const keyBefore = viewportKey();
            const w = pageWindow();
            const flow = new w.Proxy({}, {
                get: (t, k) => k === 'then' ? undefined
                    : k === 'callback' ? (fn => fn) : (() => flow),
            });
            const done = await new Promise(resolve => {
                const timer = setTimeout(() => resolve(false), NATIVE_CAM_TIMEOUT_MS);
                v.moveTo(target, null, { H: 0 }, flow, () => { clearTimeout(timer); resolve(true); });
            });
            if (!done) return false;
            lastSettled = await waitViewportSettled(keyBefore);
            writeDiag({ step: 'native-fly', target: [+lat.toFixed(5), +lon.toFixed(5), +zoom.toFixed(2)] });
            return true;
        } catch (e) {
            nativeCam.broken = String(e && e.message || e).slice(0, 120);
            warn('Google 鏡頭動畫無法使用，改用拖曳＋鍵盤縮放：', nativeCam.broken);
            return false;
        }
    }

    /**
     * 要讓 (lat, lon) 在 zoom 級時落在可見區中央，畫面（鏡頭）中心該在哪。
     * near＝目前已在該級、目標離可見區中央不到 DEAD_ZONE_PX（不用動）。
     */
    function visibleCenterCamera(lat, lon, zoom) {
        const vp = readViewport();
        if (!vp) return null;
        const r = canvasRectOf(), a = visibleMapArea();
        const ax = (a.left + a.right) / 2 - (r.left + r.width / 2);
        const ay = (a.top + a.bottom) / 2 - (r.top + r.height / 2);
        const t = projectToPixel(lat, lon, zoom);
        const ctr = unprojectFromPixel(t.x - ax, t.y - ay, zoom);
        let near = false;
        if (Math.abs(vp.zoom - zoom) <= 0.3) {
            const c = projectToPixel(vp.lat, vp.lon, vp.zoom), p = projectToPixel(lat, lon, vp.zoom);
            near = Math.hypot(p.x - c.x - ax, p.y - c.y - ay) <= DEAD_ZONE_PX;
        }
        return { lat: ctr.lat, lon: ctr.lon, near };
    }

    async function focusMapOn(lat, lon) {
        // 動畫要好幾秒：期間又點了別的格子，或離開路線地圖（進街景、點地點；見 applyPageMode），
        // 這一趟就停手——不然它會在街景裡繼續拖、把網址改回路線（v1.4.0 無頭測試抓到）
        const seq = ++state.focusSeq;
        const alive = () => seq === state.focusSeq;
        await quietBeforeMove();   // 先把粗色帶關掉、確定畫面上已經沒有了才動（原生鏡頭與退路都一樣）
        if (!alive()) return;
        // 先用 Google 自己的鏡頭動畫（一個連續動作、落點精準）：目標放在「可見區」（扣掉底部面板）中央，
        // 不是畫面中央（使用者 2026-12-02）。原生鏡頭不靠鍵盤縮放的錨點，所以可以自由選落點。
        {
            const nc = visibleCenterCamera(lat, lon, MAP_FOCUS_ZOOM);
            if (nc && nc.near) {
                writeDiag({ step: 'skip', reason: '已在可見區中央附近，不動作' });
                return;
            }
            if (nc && await nativeFlyTo(nc.lat, nc.lon, MAP_FOCUS_ZOOM)) return;
        }
        // 以下是退路（拖曳＋鍵盤 +／-）：鍵盤縮放以畫面中心為錨，只能把目標放在畫面中心
        if (withinDeadZone(lat, lon)) {
            writeDiag({ step: 'skip', reason: '已在死區內，不動作' });
            log('已經夠接近目標，不動作');
            return;
        }
        if (!alive()) return;
        const canvas = findMapCanvas();
        const vp0 = readViewport();
        if (!canvas || !vp0) {
            writeDiag({ step: 'abort', reason: !canvas ? '找不到畫布' : '讀不到視野' });
            return;
        }
        const r = canvas.getBoundingClientRect();
        const limX = r.width * DRAG_MAX_SCREENS;
        const limY = r.height * DRAG_MAX_SCREENS;

        // 全程以自有模型推算，不在階段之間讀網址——那些等待會讓畫面靜止，
        // 是「一段一段」感受的主因。誤差留到最後統一校正。
        const model = makeViewModel(vp0);
        const off0 = model.offsetTo(lat, lon);
        const screens = Math.max(Math.abs(off0.dx) / r.width, Math.abs(off0.dy) / r.height);
        const panMs = Math.min(PAN_MAX_MS, PAN_MIN_MS + screens * PAN_MS_PER_SCREEN);

        // ① 太遠先拉遠，拉到剛好塞得進一次手勢即可——多拉一級就多一次圖磚重載
        const arcOut = screens > DRAG_MAX_SCREENS
            ? Math.min(ARC_MAX_ZOOM_OUT,
                Math.ceil(Math.log2(screens / DRAG_MAX_SCREENS)),
                Math.max(0, Math.floor(vp0.zoom - MIN_WORK_ZOOM)))
            : 0;
        writeDiag({ step: 'plan', from: [vp0.lat, vp0.lon, vp0.zoom],
            target: [+lat.toFixed(5), +lon.toFixed(5)],
            screens: +screens.toFixed(2), arcOut, panMs: Math.round(panMs) });

        if (arcOut > 0) {
            if (!alive()) return;   // 換了點、或離開路線地圖（例如進街景）就停手
            const applied = await smoothZoom(canvas, -arcOut);
            model.applyZoom(applied);
            // smoothZoom 內部已等到視野反映，這裡的讀值可以安全採用
            const vpAfterZoom = readViewport();
            if (lastSettled && vpAfterZoom) {
                // 此時的讀值已確認反映了動作，可以安全地校準模型
                model.lat = vpAfterZoom.lat;
                model.lon = vpAfterZoom.lon;
                model.zoom = vpAfterZoom.zoom;
            }
            writeDiag({ step: 'after-arc-out', settled: lastSettled,
                modelZoom: +model.zoom.toFixed(2),
                realZoom: vpAfterZoom ? vpAfterZoom.zoom : null });
        }

        // ② 平移。位移在「拉遠後的層級」重新算——用舊層級會差十幾倍。
        //
        //    最後一輪之後一定要驗證實際位置：**殘留誤差會被接下來的拉近放大 2^N 倍**
        //    （拉近 5 級＝32 倍）。在低縮放層級修，同樣的角度誤差只對應少少的像素，
        //    一次就修得完；等到拉近後才發現，就得拖好幾次而且每次上限只有 0.6 個畫面。
        let pans = 0;
        let lastDist = Infinity;
        let lastApplied = Infinity;
        for (let i = 0; i < PAN_MAX_ITERATIONS; i++) {
            const off = model.offsetTo(lat, lon);
            const dist = Math.hypot(off.dx, off.dy);
            if (dist <= PAN_TOLERANCE_PX) break;
            if (i > 0) {
                // 停滯判斷同樣看「改善量 vs 該次拖曳量」，不用固定比例——
                // 拖曳有上限，誤差比上限大時本來就只能一次減少一個上限的量
                const couldFix = Math.min(lastApplied, lastDist);
                const improved = lastDist - dist;
                if (improved < couldFix * CONVERGE_MIN_EFFECT) {
                    writeDiag({ step: 'pan-stall', round: i,
                        distPx: Math.round(dist), improvedPx: Math.round(improved),
                        couldFixPx: Math.round(couldFix) });
                    break;
                }
            }
            lastDist = dist;
            const dx = Math.max(-limX, Math.min(limX, off.dx));
            const dy = Math.max(-limY, Math.min(limY, off.dy));
            lastApplied = Math.hypot(dx, dy);
            pans++;
            if (!alive()) return;   // 換了點、或離開路線地圖（例如進街景）就停手
            await smoothPan(canvas, dx, dy, i === 0 ? panMs : PAN_MIN_MS,
                findPressPoint(canvas, dx, dy));
            model.applyPan(dx, dy);
            // 平移後的殘留會被接下來的拉近放大 2^N 倍，所以要確認實際位置
            const vpAfterPan = readViewport();
            if (lastSettled && vpAfterPan) {
                model.lat = vpAfterPan.lat;
                model.lon = vpAfterPan.lon;
                model.zoom = vpAfterPan.zoom;
            }
            writeDiag({ step: 'after-pan', round: i, settled: lastSettled,
                remainPx: Math.round(Math.hypot(
                    model.offsetTo(lat, lon).dx, model.offsetTo(lat, lon).dy)) });
        }

        // ③ 拉近到目標層級（鍵盤 +／- 錨定畫面中心，目標會留在原地）。
        //    這裡一定要就地等它跑完：縮放動畫進行中網址不會更新，
        //    若留到後面才用「整段開始前」的舊 key 去等，第一段比對會立刻通過，
        //    退化成「連續兩次讀到相同」而誤判停穩——實測因此重複拉近、衝到 18.82 級。
        if (!alive()) return;   // 換了點、或離開路線地圖（例如進街景）就停手
        const applied = await smoothZoom(canvas, MAP_FOCUS_ZOOM - model.zoom);
        model.applyZoom(applied);
        writeDiag({ step: 'after-zoom-in', settled: lastSettled,
            modelZoom: +model.zoom.toFixed(2),
            realZoom: (readViewport() || {}).zoom });

        // ④ 動畫全部結束後才讀真實視野、校正累積誤差。
        //    只在這裡等一次，而不是每個階段都等。
        const finalDist = await correctIfNeeded(canvas, lat, lon, alive);
        const vpEnd = readViewport();
        writeDiag({
            step: 'done', target: [+lat.toFixed(5), +lon.toFixed(5)],
            screens: +screens.toFixed(2), arcZoomOut: arcOut, pans,
            modelZoom: +model.zoom.toFixed(2), realZoom: vpEnd ? vpEnd.zoom : null,
            finalDistPx: finalDist === null ? null : Math.round(finalDist),
            errorKm: vpEnd ? +(haversine(vpEnd.lat, vpEnd.lon, lat, lon) / 1000).toFixed(3) : null,
        });
    }

    function routeScreenBox(timeline) {
        const proj = screenProjector();
        if (!proj) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const t of timeline) {
            const p = proj(t.lat, t.lon);
            if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        }
        return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
    }

    /** 把路線中心拖到可見區中心；拖曳一次有行程上限，所以讀實際視野重複幾次 */
    async function panRouteToArea(canvas, timeline) {
        for (let i = 0; i < PAN_MAX_ITERATIONS; i++) {
            const box = routeScreenBox(timeline);
            if (!box) return;
            const a = visibleMapArea();
            const dx0 = (a.left + a.right) / 2 - box.cx;
            const dy0 = (a.top + a.bottom) / 2 - box.cy;
            if (Math.hypot(dx0, dy0) <= PAN_TOLERANCE_PX) return;
            const r = canvas.getBoundingClientRect();
            const dx = Math.max(-r.width * DRAG_MAX_SCREENS, Math.min(r.width * DRAG_MAX_SCREENS, dx0));
            const dy = Math.max(-r.height * DRAG_MAX_SCREENS, Math.min(r.height * DRAG_MAX_SCREENS, dy0));
            await smoothPan(canvas, dx, dy, PAN_MIN_MS, findPressPoint(canvas, dx, dy));
            if (!lastSettled) return;              // 網址沒反映，再拖只會越拖越偏
        }
    }

    async function fitRouteIntoView() {
        await quietBeforeMove();
        const view = state.view;
        const canvas = findMapCanvas();
        const vp = readViewport();
        if (!view || !canvas || !vp || !view.timeline || view.timeline.length < 2) return;
        const tl = view.timeline;
        document.documentElement.removeAttribute('data-' + PREFIX + '-log');   // 每次打開重新記錄
        const box = routeScreenBox(tl);
        const a = visibleMapArea();
        const w = Math.max(1, box.maxX - box.minX), h = Math.max(1, box.maxY - box.minY);
        const fit = vp.zoom + Math.log2(Math.min((a.right - a.left) / w, (a.bottom - a.top) / h));
        const target = Math.max(MIN_WORK_ZOOM, Math.min(FIT_MAX_ZOOM, fit));
        const inside = box.minX >= a.left && box.maxX <= a.right && box.minY >= a.top && box.maxY <= a.bottom;
        const routeKey = routeSignature(location.href);
        writeDiag({ step: 'fit-plan', zoom: vp.zoom, target: +target.toFixed(2), inside,
            box: [box.minX, box.minY, box.maxX, box.maxY].map(Math.round), area: [a.left, a.top, a.right, a.bottom] });
        // 已經整條在可見區、而且不會小到看不清楚（再拉近不到一級）就不動
        if (inside && target - vp.zoom < 1) return;
        // Google 鏡頭動畫：縮放可以有小數，一次把路線外框中心放到可見區中心
        {
            const c = projectToPixel(vp.lat, vp.lon, vp.zoom);       // 畫面中心（世界像素）
            const r = canvasRectOf();
            const bx = c.x + (box.cx - (r.left + r.width / 2));
            const by = c.y + (box.cy - (r.top + r.height / 2));
            const ax = (a.left + a.right) / 2 - (r.left + r.width / 2);
            const ay = (a.top + a.bottom) / 2 - (r.top + r.height / 2);
            const k = Math.pow(2, target - vp.zoom);
            // 目標級數下：路線中心要落在可見區中心 → 畫面中心＝路線中心 − 可見區偏移
            const ctr = unprojectFromPixel(bx * k - ax, by * k - ay, target);
            if (await nativeFlyTo(ctr.lat, ctr.lon, target)) {
                writeDiag({ step: 'fit-done', zoom: target, native: true });
                return;
            }
        }
        // 拉近前先平移：拉近以畫布中心為錨點，先把路線帶到中間，拉近後才不會跑出畫面
        if (target > vp.zoom) await panRouteToArea(canvas, tl);
        // 縮放只能整級（鍵盤 +／-）：往下取整，寧可多縮小一點，也不要拉太近讓路線跑出可見區
        if (Math.abs(target - vp.zoom) > ZOOM_TOLERANCE) await smoothZoom(canvas, Math.floor(target - vp.zoom + 1e-6));
        await panRouteToArea(canvas, tl);
        if (routeSignature(location.href) !== routeKey) warn('移動地圖時路線被改動了（拖到路線？）');
        const end = readViewport();
        writeDiag({ step: 'fit-done', zoom: end ? end.zoom : null, box: (() => {
            const b = routeScreenBox(tl); return b ? [b.minX, b.minY, b.maxX, b.maxY].map(Math.round) : null; })() });
    }

    function canvasRectOf() {
        const el = findMapCanvas();
        return el ? el.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    }

    /** v1.13.0 自我檢查：瀏覽器還看得到 transferControlToOffscreen＝Google 會把地圖交給背景執行緒，畫進地圖的做法失效 */
    // 不對畫布呼叫 getContext（沒有 context 的畫布會被建一個出來）：看藏 API 有沒有成功
    function mapOffscreen() {
        const CP = pageWindow().HTMLCanvasElement;
        return !!(CP && 'transferControlToOffscreen' in CP.prototype);
    }

    /** 回傳最大的那張地圖畫布「元素」——呼叫端會直接對它取尺寸與派送事件 */
    function findMapCanvas() {
        const best = [...document.querySelectorAll('canvas')]
            .map(el => ({ el, r: el.getBoundingClientRect() }))
            .filter(o => o.r.width > 200 && o.r.height > 200)
            .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
        return best ? best.el : null;
    }

    /** 從網址讀出目前視野。Google 會把視野寫進網址，所以這是可靠的來源 */
    function readViewport() {
        const m = location.href.match(/\/@(-?[\d.]+),(-?[\d.]+),([\d.]+)z/);
        if (!m) return null;
        return { lat: +m[1], lon: +m[2], zoom: +m[3] };
    }

    /** Web Mercator：經緯度 → 世界像素座標 */
/** Web Mercator 反投影：世界像素座標 → 經緯度。點格子移動地圖時維護自有視野模型要用 */
    function unprojectFromPixel(x, y, zoom) {
        const world = 256 * Math.pow(2, zoom);
        const lon = x / world * 360 - 180;
        const n = Math.PI - 2 * Math.PI * y / world;
        const lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
        return { lat, lon };
    }

        function projectToPixel(lat, lon, zoom) {
        const world = 256 * Math.pow(2, zoom);
        const x = (lon + 180) / 360 * world;
        const s = Math.sin(lat * Math.PI / 180);
        const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world;
        return { x, y };
    }

    function dispatchPointer(target, type, x, y, buttons) {
        // 必須用網頁環境的建構子。沙箱建立的事件派送到網頁元素上，
        // 網頁的監聽器不一定認得（Firefox 的沙箱有 Xray 隔離）——
        // 先前在 Console 測試成功卻在腳本裡無效，就是這個差別造成的。
        const w = pageWindow();
        const PE = w.PointerEvent || PointerEvent;
        const ME = w.MouseEvent || MouseEvent;
        const init = {
            bubbles: true, cancelable: true, composed: true, view: w,
            clientX: x, clientY: y, screenX: x, screenY: y,
            button: 0, buttons: buttons,
            pointerId: 1, pointerType: 'mouse', isPrimary: true,
        };
        // pointer 與 mouse 兩套都送：不同實作監聽的種類不同
        target.dispatchEvent(new PE(type, init));
        target.dispatchEvent(new ME(type.replace('pointer', 'mouse'), init));
    }

    // ── 動畫基礎 ──

    const wait = ms => new Promise(r => setTimeout(r, ms));


    /** easeInOutCubic：起步加速、中段快、結尾減速。結尾速度趨近零，慣性問題自然消失 */
    const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

    /**
     * 以 requestAnimationFrame 逐影格執行動畫。
     * 不用 setInterval：它跟螢幕更新不同步，會累積誤差與掉影格，
     * rAF 才是與更新節奏對齊的標準做法。
     */
    function animate(durationMs, onFrame) {
        return new Promise(resolve => {
            const t0 = performance.now();
            const tick = (now) => {
                const raw = Math.min(1, (now - t0) / durationMs);
                onFrame(easeInOutCubic(raw), raw);
                if (raw < 1) requestAnimationFrame(tick);
                else resolve();
            };
            requestAnimationFrame(tick);
        });
    }

    /**
     * 一次連續的拖曳手勢：只按下一次、放開一次，中間持續送 move。
     * 先前每段拖曳都是完整手勢，地圖每次獨立結算慣性，才會有段落感與甩飛。
     */
    /** 動作結束後會自行等待視野反映，呼叫端不必處理（理由同 smoothZoom） */
    async function smoothPan(canvas, dx, dy, durationMs, origin) {
        const keyBefore = viewportKey();
        const r = canvas.getBoundingClientRect();
        const cx = origin ? origin.x : r.left + r.width / 2;
        const cy = origin ? origin.y : r.top + r.height / 2;
        dispatchPointer(canvas, 'pointerdown', cx, cy, 1);
        await animate(durationMs, (e) => {
            dispatchPointer(canvas, 'pointermove', cx + dx * e, cy + dy * e, 1);
        });
        // 結尾速度已趨近零（緩動的效果），直接放開不會觸發慣性滑行
        dispatchPointer(canvas, 'pointerup', cx + dx, cy + dy, 0);
        lastSettled = await waitViewportSettled(keyBefore);
    }

    /**
     * 縮放：送鍵盤 +／- 給地圖畫布，用 Google 自己的縮放動畫（v1.11.1，使用者要求改用原生縮放）。
     * 一個鍵＝一整級、以畫面中心為錨，小數部分保留（13.55 按三次 + 是 16.55）。
     * 以前送一串滾輪事件（每 50 ms 一個、每個約 0.32 級）：一段一段接起來，看起來不順。
     * 單一滾輪事件的縮放量又小又不成比例（2026-11-25 實測 deltaY 100→0.25 級、400→0.38 級），不能拿來一次縮到位。
     * 按鍵間隔 KEY_ZOOM_GAP_MS：60 ms 時連按三次只走兩級，150 ms 三次都有算（同日實測）。
     * 回傳實際縮了幾級（整數；deltaZoom 四捨五入）。
     */
    async function smoothZoom(canvas, deltaZoom) {
        const steps = Math.round(deltaZoom);
        if (!steps) return 0;
        // 自己取動作前的 key。先前由呼叫端傳入，只要傳到舊的 key，
        // waitViewportSettled 的第一段就會立刻通過而退化成會誤判的版本——
        // 實測因此重複拉近、衝到 18.82 級。包進來就不可能配錯。
        const keyBefore = viewportKey();
        const w = pageWindow();
        const KE = w.KeyboardEvent || KeyboardEvent;
        const inward = steps > 0;
        for (let i = 0; i < Math.abs(steps); i++) {
            canvas.dispatchEvent(new KE('keydown', {
                bubbles: true, cancelable: true, composed: true, view: w,
                key: inward ? '+' : '-', code: inward ? 'Equal' : 'Minus', keyCode: inward ? 187 : 189,
            }));
            if (i + 1 < Math.abs(steps)) await wait(KEY_ZOOM_GAP_MS);
        }
        lastSettled = await waitViewportSettled(keyBefore);
        return steps;
    }

    /**
     * 挑一個按下點，同時滿足兩個條件：
     *   ① 離路線夠遠——從路線上按下拖曳會被判定成「拖曳路線新增途經點」，
     *      實際改動使用者原本的規劃（實測看過控制點數從 0 變 1）。
     *      不必猜它的判定容差，我們手上就有路線座標，直接算。
     *   ② 讓這次的位移放得下——游標不能拖出畫布，所以要往反方向按下：
     *      要往左拖就從右側按下。這樣單次行程從 0.4 個畫面提高到約 0.6，
     *      需要先拉遠的級數也跟著減少。
     */
    function findPressPoint(canvas, dx, dy) {
        const r = canvas.getBoundingClientRect();
        const M = PRESS_EDGE_MARGIN_PX;
        // 按下點必須讓「按下點 + 位移」仍落在畫布內
        const minX = Math.max(r.left + M, r.left + M - dx);
        const maxX = Math.min(r.right - M, r.right - M - dx);
        const minY = Math.max(r.top + M, r.top + M - dy);
        const maxY = Math.min(r.bottom - M, r.bottom - M - dy);
        const centre = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
        if (minX > maxX || minY > maxY) return centre;   // 位移超過可用行程，先回中點

        const vp = readViewport();
        const pts = state.routePoints;
        if (!vp || !pts || !pts.length) return centre;

        // 把路線投影到螢幕（取樣即可，判斷遠近不需要每一點）
        const cc = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        const cp = projectToPixel(vp.lat, vp.lon, vp.zoom);
        const screen = [];
        const stride = Math.max(1, Math.floor(pts.length / 300));
        for (let i = 0; i < pts.length; i += stride) {
            const p = projectToPixel(pts[i][0], pts[i][1], vp.zoom);
            screen.push({ x: cc.x + (p.x - cp.x), y: cc.y + (p.y - cp.y) });
        }

        let best = centre, bestDist = -1;
        for (let fx = 0; fx <= 1.0001; fx += 0.25) {
            for (let fy = 0; fy <= 1.0001; fy += 0.25) {
                const cand = { x: minX + (maxX - minX) * fx, y: minY + (maxY - minY) * fy };
                let min = Infinity;
                for (const s of screen) {
                    const d = Math.hypot(s.x - cand.x, s.y - cand.y);
                    if (d < min) min = d;
                    if (min < SAFE_PRESS_MIN_PX) break;
                }
                if (min > bestDist) { bestDist = min; best = cand; }
            }
        }
        return { x: best.x, y: best.y, distToRoute: bestDist };
    }

    const viewportKey = () => (location.href.match(/\/@[^/]+/) || [''])[0];

    // 最近一次動作有沒有等到視野反映。由 smoothZoom／smoothPan 自行設定，
    // 診斷時讀它即可，不必在每個呼叫點各自處理等待。
    let lastSettled = true;

    /**
     * 等到視野「確實變過、而且已經停下來」。
     *
     * 上一版只判斷「連續兩次讀到相同」，那是錯的：網址還沒開始更新時，
     * 連續兩次讀到的也都是舊值，於是誤判為已停穩，把尚未更新的舊值當成真實值。
     * 實測後果：模型明明算對了（11.04），卻被舊值 12 覆蓋，
     * 之後每一步都用錯的層級換算，誤差一路發散到 48 公里。
     *
     * 正確順序是兩段：先等它跟動作前不一樣（確認已反映），再等它不再變（確認已停）。
     *
     * @param prevKey 動作之前的視野字串，用來確認「真的變過了」
     * @returns true=確實變過且停穩；false=逾時（可能沒動，或延遲超過上限）
     */
    async function waitViewportSettled(prevKey) {
        const t0 = Date.now();
        // 第一段：等它跟動作前不同
        let changed = false;
        while (Date.now() - t0 < SETTLE_TIMEOUT_MS) {
            if (viewportKey() !== prevKey) { changed = true; break; }
            await wait(SETTLE_POLL_MS);
        }
        if (!changed) return false;
        // 第二段：等它停止變動
        let last = null;
        while (Date.now() - t0 < SETTLE_TIMEOUT_MS) {
            const key = viewportKey();
            if (key === last) return true;
            last = key;
            await wait(SETTLE_POLL_MS);
        }
        return false;
    }

    /**
     * 把診斷寫進 DOM 屬性。
     * 沙箱腳本的 console 輸出在網頁主控台看不到（實測完全沒有任何一行），
     * 但 DOM 是沙箱與網頁共用的，這樣就能從網頁環境讀到腳本的內部狀態。
     * 讀法：document.documentElement.dataset.rrDiag
     */
    function writeDiag(obj) {
        try {
            const prev = document.documentElement.getAttribute('data-' + PREFIX + '-log') || '';
            document.documentElement.setAttribute('data-' + PREFIX + '-log',
                (prev + '\n' + JSON.stringify(obj)).slice(-4000));
            document.documentElement.setAttribute('data-' + PREFIX + '-diag',
                JSON.stringify({ t: new Date().toLocaleTimeString(), ...obj }));
        } catch (err) { /* 診斷失敗不影響功能 */ }
    }

    // ════════════════════════════════════════════════════════════════
    // 啟動與重新注入
    // Google Maps 是 SPA：切換路線、改交通方式、拖曳路徑都會重繪面板，
    // 注入的按鈕會被銷毀，所以要持續監看並重新注入（注入前先檢查是否已存在）。
    // ════════════════════════════════════════════════════════════════

    function boot() {
        ensureButton();

        // 按鈕不在 Google 的渲染範圍內，所以不會再被它接管；
        // 但因為改用 fixed 定位，位置要自己跟著版面變動更新。
        let pending = false;
        const schedule = () => {
            if (pending) return;
            pending = true;
            requestAnimationFrame(() => {
                pending = false;
                ensureButton();
                if (!state.active) return;
                applyPageMode(detectPageMode());
                // 左側面板開關、視窗大小變了才重排：這裡每次 DOM 變動都會跑，重排會強制版面計算
                const lk = sidebarRightEdge() + '|' + innerWidth;
                if (lk !== state.layoutKey) { state.layoutKey = lk; layoutPanel(); }
                // Google 自己移動地圖（點地點、按縮放鈕、鍵盤）時網址的 @ 會變，色帶要跟著重畫。
                // 只在網址「這次跟上次看到的不同」時才算一次操作：Google 的 DOM 一直在變，
                // 拿「跟畫的時候不同」判斷的話，每次變動都會把等待重新計時，色帶永遠回不來
                const rb = state.ribbon;
                const vk = viewportKey();
                if (rb && vk !== rb.seenKey) {
                    rb.seenKey = vk;
                    if (vk !== rb.drawnKey) noteMapActivity(false);
                }
                scheduleRerunIfRouteChanged();
            });
        };
        // 也看 aria-label：Google 左側面板開關時，開關鈕只換 aria-label（收合↔展開），
        // 不一定有節點增減——不看的話底部面板不會讓位
        new MutationObserver(schedule).observe(document.body,
            { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] });
        window.addEventListener('resize', schedule);
        window.addEventListener('scroll', schedule, true);

        // 視窗尺寸變動時重排面板——跟上面的 schedule 分開，因為 schedule 也會被
        // 面板自己內部的捲動觸發（scroll 監聽用了 capture），不需要每次都重排。
        window.addEventListener('resize', () => { if (state.active) { layoutPanel(); drawRibbon(); } });
        // 地圖一被操作就淡出色帶：按下（拖動）、滾輪、方向鍵與 +／−。
        // 自己面板裡的操作不算；按住期間不重畫，放開後才開始等網址穩定。
        const onActivity = ev => {
            if (!state.active || !state.ribbon) return;
            if (state.panel && state.panel.contains(ev.target)) return;
            if (ev.type === 'keydown' && !/^(Arrow|\+|-|=|PageUp|PageDown)/.test(ev.key)) return;
            noteMapActivity(ev.type === 'pointerdown' || ev.type === 'mousedown');
        };
        ['pointerdown', 'mousedown', 'wheel', 'keydown'].forEach(t =>
            window.addEventListener(t, onActivity, { capture: true, passive: true }));
        ['pointerup', 'mouseup', 'pointercancel'].forEach(t => window.addEventListener(t, () => {
            if (state.ribbon && state.ribbon.pressed) { state.ribbon.pressed = false; noteMapActivity(false); }
        }, { capture: true, passive: true }));

        // Google Maps 是 SPA，換路線只改網址不重新載入頁面。
        // MutationObserver 多半也會被觸發，但直接監看網址變化比較直接可靠：
        // popstate 只涵蓋上一頁/下一頁，程式主動改網址用的是 pushState/replaceState，
        // 那兩個不會發事件，必須自己包一層。
        window.addEventListener('popstate', schedule);
        ['pushState', 'replaceState'].forEach(name => {
            const orig = history[name];
            history[name] = function (...args) {
                const ret = orig.apply(this, args);
                schedule();
                return ret;
            };
        });
        log('啟動完成');
    }

    // 攔截器必須最先架好——實測「直接開啟已規劃好的網址」時，
    // directions 請求在頁面載入的最初期（0.00s）就發出，晚一步就錯過。
    armInterceptors();
    armGlHook();
    // 原生鏡頭：Google 的程式載好就先包好，讓頁面載入時的那幾幀就記下地圖畫面物件。
    // v1.12.0 是點了才包：地圖靜止時沒有幀，300 ms 內拿不到 → 退回舊拖曳（使用者看到「先甩出去再拉回來」）
    {
        let tries = 0;
        const t = setInterval(() => { if (armNativeCamera() || ++tries > 120) clearInterval(t); }, 250);
    }

    // UI 則要等 DOM 有東西可以掛才啟動
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
