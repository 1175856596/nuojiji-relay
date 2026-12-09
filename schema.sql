-- 糯叽机 relay 的 D1 表结构（只有一张表：把 KV 的 key/value 塞进 SQLite）
-- 在 Cloudflare 面板 → D1 → 你的库 → Console 里执行这一段，
-- 或者不执行也行：worker 第一次访问时会自动 CREATE TABLE IF NOT EXISTS。

CREATE TABLE IF NOT EXISTS kv_store (
  key       TEXT PRIMARY KEY,
  value     TEXT NOT NULL,
  expiresAt INTEGER NOT NULL DEFAULT 0   -- 毫秒时间戳，0 = 永不过期
);
