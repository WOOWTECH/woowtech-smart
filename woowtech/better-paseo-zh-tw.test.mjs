// Better Paseo keeps its own string tables, so the app's rebranding (packages/app/src/i18n/brand.ts)
// and its Traditional Chinese regeneration never reach them. Its zh-TW text came from a
// character-only conversion of the Simplified strings, which left Mainland vocabulary and upstream's
// product name on screen in every client. These checks read the plugin sources directly.
//
//   node --test woowtech/better-paseo-zh-tw.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { TERM_FIXES } from "./tools/zh-tw-terms.mjs";

const clientRoot = fileURLToPath(new URL("../plugins/better-paseo/client/", import.meta.url));

// Mainland wording and the Taiwan wording the app's own zh-TW uses. Words the app's zh-TW also
// uses (回退, 高亮, 列表) are not listed.
const MAINLAND_TERMS = {
  當前: "目前",
  實時: "即時",
  示例: "範例",
  信息: "資訊",
  設備: "裝置",
  宿主: "主機",
  協議: "協定",
  彈窗: "彈出視窗",
  導航: "導覽",
  繪制: "繪製",
  啓: "啟",
  默認: "預設",
  設置: "設定",
  文件夾: "資料夾",
  視頻: "影片",
  屏幕: "螢幕",
  鏈接: "連結",
  用戶: "使用者",
  數據: "資料",
  軟件: "軟體",
  菜單: "選單",
  搜索: "搜尋",
  粘貼: "貼上",
  窗口: "視窗",
  創建: "建立",
  加載: "載入",
  調用: "呼叫",
  緩存: "快取",
  網絡: "網路",
  字段: "欄位",
  代碼: "程式碼",
  光標: "游標",
  剪貼板: "剪貼簿",
  字體: "字型",
  圖標: "圖示",
  懸停: "停留",
  拖拽: "拖曳",
  函數: "函式",
  變量: "變數",
  內存: "記憶體",
  鼠標: "滑鼠",
  登錄: "登入",
  折疊: "摺疊",
  歸檔: "封存",
  帳戶: "帳號",
  插件: "外掛",
  自定義: "自訂",
  文檔: "文件",
  內置: "內建",
  工具欄: "工具列",
  響應: "回應",
  時間線: "時間軸",
  回車: "Enter 鍵",
  發送: "傳送",
  快捷鍵: "快速鍵",
  客戶端: "用戶端",
  會話: "工作階段",
  首條: "第一則",
  選中: "選取",
  點擊: "點選",
  命令: "指令",
  // Device words: Taiwan says 手機, 桌面版 and 網頁版, never 移動端, 桌面端 or 網頁端.
  預覽端: "預覽裝置",
  手機端: "手機",
  服務端: "伺服器端",
  各端: "各用戶端",
  聊天展示: "聊天顯示",
  匯總: "彙整",
  識別: "辨識",
  普通: "一般",
  復用: "重複使用",
  官方包: "官方套件",
  "“": "「",
  "”": "」",
};

