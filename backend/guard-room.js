/*
 * 播放防盜：每位會員一個的小型狀態程式（Cloudflare Durable Objects，FR-069）
 * ------------------------------------------------------------
 * 為什麼要有：FR-064 的播放防盜每拿一段影片都要讀一次、寫一次資料庫（D1）。D1 一個資料庫一次只處理一個查詢，
 * 幾千人同時看就會排隊、變慢甚至逾時。改成每位會員一個 PlayGuard，5,000 人同時看就分散成 5,000 個，各算各的。
 *
 * 規則不在這裡：一律用 backend/guard.js 的 step（和這台電腦用資料庫的做法同一份規則）。這裡只負責「狀態放哪裡」：
 *   1. 記憶體裡一份（同一位會員的請求一個接一個處理，不會兩個同時讀到同一個額度）。
 *   2. 自己的小資料庫（storage）一份：換了畫面代號馬上存；其他的（額度、最後一次用到的時間）最多每 SAVE_MS 存一次，
 *      省寫入次數（寫入另外算錢）。Cloudflare 把它收起來之前沒存到的，最多是最近 SAVE_MS 的額度與時間：
 *      額度會多一點點（最多幾秒份）、停用的時間早一點點算，都不影響正常觀看。
 *   3. 第一次用到某位會員、自己的小資料庫裡還沒有東西：讀一次資料庫 play_guard 那一列（FR-064 時存的），接過去，
 *      上架這一版的時候正在看的人不會被踢掉。
 * 外面連不到它：只有後台程式（backend/guard.js 的 makeGuard）用會員代號找到它、呼叫 run。
 */
import { DurableObject } from 'cloudflare:workers';
import { step, stateOfRow } from './guard.js';

const SAVE_MS = 15000;

export class PlayGuard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.st = undefined;   // 還沒讀過
    this.savedAt = 0;
  }

  // member：會員代號；op、args：見 backend/guard.js 的 step；g：限制的數字（後台傳進來，和它用的一樣）
  async run(member, op, args, g) {
    if (this.st === undefined) {
      let st = (await this.ctx.storage.get('st')) || null;
      if (!st && this.env.DB) {
        try { st = stateOfRow(await this.env.DB.prepare('SELECT * FROM play_guard WHERE member = ?').bind(member).first()); } catch { st = null; }   // 還沒有這張表：當作沒有
      }
      if (this.st === undefined) this.st = st;   // 等待的時候別的請求可能已經讀好了
    }
    const now = Date.now();
    const sidBefore = this.st && this.st.sid;
    const r = step(this.st, op, args, now, g);
    this.st = r.st;
    if (r.dirty && (this.st.sid !== sidBefore || now - this.savedAt >= SAVE_MS)) {
      this.savedAt = now;
      await this.ctx.storage.put('st', this.st);
    }
    return { out: r.out, alerts: r.alerts, wait: r.wait };
  }
}
