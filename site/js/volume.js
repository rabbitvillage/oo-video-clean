/*
 * 音量記憶（FR-071）
 * ------------------------------------------------------------
 * 使用者 2026-11-27：「每個會員要有一個直播音量紀錄（或者是整站統一音量記憶設定）」
 *   - 整個網站共用一份：在影片的播放頁或直播頁調過的音量（包括靜音），之後在這兩頁打開播放器都照用。
 *   - 每個會員各自一份：記在這台裝置的瀏覽器裡（localStorage 的 oo.volume.會員代號），同一台裝置換人登入，就換成那個人的。
 *   - 不跨裝置：手機和電腦適合的音量本來就不一樣。
 *   - iPhone、iPad 的網頁改不了音量（只能用機身的按鍵），那裡只記得住靜音。
 * 用法：OO_VOLUME.keep(video)：先套上記住的音量，之後播放器上一改就記下來（拖動音量條時等停下來才記）。
 * 要排在 shell.js 後面（用到 Shell.Member 認是哪一個會員）。
 */
(function () {
  const PREFIX = 'oo.volume.';
  const who = () => {
    const m = window.Shell && window.Shell.Member ? window.Shell.Member.get() : null;
    return m ? String(m.id || m.name || 'me') : 'guest';
  };
  function read(key) {
    try {
      const x = JSON.parse(localStorage.getItem(PREFIX + key) || 'null');
      return x && typeof x.v === 'number' && x.v >= 0 && x.v <= 1 ? { v: x.v, m: !!x.m } : null;
    } catch (e) { return null; }
  }
  const write = (key, x) => { try { localStorage.setItem(PREFIX + key, JSON.stringify(x)); } catch (e) { /* 存不了就只在這一頁有效 */ } };

  window.OO_VOLUME = {
    keep(video) {
      if (!video || video.__ooVolume) return;
      video.__ooVolume = true;
      const key = who();   // 這個播放器屬於打開它的那個會員；換人登入時頁面會重做播放器，再認一次
      const saved = read(key);
      if (saved) {
        try { video.volume = saved.v; } catch (e) { /* 有些瀏覽器不讓網頁改音量 */ }
        video.muted = saved.m;
      }
      let timer = 0;
      video.addEventListener('volumechange', () => {
        clearTimeout(timer);
        timer = setTimeout(() => write(key, { v: Math.round(video.volume * 100) / 100, m: video.muted }), 300);
      });
    },
  };
})();
