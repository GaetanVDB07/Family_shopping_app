import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const read = (relativePath: string) => readFileSync(path.join(root, relativePath), 'utf8');

describe('release and resilience infrastructure', () => {
  it('includes every private application table introduced by a migration in the backup', () => {
    const backup = read('scripts/backup-restore-drill.mjs');
    const migrations = readdirSync(path.join(root, 'migrations')).filter(name => name.endsWith('.sql'));
    expect(migrations.length).toBeGreaterThan(0);
    for (const name of migrations) {
      const sql = read('migrations/' + name);
      for (const [, table] of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(shopping_private\.\w+)/gi)) {
        expect(backup, name).toContain(`'--table=${table}'`);
      }
    }
    expect(backup).toContain("'--table=shopping_private.store_prices'");
    expect(backup).toContain("'--table=shopping_private.schema_migrations'");
  });

  it('never runs a database backup from a workflow in this public repository', () => {
    const workflows = readdirSync(path.join(root, '.github/workflows'));

    expect(workflows.length).toBeGreaterThan(0);
    for (const name of workflows) {
      expect(read('.github/workflows/' + name), name).not.toMatch(/backup-restore-drill|pg_dump/);
    }
  });
});
