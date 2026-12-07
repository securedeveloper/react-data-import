import { importDataset } from 'javascript-excel/import';
import type { WorkerClient } from 'javascript-excel/worker';
import { importFile } from '../src/index';

// RDI-30: rows whose error issues maxIssues dropped are left out of `data` (javascript-excel 2.7:
// meta.droppedIssues.errorRows). Real CSV bytes, the real engine.

const BAD = 1200;
const GOOD_AT = 600; // 0-based index of the one good row
const csv = `N\n${Array.from({ length: BAD + 1 }, (_, i) => (i === GOOD_AT ? '42' : `abc${i}`)).join('\n')}\n`;
const goodRowNumber = GOOD_AT + 2; // the header is row 1
const schema = { fields: { N: { type: 'number' as const } } };

describe('rows with an error dropped by maxIssues', () => {
  it('leaves them out of data and rowNumbers (1,201 rows, 1,200 bad, maxIssues 1,000)', async () => {
    const r = await importFile(csv, { schema, maxIssues: 1000 });
    expect(r.meta.droppedIssues?.total).toBeGreaterThan(0);
    expect(r.data).toEqual([{ N: 42 }]);
    expect(r.rowNumbers).toEqual([goodRowNumber]);
    expect(r.issues.length).toBeLessThanOrEqual(1000);
  });

  it('does the same through a worker client', async () => {
    const calls: unknown[] = [];
    const worker = {
      importDataset: async (input: string | Uint8Array, options: Record<string, unknown> = {}) => {
        calls.push(options);
        return structuredClone(await importDataset(input, options));
      },
    } as unknown as WorkerClient;
    const r = await importFile(csv, { schema, maxIssues: 1000, worker, workerThreshold: 1 });
    expect(calls).toHaveLength(1);
    expect(r.data).toEqual([{ N: 42 }]);
    expect(r.rowNumbers).toEqual([goodRowNumber]);
  });

  it('does not run field checks or the validator on them', async () => {
    let fieldCalls = 0;
    let validatorCalls = 0;
    const r = await importFile(csv, {
      schema: { fields: { N: { type: 'number', validate: () => (fieldCalls++, undefined) } } },
      maxIssues: 1000,
      validate: () => (validatorCalls++, 'always bad'),
    });
    const dropped = new Set(r.meta.droppedIssues?.errorRows);
    expect(dropped.size).toBeGreaterThan(0);
    expect(r.issues.filter((i) => i.code === 'INVALID' && dropped.has(i.row))).toEqual([]);
    expect(validatorCalls).toBe(BAD + 1 - dropped.size);
    expect(fieldCalls).toBeLessThanOrEqual(validatorCalls);
    expect(r.data).toEqual([]); // the good row failed the always-bad validator
  });

  it("with validation 'stop', a row whose issues were all dropped rejects naming maxIssues", async () => {
    // The engine drops issues from the end, so a stop-mode run meets a kept row first. Simulate a result
    // whose first bad row lost every issue.
    const worker = {
      importDataset: async (input: string | Uint8Array, options: Record<string, unknown> = {}) => {
        const base = await importDataset(input, options);
        return { ...base, issues: [], meta: { ...base.meta, droppedIssues: { total: 2, byCode: { TYPE: 2 }, errorRows: [2, 3] } } };
      },
    } as unknown as WorkerClient;
    const err = await importFile('N\nx\ny\n', { schema, worker, workerThreshold: 1, validation: 'stop' }).catch((e) => e);
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(err.message).toMatch(/Row 2 is not valid/);
    expect(err.message).toMatch(/maxIssues/);
  });

  it("with validation 'stop' and a kept issue first, reports that row as before", async () => {
    const err = await importFile(csv, { schema, maxIssues: 1000, validation: 'stop' }).catch((e) => e);
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(err.message).toMatch(/Row 2 is not valid/);
    expect(err.details.issues.length).toBeGreaterThan(0);
  });

  it('changes nothing below the cap or with Infinity', async () => {
    const small = 'N\n1\nx\n3\ny\n';
    const base = await importFile(small, { schema });
    expect(base.meta.droppedIssues).toBeUndefined();
    expect(base.data).toEqual([{ N: 1 }, { N: 3 }]);
    for (const maxIssues of [100, Infinity]) {
      const r = await importFile(small, { schema, maxIssues });
      expect(r).toEqual(base);
    }
  });
});
