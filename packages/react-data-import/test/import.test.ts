import { fromDataset, isExcelError, toUint8Array } from 'javascript-excel';
import { importDataset } from 'javascript-excel/import';
import type { WorkerClient } from 'javascript-excel/worker';
import { z } from 'zod';
import { importFile, previewFile, type ImportProgress, type StandardSchemaLike } from '../src/index';
import { eventLoop } from '../src/import';
import { sizedFile } from './sized-file';

const people = [
  { name: 'Ada', email: 'ada@x.org', joined: new Date(2024, 0, 15), age: 36 },
  { name: 'Grace', email: 'grace@x.org', joined: new Date(2023, 5, 1), age: 45 },
  { name: 'Linus', email: '', joined: new Date(2022, 10, 30), age: -1 },
];
const xlsx = async () =>
  toUint8Array({
    sheets: [
      fromDataset({
        columns: [
          { title: 'Name', key: 'name' },
          { title: 'E-mail', key: 'email' },
          { title: 'Joined', key: 'joined', type: 'date' },
          { title: 'Age', key: 'age', total: 'sum' },
        ],
        data: people,
      }),
    ],
  });
const row = (o: Record<string, unknown>) => Object.assign(Object.create(null), o);

describe('importFile', () => {
  it('reads an xlsx written by fromDataset, totals row skipped', async () => {
    const r = await importFile(await xlsx());
    expect(r.columns.map((c) => [c.key, c.type])).toEqual([['Name', 'string'], ['E-mail', 'string'], ['Joined', 'date'], ['Age', 'number']]);
    expect(r.data).toHaveLength(3);
    expect(r.data[0]).toEqual(row({ Name: 'Ada', 'E-mail': 'ada@x.org', Joined: new Date(2024, 0, 15), Age: 36 }));
    expect(r.rowNumbers).toEqual([2, 3, 4]);
    expect(r.meta.totalsRowSkipped).toBe(true);
  });

  it('reads a File: name and type go to detection and meta', async () => {
    const file = new File(['Name;Amount\nAda;1.234,50\n'], 'people.csv', { type: 'text/csv' });
    const r = await importFile(file, { locale: { decimal: ',', group: '.' } });
    expect(r.meta).toMatchObject({ format: 'csv', fileName: 'people.csv', delimiter: ';' });
    expect(r.data).toEqual([row({ Name: 'Ada', Amount: 1234.5 })]);
  });

  it('gives the same result as javascript-excel importDataset when nothing is validated', async () => {
    const bytes = await xlsx();
    const ours = await importFile(bytes);
    const engine = await importDataset(bytes);
    expect(ours).toEqual(engine);
  });

  it('maxFileBytes rejects before the file is read', async () => {
    const file = new File(['x'.repeat(100)], 'big.csv');
    const read = vi.spyOn(file, 'arrayBuffer');
    const err = await importFile(file, { maxFileBytes: 10 }).catch((e) => e);
    expect(isExcelError(err)).toBe(true);
    expect(err).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes', value: 100, max: 10 } });
    expect(read).not.toHaveBeenCalled();
    await expect(importFile('a', { maxFileBytes: 0 })).rejects.toThrow(TypeError);
  });

  it('maxFileBytes defaults to 256 MiB, checked before the file is read (RDI-32)', async () => {
    const big = sizedFile(3 * 1024 ** 3);
    const err = await importFile(big.file).catch((e) => e);
    expect(err).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes', value: 3 * 1024 ** 3, max: 256 * 1024 * 1024 } });
    expect(big.readCount()).toBe(0);
    expect((await importFile(sizedFile(256 * 1024 * 1024).file)).data).toHaveLength(1);
  });

  it('passes javascript-excel errors through unchanged', async () => {
    const cfb = new Uint8Array(1024);
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(importFile(cfb, { fileName: 'old.xls' })).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    await expect(importFile('a\n1', { sheet: 'nope', format: 'csv' })).resolves.toBeTruthy(); // CSV has no sheets to pick
  });
});

