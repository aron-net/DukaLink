import { MongoClient, type Collection, type Db, type IndexDescription } from 'mongodb';
import type { DukaDatabase } from './database';

export interface MongoTableSpec {
  table: string;
  primaryKey: string;
  allowDeleteSync?: boolean;
  indexes?: IndexDescription[];
}

export const MONGO_TABLES: MongoTableSpec[] = [
  { table: '_server_secrets', primaryKey: 'key' },
  {
    table: 'admins',
    primaryKey: 'uid',
    indexes: [{ key: { email: 1 }, unique: true }],
  },
  {
    table: 'users',
    primaryKey: 'uid',
    indexes: [{ key: { email: 1 } }, { key: { role: 1 } }],
  },
  {
    table: 'merchants',
    primaryKey: 'id',
    indexes: [{ key: { handle: 1 }, unique: true }, { key: { owner_uid: 1 } }],
  },
  {
    table: 'products',
    primaryKey: 'id',
    allowDeleteSync: true,
    indexes: [{ key: { slug: 1 }, unique: true }, { key: { merchant_id: 1 } }],
  },
  {
    table: 'orders',
    primaryKey: 'id',
    indexes: [
      { key: { order_number: 1 }, unique: true },
      { key: { merchant_id: 1 } },
      { key: { buyer_uid: 1 } },
      { key: { assigned_rider_uid: 1 } },
    ],
  },
  {
    table: 'order_otp_security',
    primaryKey: 'order_id',
    indexes: [{ key: { order_id: 1 }, unique: true }],
  },
  {
    table: 'order_messages',
    primaryKey: 'id',
    indexes: [{ key: { order_id: 1, created_at: 1 } }],
  },
  {
    table: 'order_audit_history',
    primaryKey: 'id',
    indexes: [{ key: { order_id: 1, timestamp: 1 } }],
  },
  {
    table: 'notifications',
    primaryKey: 'id',
    indexes: [{ key: { recipient_uid: 1, created_at: -1 } }],
  },
  {
    table: 'analytics_events',
    primaryKey: 'id',
    indexes: [{ key: { merchant_id: 1, created_at: -1 } }],
  },
  {
    table: 'product_reviews',
    primaryKey: 'id',
    indexes: [{ key: { product_id: 1 } }],
  },
  {
    table: 'product_reports',
    primaryKey: 'id',
    indexes: [{ key: { product_id: 1 } }],
  },
  {
    table: 'disputes',
    primaryKey: 'id',
    indexes: [{ key: { order_id: 1 } }],
  },
  {
    table: 'buyer_profiles',
    primaryKey: 'phone',
    indexes: [{ key: { trust_tier: 1 } }],
  },
  {
    table: 'fraud_signals',
    primaryKey: 'id',
    indexes: [{ key: { merchant_id: 1 } }],
  },
  {
    table: 'audit_log',
    primaryKey: 'id',
    indexes: [{ key: { timestamp: -1 } }],
  },
];

const TABLE_MAP = new Map<string, MongoTableSpec>(MONGO_TABLES.map((spec) => [spec.table, spec]));

export interface MongoHealthStatus {
  configured: boolean;
  connected: boolean;
  dbName: string;
  lastSyncAt?: string;
  lastError?: string;
  collectionCounts?: Record<string, number>;
}

function redactUriInError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const redacted = raw.replace(/mongodb(?:\+srv)?:\/\/[^\s@]+@/gi, 'mongodb+srv://***:***@');
  if (redacted.includes('SSL alert number 80') || redacted.includes('tlsv1 alert internal error')) {
    return 'MongoDB Atlas rejected the TLS handshake (SSL alert 80). Allow 0.0.0.0/0 in Atlas Security -> Network Access and ensure Cluster0 is active (not paused).';
  }
  return redacted;
}

function sanitizeDbName(raw?: string): string {
  const cleaned = (raw || 'dukalink_ug').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'dukalink_ug';
}

export class MongoPersistenceStore {
  private client: MongoClient | null = null;
  private mongoDb: Db | null = null;
  private localDb: DukaDatabase | null = null;
  private readonly uri: string;
  private readonly dbName: string;
  private connected = false;
  private lastSyncAt: string | undefined;
  private lastError: string | undefined;

  private readonly pendingTables = new Set<string>();
  private flushTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private syncInFlight: Promise<void> | null = null;

  constructor(options?: { uri?: string; dbName?: string }) {
    this.uri = (options?.uri ?? process.env.MONGODB_URI ?? '').trim();
    this.dbName = sanitizeDbName(options?.dbName ?? process.env.MONGODB_DB_NAME);
  }

  public isConfigured(): boolean {
    return this.uri.startsWith('mongodb+srv://') || this.uri.startsWith('mongodb://');
  }

  public isConnected(): boolean {
    return this.connected && Boolean(this.mongoDb);
  }

