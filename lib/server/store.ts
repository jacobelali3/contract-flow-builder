import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const DATABASE_VERSION = 2;

const initialSchema = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    current_version INTEGER NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE versions (
    project_id TEXT NOT NULL REFERENCES projects(id),
    version INTEGER NOT NULL,
    snapshot TEXT NOT NULL,
    rules_version INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, version)
  ) STRICT;

  CREATE TABLE drafts (
    project_id TEXT NOT NULL,
    id TEXT NOT NULL,
    base_version INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'published')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, id),
    FOREIGN KEY (project_id, base_version) REFERENCES versions(project_id, version)
  ) STRICT;

  CREATE TABLE draft_revisions (
    project_id TEXT NOT NULL,
    draft_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    source TEXT NOT NULL,
    preview TEXT NOT NULL,
    rules_version INTEGER NOT NULL,
    PRIMARY KEY (project_id, draft_id, revision),
    FOREIGN KEY (project_id, draft_id) REFERENCES drafts(project_id, id)
  ) STRICT;

  CREATE TABLE reviews (
    project_id TEXT NOT NULL,
    id TEXT NOT NULL,
    draft_id TEXT NOT NULL,
    base_version INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'superseded', 'rejected', 'approved')),
    digest TEXT NOT NULL,
    preview TEXT NOT NULL,
    rules_version INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    decided_at TEXT,
    published_version INTEGER,
    PRIMARY KEY (project_id, id),
    FOREIGN KEY (project_id, draft_id, revision)
      REFERENCES draft_revisions(project_id, draft_id, revision),
    FOREIGN KEY (project_id, published_version) REFERENCES versions(project_id, version)
  ) STRICT;

  CREATE UNIQUE INDEX one_pending_review_per_draft
    ON reviews(project_id, draft_id) WHERE status = 'pending';
  CREATE INDEX reviews_by_revision ON reviews(project_id, draft_id, revision);
  CREATE INDEX projects_by_owner ON projects(owner_id);

  CREATE TABLE mutation_receipts (
    project_id TEXT NOT NULL REFERENCES projects(id),
    actor_kind TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY (project_id, actor_kind, actor_id, request_id)
  ) STRICT;

  CREATE TABLE audit_events (
    id INTEGER PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    actor_kind TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    changed_ids TEXT NOT NULL,
    base_version INTEGER NOT NULL,
    revision INTEGER,
    outcome TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE local_sessions (
    token_digest TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  ) STRICT;
`;

const mcpSchema = `
  CREATE TABLE mcp_revocations (
    credential_digest TEXT PRIMARY KEY
  ) STRICT;

  CREATE TABLE mcp_activity (
    credential_digest TEXT PRIMARY KEY,
    last_tool TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('success', 'error'))
  ) STRICT;
`;

export class SQLiteStore {
  private readonly database: DatabaseSync;

  constructor(database: string | DatabaseSync) {
    const ownsDatabase = typeof database === "string";
    if (typeof database === "string") {
      if (database !== ":memory:") mkdirSync(dirname(database), { recursive: true, mode: 0o700 });
      this.database = new DatabaseSync(database);
    } else {
      this.database = database;
    }
    try {
      this.database.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
      this.database.exec("PRAGMA journal_mode = WAL;");
      this.transaction(() => {
        const version = this.get<{ user_version: number }>("PRAGMA user_version")?.user_version;
        if (version === DATABASE_VERSION) return;
        if (version !== 0 && version !== 1) throw new Error("Unsupported database schema version.");
        if (version === 0) this.database.exec(initialSchema);
        this.database.exec(mcpSchema);
        this.database.exec(`PRAGMA user_version = ${DATABASE_VERSION}`);
      });
    } catch (error) {
      if (ownsDatabase) this.database.close();
      throw error;
    }
  }

  get<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    const row = this.database.prepare(sql).get(...values);
    return row ? { ...row } as T : undefined;
  }

  all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.database.prepare(sql).all(...values).map((row) => ({ ...row }) as T);
  }

  run(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.database.prepare(sql).run(...values).changes);
  }

  transaction<T>(work: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.database.isTransaction) this.database.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.database.close();
  }
}