describe('schema and validation', () => {
  const schema = {
    fields: {
      email: { aliases: ['E-mail'], required: true, validate: (v: unknown) => (typeof v === 'string' && v.includes('@') ? undefined : 'not an e-mail address') },
      name: {},
      age: { type: 'number' as const },
    },
  };

  it('maps fields, runs field checks, and leaves invalid rows out', async () => {
    const r = await importFile(await xlsx(), { schema });
    expect(r.columns.map((c) => c.key)).toEqual(['email', 'name', 'age']);
    expect(r.data).toEqual([row({ email: 'ada@x.org', name: 'Ada', age: 36 }), row({ email: 'grace@x.org', name: 'Grace', age: 45 })]);
    expect(r.rowNumbers).toEqual([2, 3]);
    expect(r.issues.map((i) => [i.row, i.field, i.code])).toEqual([[4, 'email', 'REQUIRED']]);
  });

  it('a row validator: messages, issue objects, warnings that keep the row, async', async () => {
    const r = await importFile<Record<string, unknown>>(await xlsx(), {
      schema,
      validate: async (p, { rowNumber, index }) => {
        await Promise.resolve();
        if ((p['age'] as number) > 40) return { field: 'age', message: `row ${rowNumber} (#${index}) is over 40`, severity: 'warning', code: 'AGE' };
        return undefined;
      },
    });
    expect(r.data.map((d) => d['name'])).toEqual(['Ada', 'Grace']);
    expect(r.issues.find((i) => i.code === 'AGE')).toEqual({ row: 3, field: 'age', column: 'Age', ref: 'D3', code: 'AGE', message: 'row 3 (#1) is over 40', severity: 'warning' });
  });

  it("validation: 'stop' rejects with VALIDATION_FAILED at the first invalid row", async () => {
    const err = await importFile(await xlsx(), { schema, validation: 'stop' }).catch((e) => e);
    expect(isExcelError(err)).toBe(true);
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((err as { details: { issues: Array<{ row: number }> } }).details.issues.every((i) => i.row === 4)).toBe(true);
    await expect(importFile('a', { validation: 'all' as never })).rejects.toThrow(TypeError);
  });

  it('a Standard Schema (zod): rows become its output, issues get the field from the path', async () => {
    const Person = z.object({ name: z.string(), age: z.number().int().nonnegative() }).transform((p) => ({ ...p, adult: p.age >= 18 }));
    const r = await importFile(await xlsx(), { schema: { fields: { name: {}, age: {} } }, validate: Person });
    // r.data is typed as Person's output
    const adults: boolean[] = r.data.map((p) => p.adult);
    expect(adults).toEqual([true, true]);
    expect(r.issues).toEqual([expect.objectContaining({ row: 4, field: 'age', code: 'INVALID', severity: 'error' })]);
  });

  it('a hand-written Standard Schema works too', async () => {
    const upper: StandardSchemaLike<{ name: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (v) => {
          const name = (v as { name?: unknown }).name;
          return typeof name === 'string' && name.length > 3 ? { value: { name: name.toUpperCase() } } : { issues: [{ message: 'too short', path: [{ key: 'name' }] }] };
        },
      },
    };
    const r = await importFile('name\nAda\nGrace\n', { validate: upper });
    expect(r.data).toEqual([{ name: 'GRACE' }]);
    expect(r.issues).toEqual([{ row: 2, field: 'name', column: 'name', ref: 'A2', code: 'INVALID', message: 'too short', severity: 'error' }]);
  });

  it('an unmapped optional field is null in every row, so .nullable() accepts it (javascript-excel JSE-21)', async () => {
    const Row = z.object({ email: z.string(), phone: z.string().nullable() });
    const r = await importFile('E-mail\nada@x.org\n', { schema: { fields: { email: { aliases: ['E-mail'] }, phone: {} } }, validate: Row });
    expect(r.issues).toEqual([]);
    expect(r.data).toEqual([{ email: 'ada@x.org', phone: null }]);
    expect(r.columns.map((c) => [c.key, c.letter, c.type])).toEqual([['email', 'A', 'string'], ['phone', '', 'empty']]);
  });

  it('rows with engine errors (TYPE, REQUIRED) are left out too', async () => {
    const r = await importFile('n\n1\nx\n', { types: { n: 'number' } });
    expect(r.data).toEqual([row({ n: 1 })]);
    expect(r.issues.map((i) => [i.code, i.row])).toEqual([['TYPE', 3]]);
  });
});

