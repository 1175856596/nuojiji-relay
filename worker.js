// Cloudflare Workers 入口。
// 部署：wrangler deploy（需在 wrangler.toml 绑定 KV namespace "OUTBOX"，
//      并 `wrangler secret put RELAY_SECRET` / VAPID_* 等）。

import { createApp } from './src/app.js';
import { runProactiveTick, shouldRunTickNow } from './src/proactive/tick.js';
import { runMomentsTick } from './src/moments/momentsTick.js';
import { runJobsTick } from './src/jobs/jobsTick.js';
import { wrapEnvWithStores } from './src/store/d1KvStore.js';

// 微信橋接的 Durable Object 類（wrangler.toml 的 [[durable_objects.bindings]] 指向它）
export { WechatBridge } from './src/wechat/wechatDO.js';

const app = createApp();

export default {
    // 绑定了 D1（env.DB）时，把 env.OUTBOX（KV 接口）换成 D1 实现：
    // 所有老代码继续 get/put/delete，实际读写落到 D1 的 kv_store 表，
    // 从此不再吃 KV 免费版「每天 1,000 次写」的额度。没绑 D1 就退回 KV。
    fetch: (request, env, ctx) => app.fetch(request, wrapEnvWithStores(env), ctx),
    // Phase 2：定时主动生成。wrangler.toml [triggers] crons 配置触发频率。
    async scheduled(event, env, ctx) {
        env = wrapEnvWithStores(env);
        // 检测间隔（App 设置 / PROACTIVE_TICK_MINUTES，默认 5 分钟）没到就直接返回（省 KV 额度）。
        ctx.waitUntil((async () => {
            if (!(await shouldRunTickNow(env, event?.scheduledTime))) return;
            await runProactiveTick(env);
        })().catch((e) => console.error('[scheduled] proactive tick failed:', e?.message)));
        // 后台朋友圈：同一个检测间隔，独立的一轮（各自的时间预算，互不拖累）
        ctx.waitUntil((async () => {
            if (!(await shouldRunTickNow(env, event?.scheduledTime))) return;
            await runMomentsTick(env);
        })().catch((e) => console.error('[scheduled] moments tick failed:', e?.message)));
        // 定时生成任务（每日结算 / 角色离线互聊…）：同一个检测间隔，独立一轮
        ctx.waitUntil((async () => {
            if (!(await shouldRunTickNow(env, event?.scheduledTime))) return;
            await runJobsTick(env);
        })().catch((e) => console.error('[scheduled] jobs tick failed:', e?.message)));
    },
};
