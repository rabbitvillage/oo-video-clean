/*
 * 範例資料（只是為了看版面）
 * 作品名稱全部是虛構的，日期和時間也是假的。之後每個月換一份這樣的資料，版面會自己排好。
 *
 * 日曆上只列「特別的日子」，每週固定更新的那幾話不列。
 * 行程分類（cat）：
 *   premiere 首播　movie 劇場版　finale 完結　special 特別篇
 *   rerun 重播　　delay 延期　　break 停播
 */
window.CAL_DATA = {
  year: 2027,
  month: 1,
  title: '動畫行事曆',                 // 主標題，建議 5 個字以內（再長會自動縮小）
  caption: 'ANIME RELEASE CALENDAR',   // 主標題上面的英文小字
  weekStart: 0,                        // 一週從哪天開始：0＝星期日、1＝星期一
  handle: '@your_channel',             // 頁尾的頻道或機器人帳號
  note: '台灣時間・異動以最新公告為準',
  mascotLine: '本月新番/看這裡！',     // 看板娘的一句話，用 / 分行；留空就不顯示

  // 標題右邊的圖例（最多 6 個）
  legend: ['premiere', 'movie', 'finale', 'special', 'break', 'delay'],

  // 日曆格子裡的每一筆：day 幾號、cat 分類、title 作品名、key: true 代表重點日
  // 作品名 5 個字以內最好；一格只有一兩部時，長一點的名稱會自動折成兩行。可另外給 short 當格子裡的短名
  events: [
    { day: 1,  cat: 'special',  title: '貓町日和' },
    { day: 2,  cat: 'finale',   title: '海邊的信' },
    { day: 3,  cat: 'premiere', title: '白晝流星' },
    { day: 4,  cat: 'premiere', title: '星降咖啡館', key: true },
    { day: 6,  cat: 'premiere', title: '鋼琴與貓' },
    { day: 7,  cat: 'premiere', title: '放學後魔法部的日常' },
    { day: 8,  cat: 'premiere', title: '兔耳偵探社', key: true },
    { day: 8,  cat: 'premiere', title: '雪國便當' },
    { day: 9,  cat: 'premiere', title: '機甲少女隊' },
    { day: 10, cat: 'premiere', title: '海風吉他社' },
    { day: 10, cat: 'premiere', title: '第七號月台' },
    { day: 10, cat: 'premiere', title: '午夜的魔女' },
    { day: 12, cat: 'premiere', title: '月下圖書館' },
    { day: 15, cat: 'premiere', title: '夜行列車 第二季', key: true },
    { day: 20, cat: 'break',    title: '蒼之旅人' },
    { day: 22, cat: 'movie',    title: '海色信號', key: true },
    { day: 24, cat: 'special',  title: '機甲少女隊' },
    { day: 27, cat: 'delay',    title: '鋼琴與貓' },
    { day: 31, cat: 'finale',   title: '蒼之旅人' },
  ],

  // 格子右上角的小字（節日等）。off: true 會把日期數字變成假日色
  dayNotes: [
    { day: 1, text: '元旦', off: true },
  ],

  // 下方「本月注目」清單，3 到 4 筆
  picks: [
    { day: 4,  cat: 'premiere', title: '星降咖啡館',       time: '23:00', meta: '全 12 話' },
    { day: 8,  cat: 'premiere', title: '兔耳偵探社',       time: '22:30', meta: '全 12 話' },
    { day: 15, cat: 'premiere', title: '夜行列車 第二季',  time: '23:30', meta: '全 13 話' },
    { day: 22, cat: 'movie',    title: '劇場版 海色信號',  time: '20:00', meta: '本站上架' },
  ],
};