describe('progress, abort, worker', () => {
  it('progress is non-decreasing and ends at 1, with a validate phase when validating', async () => {
    const seen: ImportProgress[] = [];
    await importFile(await xlsx(), { validate: () => undefined, onProgress: (p) => seen.push(p) });
    expect(seen.map((p) => p.ratio)).toEqual([...seen.map((p) => p.ratio)].sort((a, b) => a - b));
    expect(seen[seen.length - 1]).toEqual({ phase: 'validate', ratio: 1 });
    expect(seen.some((p) => p.phase === 'parse')).toBe(true);
  });

  it('abort rejects with the signal reason, before and during validation', async () => {
    const ac = new AbortController();
    ac.abort(new Error('stop'));
    await expect(importFile('a\n1', { signal: ac.signal })).rejects.toThrow('stop');
    const ac2 = new AbortController();
    const p = importFile('a\n1\n2\n3', { signal: ac2.signal, validate: () => void ac2.abort(new Error('mid')) });
    await expect(p).rejects.toThrow('mid');
  });

  it('uses the worker from workerThreshold on, without the schema functions', async () => {
    const calls: Array<{ options: Record<string, unknown> }> = [];
    const worker = {
      importDataset: (input: string | Uint8Array, options: Record<string, unknown> = {}) => {
        calls.push({ options });
        for (const v of Object.values((options['schema'] as { fields: Record<string, object> } | undefined)?.fields ?? {})) {
          if ('validate' in v) throw new TypeError('a function was sent to the worker');
        }
        return importDataset(input, options);
      },
    } as unknown as WorkerClient;
    const schema = { fields: { a: { validate: (v: unknown) => (v === 2 ? 'two' : undefined) } } };
    const small = await importFile('a\n1\n2', { worker, workerThreshold: 100, schema });
    expect(calls).toHaveLength(0);
    const big = await importFile(`a\n1\n2\n${'\n'.repeat(200)}`, { worker, workerThreshold: 100, schema });
    expect(calls).toHaveLength(1);
    expect(big.data).toEqual(small.data);
    expect(big.issues).toEqual(small.issues);
  });
});

describe('previewFile', () => {
  it('returns the first rows and the detected layout, without mapping', async () => {
    const csv = `Report\n\nName,Age\n${Array.from({ length: 100 }, (_, i) => `p${i},${i}`).join('\n')}`;
    const p = await previewFile(csv, { rows: 5, schema: { fields: { name: {} } } });
    expect(p.data).toHaveLength(5);
    expect(p.meta.truncated).toBe(true);
    expect(p.meta.header).toEqual({ rows: [2], detected: true, confidence: 'high' });
    expect(p.columns.map((c) => c.key)).toEqual(['Name', 'Age']);
    expect((await previewFile(csv)).data).toHaveLength(20);
    await expect(previewFile(csv, { rows: -1 })).rejects.toThrow(TypeError);
  });
});

