import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Interview } from "../shared/domain.ts";
import { settings } from "./config.ts";

type Row = { id: string; owner: string; payload: Interview; version: number };
export class Store {
  private embedded?: PGlite;
  private pool?: pg.Pool;
  label: string;
  constructor(
    dataDir = settings.dataDir,
    databaseUrl = process.env.DATABASE_URL,
  ) {
    if (databaseUrl) {
      this.pool = new pg.Pool({ connectionString: databaseUrl });
      this.label = "PostgreSQL";
    } else {
      if (dataDir !== "memory://")
        mkdirSync(dirname(resolve(dataDir)), { recursive: true });
      this.embedded = new PGlite(dataDir);
      this.label = "PostgreSQL · PGlite";
    }
  }
  async query<T extends pg.QueryResultRow>(
    sql: string,
    values: unknown[] = [],
  ): Promise<{ rows: T[] }> {
    if (this.pool) return this.pool.query<T>(sql, values);
    return this.embedded!.query<T>(sql, values);
  }
  async init() {
    for (const sql of [
      `CREATE TABLE IF NOT EXISTS guests (token_hash TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS interviews (id UUID PRIMARY KEY, owner TEXT NOT NULL REFERENCES guests(token_hash) ON DELETE CASCADE, payload JSONB NOT NULL, version INTEGER NOT NULL DEFAULT 1, idempotency TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(owner, idempotency))`,
      `CREATE TABLE IF NOT EXISTS report_jobs (id UUID PRIMARY KEY, interview_id UUID NOT NULL REFERENCES interviews(id) ON DELETE CASCADE, revision INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, lease_until TIMESTAMPTZ, UNIQUE(interview_id, revision))`,
      `CREATE INDEX IF NOT EXISTS interviews_owner_idx ON interviews(owner)`,
    ])
      await this.query(sql);
    // Активная запись не продолжается сама после перезапуска процесса.
    await this.query(
      `UPDATE interviews SET payload = jsonb_set(jsonb_set(payload, '{status}', '"paused"'), '{activeSince}', 'null'), version = version + 1 WHERE payload->>'status' = 'active'`,
    );
    await this.cleanup();
  }
  async guest(hash: string) {
    const row = await this.query<{ token_hash: string }>(
      `SELECT token_hash FROM guests WHERE token_hash=$1 AND expires_at>now()`,
      [hash],
    );
    return !!row.rows.length;
  }
  async addGuest(hash: string) {
    await this.query(
      `INSERT INTO guests(token_hash,expires_at) VALUES($1,now()+($2::text||' days')::interval) ON CONFLICT(token_hash) DO UPDATE SET expires_at=EXCLUDED.expires_at`,
      [hash, settings.retention],
    );
  }
  async list(owner: string) {
    return (
      await this.query<Row>(
        `SELECT id,owner,payload,version FROM interviews WHERE owner=$1 ORDER BY updated_at DESC LIMIT 100`,
        [owner],
      )
    ).rows.map((row) => ({ ...row.payload, stateVersion: row.version }));
  }
  async get(id: string, owner?: string) {
    const rows = (
      await this.query<Row>(
        `SELECT id,owner,payload,version FROM interviews WHERE id=$1${owner ? " AND owner=$2" : ""}`,
        owner ? [id, owner] : [id],
      )
    ).rows;
    return rows[0]
      ? { ...rows[0].payload, stateVersion: rows[0].version }
      : null;
  }
  async create(owner: string, payload: Interview, key: string) {
    await this.query(
      `INSERT INTO interviews(id,owner,payload,idempotency) VALUES($1,$2,$3,$4) ON CONFLICT(owner,idempotency) DO NOTHING`,
      [payload.id, owner, JSON.stringify(payload), key],
    );
    const row = (
      await this.query<Row>(
        `SELECT id,owner,payload,version FROM interviews WHERE owner=$1 AND idempotency=$2`,
        [owner, key],
      )
    ).rows[0];
    return { ...row.payload, stateVersion: row.version };
  }
  async save(payload: Interview) {
    const result = await this.query<{ version: number }>(
      `UPDATE interviews SET payload=$2,version=version+1,updated_at=now() WHERE id=$1 AND version=$3 RETURNING version`,
      [payload.id, JSON.stringify(payload), payload.stateVersion],
    );
    if (!result.rows.length) throw new Error("VERSION_CONFLICT");
    payload.stateVersion = result.rows[0].version;
    return payload;
  }
  async enqueue(session: Interview) {
    // Одно SQL-выражение: смена состояния и постановка задания атомарны.
    const result = await this.query<{ version: number }>(
      `WITH saved AS (UPDATE interviews SET payload=$2,version=version+1,updated_at=now() WHERE id=$1 AND version=$3 RETURNING id,version), queued AS (INSERT INTO report_jobs(id,interview_id,revision) SELECT $4,id,$5 FROM saved ON CONFLICT(interview_id,revision) DO UPDATE SET status='pending',lease_until=NULL RETURNING id) SELECT version FROM saved`,
      [
        session.id,
        JSON.stringify(session),
        session.stateVersion,
        randomUUID(),
        session.revision,
      ],
    );
    if (!result.rows.length) throw new Error("VERSION_CONFLICT");
    session.stateVersion = result.rows[0].version;
  }
  async claimJob() {
    const result = await this.query<{
      id: string;
      interview_id: string;
      revision: number;
      attempts: number;
    }>(
      `UPDATE report_jobs SET status='running',attempts=attempts+1,lease_until=now()+interval '3 minutes' WHERE id=(SELECT id FROM report_jobs WHERE status='pending' OR (status='running' AND lease_until<now()) ORDER BY attempts LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id,interview_id,revision,attempts`,
    );
    return result.rows[0];
  }
  async finishJob(id: string, state = "done") {
    await this.query(
      `UPDATE report_jobs SET status=$2,lease_until=NULL WHERE id=$1`,
      [id, state],
    );
  }
  async remove(id: string, owner: string) {
    await this.query(`DELETE FROM interviews WHERE id=$1 AND owner=$2`, [
      id,
      owner,
    ]);
  }
  async clear(owner: string) {
    await this.query(`DELETE FROM interviews WHERE owner=$1`, [owner]);
  }
  async cleanup() {
    await this.query(
      `DELETE FROM interviews WHERE (payload->>'createdAt')::timestamptz < now()-($1::text||' days')::interval`,
      [settings.retention],
    );
    await this.query(`DELETE FROM guests WHERE expires_at<now()`);
  }
  async close() {
    if (this.pool) await this.pool.end();
    if (this.embedded) await this.embedded.close();
  }
}
