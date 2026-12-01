import { useState } from 'react';
import { DataImport, importFile, type ImportResult } from 'react-data-import';

// The user chooses the file once; the app reads that same File again with another header row.
export function HeaderRowPicker() {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const readAgain = (header: number) => {
    if (file) importFile(file, { header }).then(setResult, () => {});
  };
  return (
    <>
      <DataImport onFile={setFile} onImported={setResult}>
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
    </>
  );
}