  public getStatus(includeCounts = false): MongoHealthStatus {
    return {
      configured: this.isConfigured(),
      connected: this.isConnected(),
      dbName: this.dbName,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      ...(includeCounts && this.localDb
        ? { collectionCounts: this.getLocalSqliteCounts() }
        : {}),
    };
  }

  private getLocalSqliteCounts(): Record<string, number> {
    const out: Record<string, number> = {};
    if (!this.localDb) return out;
    for (const spec of MONGO_TABLES) {
      const row = this.localDb.db
        .prepare(`SELECT COUNT(*) AS c FROM "${spec.table}"`)
        .get() as { c: number };
      out[spec.table] = Number(row?.c ?? 0);
    }
    return out;
  }

  public async verifyAtlasCollections(): Promise<{
    connected: boolean;
    dbName: string;
    pingOk: boolean;
    atlasCollections: string[];
    tables: Array<{
      name: string;
      atlasCount: number;
      sqliteCount: number;
      indexes: string[];
    }>;
  }> {
    const sqliteCounts = this.getLocalSqliteCounts();
    if (!this.isConnected() || !this.mongoDb) {
      return {
        connected: false,
        dbName: this.dbName,
        pingOk: false,
        atlasCollections: [],
        tables: MONGO_TABLES.map((spec) => ({
          name: spec.table,
          atlasCount: 0,
          sqliteCount: sqliteCounts[spec.table] ?? 0,
          indexes: [],
        })),
      };
    }

    const mongoDb = this.mongoDb;
    const pingRes = await mongoDb.command({ ping: 1 });
    const pingOk = Number(pingRes?.ok) === 1;
    const listed = await mongoDb.listCollections({}, { nameOnly: true }).toArray();
    const atlasCollections = listed.map((c) => c.name).sort();

    const tables = await Promise.all(
      MONGO_TABLES.map(async (spec) => {
        const col = mongoDb.collection(spec.table);
        const atlasCount = await col.countDocuments({});
        let indexes: string[] = [];
        try {
          const idxDocs = await col.indexes();
          indexes = idxDocs.map((idx) => String(idx.name || ''));
        } catch {
          indexes = [];
        }
        return {
          name: spec.table,
          atlasCount,
          sqliteCount: sqliteCounts[spec.table] ?? 0,
          indexes,
        };
      })
    );

    return {
      connected: true,
      dbName: mongoDb.databaseName,
      pingOk,
      atlasCollections,
      tables,
    };
  }

  public async connectAndSync(localDb: DukaDatabase): Promise<MongoHealthStatus> {
    this.localDb = localDb;
    if (!this.isConfigured()) {
      this.connected = false;
      this.lastError = undefined;
      return this.getStatus();
    }

    let candidateClient: MongoClient | null = null;
    try {
      candidateClient = new MongoClient(this.uri, {
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
        maxPoolSize: 10,
      });
      await candidateClient.connect();
      const mongoDb = candidateClient.db(this.dbName);
      await mongoDb.command({ ping: 1 });

      this.client = candidateClient;
      this.mongoDb = mongoDb;
      this.connected = true;
      this.lastError = undefined;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }

      await this.ensureIndexes(mongoDb);
      await this.reconcileStartup(localDb, mongoDb);

      localDb.setWriteListener((tableName) => {
        this.enqueueTableSync(tableName);
      });

      this.lastSyncAt = new Date().toISOString();
      console.log(`MongoDB Atlas connected and synchronized (database: ${this.dbName}).`);
    } catch (err) {
      if (candidateClient) {
        await candidateClient.close().catch(() => {});
      }
      this.connected = false;
      this.lastError = redactUriInError(err);
      console.info(
        `MongoDB Atlas not yet reachable (${this.lastError}). Serving from local SQLite and retrying automatically.`
      );
      this.scheduleReconnect();
    }

