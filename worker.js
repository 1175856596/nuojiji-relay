// Cloudflare Workers 入口。绑了 D1（env.DB）就把 env.OUTBOX 换成 D1 实现。
//
// 包装必须用 Object.create，不能写 { ...env }：Cloudflare 的绑定（WECHAT / DB）
// 是不可枚举属性，展开会静默丢掉 WECHAT → genRunnerStub() 返回 null → 退回内联
// 生成 → 长剧情断线后被掐，手机端显示「生成中途被中断」。
import { createApp } from './src/app.js';
import { runProactiveTick, shouldRunTickNow } from './src/proactive/tick.js';
import { runMomentsTick } from './src/moments/momentsTick.js';
import { runJobsTick } from './src/jobs/jobsTick.js';
import { createD1KvStore } from './src/store/d1KvStore.js';
import { WechatBridge as BaseBridge } from './src/wechat/wechatDO.js';

const _shimCache = new WeakMap();
function wrapEnv(env) {
    if (!env || !env.DB || typeof env.DB.prepare !== 'function') return env;
    let shim = _shimCache.get(env.DB);
    if (!shim) { shim = createD1KvStore(env.DB); _shimCache.set(env.DB, shim); }
    if (env.__d1shim === shim) return env;
    const w = Object.create(env);
    Object.defineProperty(w, 'OUTBOX', { value: shim, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(w, '__d1shim', { value: shim, enumerable: false });
    return w;
}

export class WechatBridge extends BaseBridge {
    constructor(state, env) { super(state, wrapEnv(env)); }
}

const app = createApp();

function runTick(fn, env, t, tag) {
    return (async () => {
        if (!(await shouldRunTickNow(env, t))) return;
        await fn(env);
    })().catch((e) => console.error(`[scheduled] ${tag} failed:`, e?.message));
}

export default {
    fetch: (request, env, ctx) => app.fetch(request, wrapEnv(env), ctx),
    async scheduled(event, env, ctx) {
        env = wrapEnv(env);
        const t = event?.scheduledTime;
        ctx.waitUntil(runTick(runProactiveTick, env, t, 'proactive tick'));
        ctx.waitUntil(runTick(runMomentsTick, env, t, 'moments tick'));
        ctx.waitUntil(runTick(runJobsTick, env, t, 'jobs tick'));
    },
};
