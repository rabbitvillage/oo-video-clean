/*
 * 動畫上新機器人
 *
 * 每天固定時間（設定在 cloudflare.config.ts）把當天的「今日上新」橫式圖發到 Telegram 頻道。
 * 圖片是事先在電腦上產好、跟程式一起上架的（public/daily/年-月-日.png），
 * 這支程式不產圖、不抓資料，只負責「挑今天那一張發出去」。
 *
 * 另外有兩個入口，都要帶對鑰匙才會動作，其他一律回 404：
 *
 * 1. 手動補發：POST /send（鑰匙放在 x-admin-key）
 *      /send?date=2026-12-02        發指定日期那一張（不寫日期＝今天）
 *      /send?date=2026-12-02&dry=1  只檢查，不真的發
 *
 * 2. 讀取每日清單：GET /list（鑰匙放在 x-read-key，或 Authorization: Bearer 鑰匙）
 *      /list?date=2026-12-04        那一天有哪些作品更新（不寫日期＝今天，日本時間）
 *    給其他程式（例如虛擬機裡負責抓片的那一支）定時來拿。這把鑰匙只能讀清單，不能叫機器人發訊息。
 *    清單也是事先產好、跟程式一起上架的（public/daily/lists.json）。
 */

// 圖片是照日本時間的日期分的，所以用日本時間（+9）決定「今天是幾號」
function japanDate(ms) {
  return new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function sendDaily(env, date, dry) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, date, reason: '日期格式不對' };

  const image = await env.ASSETS.fetch('https://assets.local/daily/' + date + '.png');
  if (!image.ok) return { ok: false, date, reason: '這一天沒有圖（還沒產這個月的圖？）' };
  const png = await image.arrayBuffer();

  // 圖片下面的說明文字，也是事先產好的
  let caption = '';
  const captions = await env.ASSETS.fetch('https://assets.local/daily/captions.json');
  if (captions.ok) caption = (await captions.json())[date] || '';

  if (dry) return { ok: true, dry: true, date, bytes: png.byteLength, caption, chat: env.TG_CHAT_ID, hasToken: !!env.TG_BOT_TOKEN };
  if (!env.TG_BOT_TOKEN) return { ok: false, date, reason: '沒有機器人金鑰' };

  const form = new FormData();
  form.append('chat_id', env.TG_CHAT_ID);
  form.append('photo', new Blob([png], { type: 'image/png' }), date + '.png');
  if (caption) form.append('caption', caption);

  const res = await fetch('https://api.telegram.org/bot' + env.TG_BOT_TOKEN + '/sendPhoto', { method: 'POST', body: form });
  const body = await res.json().catch(() => ({}));
  if (!body.ok) return { ok: false, date, status: res.status, reason: body.description || 'Telegram 沒有回應成功' };
  return { ok: true, date, message_id: body.result.message_id };
}

export default {
  // 每天定時
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      sendDaily(env, japanDate(event.scheduledTime), false).then((r) => {
        if (r.ok) console.log('已發出', JSON.stringify(r));
        else console.error('沒有發出', JSON.stringify(r));
      })
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const notFound = () => new Response('Not found', { status: 404 });
    const date = url.searchParams.get('date') || japanDate(Date.now());

    // 手動補發
    if (url.pathname === '/send' && request.method === 'POST') {
      const key = request.headers.get('x-admin-key') || '';
      if (!env.ADMIN_KEY || key !== env.ADMIN_KEY) return notFound();
      const result = await sendDaily(env, date, url.searchParams.get('dry') === '1');
      return Response.json(result, { status: result.ok ? 200 : 500 });
    }

    // 讀取每日清單
    if (url.pathname === '/list' && request.method === 'GET') {
      const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const key = request.headers.get('x-read-key') || bearer;
      if (!env.READ_KEY || key !== env.READ_KEY) return notFound();
      const headers = { 'cache-control': 'no-store' };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, date, reason: '日期格式不對' }, { status: 400, headers });
      const lists = await env.ASSETS.fetch('https://assets.local/daily/lists.json');
      const day = lists.ok ? (await lists.json())[date] : null;
      if (!day) return Response.json({ ok: false, date, reason: '這一天沒有清單（還沒產這個月的資料？）' }, { status: 404, headers });
      return Response.json(Object.assign({ ok: true }, day), { headers });
    }

    return notFound();
  },
};