    return this.getStatus();
  }

  private scheduleReconnect(): void {
    if (!this.isConfigured() || this.isConnected() || !this.localDb || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.localDb && !this.isConnected()) {
        void this.connectAndSync(this.localDb);
      }
    }, 30_000);
    this.reconnectTimer.unref();
  }

  private async ensureIndexes(mongoDb: Db): Promise<void> {
    const existingList = await mongoDb.listCollections({}, { nameOnly: true }).toArray();
    const existingNames = new Set(existingList.map((c) => c.name));

    for (const spec of MONGO_TABLES) {
      if (!existingNames.has(spec.table)) {
        try {
          await mongoDb.createCollection(spec.table);
        } catch {
          // Collection may have been created concurrently
        }
      }
      if (!spec.indexes || spec.indexes.length === 0) continue;
      const col = mongoDb.collection(spec.table);
      for (const idx of spec.indexes) {
        try {
          await col.createIndex(idx.key, {
            ...(idx.unique ? { unique: true } : {}),
          });
        } catch {
          // Non-fatal if index already exists with compatible definition
        }
      }
    }
  }

  private getSqliteColumns(localDb: DukaDatabase, table: string): string[] {
    const info = localDb.db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
      name: string;
    }>;
    return info.map((c) => String(c.name));
  }

  private async reconcileStartup(localDb: DukaDatabase, mongoDb: Db): Promise<void> {
    const mongoMerchantCount = await mongoDb.collection('merchants').countDocuments();
    const mongoOrderCount = await mongoDb.collection('orders').countDocuments();
    const mongoHasData = mongoMerchantCount > 0 || mongoOrderCount > 0;

    if (mongoHasData) {
      // Pull remote Atlas documents into local SQLite first, keeping any offline local-only rows too
      await localDb.runWithWriteTrackingSuspended(async () => {
        for (const spec of MONGO_TABLES) {
          const cols = this.getSqliteColumns(localDb, spec.table);
          if (cols.length === 0) continue;

          const col: Collection = mongoDb.collection(spec.table);
          const docs = await col.find({}).toArray();
          if (docs.length === 0) continue;

          const placeholders = cols.map(() => '?').join(', ');
          const quotedCols = cols.map((c) => `"${c}"`).join(', ');
          const stmt = localDb.db.prepare(
            `INSERT OR REPLACE INTO "${spec.table}" (${quotedCols}) VALUES (${placeholders})`
          );

          localDb.db.exec('BEGIN IMMEDIATE;');
          try {
            for (const doc of docs) {
              const vals = cols.map((c) => {
                const v = (doc as Record<string, unknown>)[c];
                return v === undefined ? null : (v as string | number | null);
              });
              stmt.run(...vals);
            }
            localDb.db.exec('COMMIT;');
          } catch (err) {
            localDb.db.exec('ROLLBACK;');
            throw err;
          }
        }
        localDb.reloadSecretsFromStorage();
      });
    }

    // Push all local SQLite tables back up (ensures initial seeding & any offline rows are persisted in Atlas)
    await this.pushTablesToMongo(MONGO_TABLES.map((t) => t.table));
  }

  public enqueueTableSync(tableName: string): void {
    if (!this.isConnected() || !TABLE_MAP.has(tableName)) return;
    this.pendingTables.add(tableName);

    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushPending();
    }, 35);
  }

  public async flushPending(): Promise<void> {
    if (!this.isConnected() || this.pendingTables.size === 0) return;
    const tables = Array.from(this.pendingTables);
    this.pendingTables.clear();
    await this.pushTablesToMongo(tables);
  }

  public async syncAllTables(): Promise<MongoHealthStatus> {
    if (!this.localDb) return this.getStatus();
    if (!this.isConnected()) {
      await this.connectAndSync(this.localDb);
      return this.getStatus(true);
    }
    await this.pushTablesToMongo(MONGO_TABLES.map((t) => t.table));
    return this.getStatus(true);
  }

  private async pushTablesToMongo(tableNames: string[]): Promise<void> {
    if (!this.localDb || !this.mongoDb || !this.connected) return;
    const run = async () => {
      const localDb = this.localDb!;
      const mongoDb = this.mongoDb!;

      for (const tableName of tableNames) {
        const spec = TABLE_MAP.get(tableName);
        if (!spec) continue;

        const rows = localDb.db
          .prepare(`SELECT * FROM "${spec.table}"`)
          .all() as Array<Record<string, unknown>>;

        type MongoRowDoc = { _id: string; [key: string]: unknown };
        const col = mongoDb.collection<MongoRowDoc>(spec.table);
        const activeIds: string[] = [];

        if (rows.length > 0) {
          const ops = rows.map((row) => {
            const pkValue = String(row[spec.primaryKey]);
            activeIds.push(pkValue);
            const doc: MongoRowDoc = { _id: pkValue };
            for (const [k, v] of Object.entries(row)) {
              doc[k] = v;
            }
            return {
              replaceOne: {
                filter: { _id: pkValue },
                replacement: doc,
                upsert: true,
              },
            };
          });
          await col.bulkWrite(ops, { ordered: false });
        }

        if (spec.allowDeleteSync) {
          if (activeIds.length === 0) {
            await col.deleteMany({});
          } else {
            await col.deleteMany({ _id: { $nin: activeIds } });
          }
        }
      }

      this.lastSyncAt = new Date().toISOString();
      this.lastError = undefined;
    };

    const previous = this.syncInFlight ?? Promise.resolve();
    const current = previous
      .catch(() => {})
      .then(run)
      .catch((err) => {
        this.lastError = redactUriInError(err);
        console.warn(`MongoDB background sync issue: ${this.lastError}`);
      });
    this.syncInFlight = current;
    await current;
  }

  public async close(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      await this.flushPending();
      if (this.syncInFlight) await this.syncInFlight;
    } catch {
      // Best-effort flush on shutdown
    }
    if (this.client) {
      await this.client.close().catch(() => {});
      this.client = null;
      this.mongoDb = null;
      this.connected = false;
    }
  }
}
