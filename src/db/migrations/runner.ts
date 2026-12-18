import { MIGRATIONS, REQUIRED_MIGRATION_NAME, type MigrationOperation } from './index';

export interface MigrationDriver {
  initialize(): Promise<void>;
  enqueue(name: string, statement: string): MigrationDriver;
  list(): Promise<Array<{ name: string }>>;
  run(): Promise<string[]>;
}

export interface SchemaStatus {
  ready: boolean;
  requiredMigration: string;
  appliedMigrations: string[];
  pendingMigrations: string[];
  error?: string;
}

const inFlightByKey = new Map<string, Promise<SchemaStatus>>();

export function isTransientSqlError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('provision') ||
    msg.includes('temporarily') ||
    msg.includes('timeout') ||
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('lock') ||
    msg.includes('deadlock') ||
    msg.includes('not ready') ||
    msg.includes('econnreset')
  );
}

export async function getSchemaStatus(driver: MigrationDriver): Promise<SchemaStatus> {
  try {
    const applied = (await driver.list()).map((m) => m.name);
    const appliedSet = new Set(applied);
    const pending = MIGRATIONS.map((m) => m.name).filter((n) => !appliedSet.has(n));
    return {
      ready: appliedSet.has(REQUIRED_MIGRATION_NAME) && pending.length === 0,
      requiredMigration: REQUIRED_MIGRATION_NAME,
      appliedMigrations: applied,
      pendingMigrations: pending,
    };
  } catch (err) {
    return {
      ready: false,
      requiredMigration: REQUIRED_MIGRATION_NAME,
      appliedMigrations: [],
      pendingMigrations: MIGRATIONS.map((m) => m.name),
      error: isTransientSqlError(err) ? 'SQL provisioning or initialization in progress.' : 'Schema status unavailable.',
    };
  }
}

export async function runMigrations(
  driver: MigrationDriver,
  opts: {
    installationKey: string;
    migrations?: ReadonlyArray<MigrationOperation>;
    maxAttempts?: number;
    baseDelayMs?: number;
  },
): Promise<SchemaStatus> {
  const existing = inFlightByKey.get(opts.installationKey);
  if (existing) return existing;

  const task = (async (): Promise<SchemaStatus> => {
    const ops = opts.migrations ?? MIGRATIONS;
    const maxAttempts = opts.maxAttempts ?? 4;
    const baseDelayMs = opts.baseDelayMs ?? 150;
    let lastError: string | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await driver.initialize();
        for (const op of ops) {
          driver.enqueue(op.name, op.statement);
        }
        await driver.run();
        const status = await getSchemaStatus(driver);
        if (status.ready) return status;
        lastError = `Pending migrations remain: ${status.pendingMigrations.join(', ')}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (!isTransientSqlError(err) || attempt === maxAttempts) {
          break;
        }
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    const status = await getSchemaStatus(driver);
    return {
      ...status,
      error: status.error ?? lastError ?? 'Migration failed.',
    };
  })();

  inFlightByKey.set(opts.installationKey, task);
  try {
    return await task;
  } finally {
    inFlightByKey.delete(opts.installationKey);
  }
}

export function createInMemoryMigrationDriver(options?: { failTransientTimes?: number }): MigrationDriver {
  let remainingFailures = options?.failTransientTimes ?? 0;
  let initialized = false;
  const queued = new Map<string, string>();
  const applied: Array<{ id: number; name: string; migratedAt: string }> = [];

  const driver: MigrationDriver = {
    async initialize() {
      if (remainingFailures > 0) {
        remainingFailures--;
        throw new Error('SQL provisioning temporarily not ready');
      }
      initialized = true;
    },
    enqueue(name: string, statement: string) {
      queued.set(name, statement);
      return driver;
    },
    async list() {
      if (!initialized) return [];
      return applied.map((a) => ({ name: a.name }));
    },
    async run() {
      if (remainingFailures > 0) {
        remainingFailures--;
        throw new Error('DDL timeout; retry later');
      }
      if (!initialized) initialized = true;
      const newlyApplied: string[] = [];
      const appliedSet = new Set(applied.map((a) => a.name));
      for (const [name, stmt] of queued.entries()) {
        if (appliedSet.has(name)) continue;
        if (!/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(stmt)) {
          throw new Error(`Non-idempotent DDL detected in migration ${name}`);
        }
        applied.push({ id: applied.length + 1, name, migratedAt: new Date(0).toISOString() });
        newlyApplied.push(name);
      }
      return newlyApplied;
    },
  };
  return driver;
}