describe('one issue per cell (RDI-12)', () => {
  const csv = 'Name,Qty\nWidget,5\nGadget,abc\n';
  const Item = z.object({ name: z.string(), quantity: z.number() });
  const positive = (v: unknown) => (typeof v === 'number' && v > 0 ? undefined : 'must be a positive number');
  const typeIssue = { row: 3, field: 'quantity', column: 'Qty', ref: 'B3', code: 'TYPE', message: 'B3: "abc" is not a number.', severity: 'error' };

  it('a forced-type failure gives TYPE only: no REQUIRED, no field check, no schema issue', async () => {
    for (const quantity of [
      { aliases: ['Qty'], type: 'number' as const, required: true },
      { aliases: ['Qty'], type: 'number' as const },
      { aliases: ['Qty'], type: 'number' as const, required: true, validate: positive },
    ]) {
      const r = await importFile(csv, { schema: { fields: { name: { required: true }, quantity } }, validate: Item });
      expect(r.issues).toEqual([typeIssue]);
      expect(r.rowNumbers).toEqual([2]);
    }
  });

  it('the field check is not called for a blocked cell', async () => {
    const validate = vi.fn(positive);
    await importFile(csv, { schema: { fields: { name: {}, quantity: { aliases: ['Qty'], type: 'number', validate } } } });
    expect(validate.mock.calls).toEqual([[5]]);
  });

  it('issues on other fields, and row-level issues, are kept', async () => {
    const Checked = z.object({ name: z.string().min(7), quantity: z.number() }).refine(() => false, { message: 'row check' });
    const r = await importFile(csv, { schema: { fields: { name: {}, quantity: { aliases: ['Qty'], type: 'number' } } }, validate: Checked });
    expect(r.issues.filter((i) => i.row === 3).map((i) => [i.code, i.field, i.column, i.ref])).toEqual([
      ['TYPE', 'quantity', 'Qty', 'B3'],
      ['INVALID', 'name', 'Name', 'A3'],
    ]);
    // Row 2 has no blocked cell: its name issue and the row-level issue (no field, so no column or ref) are both kept.
    expect(r.issues.filter((i) => i.row === 2).map((i) => [i.code, i.field, i.column, i.ref, i.message])).toEqual([
      ['INVALID', 'name', 'Name', 'A2', 'Too small: expected string to have >=7 characters'],
      ['INVALID', undefined, undefined, undefined, 'row check'],
    ]);
  });

  it('a function validator: issues on blocked fields are dropped, the others get column and ref', async () => {
    const r = await importFile(csv, {
      schema: { fields: { name: {}, quantity: { aliases: ['Qty'], type: 'number' } } },
      validate: () => [{ field: 'quantity', message: 'bad quantity' }, { field: 'name', message: 'bad name', ref: 'Z9' }],
    });
    expect(r.issues.filter((i) => i.row === 3)).toEqual([typeIssue, { row: 3, field: 'name', column: 'Name', ref: 'Z9', code: 'INVALID', message: 'bad name', severity: 'error' }]);
  });

  it('a required field without a column: MAPPING_MISSING only, not a schema issue per row', async () => {
    const schema = { fields: { name: { required: true }, quantity: { aliases: ['Qty'], type: 'number' as const }, email: { required: true, validate: () => 'never called' } } };
    const r = await importFile('Name,Qty\nWidget,5\nGadget,7\n', { schema, validate: z.object({ name: z.string(), quantity: z.number(), email: z.string() }) });
    expect(r.issues).toEqual([{ row: 0, field: 'email', code: 'MAPPING_MISSING', message: 'No column for the required field "email".', severity: 'error' }]);
    // Which rows are valid doesn't change: the validator still rejects them.
    expect(r.data).toEqual([]);
    // With 'stop', rows that fail only on the unmapped field don't stop the import (RDI-34): MAPPING_MISSING reports it.
    const stopped = await importFile('Name,Qty\nWidget,5\n', { schema, validate: z.object({ email: z.string() }), validation: 'stop' });
    expect(stopped.issues).toEqual([{ row: 0, field: 'email', code: 'MAPPING_MISSING', message: 'No column for the required field "email".', severity: 'error' }]);
    expect(stopped.data).toEqual([]);
  });

  describe('a field check wins over the row validator on the same field (RDI-36)', () => {
    const mails = 'Name,E-mail\nAda,ada@x.org\nBob,x.org\n';
    const hasAt = (v: unknown) => (String(v).includes('@') ? undefined : 'no @');
    const schema = { fields: { name: {}, email: { aliases: ['E-mail'], validate: hasAt } } };
    const fieldCheckIssue = { row: 3, field: 'email', column: 'E-mail', ref: 'B3', code: 'INVALID', message: 'no @', severity: 'error' };

    it("a field check's issue wins over the row validator on the same field", async () => {
      const r = await importFile(mails, { schema, validate: () => ({ field: 'email', message: 'bad email' }) });
      expect(r.issues.filter((i) => i.row === 3)).toEqual([fieldCheckIssue]);
      // Row 2 passed the field check: the validator's issue on email is kept.
      expect(r.issues.filter((i) => i.row === 2)).toEqual([{ row: 2, field: 'email', column: 'E-mail', ref: 'B2', code: 'INVALID', message: 'bad email', severity: 'error' }]);
      expect(r.data).toEqual([]);
      expect(r.rowNumbers).toEqual([]);
    });

    it('the same with a Standard Schema validator (zod)', async () => {
      const r = await importFile(mails, { schema, validate: z.object({ name: z.string(), email: z.string().email() }) });
      expect(r.issues).toEqual([fieldCheckIssue]);
      expect(r.data).toEqual([{ name: 'Ada', email: 'ada@x.org' }]);
      expect(r.rowNumbers).toEqual([2]);
    });

    it('a validator warning on that field is dropped too', async () => {
      const r = await importFile(mails, { schema, validate: () => ({ field: 'email', message: 'check the domain', severity: 'warning' }) });
      expect(r.issues.filter((i) => i.row === 3)).toEqual([fieldCheckIssue]);
      expect(r.issues.filter((i) => i.row === 2)).toEqual([expect.objectContaining({ field: 'email', message: 'check the domain', severity: 'warning' })]);
      expect(r.data).toEqual([row({ name: 'Ada', email: 'ada@x.org' })]);
      expect(r.rowNumbers).toEqual([2]);
    });

    it("kept: the validator's issues on other fields, without a field, and on the field where the check passed", async () => {
      const validate = () => [
        { field: 'email', message: 'check the domain', severity: 'warning' as const },
        { field: 'name', message: 'short name', severity: 'warning' as const },
        { field: 'name', message: 'no surname', severity: 'warning' as const },
        { message: 'row note', severity: 'warning' as const },
      ];
      const r = await importFile(mails, { schema, validate });
      expect(r.issues.filter((i) => i.row === 3).map((i) => [i.field, i.message])).toEqual([
        ['email', 'no @'],
        ['name', 'short name'],
        ['name', 'no surname'],
        [undefined, 'row note'],
      ]);
      expect(r.issues.filter((i) => i.row === 2).map((i) => [i.field, i.message])).toEqual([
        ['email', 'check the domain'],
        ['name', 'short name'],
        ['name', 'no surname'],
        [undefined, 'row note'],
      ]);
      expect(r.data).toEqual([row({ name: 'Ada', email: 'ada@x.org' })]);
      expect(r.rowNumbers).toEqual([2]);
    });

    it("validation: 'stop' names only the field check's issue for that field", async () => {
      const err = await importFile(mails, { schema, validate: z.object({ email: z.string().email() }), validation: 'stop' }).catch((e) => e);
      expect(err).toMatchObject({ code: 'VALIDATION_FAILED', message: 'Row 3 is not valid: no @' });
      expect((err as { details: { issues: unknown[] } }).details.issues).toEqual([fieldCheckIssue]);
    });
  });
});

