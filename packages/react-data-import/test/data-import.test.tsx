import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { DataImport, DEFAULT_ACCEPT, type ImportResult } from '../src/index';
import { sizedFile } from './sized-file';

const csv = (name = 'people.csv', text = 'Name,Age\nAda,36\n') => new File([text], name, { type: 'text/csv' });
const dropEvent = (files: File[]) => ({ dataTransfer: { files, items: files.map((f) => ({ kind: 'file', getAsFile: () => f })), types: ['Files'] } });

describe('<DataImport>', () => {
  it('without children: one labelled file input that imports the chosen file', async () => {
    const onImported = vi.fn();
    render(<DataImport onImported={onImported} />);
    const input = screen.getByLabelText('Import a spreadsheet') as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.accept).toBe(DEFAULT_ACCEPT);
    fireEvent.change(input, { target: { files: [csv()] } });
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    const r = onImported.mock.calls[0]![0] as ImportResult;
    expect(r.data).toEqual([Object.assign(Object.create(null), { Name: 'Ada', Age: 36 })]);
    expect(r.meta.fileName).toBe('people.csv');
    expect(input.value).toBe('');
  });

  it('inputLabel and plain children name the input', () => {
    const { unmount } = render(<DataImport inputLabel="Upload contacts" />);
    expect(screen.getByLabelText('Upload contacts')).toBeTruthy();
    unmount();
    render(<DataImport>Choose a spreadsheet</DataImport>);
    expect((screen.getByLabelText('Choose a spreadsheet') as HTMLInputElement).type).toBe('file');
  });

  it('render prop: drop zone with prop getters, data-dragging, first dropped file imported', async () => {
    const onImported = vi.fn();
    render(
      <DataImport onImported={onImported} schema={{ fields: { name: {}, age: {} } }}>
        {({ getRootProps, getInputProps, isDragging, status }) => (
          <div data-testid="zone" {...getRootProps({ className: isDragging ? 'drop over' : 'drop' })}>
            <label>
              Choose a file <input {...getInputProps()} />
            </label>
            <p role="status">{status}</p>
          </div>
        )}
      </DataImport>,
    );
    const zone = screen.getByTestId('zone');
    expect(zone.getAttribute('role')).toBeNull();
    expect(zone.getAttribute('tabindex')).toBeNull();
    fireEvent.dragEnter(zone, dropEvent([csv()]));
    expect(zone.hasAttribute('data-dragging')).toBe(true);
    expect(zone.className).toBe('drop over');
    fireEvent.dragLeave(zone);
    expect(zone.hasAttribute('data-dragging')).toBe(false);
    fireEvent.dragEnter(zone, dropEvent([csv()]));
    fireEvent.drop(zone, dropEvent([csv('a.csv'), csv('b.csv'), csv('c.csv')]));
    expect(zone.hasAttribute('data-dragging')).toBe(false);
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    const r = onImported.mock.calls[0]![0] as ImportResult;
    expect(r.meta.fileName).toBe('a.csv');
    expect(r.data).toEqual([Object.assign(Object.create(null), { name: 'Ada', age: 36 })]);
    expect(r.issues).toEqual([{ row: 0, code: 'FILES_IGNORED', message: '2 more files were dropped; only a.csv was imported.', severity: 'warning' }]);
    expect(screen.getByRole('status').textContent).toBe('done');
    expect((screen.getByLabelText('Choose a file') as HTMLInputElement).id).not.toBe('');
  });

  it('drops of directories are ignored; user handlers still run', async () => {
    const onImported = vi.fn();
    const onDrop = vi.fn();
    render(<DataImport onImported={onImported}>{({ getRootProps }) => <div data-testid="z" {...getRootProps({ onDrop })} />}</DataImport>);
    const dir = { kind: 'file', getAsFile: () => csv('folder'), webkitGetAsEntry: () => ({ isDirectory: true }) };
    fireEvent.drop(screen.getByTestId('z'), { dataTransfer: { files: [], items: [dir] } });
    expect(onDrop).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(onImported).not.toHaveBeenCalled();
  });

  it('open() clicks the input; disabled blocks choosing, dropping and opening', async () => {
    const onImported = vi.fn();
    const { rerender } = render(
      <DataImport onImported={onImported} disabled>
        {({ getRootProps, getInputProps, open }) => (
          <div data-testid="z" {...getRootProps()}>
            <input data-testid="in" {...getInputProps()} />
            <button type="button" onClick={open}>
              Browse
            </button>
          </div>
        )}
      </DataImport>,
    );
    const input = screen.getByTestId('in') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    expect(input.disabled).toBe(true);
    fireEvent.click(screen.getByText('Browse'));
    fireEvent.drop(screen.getByTestId('z'), dropEvent([csv()]));
    expect(click).not.toHaveBeenCalled();
    rerender(
      <DataImport onImported={onImported}>
        {({ getInputProps, open }) => (
          <div>
            <input data-testid="in" {...getInputProps()} />
            <button type="button" onClick={open}>
              Browse
            </button>
          </div>
        )}
      </DataImport>,
    );
    fireEvent.click(screen.getByText('Browse'));
    expect(click).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(onImported).not.toHaveBeenCalled();
  });

  it('errors go to onError, or to console.error without it', async () => {
    const onError = vi.fn();
    const { unmount } = render(<DataImport onError={onError} />);
    fireEvent.change(screen.getByLabelText('Import a spreadsheet'), { target: { files: [new File([new Uint8Array([1, 2, 3])], 'x.bin')] } });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    unmount();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<DataImport />);
    fireEvent.change(screen.getByLabelText('Import a spreadsheet'), { target: { files: [csv('big.csv', 'x'.repeat(50))] } });
    await act(async () => undefined);
    log.mockRestore();
  });

  it('default options: a file over the 256 MiB default goes to onError with LIMIT_EXCEEDED, unread (RDI-32)', async () => {
    const onError = vi.fn();
    const onImported = vi.fn();
    const onFile = vi.fn();
    render(<DataImport onFile={onFile} onError={onError} onImported={onImported} />);
    const { file: big, readCount } = sizedFile(3 * 1024 ** 3);
    fireEvent.change(screen.getByLabelText('Import a spreadsheet'), { target: { files: [big] } });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onFile).toHaveBeenCalledWith(big);
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes', value: 3 * 1024 ** 3, max: 256 * 1024 * 1024 } });
    expect(onImported).not.toHaveBeenCalled();
    expect(readCount()).toBe(0);
  });

  it('passes import options through (maxFileBytes, locale), read from the latest props', async () => {
    const onError = vi.fn();
    const onImported = vi.fn();
    const { rerender } = render(<DataImport maxFileBytes={5} onError={onError} />);
    fireEvent.change(screen.getByLabelText('Import a spreadsheet'), { target: { files: [csv()] } });
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'LIMIT_EXCEEDED', details: { limit: 'maxFileBytes' } });
    rerender(<DataImport locale={{ decimal: ',', group: '.' }} onImported={onImported} />);
    fireEvent.change(screen.getByLabelText('Import a spreadsheet'), { target: { files: [csv('eu.csv', 'n;v\na;1.234,5\n')] } });
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    expect((onImported.mock.calls[0]![0] as ImportResult).data[0]!['v']).toBe(1234.5);
  });

  it('works under StrictMode', async () => {
    const onImported = vi.fn();
    render(
      <StrictMode>
        <DataImport onImported={onImported} />
      </StrictMode>,
    );
    fireEvent.change(screen.getByLabelText('Import a spreadsheet'), { target: { files: [csv()] } });
    await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
  });

  describe('onFile and file: the chosen File (RDI-24)', () => {
    const dir = (name = 'folder') => ({ kind: 'file', getAsFile: () => new File([], name), webkitGetAsEntry: () => ({ isDirectory: true }) });
    const fileItem = (f: File) => ({ kind: 'file', getAsFile: () => f, webkitGetAsEntry: () => ({ isDirectory: false }) });

    function Zone(props: { onFile?: (f: File) => void; onImported?: (r: ImportResult) => void; onError?: (e: unknown) => void; onDrop?: () => void; onChange?: () => void; maxFileBytes?: number }) {
      const { onDrop, onChange, ...rest } = props;
      return (
        <DataImport {...rest}>
          {({ getRootProps, getInputProps, file }) => (
            <div data-testid="zone" {...getRootProps({ onDrop })}>
              <input data-testid="in" {...getInputProps({ onChange })} />
              <output data-testid="file">{file ? `${file.name}:${file.size}` : 'none'}</output>
            </div>
          )}
        </DataImport>
      );
    }

    it('input: onFile gets the same File object, once, before it is read; file is set in the render props', async () => {
      const chosen = csv('pick.csv');
      const read = vi.spyOn(chosen, 'arrayBuffer');
      const readBeforeOnFile: number[] = [];
      const onFile = vi.fn((f: File) => {
        readBeforeOnFile.push(read.mock.calls.length);
        expect(f).toBe(chosen);
      });
      const onImported = vi.fn();
      const onChange = vi.fn();
      render(<Zone onFile={onFile} onImported={onImported} onChange={onChange} />);
      expect(screen.getByTestId('file').textContent).toBe('none');
      fireEvent.change(screen.getByTestId('in'), { target: { files: [chosen] } });
      expect(onFile).toHaveBeenCalledTimes(1);
      expect(onFile.mock.calls[0]![0]).toBe(chosen);
      expect(readBeforeOnFile).toEqual([0]);
      expect(onChange).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
      expect(read).toHaveBeenCalledTimes(1); // the object handed over is the object read
      expect((onImported.mock.calls[0]![0] as ImportResult).meta.fileName).toBe('pick.csv');
      expect(onFile).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('file').textContent).toBe(`pick.csv:${chosen.size}`);
    });

    it('choosing the same file again hands it over again', async () => {
      const chosen = csv();
      const onFile = vi.fn();
      const onImported = vi.fn();
      render(<Zone onFile={onFile} onImported={onImported} />);
      fireEvent.change(screen.getByTestId('in'), { target: { files: [chosen] } });
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
      fireEvent.change(screen.getByTestId('in'), { target: { files: [chosen] } });
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(2));
      expect(onFile.mock.calls).toEqual([[chosen], [chosen]]);
    });

    it('drop: a folder alone gives nothing; [folder, file] gives the file; the app onDrop still runs', async () => {
      const onFile = vi.fn();
      const onImported = vi.fn();
      const onDrop = vi.fn();
      render(<Zone onFile={onFile} onImported={onImported} onDrop={onDrop} />);
      const zone = screen.getByTestId('zone');
      fireEvent.drop(zone, { dataTransfer: { files: [], items: [dir()] } });
      expect(onDrop).toHaveBeenCalledTimes(1);
      await new Promise((r) => setTimeout(r, 20));
      expect(onFile).not.toHaveBeenCalled();
      expect(onImported).not.toHaveBeenCalled();
      expect(screen.getByTestId('file').textContent).toBe('none');

      const real = csv('real.csv');
      fireEvent.drop(zone, { dataTransfer: { files: [new File([], 'folder'), real], items: [dir(), fileItem(real)] } });
      expect(onDrop).toHaveBeenCalledTimes(2);
      expect(onFile).toHaveBeenCalledTimes(1);
      expect(onFile.mock.calls[0]![0]).toBe(real);
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
      const r = onImported.mock.calls[0]![0] as ImportResult;
      expect(r.meta.fileName).toBe('real.csv');
      expect(r.issues).toEqual([]);
      expect(screen.getByTestId('file').textContent).toBe(`real.csv:${real.size}`);
    });

    it('several files: the first is handed over once; FILES_IGNORED is unchanged', async () => {
      const onFile = vi.fn();
      const onImported = vi.fn();
      render(<Zone onFile={onFile} onImported={onImported} />);
      const a = csv('a.csv');
      fireEvent.drop(screen.getByTestId('zone'), dropEvent([a, csv('b.csv'), csv('c.csv')]));
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
      expect(onFile.mock.calls).toEqual([[a]]);
      expect((onImported.mock.calls[0]![0] as ImportResult).issues).toEqual([
        { row: 0, code: 'FILES_IGNORED', message: '2 more files were dropped; only a.csv was imported.', severity: 'warning' },
      ]);
      expect(screen.getByTestId('file').textContent).toBe(`a.csv:${a.size}`);
    });

    it('a file refused by a limit or as unsupported is still handed over, and file stays set with the error', async () => {
      const onFile = vi.fn();
      const onError = vi.fn();
      const { rerender } = render(<Zone onFile={onFile} onError={onError} maxFileBytes={5} />);
      const big = csv('big.csv');
      fireEvent.change(screen.getByTestId('in'), { target: { files: [big] } });
      expect(onFile.mock.calls).toEqual([[big]]);
      await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
      expect(onError.mock.calls[0]![0]).toMatchObject({ code: 'LIMIT_EXCEEDED' });
      expect(screen.getByTestId('file').textContent).toBe(`big.csv:${big.size}`);

      rerender(<Zone onFile={onFile} onError={onError} />);
      const bin = new File([new Uint8Array([1, 2, 3])], 'x.bin');
      fireEvent.change(screen.getByTestId('in'), { target: { files: [bin] } });
      expect(onFile.mock.calls[1]).toEqual([bin]);
      await waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
      expect(onError.mock.calls[1]![0]).toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
      expect(screen.getByTestId('file').textContent).toBe('x.bin:3');
    });

    it('disabled: nothing is handed over', async () => {
      const onFile = vi.fn();
      render(
        <DataImport onFile={onFile} disabled>
          {({ getRootProps }) => <div data-testid="zone" {...getRootProps()} />}
        </DataImport>,
      );
      fireEvent.drop(screen.getByTestId('zone'), dropEvent([csv()]));
      await new Promise((r) => setTimeout(r, 20));
      expect(onFile).not.toHaveBeenCalled();
    });

    it('a second file chosen while the first is read: onFile twice, file ends as the second, no onError for the aborted first', async () => {
      const first = csv('first.csv');
      const bytes = await first.arrayBuffer();
      let release!: () => void;
      vi.spyOn(first, 'arrayBuffer').mockImplementation(() => new Promise<ArrayBuffer>((r) => (release = () => r(bytes))));
      const second = csv('second.csv');
      const onFile = vi.fn();
      const onImported = vi.fn();
      const onError = vi.fn();
      render(<Zone onFile={onFile} onImported={onImported} onError={onError} />);
      fireEvent.change(screen.getByTestId('in'), { target: { files: [first] } });
      expect(screen.getByTestId('file').textContent).toBe(`first.csv:${first.size}`);
      fireEvent.change(screen.getByTestId('in'), { target: { files: [second] } });
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
      expect((onImported.mock.calls[0]![0] as ImportResult).meta.fileName).toBe('second.csv');
      await act(async () => {
        release();
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(onFile.mock.calls).toEqual([[first], [second]]);
      expect(screen.getByTestId('file').textContent).toBe(`second.csv:${second.size}`);
      expect(onImported).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });

    it('the latest onFile prop is called when its identity changes between renders', async () => {
      const before = vi.fn();
      const after = vi.fn();
      const onImported = vi.fn();
      const { rerender } = render(<Zone onFile={before} onImported={onImported} />);
      rerender(<Zone onFile={after} onImported={onImported} />);
      const f = csv();
      fireEvent.change(screen.getByTestId('in'), { target: { files: [f] } });
      expect(before).not.toHaveBeenCalled();
      expect(after.mock.calls).toEqual([[f]]);
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
    });

    it('StrictMode: onFile once per choice', async () => {
      const onFile = vi.fn();
      const onImported = vi.fn();
      render(
        <StrictMode>
          <Zone onFile={onFile} onImported={onImported} />
        </StrictMode>,
      );
      const a = csv('a.csv');
      const b = csv('b.csv');
      fireEvent.change(screen.getByTestId('in'), { target: { files: [a] } });
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(1));
      fireEvent.drop(screen.getByTestId('zone'), dropEvent([b]));
      await waitFor(() => expect(onImported).toHaveBeenCalledTimes(2));
      expect(onFile.mock.calls).toEqual([[a], [b]]);
      expect(screen.getByTestId('file').textContent).toBe(`b.csv:${b.size}`);
    });

    it('an onFile that throws: the file is not read, the error is the app\'s (not sent to onError)', async () => {
      const boom = new Error('app bug');
      const f = csv();
      const read = vi.spyOn(f, 'arrayBuffer');
      const onImported = vi.fn();
      const onError = vi.fn();
      const seen: unknown[] = [];
      const onWindowError = (e: ErrorEvent) => {
        seen.push(e.error);
        e.preventDefault();
      };
      window.addEventListener('error', onWindowError);
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      render(
        <Zone
          onFile={() => {
            throw boom;
          }}
          onImported={onImported}
          onError={onError}
        />,
      );
      try {
        fireEvent.change(screen.getByTestId('in'), { target: { files: [f] } });
      } catch (e) {
        seen.push(e);
      }
      await new Promise((r) => setTimeout(r, 20));
      window.removeEventListener('error', onWindowError);
      log.mockRestore();
      expect(seen).toContain(boom);
      expect(read).not.toHaveBeenCalled();
      expect(onImported).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(screen.getByTestId('file').textContent).toBe('none');
    });
  });
});
