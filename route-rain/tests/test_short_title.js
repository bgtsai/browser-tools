// 地點欄短名稱 shortRowTitle()：node test_short_title.js ../RouteRain.user.js
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8');
const i = src.indexOf('function shortRowTitle'), j = src.indexOf('/** 地點欄右側的時間');
const f = new Function(src.slice(i, j) + '; return shortRowTitle;')();
const cases = [
    ['10491臺北市中山區中山里民生東路一段1號', '民生東路一段1號'],
    ['114臺北市內湖區成功路四段', '成功路四段'],
    ['住家（103臺北市大同區雙連里民生西路177號）', '住家'],
    ['國道1號', '國道1號'], ['汐止區', '汐止區'], ['北28鄉道', '北28鄉道'],
    ['207新北市萬里區溪底里', '溪底里'],
    ['新北市萬里區北部濱海公路', '北部濱海公路'],
    ['臺北市大同區', '大同區'], ['乾華十八王公廟', '乾華十八王公廟'],
    ['253新北市石門區乾華里阿里磅1-1號', '阿里磅1-1號'],
];
let bad = 0;
for (const [a, b] of cases) { const r = f(a); const ok = r === b; if (!ok) bad++; console.log((ok ? '  OK  ' : '  FAIL') + ' ' + a + ' → ' + r + (ok ? '' : '（期望 ' + b + '）')); }
console.log(bad ? '失敗 ' + bad + ' 項' : '全部通過'); process.exit(bad ? 1 : 0);