describe("validation: 'stop' with a required field without a column (RDI-34)", () => {
  const schema = { fields: { email: { required: true }, name: {} } };
  const mappingMissing = { row: 0, field: 'email', code: 'MAPPING_MISSING', message: 'No column for the required field "email".', severity: 'error' };

  it('resolves with MAPPING_MISSING when rows fail only on that field', async () => {
    const r = await importFile('Mail,Name\nada@x.org,Ada\n', { schema, validate: z.object({ email: z.string(), name: z.string() }), validation: 'stop' });
    expect(r.issues).toEqual([mappingMissing]);
    expect(r.data).toEqual([]);
    expect(r.rowNumbers).toEqual([]);
  });

  it('a row that fails for another reason still stops', async () => {
    const Person = z.object({ email: z.string(), name: z.string().min(5, { message: 'name too short' }) });
    const err = await importFile('Mail,Name\nada@x.org,Ada\n', { schema, validate: Person, validation: 'stop' }).catch((e) => e);
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED', message: 'Row 2 is not valid: name too short' });
    expect((err as { details: { issues: unknown[] } }).details.issues).toEqual([{ row: 2, field: 'name', column: 'Name', ref: 'B2', code: 'INVALID', message: 'name too short', severity: 'error' }]);

    // An engine TYPE error in row 3; row 2 fails only on the unmapped field.
    const typed = { fields: { email: { required: true }, qty: { type: 'number' as const } } };
    const err2 = await importFile('Mail,qty\nada@x.org,1\ngrace@x.org,abc\n', { schema: typed, validate: z.object({ email: z.string() }), validation: 'stop' }).catch((e) => e);
    expect(err2).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((err2 as { details: { issues: unknown[] } }).details.issues).toEqual([expect.objectContaining({ row: 3, field: 'qty', code: 'TYPE' })]);

    // An error without a field (a row-level check) stops too.
    const err3 = await importFile('Mail,Name\nada@x.org,Ada\n', { schema, validate: () => [{ field: 'email', message: 'needs an e-mail' }, { message: 'row check' }], validation: 'stop' }).catch((e) => e);
    expect(err3).toMatchObject({ code: 'VALIDATION_FAILED', message: 'Row 2 is not valid: row check' });
  });
});

