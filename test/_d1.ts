/**
 * 用 node:sqlite 假扮 D1,讓 server/utils 裡「把 db 當參數傳進來」的函式能在 node 裡直接測。
 *
 * 跑的是真的 schema.sql(含外鍵與 UNIQUE),不是手寫的假資料表 ——
 * 這樣 SQL 寫錯、約束擋下來的情況,在單元測試就看得到。
 *
 * 只實作專案有用到的那幾個方法:prepare / bind / first / all / run / batch。
 * 刻意模仿 D1 的兩個行為:綁 undefined 會丟錯、batch 是一個 transaction。
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

// server/utils 的 import 沒有副檔名,node 原生 ESM 解析不動(同 ledger.test.ts 的說明)。
// 測試要用 `await import('../server/utils/x.ts')` 載入,靜態 import 會早於這個 hook。
registerHooks({
  resolve(spec, ctx, next) {
    if (/^\.{1,2}\//.test(spec) && !/\.[cm]?[jt]s$/.test(spec)) {
      try { return next(`${spec}.ts`, ctx); } catch { /* 不是 .ts 就照原樣解析 */ }
    }
    return next(spec, ctx);
  },
});

// Nitro 的自動匯入在 node 裡不存在。只補 createError:丟出來的東西帶著 statusCode 可以斷言。
(globalThis as any).createError ??= (o: { statusCode: number; statusMessage?: string }) =>
  Object.assign(new Error(o.statusMessage), o);

export function schemaSql(): string {
  return readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
}

/** 開一個記憶體資料庫。預設套用 schema.sql;測 migration 時可以傳舊的 DDL 進來。 */
export function openD1(ddl: string = schemaSql()) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec(ddl);

  const statement = (sql: string, params: any[] = []) => {
    const exec = () => {
      const stmt = raw.prepare(sql);
      const results = stmt.all(...params).map((r) => ({ ...(r as object) }));
      const changes = Number((raw.prepare('SELECT changes() AS n').get() as { n: number }).n);
      return { results, success: true, meta: { changes: /^\s*(SELECT|WITH)\b/i.test(sql) ? 0 : changes } };
    };
    return {
      bind(...next: any[]) {
        if (next.some((v) => v === undefined)) {
          throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported");
        }
        return statement(sql, next);
      },
      exec,
      async all() { return exec(); },
      async run() { return exec(); },
      async first(col?: string) {
        const row = exec().results[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        return col ? row[col] : row;
      },
    };
  };

  const d1 = {
    prepare: (sql: string) => statement(sql),
    async batch(stmts: Array<ReturnType<typeof statement>>) {
      raw.exec('BEGIN');
      try {
        const out = stmts.map((s) => s.exec());
        raw.exec('COMMIT');
        return out;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { d1: d1 as unknown as D1Database, raw };
}
