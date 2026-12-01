import { useRef, useState } from 'react';
import { DataImport, importFile, type ImportResult } from 'react-data-import';

const message = (e: unknown) => (e instanceof Error ? e.message : 'The file could not be read.');

// The user chooses the file once; the app reads that same File again with another header row.
export function HeaderRowPicker() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reading = useRef<AbortController | null>(null);

  const chosen = (next: File) => {
    reading.current?.abort(); // a re-read of the old file must not land now
    setFile(next);
    setResult(null); // never show the new file's name over the old result
    setError(null);
  };
  const readAgain = (header: number) => {
    if (!file) return;
    reading.current?.abort(); // only the latest choice may land
    const ac = new AbortController();
    reading.current = ac;
    setError(null);
    // This reads the file from disk again: it can fail if the file was moved or changed.
    importFile(file, { header, signal: ac.signal }).then(
      (r) => !ac.signal.aborted && setResult(r),
      (e: unknown) => !ac.signal.aborted && setError(message(e)),
    );
  };
  return (
    <>
      <DataImport onFile={chosen} onImported={setResult} onError={(e) => setError(message(e))}>
        Choose a spreadsheet
      </DataImport>
      {file && result ? (
        <label>
          Header row in {file.name}{' '}
          <select value={result.meta.header.rows[0] ?? 0} onChange={(e) => readAgain(Number(e.currentTarget.value))}>
            {[0, 1, 2, 3].map((row) => (
              <option key={row} value={row}>
                {row + 1}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <p>{result?.columns.map((c) => c.title).join(', ')}</p>
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}