describe('validation yields (RDI-26)', () => {
  // The validator burns real time only so that one row takes longer than the 16 ms slice.
  // The tests count calls and timer callbacks; nothing asserts a duration.
  const burn = (ms = 20) => {
    const t = performance.now();
    while (performance.now() - t < ms);
  };
  const csv = (rows: number) => `a,b\n${Array.from({ length: rows }, (_, i) => `${i},x${i}`).join('\n')}\n`;

  it('a timer-driven abort stops a synchronous validate after the current row', async () => {
    const ac = new AbortController();
    let calls = 0;
    const validate = () => {
      if (calls++ === 0) setTimeout(() => ac.abort(), 0);
      burn();
      return undefined;
    };
    const err = await importFile(csv(50), { validate, signal: ac.signal }).catch((e) => e);
    expect(err).toBe(ac.signal.reason);
    expect(calls).toBeLessThanOrEqual(3);
  });

  it('the event loop runs during a long validate', async () => {
    let ticks = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const validate = () => {
      timer ??= setInterval(() => ticks++, 0);
      burn();
      return undefined;
    };
    const r = await importFile(csv(30), { validate });
    const seen = ticks;
    clearInterval(timer);
    expect(seen).toBeGreaterThanOrEqual(10);
    expect(r).toEqual(await importFile(csv(30), { validate: () => undefined }));
  });

  it('the same with field checks only, and with a synchronous Standard Schema', async () => {
    const ac = new AbortController();
    let calls = 0;
    const check = () => {
      if (calls++ === 0) setTimeout(() => ac.abort(), 0);
      burn();
      return undefined;
    };
    const err = await importFile(csv(50), { schema: { fields: { a: { validate: check }, b: {} } }, signal: ac.signal }).catch((e) => e);
    expect(err).toBe(ac.signal.reason);
    expect(calls).toBeLessThanOrEqual(3);

    const ac2 = new AbortController();
    let calls2 = 0;
    const standard: StandardSchemaLike<Record<string, unknown>> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (v) => {
          if (calls2++ === 0) setTimeout(() => ac2.abort(), 0);
          burn();
          return { value: v as Record<string, unknown> };
        },
      },
    };
    const err2 = await importFile(csv(50), { validate: standard, signal: ac2.signal }).catch((e) => e);
    expect(err2).toBe(ac2.signal.reason);
    expect(calls2).toBeLessThanOrEqual(3);
  });

  it('a fast validation never yields', async () => {
    const spy = vi.spyOn(eventLoop, 'yield');
    try {
      const r = await importFile(csv(1000), { validate: () => undefined });
      expect(r.data).toHaveLength(1000);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('uses scheduler.yield where it exists', async () => {
    const g = globalThis as { scheduler?: unknown };
    const had = 'scheduler' in g;
    const before = g.scheduler;
    let yields = 0;
    g.scheduler = { yield: () => (yields++, new Promise<void>((r) => setTimeout(r, 0))) };
    try {
      let calls = 0;
      const r = await importFile(csv(3), { validate: () => (calls++, burn(), undefined) });
      expect(r.data).toHaveLength(3);
      expect(calls).toBe(3);
      expect(yields).toBeGreaterThanOrEqual(2);
    } finally {
      if (had) g.scheduler = before;
      else delete g.scheduler;
    }
  });
});

describe('abort during the byte read (RDI-28)', () => {
  const slowBlob = () => {
    const blob = new Blob(['a,b\n1,2\n'], { type: 'text/csv' });
    let release!: () => void;
    vi.spyOn(blob, 'arrayBuffer').mockImplementation(() => new Promise<ArrayBuffer>((r) => (release = () => r(new TextEncoder().encode('a,b\n1,2\n').buffer))));
    return { blob, release: () => release() };
  };
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));

  for (const [name, call] of [
    ['importFile', (b: Blob, signal: AbortSignal) => importFile(b, { signal })],
    ['previewFile', (b: Blob, signal: AbortSignal) => previewFile(b, { signal })],
  ] as const) {
    it(`${name}(blob, { signal }) rejects with signal.reason while the bytes are still being read`, async () => {
      const { blob, release } = slowBlob();
      const ac = new AbortController();
      const seen: { value?: unknown; settled: boolean } = { settled: false };
      void call(blob, ac.signal).then(
        (v) => Object.assign(seen, { value: v, settled: true }),
        (e: unknown) => Object.assign(seen, { value: e, settled: true }),
      );
      await flush();
      expect(seen.settled).toBe(false);
      ac.abort(new Error('cancel'));
      await flush();
      expect(seen.settled).toBe(true);
      expect(seen.value).toBe(ac.signal.reason);
      release();
    });

    // Untyped callers may pass a hand-made Blob-like object; its arrayBuffer() need not return a promise.
    const blobLike = (arrayBuffer: () => unknown) => ({ size: 8, type: 'text/csv', name: 'plain.csv', lastModified: 0, arrayBuffer }) as unknown as Blob;
    const text = 'a,b\n1,2\n';

    it(`${name}(blob-like, { signal }) whose arrayBuffer() returns the bytes directly: the same result as a Blob`, async () => {
      const expected = await call(new File([text], 'plain.csv', { type: 'text/csv' }), new AbortController().signal);
      const got = await call(
        blobLike(() => new TextEncoder().encode(text).buffer),
        new AbortController().signal,
      );
      expect(got).toEqual(expected);
    });

    it(`${name}(blob-like, { signal }) whose arrayBuffer() throws: rejects with that error`, async () => {
      const err = new Error('no bytes');
      await expect(call(blobLike(() => {
        throw err;
      }), new AbortController().signal)).rejects.toBe(err);
    });

    it(`${name}(blob-like, { signal }) whose arrayBuffer() returns a rejected promise: rejects with that error`, async () => {
      const err = new Error('no bytes');
      await expect(call(blobLike(() => Promise.reject(err)), new AbortController().signal)).rejects.toBe(err);
    });
  }
});
