/**
 * Child-process entry used by tests to prove cross-process behaviour:
 *  - mode "writers": concurrent definition writers sharing one data dir
 *  - mode "restore": paired restore that hard-exits (no cleanup, no finally)
 *    at a named crash point
 * Synthetic data only; operates solely inside the temp dir it is given.
 */
import fs from 'fs';
import path from 'path';
import { JsonCustomFieldStorage } from '../../../src/customFields/jsonStore.ts';
import { CustomFieldsService } from '../../../src/customFields/service.ts';
import { performPairedRestore, type CrashPoint } from '../../../src/customFields/restoreJournal.ts';
import { validateCustomFieldsFileText } from '../../../src/customFields/jsonStore.ts';

const silent = { error() {}, warn() {}, info() {} };
const args = JSON.parse(process.argv[2] || '{}') as Record<string, any>;

async function main() {
  if (args.mode === 'writers') {
    const storage = new JsonCustomFieldStorage({ dataDir: args.dir, logger: silent });
    const svc = new CustomFieldsService({ storage, logger: silent });
    for (let i = 0; i < args.count; i++) {
      await svc.createDefinition({ entityType: 'it_client', label: `${args.prefix} ${i}`, fieldType: 'text' });
    }
    return;
  }
  if (args.mode === 'restore') {
    const paths = {
      ledgerPath: path.join(args.dir, 'ledger.json'),
      storePath: path.join(args.dir, 'custom-fields.json'),
      journalPath: path.join(args.dir, 'restore-journal.json'),
    };
    await performPairedRestore(
      {
        paths,
        ledgerText: fs.readFileSync(args.newLedgerFile, 'utf8'),
        storeText: args.newStoreFile ? fs.readFileSync(args.newStoreFile, 'utf8') : null,
        validateLedger: (t) => {
          JSON.parse(t);
        },
        validateStore: (t) => validateCustomFieldsFileText(t),
        restoreId: 'testrestore',
      },
      {
        crash: (p: CrashPoint) => {
          if (p === args.crashAt) process.exit(137); // hard exit: no unwinding
        },
      }
    );
    return;
  }
  throw new Error('unknown mode');
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
