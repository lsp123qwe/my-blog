const { Pool } = require('pg');

// Orkestr 的附加服务一般会注入 DATABASE_URL；这里也兼容其它常见变量名。
function databaseUrl() {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRESQL_URL ||
    process.env.DATABASE_PRIVATE_URL ||
    ''
  );
}

function makePool() {
  const url = databaseUrl();
  const base = {
    max: 4,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 25000,
  };
  if (url) {
    const ssl = /sslmode=require|sslmode=verify/i.test(url) || process.env.PGSSLMODE === 'require';
    return new Pool({ ...base, connectionString: url, ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}) });
  }
  // 没有 DATABASE_URL 时退回 PGHOST/PGUSER/PGPASSWORD/PGDATABASE，方便本地调试
  return new Pool(base);
}

const STATEMENTS = [
  `create table if not exists posts (
     id serial primary key,
     cat text not null default '日常',
     tag text not null default '',
     title text not null,
     intro text not null default '',
     body text not null default '',
     created_at timestamptz not null default now(),
     updated_at timestamptz not null default now()
   )`,
  `create table if not exists images (
     id serial primary key,
     mime text not null,
     data bytea not null,
     created_at timestamptz not null default now()
   )`,
  `create index if not exists posts_created_idx on posts (created_at desc, id desc)`,
];

async function ensureSchema(pool, log = console.log, attempts = 20) {
  for (let i = 1; i <= attempts; i++) {
    try {
      for (const sql of STATEMENTS) await pool.query(sql);
      log('[数据库] 表结构已就绪');
      return;
    } catch (err) {
      if (i === attempts) throw err;
      log(`[数据库] 还没准备好（第 ${i} 次）：${err.code || err.message}，2 秒后重试`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

// 免费档数据库空闲会暂停，第一次查询可能失败，这里自动重试
async function withRetry(fn, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  throw last;
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === 'string') return Buffer.from(value, 'binary');
  return Buffer.alloc(0);
}

module.exports = { makePool, ensureSchema, withRetry, toBuffer, databaseUrl };
