/*
 * 壓力測試用的資料：故意放很長的名稱、一天塞很多部、各種分類都出現，
 * 用來確認版面在最擠的情況下不會破。作品名稱全部是虛構的。
 * 用法：calendar.html?data=sample-data-stress.js
 */
window.CAL_DATA = {
  year: 2027,
  month: 1,
  title: '冬季新番播出行事曆',
  caption: 'ANIME RELEASE CALENDAR',
  weekStart: 0,
  handle: '@your_channel_name_long',
  note: '時間為台灣時間，異動以最新公告為準',
  mascotLine: '本月新番/看這裡！',
  legend: ['premiere', 'movie', 'finale', 'special', 'break', 'delay'],
  events: [
    // 一部、名稱超長（折成兩行還放不下）
    { day: 1,  cat: 'premiere', title: '關於我轉生成為圖書館管理員這件事', key: true },
    // 兩部：第一部長名稱折兩行＋第二部一行
    { day: 2,  cat: 'finale',   title: '海邊的信 最終章' },
    { day: 2,  cat: 'special',  title: '貓町日和' },
    // 三部：每部一行，長的縮字或截斷
    { day: 3,  cat: 'premiere', title: '白晝流星' },
    { day: 3,  cat: 'premiere', title: '放學後魔法部' },
    { day: 3,  cat: 'premiere', title: '放學後魔法部的日常' },
    // 六部：收成「+N 部」
    { day: 8,  cat: 'premiere', title: '兔耳偵探社', key: true },
    { day: 8,  cat: 'premiere', title: '雪國便當' },
    { day: 8,  cat: 'premiere', title: '機甲少女隊' },
    { day: 8,  cat: 'premiere', title: '海風吉他社' },
    { day: 8,  cat: 'movie',    title: '海色信號' },
    { day: 8,  cat: 'break',    title: '蒼之旅人' },
    // 六個字：稍微縮字就放得下
    { day: 12, cat: 'premiere', title: '放學後魔法部' },
    // 每週更新：應該被略過，不出現在日曆上
    { day: 13, cat: 'update',   title: '貓町日和', ep: 14 },
    { day: 14, cat: 'rerun',    title: '蒼之旅人' },
    { day: 14, cat: 'delay',    title: '月下圖書館' },
    // 重點日＋右上角小字＋長名稱
    { day: 22, cat: 'movie',    title: '劇場版 海色信號 完全版', key: true },
    { day: 22, cat: 'premiere', title: '雪國便當' },
    { day: 29, cat: 'finale',   title: '夜行列車 第二季', key: true },
    { day: 31, cat: 'break',    title: '放學後魔法部的日常' },
  ],
  dayNotes: [
    { day: 1, text: '元旦', off: true },
    { day: 22, text: '補班' },
  ],
  picks: [
    { day: 1,  cat: 'premiere', title: '關於我轉生成為圖書館管理員這件事 第二季', time: '23:00', meta: '全 12 話・每週五更新' },
    { day: 22, cat: 'movie',    title: '劇場版 海色信號',               time: '20:00', meta: '本站上架' },
    { day: 29, cat: 'finale',   title: '夜行列車 第二季',               time: '23:30' },
  ],
};
