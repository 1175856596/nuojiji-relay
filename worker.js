// Cloudflare Workers 入口。
// 部署：wrangler deploy（需在 wrangler.toml 绑定 KV namespace "OUTBOX"，
//      并 `wrangler secret put RELAY_SECRET` / VAPID_* 等）。

import { createApp } from './src/app.js';
import { runProactiveTick, shouldRunTickNow } from './src/proactive/tick.js';
import { runMomentsTick } from './src/moments/momentsTick.js';
import { runJobsTick } from './src/jobs/jobsTick.js';
import { wrapEnvWithStores } from './src/store/d1KvStore.js';
import { WechatBridge as BaseBridge } from './src/wechat/wechatDO.js';

// DO 拿到的 env 是 Cloudflare 直接给的，不经过 worker 的 fetch / scheduled，
// 所以这里再包一层：绑了 D1 就用 D1。否则「写 KV、读 D1」对不上，
// 线下剧情那类走 DO 的长生成永远收不到结果（提示「生成中途被中断」）。
export class WechatBridge extends BaseBridge {
    constructor(state, env) { super(state, wrapEnvWithStores(env)); }
}

const app = createApp();

export default {
    fetch: (request, env, ctx) => app.fetch(request, wrapEnvWithStores(env), ctx),
    async scheduled(event, env, ctx) {
        env = wrapEnvWithStores(env);
        ctx.waitUntil((async () => {
            if (!(await shouldRunTickNow(env, event?.scheduledTime))) return;
            await runProactiveTick(env);
        })().catch((e) => console.error('[scheduled] proactive tick failed:', e?.message)));
        ctx.waitUntil((async () => {
            if (!(await shouldRunTickNow(env, event?.scheduledTime))) return;
            await runMomentsTick(env);
        })().catch((e) => console.error('[scheduled] moments tick failed:', e?.message)));
        ctx.waitUntil((async () => {
            if (!(await shouldRunTickNow(env, event?.scheduledTime))) return;
            await runJobsTick(env);
        })().catch((e) => console.error('[scheduled] jobs tick failed:', e?.message)));
    },
};
