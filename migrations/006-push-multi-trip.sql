-- 推播提醒:一台裝置可以訂閱多趟旅程,並記錄每台裝置的送達狀態。
--
-- 舊的 push_subscriptions.endpoint 是全域 UNIQUE,而瀏覽器一個 service worker
-- 只有一個 endpoint —— 第二趟旅程的訂閱被 ON CONFLICT DO NOTHING 默默吞掉。
-- SQLite 改不了約束,只能重建表(既有資料保留)。
--
--   pnpm db:migrate          （本機）
--   pnpm db:migrate:remote   （線上）
--
-- ⚠️ 第一句是「套用過了沒」的標記,必須沒有 IF NOT EXISTS:
-- scripts/migrate.mjs 每次都重跑全部檔案,靠 "already exists" 跳過。
-- 不拿 push_notices 當標記,是因為對舊資料庫跑一次 db:init(schema.sql)
-- 就會把它建出來,重建那一段會從此被跳過。
CREATE TABLE schema_migration_006 (applied_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE TABLE IF NOT EXISTS push_notices (
  subscription_id TEXT NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  reservation_id  TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  created_at      TEXT NOT NULL,
  delivered_at    TEXT,
  shown_at        TEXT,
  PRIMARY KEY (subscription_id, reservation_id)
);
-- DROP 舊表會 CASCADE 清掉 push_notices(用新 schema.sql 建的庫可能已經有資料),先留一份
CREATE TABLE push_notices_keep AS SELECT * FROM push_notices;

CREATE TABLE push_subscriptions_new (
  id         TEXT PRIMARY KEY,
  trip_id    TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (trip_id, endpoint)
);
INSERT INTO push_subscriptions_new (id, trip_id, endpoint, p256dh, auth, created_at)
  SELECT id, trip_id, endpoint, p256dh, auth, created_at FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_new RENAME TO push_subscriptions;

INSERT INTO push_notices SELECT * FROM push_notices_keep;
DROP TABLE push_notices_keep;
