/*
 * 2026 年 12 月 日本動畫清單（使用者 2026-12-02 提供，已勾選 60 項）
 * 時間為日本時間 JST。
 *
 * weekly：每週連載。wd 星期（0 日、1 一 … 6 六）、time 播出時間、from–to 這個月會播的話數、total 全幾話（清單有寫才填）
 *   - 清單只給「這個月播第幾到第幾話」，沒有給每一話的日期。
 *     這裡的推算方式：從該星期在 12 月的第一天開始，一週一話往下排（見 schedule.js）。
 *   - startDay：清單另外寫明日期的作品，直接指定第一話在幾號。
 * oneoff：只有日期、沒有固定時段的作品（劇場版、平台配信）。
 */
window.ANIME_MONTH = {
  year: 2026,
  month: 12,
  tz: '日本時間 JST',
  handle: '@your_channel', // 頁尾的頻道公開帳號（換成你自己的）
  note: '日本時間 JST・異動以官方公告為準',

  weekly: [
    // ▸ 週一
    { wd: 1, time: '00:00', title: '來自遠方', from: 10, to: 12 },
    { wd: 1, time: '00:00', title: '因為滑鼠游標似乎可以操控現實，所以我要瘋狂點選女孩子', from: 8, to: 8, total: 8 },
    { wd: 1, time: '01:05', title: '女友的朋友', from: 10, to: 12, total: 12 },
    { wd: 1, time: '01:20', title: '黑暗召喚師在地下戀愛中', from: 10, to: 12, total: 12 },
    { wd: 1, time: '21:30', title: '你好，我是受心上人所託來做戀愛藥的魔女。', from: 10, to: 12, total: 12 },
    { wd: 1, time: '22:00', title: '轉生哥布林有問題嗎？', from: 10, to: 12, total: 12 },
    { wd: 1, time: '23:00', title: 'PSYREN -決戰遊戲-', from: 7, to: 10 },
    // ▸ 週二
    { wd: 2, time: '02:00', title: '魔法少女育成計劃 restart', from: 9, to: 12, total: 12 }, // 查證：全 12 話
    { wd: 2, time: '21:25', title: '亂世千金倪亞‧利斯頓 轉生為病弱千金的弒神武人華麗無雙錄', from: 9, to: 13, total: 25 },
    { wd: 2, time: '22:00', title: '冷淡的佐藤同學只對我撒嬌', from: 9, to: 12, total: 12 },
    // 查證：12/8 播的是特別篇「運命の軌跡」不是正篇，第 10 話順延到 12/15（官方公告）。全幾話不明，不標完結
    { wd: 2, time: '23:00', title: '戰鬥之魂[Re] 絕界之空', from: 9, to: 12, skip: [8] },
    { wd: 2, time: '23:00', title: '彈珠汽水瓶裡的千歲同學 第2部分', from: 8, to: 11, total: 11 },
    // ▸ 週三
    { wd: 3, time: '00:00', title: '被放逐的作弊賦予魔術師', from: 9, to: 12, total: 12, times: { 2: '00:10' } }, // 查證：12/2 晚 10 分鐘
    { wd: 3, time: '01:35', title: '赤河戀影', from: 22, to: 24, total: 24 },
    { wd: 3, time: '01:45', title: '暗機 DARK MACHINE', from: 8, to: 11, total: 11, times: { 2: '01:55' } }, // 查證：12/2 晚 10 分鐘
    { wd: 3, time: '21:30', title: '偵探已經死了。 第二季', from: 9, to: 13, total: 13 },
    { wd: 3, time: '22:00', title: '世界最強的魔女，就此開始', from: 9, to: 12, total: 12 }, // 查證：全 12 話
    { wd: 3, time: '22:00', title: '佐佐木與文鳥小嗶 第二季', from: 9, to: 12, total: 12 },
    // ▸ 週四
    // 查證：全 13 話（光碟資訊），第 13 話 12/24 完結。清單原本只寫到第 12 話
    { wd: 4, time: '00:00', title: '新網球王子 U-17 WORLD CUP 決賽成員決定戰', from: 10, to: 13, total: 13 },
    // 清單「12月新番／新作」寫明 12/31 配信
    { wd: 4, time: '00:00', title: '把魔法修到極致後出去旅行的轉生精靈，用多到有剩的壽命成為活著的傳說', from: 1, to: 1, startDay: 31, tag: '配信' },
    { wd: 4, time: '00:45', title: '歸還者的魔法要特別 第二季', from: 9, to: 12, total: 12, times: { 3: '01:15' } }, // 查證：全 12 話；12/3 改 01:15
    // 清單「12月新番／新作」寫明 12/31 配信
    { wd: 4, time: '21:00', title: '〈物語〉系列 Off&Monster Season 業物語 火憐歐葛', from: 1, to: 1, total: 1, startDay: 31, tag: '配信' },
    { wd: 4, time: '21:30', title: 'FX戰士久留美', from: 10, to: 12, total: 12 },
    { wd: 4, time: '23:56', title: '冰之城牆 第二季', from: 10, to: 13, total: 13 },
    // ▸ 週五
    // 清單「12月新番／新作」寫明 12/04 第 11 話（最終話）Netflix 配信
    { wd: 5, time: '17:00', title: 'JOJO的奇妙冒險 飆馬野郎 2nd＆3rd STAGE', from: 11, to: 11, total: 11, tag: 'Netflix 配信' },
    { wd: 5, time: '21:00', title: '魔物之紋章', from: 6, to: 9 },
    { wd: 5, time: '21:25', title: '蒼藍傳承 威爾什&榭達', from: 10, to: 12, total: 12 },
    { wd: 5, time: '22:30', title: '某暗部的少女共棲', from: 9, to: 11, total: 11 },
    { wd: 5, time: '23:00', title: '藥屋少女的呢喃 第三季', from: 10, to: 12, total: 12 },
    { wd: 5, time: '23:30', title: '螢火蟲的出嫁', from: 9, to: 12, total: 12 },
    { wd: 5, time: '23:30', title: '桃源暗鬼 ～日光・華嚴之瀧篇～', from: 10, to: 12, total: 12 },
    // ▸ 週六
    { wd: 6, time: '17:30', title: '硃色假面', from: 9, to: 12, total: 12 }, // 查證（把握中等）：分兩季播，前半 12 話，後半 2027 年 4 月
    { wd: 6, time: '18:25', title: '七葉樹王國的七名騎士', from: 10, to: 13, total: 20 },
    // 清單寫「第10–13話／全12話」，兩個數字對不上。查證：全 12 話是對的（分兩季播，後半 2027 年 4 月），第 12 話 12/19，沒有第 13 話
    { wd: 6, time: '21:00', title: '羅梅莉亞戰記', from: 10, to: 12, total: 12 },
    // 查證：全 13 話。清單的話數是網路平台搶先播的進度（12/19 播完）；電視晚一週，12/26 才播第 13 話
    { wd: 6, time: '22:00', title: '轉生後的大聖女，極力隱瞞聖女的身份', from: 11, to: 13, total: 13 },
    // 查證：節目表看起來是全 12 話，但官方沒有確認，所以不標完結。清單的話數是網路平台搶先播的進度
    { wd: 6, time: '22:30', title: '野生的大魔王出現了！第二季', from: 11, to: 12 },
    { wd: 6, time: '23:30', title: '至高之力', from: 10, to: 12, total: 12 }, // 查證：全 12 話
    { wd: 6, time: '23:30', title: '殭屍搜尋中', from: 9, to: 12, total: 12 },
    { wd: 6, time: '23:45', title: '恐怖收集者', from: 9, to: 12, total: 12 },
    // ▸ 週日
    { wd: 0, time: '00:00', title: '魔法★探險家 轉生成成人遊戲的友人角色', from: 11, to: 13, total: 13 },
    { wd: 0, time: '00:30', title: '學生會也有洞！', from: 9, to: 12, total: 12 },
    { wd: 0, time: '01:30', title: '用【迴圈利息】強制收回借出的魔力', from: 10, to: 12, total: 12 },
    { wd: 0, time: '08:30', title: '名偵探光之美少女！', from: 44, to: 47, total: 51 },
    { wd: 0, time: '16:30', title: '青之箱 第二季', from: 9, to: 12, total: 12 },
    { wd: 0, time: '17:00', title: '夜櫻家的大作戰 第二季 第2部分', from: 9, to: 12 },
    { wd: 0, time: '21:30', title: '一覺醒來就有了最強裝備跟太空船 決定以自家獨棟建築為目標當傭兵自由過活', from: 10, to: 13, total: 13 }, // 查證：四個星期日都有播，第 13 話 12/27 完結
    { wd: 0, time: '22:00', title: '大叔喜歡可愛小玩意', from: 10, to: 12, total: 12 },
    { wd: 0, time: '22:30', title: '魔法姊妹 Lulut Lily 第2季度', from: 10, to: 12, total: 12 },
    { wd: 0, time: '23:00', title: '戰車椅子', from: 10, to: 12, total: 12 }, // 查證（把握中等）：三家電視台的節目表都在第 12 話標「終」，沒有第 13 話
    { wd: 0, time: '23:15', title: '龍珠超 比魯斯', from: 9, to: 12 },
    { wd: 0, time: '23:30', title: '轉生貴族 靠鑑定技能爬上頂點 第3期', from: 11, to: 12, total: 12 },
    { wd: 0, time: '23:30', title: '和沒有信徒的女神大人一起攻略異世界', from: 9, to: 12, total: 12 }, // 查證：全 12 話
    { wd: 0, time: '23:30', title: '極致軟弱千金小姐，不小心答應了精明未婚夫的賭局', from: 10, to: 12, total: 12 },
    { wd: 0, time: '23:30', title: '裝備我最強', from: 11, to: 12, total: 12 },
    { wd: 0, time: '23:45', title: '殺手旅店 第二季', from: 10, to: 13, total: 13 },
  ],

  oneoff: [
    { day: 11, cat: 'movie',    title: '劇場版 藥屋的獨語 亡妃的秘寶', tag: '劇場版' },
    // 查證：12/8 這個時段播的是特別篇，不是正篇
    { day: 8,  time: '23:00', cat: 'special', title: '戰鬥之魂[Re] 絕界之空', tag: '「運命の軌跡」' },
    { day: 23, cat: 'premiere', title: '迪士尼 扭曲仙境 動畫 第二季「SavanaClaw 篇」', tag: 'Disney+ 配信' },
  ],
};
