import { fromDataset, toUint8Array } from 'javascript-excel';
import { importFile } from '../src/index';

// Pass-through of javascript-excel 2.3: a forced 'day' type, twoDigitYearPivot, maxCellTextLength,
// maxIssues with meta.droppedIssues, delimiterCandidates. Real bytes, the real engine.

const dmy = { dateOrder: 'DMY' } as const;
const midnight = new Date(Date.UTC(2026, 9, 31));

describe("a forced 'day' type", () => {
  it('keeps only the calendar day of CSV text with a time (schema field)', async () => {
    const r = await importFile('When\n31.10.2026 08:15\n', { locale: { ...dmy, dateSeparators: ['.'] }, dateZone: 'utc', schema: { fields: { When: { type: 'day' } } } });
    expect(r.issues).toEqual([]);
    expect(r.columns[0]).toMatchObject({ key: 'When', type: 'day' });
    expect(r.data[0]?.When).toEqual(midnight);
  });

  it("works through the 'types' option too", async () => {
    const r = await importFile('When\n31.10.2026 08:15\n', { locale: { ...dmy, dateSeparators: ['.'] }, dateZone: 'utc', types: { When: 'day' } });
    expect(r.data[0]?.When).toEqual(midnight);
  });

  it('keeps only the day of an xlsx date-time cell', async () => {
    const bytes = await toUint8Array({
      sheets: [fromDataset({ columns: [{ title: 'When', key: 'when', type: 'datetime' }], data: [{ when: new Date(Date.UTC(2026, 9, 31, 8, 15)) }] })],
    });
    const r = await importFile(bytes, { dateZone: 'utc', schema: { fields: { When: { type: 'day' } } } });
    expect(r.issues).toEqual([]);
    expect(r.data[0]?.When).toEqual(midnight);
  });
});

describe('locale.twoDigitYearPivot', () => {
  it('reads 31.10.26 as 2026 when a pivot is set', async () => {
    const r = await importFile('When\n31.10.26\n', { locale: { ...dmy, twoDigitYearPivot: 30 }, dateZone: 'utc', types: { When: 'date' } });
    expect(r.issues).toEqual([]);
    expect(r.data[0]?.When).toEqual(midnight);
  });
});

describe('limits.maxCellTextLength', () => {
  it('refuses an over-long cell with LIMIT_EXCEEDED', async () => {
    const csv = `Note\n${'x'.repeat(50)}\n`;
    const err = await importFile(csv, { limits: { maxCellTextLength: 10 } }).catch((e) => e);
    expect(err).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxCellTextLength' } });
    await expect(importFile(csv, { limits: { maxCellTextLength: 100 } })).resolves.toBeTruthy();
  });
});

describe('maxIssues', () => {
  const rows = Array.from({ length: 20 }, (_, i) => `abc${i}`).join('\n');
  const csv = `N\n${rows}\n`;
  const schema = { fields: { N: { type: 'number' as const } } };

  it('caps the issue list and reports meta.droppedIssues', async () => {
    const all = await importFile(csv, { schema });
    expect(all.issues.length).toBe(20);
    expect(all.meta.droppedIssues).toBeUndefined();
    const r = await importFile(csv, { schema, maxIssues: 3 });
    expect(r.issues.length).toBeLessThan(20);
    expect(r.meta.droppedIssues?.total).toBe(20 - r.issues.length);
    expect(r.meta.droppedIssues?.byCode.TYPE).toBe(r.meta.droppedIssues?.total);
  });
});

describe('delimiterCandidates', () => {
  const csv = 'a:b;c\n1:2;3\n4:5;6\n';
  it("changes which delimiter 'auto' picks", async () => {
    const plain = await importFile(csv, { format: 'csv' });
    expect(plain.meta.delimiter).toBe(';');
    const r = await importFile(csv, { format: 'csv', delimiterCandidates: [':'] });
    expect(r.meta.delimiter).toBe(':');
    expect(r.columns.map((c) => c.key)).toEqual(['a', 'b;c']);
  });
});