const LITERAL = /"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'/g;
const BLOCK_START =
  /^\s*("zh-TW"\s*:\s*\{|(export\s+)?const\s+(\w+_)?(zhTW|zhTw|ZH_TW)\b[^=]*=\s*\{)/;
const INLINE = /"zh-TW"\s*\?\s*("(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)/g;
// Upstream's product name as a word, except the plugin's own name and references to upstream.
const PRODUCT_NAME = /(?<![A-Za-z])(?<!Better )Paseo(?![A-Za-z])(?! 上游)/;

function sourceFiles() {
  return readdirSync(clientRoot, { recursive: true })
    .filter(
      (name) => /\.tsx?$/.test(name) && !name.includes(".test.") && !name.includes("node_modules"),
    )
    .sort();
}

/** Every zh-TW string in the plugin, with the file and line it came from. */
function traditionalStrings() {
  const found = [];
  for (const name of sourceFiles()) {
    const lines = readFileSync(clientRoot + name, "utf8").split("\n");
    let depth = 0;
    let inBlock = false;
    lines.forEach((line, index) => {
      const where = `${name}:${index + 1}`;
      if (!inBlock && BLOCK_START.test(line)) {
        inBlock = true;
        depth = 0;
      }
      if (inBlock) {
        depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
        if (!/^\s*(\/\/|\*|\/\*)/.test(line)) {
          for (const literal of line.match(LITERAL) ?? [])
            found.push({ where, text: literal.slice(1, -1) });
        }
        if (depth <= 0) inBlock = false;
        return;
      }
    });
    // A ternary's zh-TW branch, also when `? "…"` starts the next line.
    const source = lines.join("\n");
    for (const match of source.matchAll(INLINE)) {
      const line = source.slice(0, match.index).split("\n").length;
      found.push({ where: `${name}:${line}`, text: match[1].slice(1, -1) });
    }
  }
  return found;
}

test("the plugin's Traditional Chinese strings are found", () => {
  // Guards the scanner itself: an empty result would let every check below pass.
  assert.ok(traditionalStrings().length > 500);
});

// Characters only Simplified Chinese writes; a zh-TW string with one fell back to the zh table
// (拒绝 and 实施 on the plan card's buttons).
const SIMPLIFIED_ONLY = new Set(
  "绝实计设务执认证这个为时间关开显项则数据网络连请输删编辑选择帮复发报们说对会来还没让给进过动应该从页问题无将与统机码错误话读写线载态图样种类备闭启运结览签标级两东车门见长产业专单响头优储转换历现记录观视觉听讯论议许试调详细终组织经总资质账户订购买卖费价钱银钟铁锁链阅闻队阶际随隐难双驱验义乐习书乱亚仅众伤体侦创别办劳势区医协却厂厅压参变叙叠号后吗启员响团园围场坏块坚声处够夺奋奖妈学宁宝审宽宾对寻导寿尝层属岁币师帐带帮广庆库应废异弃张弹强归当录彻忆忧怀总恶恼悬惊惯戏战执扩扫扬扰护报担拟择挂挡挤挥损换据摄摆摇撑敌数断旧显晓暂术杀杂权条极构枪标样档桥梦检楼欢残毁气汇汉没测济浏浓涂润渐湾满滤滚灭灯灵灾点炼烂烟烦热爱犹独猎献环电画疗盖盘着确碍礼离种积称稳穷竞笔简类粮紧纠红约级纪纯纲纳纵纷纸线练组细织终经绑结绕绘给络统继续维综绿缓编缘缩网罗罚职联肤胜脑脚脸节苏药获营蓝虑虽补装见观规视览觉触计订认讨让训议讯记讲许论设访证评识诉词译试话询该详语误说请读课谁调谈谢谱负责败账货质贴贵费资赖赛赞赢赶跃践车轨转轮软轻载较辅辆输边达过运还进远违连迟适选递逻邮针钟钮钱铃链销锁错键镜长门闪闭问闲间闹阅阔阳阴阵阶际陆险随难须项顺顾预领频题颜额风飞饭馆驱验鸡麦黄齐",
);

test("Better Paseo's Traditional Chinese has no Simplified characters", () => {
  const offending = traditionalStrings().flatMap(({ where, text }) => {
    const found = [...new Set([...text].filter((char) => SIMPLIFIED_ONLY.has(char)))];
    return found.length > 0 ? [`${where}: ${found.join("")} in ${text.slice(0, 40)}`] : [];
  });
  assert.deepEqual(offending, []);
});

test("Better Paseo's plan card buttons use the app's Traditional Chinese words", () => {
  const actions = readFileSync(clientRoot + "tasks/actions/index.ts", "utf8");
  assert.match(
    actions,
    /const ACTION_ZH_TW: Record<string, string> = \{ Reject: "拒絕", Dismiss: "拒絕", Implement: "實作" \};/,
  );
  assert.match(actions, /if \(language === "zh-TW"\) \{[\s\S]*?ACTION_ZH_TW\[label\]/);
});

test("Better Paseo's Traditional Chinese uses Taiwan wording", () => {
  const offending = traditionalStrings().flatMap(({ where, text }) => {
    // 用戶端 is the Taiwan word for client; only a bare 用戶 means user.
    const checked = text.replaceAll("用戶端", "");
    return Object.entries(MAINLAND_TERMS)
      .filter(([term]) => checked.includes(term))
      .map(([term, taiwan]) => `${where}: ${term} → ${taiwan}`);
  });
  assert.deepEqual(offending, []);
});

// The app's own zh-TW generator fixes OpenCC's output with woowtech/tools/zh-tw-terms.mjs
// (移動端 → 手機, 桌面端 → 桌面版, 網頁端 → 網頁版, 終端 → 終端機, 計劃 → 計畫…). The plugin's
// hand-written zh-TW must already read the way those fixes would leave it, so a term fixed for the
// app is fixed here too. Only the Chinese-to-Chinese fixes that apply everywhere are used: the
// English-noun and context-dependent ones (tabs, schedules, notifications) need the generator's
// key and English source.
const CHINESE = /[㐀-鿿“”‘’]/;
const APP_TERM_FIXES = TERM_FIXES.filter(
  (fix) => !fix.when && CHINESE.test(typeof fix.find === "string" ? fix.find : fix.find.source),
);

function withAppTermFixes(text) {
  let fixed = text;
  for (const fix of APP_TERM_FIXES) {
    fixed =
      typeof fix.find === "string"
        ? fixed.replaceAll(fix.find, fix.replace)
        : fixed.replace(fix.find, fix.replace);
  }
  return fixed;
}

test("the app's term fixes cover the device words", () => {
  // Guards the filter above: an empty list would let the next check pass.
  for (const term of ["移動端", "桌面端", "網頁端", "遠程", "界面", "接口", "改動"]) {
    assert.notEqual(withAppTermFixes(term), term, term);
  }
});

test("Better Paseo's Traditional Chinese already has the app's term fixes", () => {
  const offending = traditionalStrings().flatMap(({ where, text }) => {
    const fixed = withAppTermFixes(text);
    return fixed === text ? [] : [`${where}: ${text.slice(0, 40)} → ${fixed.slice(0, 40)}`];
  });
  assert.deepEqual(offending, []);
});

test("Better Paseo's Traditional Chinese never names upstream's product", () => {
  // The plugin cannot know the brand, so it says 主機 or App. "Better Paseo" is the plugin's name.
  const offending = traditionalStrings()
    .filter(({ text }) => PRODUCT_NAME.test(text))
    .map(({ where, text }) => `${where}: ${text.slice(0, 60)}`);
  assert.deepEqual(offending, []);
});
