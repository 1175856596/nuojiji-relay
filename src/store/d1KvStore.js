// Cloudflare D1 版 KV 绑定适配层。
// 免费版 KV 每天只有 1000 次写，D1 每天有 10 万行写。
// 本文件实现 Workers KV 用到的子集：get / put / delete / list。
let _readyPromise = null;

function ensureSchema(db) {
    if (!_readyPromise) {
        _readyPromise = db
            .prepare(
                'CREATE TABLE IF NOT EXISTS kv_store (' +
                'key TEXT PRIMARY KEY, ' +
                'value TEXT NOT NULL, ' +
                'expiresAt INTEGER NOT NULL DEFAULT 0)'
            )
            .run()
            .catch((e) => { _readyPromise = null; throw e; });
    }
    return _readyPromise;
}

function expiresAtFrom(opts) {
    if (!opts) return 0;
    const ttl = Number(opts.expirationTtl);
    if (Number.isFinite(ttl) && ttl > 0) return Date.now() + ttl * 1000;
    const exp = Number(opts.expiration);
    if (Number.isFinite(exp) && exp > 0) return exp * 1000;
    return 0;
}

export function createD1KvStore(db) {
    return {
        kind: 'd1',

        async get(key, opts) {
            await ensureSchema(db);
            const row = await db
                .prepare('SELECT value, expiresAt FROM kv_store WHERE key = ?')
                .bind(String(key))
                .first();
            if (!row) return null;
            if (row.expiresAt && Date.now() > row.expiresAt) return null;
            const type = typeof opts === 'string' ? opts : opts?.type;
            if (type === 'json') {
                try { return JSON.parse(row.value); } catch { return null; }
            }
            return row.value;
        },
        async put(key, value, opts) {
            await ensureSchema(db);
            const v = typeof value === 'string' ? value : JSON.stringify(value ?? null);
            await db
                .prepare(
                    'INSERT INTO kv_store (key, value, expiresAt) VALUES (?, ?, ?) ' +
                    'ON CONFLICT(key) DO UPDATE SET value = excluded.value, expiresAt = excluded.expiresAt'
                )
                .bind(String(key), v, expiresAtFrom(opts))
                .run();
        },

        async delete(key) {
            await ensureSchema(db);
            await db.prepare('DELETE FROM kv_store WHERE key = ?').bind(String(key)).run();
        },

        async list(opts = {}) {
            await ensureSchema(db);
            const prefix = String(opts.prefix || '');
            const limit = Math.min(Math.max(Number(opts.limit) || 1000, 1), 1000);
            const rows = await db
                .prepare(
                    'SELECT key FROM kv_store WHERE substr(key, 1, length(?)) = ? ORDER BY key LIMIT ?'
                )
                .bind(prefix, prefix, limit)
                .all();
            const list = (rows?.results || []).map((r) => ({ name: r.key }));
            return { keys: list, list_complete: list.length < limit };
        },
    };
}

const _shimCache = new WeakMap();

export function wrapEnvWithStores(env) {
    if (!env || !env.DB || typeof env.DB.prepare !== 'function') return env;
    let shim = _shimCache.get(env.DB);
    if (!shim) {
        shim = createD1KvStore(env.DB);
        _shimCache.set(env.DB, shim);
    }
    if (env.OUTBOX === shim) return env;
    return { ...env, OUTBOX: shim };
}
