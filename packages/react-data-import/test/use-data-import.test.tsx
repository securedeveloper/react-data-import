import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useEffect } from 'react';
import { useDataImport, type ImportResult, type StandardSchemaLike, type UseDataImport } from '../src/index';
import { z } from 'zod';
import { sizedFile } from './sized-file';

function Probe({ api }: { api: { current: UseDataImport<Record<string, unknown>> | null } }) {
  const hook = useDataImport();
  api.current = hook;
  return <output data-testid="status">{hook.status}</output>;
}

const setup = () => {
  const api: { current: UseDataImport<Record<string, unknown>> | null } = { current: null };
  const utils = render(<Probe api={api} />);
  return { api, ...utils, status: () => screen.getByTestId('status').textContent };
};


const MiB = 1024 * 1024;
const DEFAULT_MAX_FILE_BYTES = 256 * MiB;

describe('useDataImport', () => {
  it('idle -> reading -> done, with the result in state', async () => {
    const { api, status } = setup();
    expect(status()).toBe('idle');
    let result!: ImportResult;
    await act(async () => {
      result = await api.current!.importFile('a,b\n1,2');
    });
    expect(status()).toBe('done');
    expect(api.current!.result).toBe(result);
    expect(result.data).toHaveLength(1);
    expect(api.current!.progress).toBeNull();
  });

  it('error state with the error; a new import clears it', async () => {
    const { api, status } = setup();
    const bytes = new Uint8Array([1, 2, 3]);
    await act(async () => {
      await api.current!.importFile(bytes).catch(() => undefined);
    });
    expect(status()).toBe('error');
    expect(api.current!.error).toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    await act(async () => {
      await api.current!.importFile('a\n1');
    });
    expect(status()).toBe('done');
    expect(api.current!.error).toBeUndefined();
  });

  it("'mapping' when a required field has no column; applyMapping finishes without reading the file again", async () => {
    const { api, status } = setup();
    const file = new File(['Mail,Name\nada@x.org,Ada\n'], 'p.csv', { type: 'text/csv' });
    const read = vi.spyOn(file, 'arrayBuffer');
    const schema = { fields: { email: { required: true }, name: {} } };
    await act(async () => {
      await api.current!.importFile(file, { schema });
    });
    expect(status()).toBe('mapping');
    expect(api.current!.result!.issues.map((i) => i.code)).toEqual(['MAPPING_MISSING']);
    expect(api.current!.result!.meta.unmappedColumns).toEqual(['Mail']);
    await act(async () => {
      await api.current!.applyMapping({ email: 'Mail' });
    });
    expect(status()).toBe('done');
    expect(api.current!.result!.data).toEqual([Object.assign(Object.create(null), { email: 'ada@x.org', name: 'Ada' })]);
    expect(api.current!.result!.meta.fileName).toBe('p.csv');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("'mapping' with a Standard Schema validator lists only MAPPING_MISSING (RDI-12)", async () => {
    const { api, status } = setup();
    const schema = { fields: { email: { required: true }, name: {} } };
    const validate: StandardSchemaLike<Record<string, unknown>> = { '~standard': { version: 1 as const, vendor: 'test', validate: (v: unknown) => (typeof (v as { email?: unknown }).email === 'string' ? { value: v as Record<string, unknown> } : { issues: [{ message: 'email: expected string', path: ['email'] }] }) } };
    await act(async () => {
      await api.current!.importFile('Mail,Name\nada@x.org,Ada\ngrace@x.org,Grace\n', { schema, validate });
    });
    expect(status()).toBe('mapping');
    expect(api.current!.result!.issues.map((i) => [i.code, i.field])).toEqual([['MAPPING_MISSING', 'email']]);
    await act(async () => {
      await api.current!.applyMapping({ email: 'Mail' });
    });
    expect(status()).toBe('done');
    expect(api.current!.result!.issues).toEqual([]);
    expect(api.current!.result!.data).toHaveLength(2);
  });

  it("validation 'stop' with an unmapped required field reaches 'mapping' (RDI-34)", async () => {
    const { api, status } = setup();
    const schema = { fields: { email: { required: true }, name: {} } };
    let outcome: unknown;
    await act(async () => {
      outcome = await api.current!.importFile('Mail,Name\nada@x.org,Ada\n', { schema, validate: z.object({ email: z.string(), name: z.string() }), validation: 'stop' }).catch((e) => e);
    });
    expect(status()).toBe('mapping');
    expect(api.current!.error).toBeUndefined();
    expect(api.current!.result).toBe(outcome);
    expect(api.current!.result!.issues.map((i) => i.code)).toEqual(['MAPPING_MISSING']);
    await act(async () => {
      await api.current!.applyMapping({ email: 'Mail' });
    });
    expect(status()).toBe('done');
    expect(api.current!.result!.data).toEqual([{ email: 'ada@x.org', name: 'Ada' }]);
  });

  it('abort() during validation returns to idle before the check ends (RDI-26)', async () => {
    const { api, status } = setup();
    let calls = 0;
    const validate = () => {
      if (calls++ === 0) setTimeout(() => api.current!.abort(), 0);
      const t = performance.now();
      while (performance.now() - t < 20);
      return undefined;
    };
    let outcome: unknown;
    await act(async () => {
      outcome = await api.current!.importFile(`a\n${Array.from({ length: 50 }, (_, i) => i).join('\n')}\n`, { validate }).catch((e) => e);
    });
    expect(outcome).toMatchObject({ name: 'AbortError' });
    expect(status()).toBe('idle');
    expect(calls).toBeLessThanOrEqual(3);
  });

  it('applyMapping before any import rejects with a TypeError', async () => {
    const { api } = setup();
    await expect(api.current!.applyMapping({})).rejects.toThrow(TypeError);
  });

  it('a new import aborts the one in flight; abort() returns to idle', async () => {
    const { api, status } = setup();
    let first!: Promise<unknown>;
    let second!: Promise<ImportResult>;
    await act(async () => {
      first = api.current!.importFile('a\n1', { validate: () => new Promise<undefined>((r) => setTimeout(() => r(undefined), 50)) }).catch((e) => e);
      second = api.current!.importFile('b\n2');
      await second;
    });
    expect(await first).toMatchObject({ name: 'AbortError' });
    expect((await second).columns[0]!.key).toBe('b');
    expect(status()).toBe('done');
    let third!: Promise<unknown>;
    await act(async () => {
      third = api.current!.importFile('c\n3', { validate: () => new Promise<undefined>((r) => setTimeout(() => r(undefined), 50)) }).catch((e) => e);
      api.current!.abort();
      await third;
    });
    expect(await third).toMatchObject({ name: 'AbortError' });
    expect(status()).toBe('idle');
  });

  it('reset forgets the result', async () => {
    const { api, status } = setup();
    await act(async () => {
      await api.current!.importFile('a\n1');
    });
    act(() => api.current!.reset());
    expect(status()).toBe('idle');
    expect(api.current!.result).toBeNull();
    await expect(api.current!.applyMapping({})).rejects.toThrow(TypeError);
  });

  it('file: the File of the last importFile call, kept through mapping and errors, cleared by reset (RDI-24)', async () => {
    const { api, status } = setup();
    expect(api.current!.file).toBeNull();
    const file = new File(['Mail,Name\nada@x.org,Ada\n'], 'p.csv', { type: 'text/csv' });
    let pending!: Promise<unknown>;
    act(() => {
      pending = api.current!.importFile(file, { schema: { fields: { email: { required: true }, name: {} } } });
    });
    expect(status()).toBe('reading');
    expect(api.current!.file).toBe(file); // set when the import starts
    await act(async () => {
      await pending;
    });
    expect(status()).toBe('mapping');
    expect(api.current!.file).toBe(file);
    await act(async () => {
      await api.current!.applyMapping({ email: 'Mail' });
    });
    expect(status()).toBe('done');
    expect(api.current!.file).toBe(file);
    act(() => api.current!.reset());
    expect(api.current!.file).toBeNull();

    const big = new File(['a,b\n1,2\n'], 'big.csv', { type: 'text/csv' });
    await act(async () => {
      await api.current!.importFile(big, { maxFileBytes: 2 }).catch(() => undefined);
    });
    expect(status()).toBe('error');
    expect(api.current!.file).toBe(big);

    await act(async () => {
      await api.current!.importFile('a\n1');
    });
    expect(api.current!.file).toBeNull(); // text, bytes and plain Blobs are not files
  });

  // A File whose bytes arrive when the test says so.
  const slowFile = (text: string, name: string) => {
    const file = new File([text], name, { type: 'text/csv' });
    const bytes = new TextEncoder().encode(text).buffer;
    let release!: () => void;
    vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise<ArrayBuffer>((r) => (release = () => r(bytes))));
    return { file, release: () => release() };
  };

  it('an import overtaken while its file is read does not replace the kept input: applyMapping uses the newer one (RDI-24)', async () => {
    const { api, status } = setup();
    const schema = { fields: { email: { required: true }, name: {} } };
    const a = slowFile('Contact,Name\nold@x.org,Old\n', 'a.csv');
    let first!: Promise<unknown>;
    act(() => {
      first = api.current!.importFile(a.file, { schema }).catch((e) => e);
    });
    await act(async () => {
      await api.current!.importFile('Mail,Name\nada@x.org,Ada\n', { schema });
    });
    expect(api.current!.file).toBeNull();
    await act(async () => {
      a.release();
      expect(await first).toMatchObject({ name: 'AbortError' });
    });
    expect(status()).toBe('mapping');
    let again!: ImportResult;
    await act(async () => {
      again = await api.current!.applyMapping({ email: 'Mail' });
    });
    expect(again.data).toEqual([Object.assign(Object.create(null), { email: 'ada@x.org', name: 'Ada' })]);
    expect(again.meta.fileName).toBeUndefined();
    expect(api.current!.file).toBeNull();
  });

  it('reset while a file is read: the late bytes are not kept, applyMapping rejects as with nothing imported (RDI-24)', async () => {
    const { api, status } = setup();
    const schema = { fields: { email: { required: true }, name: {} } };
    const a = slowFile('Contact,Name\nold@x.org,Old\n', 'a.csv');
    let first!: Promise<unknown>;
    act(() => {
      first = api.current!.importFile(a.file, { schema }).catch((e) => e);
    });
    act(() => api.current!.reset());
    await act(async () => {
      a.release();
      expect(await first).toMatchObject({ name: 'AbortError' });
    });
    expect(status()).toBe('idle');
    expect(api.current!.file).toBeNull();
    await expect(api.current!.applyMapping({ email: 'Contact' })).rejects.toThrow('applyMapping needs an import first');
  });

  it('file is kept after abort(); a Blob given a name is not a File (RDI-24)', async () => {
    const { api, status } = setup();
    const a = slowFile('p,q\n1,2\n', 'a.csv');
    let first!: Promise<unknown>;
    act(() => {
      first = api.current!.importFile(a.file).catch((e) => e);
    });
    act(() => api.current!.abort());
    await act(async () => {
      a.release();
      expect(await first).toMatchObject({ name: 'AbortError' });
    });
    expect(status()).toBe('idle');
    expect(api.current!.file).toBe(a.file);
    const named = Object.assign(new Blob(['a\n1'], { type: 'text/csv' }), { name: 'named.csv' });
    await act(async () => {
      await api.current!.importFile(named);
    });
    expect(status()).toBe('done');
    expect(api.current!.file).toBeNull();
  });

  describe('abort during the byte read (RDI-28)', () => {
    // A File whose read resolves or fails only when the test says so.
    const deferredFile = (text = 'Contact,Name\nold@x.org,Old\n') => {
      const file = new File([text], 'slow.csv', { type: 'text/csv' });
      const bytes = new TextEncoder().encode(text).buffer;
      let resolve!: () => void;
      let reject!: (e: unknown) => void;
      vi.spyOn(file, 'arrayBuffer').mockImplementation(() => new Promise<ArrayBuffer>((res, rej) => ((resolve = () => res(bytes)), (reject = rej))));
      return { file, release: () => resolve(), fail: (e: unknown) => reject(e) };
    };
    const flush = () => new Promise<void>((r) => setTimeout(r, 0));
    const start = (api: { current: UseDataImport<Record<string, unknown>> | null }, file: File, options = {}) => {
      const seen: { value?: unknown; settled: boolean } = { settled: false };
      act(() => {
        void api.current!.importFile(file, { schema: { fields: { email: { required: true }, name: {} } }, ...options }).then(
          (v) => Object.assign(seen, { value: v, settled: true }),
          (e: unknown) => Object.assign(seen, { value: e, settled: true }),
        );
      });
      return seen;
    };

    it('abort() during the byte read settles at once', async () => {
      const { api, status } = setup();
      const a = deferredFile();
      const seen = start(api, a.file);
      expect(status()).toBe('reading');
      await act(async () => {
        api.current!.abort();
        await flush();
      });
      // The read has not finished.
      expect(seen.settled).toBe(true);
      expect(seen.value).toMatchObject({ name: 'AbortError' });
      expect(status()).toBe('idle');
      await act(async () => {
        a.release();
        await flush();
      });
      expect(status()).toBe('idle');
      expect(api.current!.result).toBeNull();
      await expect(api.current!.applyMapping({ email: 'Contact' })).rejects.toThrow('applyMapping needs an import first');
    });

    it('abort(reason) during the byte read rejects with that reason', async () => {
      const { api, status } = setup();
      const a = deferredFile();
      const seen = start(api, a.file);
      const reason = new Error('stop');
      await act(async () => {
        api.current!.abort(reason);
        await flush();
      });
      expect(seen.settled).toBe(true);
      expect(seen.value).toBe(reason);
      expect(status()).toBe('idle');
      a.release();
    });

    it("the options' signal aborted during the byte read", async () => {
      const { api, status } = setup();
      const a = deferredFile();
      const ac = new AbortController();
      const seen = start(api, a.file, { signal: ac.signal });
      await act(async () => {
        ac.abort(new Error('from outside'));
        await flush();
      });
      expect(seen.settled).toBe(true);
      expect(seen.value).toMatchObject({ message: 'from outside' });
      expect(status()).toBe('idle');
      a.release();
    });

    it('a read that fails after abort: the caller sees the abort reason once, nothing unhandled', async () => {
      const { api, status } = setup();
      const a = deferredFile();
      const seen = start(api, a.file);
      await act(async () => {
        api.current!.abort();
        await flush();
      });
      expect(seen.value).toMatchObject({ name: 'AbortError' });
      await act(async () => {
        a.fail(new DOMException('The file could not be read', 'NotReadableError'));
        await flush();
      });
      expect(seen.value).toMatchObject({ name: 'AbortError' });
      expect(status()).toBe('idle');
      expect(api.current!.error).toBeUndefined();
    });

    // Untyped callers may pass a hand-made Blob-like object; its arrayBuffer() need not return a promise.
    const text = 'Contact,Name\nold@x.org,Old\n';
    const blobLike = (arrayBuffer: () => unknown) => ({ size: text.length, type: 'text/csv', name: 'plain.csv', lastModified: 0, arrayBuffer }) as unknown as File;

    it('a blob-like whose arrayBuffer() returns the bytes directly: the same result as a File', async () => {
      const { api, status } = setup();
      const options = { schema: { fields: { email: { required: true, aliases: ['Contact'] }, name: {} } } };
      let expected!: ImportResult;
      await act(async () => {
        expected = await api.current!.importFile(new File([text], 'plain.csv', { type: 'text/csv' }), options);
      });
      let got!: ImportResult;
      await act(async () => {
        got = await api.current!.importFile(blobLike(() => new TextEncoder().encode(text).buffer), options);
      });
      expect(got).toEqual(expected);
      expect(status()).toBe('done');
      expect(api.current!.result).toBe(got);
    });

    for (const [how, arrayBuffer] of [
      ['throws', (err: Error) => () => {
        throw err;
      }],
      ['returns a rejected promise', (err: Error) => () => Promise.reject(err)],
    ] as const) {
      it(`a blob-like whose arrayBuffer() ${how}: 'error' with that error`, async () => {
        const { api, status } = setup();
        const err = new Error('no bytes');
        let caught: unknown;
        await act(async () => {
          caught = await api.current!.importFile(blobLike(arrayBuffer(err))).catch((e: unknown) => e);
        });
        expect(caught).toBe(err);
        expect(status()).toBe('error');
        expect(api.current!.error).toBe(err);
      });
    }
  });

  it('unmount aborts the import, with no state update afterwards', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { api, unmount } = setup();
    let pending!: Promise<unknown>;
    act(() => {
      pending = api.current!.importFile('a\n1', { validate: () => new Promise<undefined>((r) => setTimeout(() => r(undefined), 50)) }).catch((e) => e);
    });
    unmount();
    expect(await pending).toMatchObject({ name: 'AbortError' });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('StrictMode: an import started on mount survives the development remount', async () => {
    const results: number[] = [];
    function Auto() {
      const { importFile, status } = useDataImport();
      useEffect(() => {
        importFile('a\n1\n2').then(
          (r) => results.push(r.data.length),
          () => undefined, // StrictMode's simulated unmount aborts the first run
        );
      }, [importFile]);
      return <output data-testid="auto">{status}</output>;
    }
    render(
      <StrictMode>
        <Auto />
      </StrictMode>,
    );
    await waitFor(() => expect(screen.getByTestId('auto').textContent).toBe('done'));
    expect(results).toEqual([2]);
  });

  it('functions keep their identity across renders; defaults merge under call options', async () => {
    const seen: Array<UseDataImport<Record<string, unknown>>> = [];
    function Twice({ n }: { n: number }) {
      seen.push(useDataImport({ format: 'csv', delimiter: n === 1 ? ';' : ',' }));
      return null;
    }
    const { rerender } = render(<Twice n={1} />);
    rerender(<Twice n={2} />);
    expect(seen[0]!.importFile).toBe(seen[1]!.importFile);
    expect(seen[0]!.applyMapping).toBe(seen[1]!.applyMapping);
    expect(seen[0]!.abort).toBe(seen[1]!.abort);
    let r!: ImportResult;
    await act(async () => {
      r = await seen[seen.length - 1]!.importFile('a,b\n1,2', { delimiter: ';' });
    });
    expect(r.meta.delimiter).toBe(';');
  });
  describe('maxFileBytes is checked before the file is read (RDI-32)', () => {
    it('default options: a 3 GiB file is refused with LIMIT_EXCEEDED and none of its bytes are read', async () => {
      const { api, status } = setup();
      const { file, readCount } = sizedFile(3 * 1024 ** 3);
      let err: unknown;
      await act(async () => {
        await api.current!.importFile(file).catch((e) => (err = e));
      });
      expect(err).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes', value: 3 * 1024 ** 3, max: DEFAULT_MAX_FILE_BYTES } });
      expect(readCount()).toBe(0);
      expect(status()).toBe('error');
      expect(api.current!.error).toBe(err);
      expect(api.current!.file).toBe(file);
    });

    it('default options: one byte over the default is refused unread; a file exactly at it is read and imported', async () => {
      const { api, status } = setup();
      const over = sizedFile(DEFAULT_MAX_FILE_BYTES + 1);
      let err: unknown;
      await act(async () => {
        await api.current!.importFile(over.file).catch((e) => (err = e));
      });
      expect(err).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes', max: DEFAULT_MAX_FILE_BYTES } });
      expect(over.readCount()).toBe(0);

      const at = sizedFile(DEFAULT_MAX_FILE_BYTES);
      let result!: ImportResult;
      await act(async () => {
        result = await api.current!.importFile(at.file);
      });
      expect(status()).toBe('done');
      expect(result.data).toHaveLength(1);
      expect(result.meta.fileName).toBe('big.csv');
    });

    it('an explicit lower maxFileBytes: over it is refused unread, exactly at it is imported', async () => {
      const { api, status } = setup();
      const over = sizedFile(1001);
      let err: unknown;
      await act(async () => {
        await api.current!.importFile(over.file, { maxFileBytes: 1000 }).catch((e) => (err = e));
      });
      expect(err).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes', value: 1001, max: 1000 } });
      expect(over.readCount()).toBe(0);
      expect(status()).toBe('error');

      const at = sizedFile(1000);
      await act(async () => {
        await api.current!.importFile(at.file, { maxFileBytes: 1000 });
      });
      expect(status()).toBe('done');
    });

    it('a maxFileBytes from the hook defaults applies before reading too', async () => {
      const api: { current: UseDataImport<Record<string, unknown>> | null } = { current: null };
      function WithDefaults() {
        api.current = useDataImport({ maxFileBytes: 10 });
        return null;
      }
      render(<WithDefaults />);
      const { file, readCount } = sizedFile(11);
      let err: unknown;
      await act(async () => {
        await api.current!.importFile(file).catch((e) => (err = e));
      });
      expect(err).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes', max: 10 } });
      expect(readCount()).toBe(0);
    });

    it('an invalid maxFileBytes rejects with the same TypeError as importFile, before reading', async () => {
      const { api } = setup();
      const { file, readCount } = sizedFile(10);
      let err: unknown;
      await act(async () => {
        await api.current!.importFile(file, { maxFileBytes: 0 }).catch((e) => (err = e));
      });
      expect(err).toBeInstanceOf(TypeError);
      expect((err as Error).message).toBe('maxFileBytes must be a positive integer, got 0');
      expect(readCount()).toBe(0);
    });
  });
});
