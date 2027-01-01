// importFile and previewFile (docs/api.md §4, §7, §9). Steps 1–7 are
// javascript-excel's importDataset; this module adds File handling,
// maxFileBytes, worker routing and row validation.
import { LimitError, ValidationError, type ExcelWarning } from 'javascript-excel';
import {
  importDataset,
  type ColumnMapping,
  type ColumnType,
  type FieldSpec as EngineFieldSpec,
  type ImportDatasetOptions,
  type ImportDatasetResult,
  type ImportedColumn,
  type ImportLocale,
  type ImportMeta,
} from 'javascript-excel/import';
import type { ReadLimits } from 'javascript-excel/read';
import type { WorkerClient } from 'javascript-excel/worker';
import { keepSamples } from './samples';

export type ImportInput = File | Blob | ArrayBuffer | Uint8Array | string;

/** A schema field: javascript-excel's FieldSpec plus a field-level check. */
export interface FieldSpec extends EngineFieldSpec {
  /** Returns a message when the value is not acceptable. */
  validate?: ((value: unknown) => string | undefined) | undefined;
}

export interface ImportSchema {
  fields: Record<string, FieldSpec>;
  /** Columns no field takes: dropped (default) or kept under their own keys. */
  unmapped?: 'drop' | 'keep' | undefined;
}

/** An issue: javascript-excel's codes plus the validator's own. */
export interface ImportIssue {
  /** Spreadsheet row (1-based, as Excel shows it); 0 for column- or file-level issues. */
  row: number;
  /** The key the value has in `data` rows: the schema field with a schema, the column key without one. */
  field?: string | undefined;
  /** The source column key, for cell- and column-level issues. */
  column?: string | undefined;
  ref?: string | undefined;
  code: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface ImportIssueInput {
  field?: string | undefined;
  /** Default: the column mapped to `field`. */
  column?: string | undefined;
  /** Default: the cell of `field` in this row. */
  ref?: string | undefined;
  message: string;
  code?: string | undefined;
  severity?: 'error' | 'warning' | undefined;
}

type RowCheck = ImportIssueInput[] | ImportIssueInput | string | undefined | void;
export type RowValidator<Row> = (row: Row, ctx: { rowNumber: number; index: number }) => RowCheck | Promise<RowCheck>;

/** The Standard Schema interface (standardschema.dev), structurally: Zod, Valibot, ArkType implement it. */
export interface StandardSchemaLike<Output = unknown> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
    readonly types?: { readonly input: unknown; readonly output: Output } | undefined;
  };
}
export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<{ readonly message: string; readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined }> };

export interface ImportProgress {
  phase: 'unzip' | 'parse' | 'dataset' | 'validate';
  /** 0..1, non-decreasing. */
  ratio: number;
}

export interface ImportOptions<Row = Record<string, unknown>> {
  format?: 'auto' | 'xlsx' | 'csv' | undefined;
  /** For bytes without a name: CSV detection and meta.fileName. A File's own name is used otherwise. */
  fileName?: string | undefined;
  mimeType?: string | undefined;
  sheet?: number | string | 'first-visible' | undefined;
  header?: 'auto' | number | { row?: number | undefined; rows: number; join?: string | undefined } | false | undefined;
  range?: string | undefined;
  types?: 'infer' | 'none' | Record<string, ColumnType> | undefined;
  locale?: ImportLocale | undefined;
  delimiter?: string | undefined;
  /** CSV: the delimiters `'auto'` chooses from, in order of preference (javascript-excel 2.1). */
  delimiterCandidates?: readonly string[] | undefined;
  encoding?: string | undefined;
  skipTotals?: 'auto' | boolean | undefined;
  errorCells?: 'null' | 'keep' | undefined;
  dates?: 'date' | 'serial' | undefined;
  dateZone?: 'local' | 'utc' | undefined;
  schema?: ImportSchema | undefined;
  mapping?: ColumnMapping | undefined;
  /** A function, or a Standard Schema object (rows become its output). */
  validate?: RowValidator<Row> | StandardSchemaLike<Row> | undefined;
  /** 'collect' (default): report every issue. 'stop': reject with VALIDATION_FAILED at the first invalid row. */
  validation?: 'collect' | 'stop' | undefined;
  /** Bytes; checked before the file is read. Default: javascript-excel's maxInputBytes. */
  maxFileBytes?: number | undefined;
  /** Data rows; more rejects with LIMIT_EXCEEDED. */
  maxRows?: number | undefined;
  limits?: Partial<ReadLimits> | undefined;
  /**
   * Issues kept in `issues`; the rest are counted in `meta.droppedIssues` (javascript-excel 2.3). An integer of at least 1, or `Infinity`. Default 100,000.
   * A row with an error issue that the cap dropped is still left out of `data`, and its number is in `meta.droppedIssues.errorRows` (needs javascript-excel 2.7).
   */
  maxIssues?: number | undefined;
  /** Runs steps 1–7 in a worker (javascript-excel/worker) for inputs of `workerThreshold` bytes or more. */
  worker?: WorkerClient | undefined;
  /** Default 1 MiB (docs/api.md §12 Q9; to be measured). */
  workerThreshold?: number | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((p: ImportProgress) => void) | undefined;
  onWarning?: ((w: ExcelWarning) => void) | undefined;
}

export interface ImportResult<Row = Record<string, unknown>> {
  /** One per column; with a schema, one per schema field (an unmapped field has title and letter '' and type 'empty'). */
  columns: ImportedColumn[];
  /**
   * Valid rows only: rows with an `error` issue are left out and listed in `issues`.
   * That includes rows whose error issues `maxIssues` dropped; they are listed in `meta.droppedIssues.errorRows`.
   * With a schema, every row has every schema field; an unmapped one is null.
   */
  data: Row[];
  /** Spreadsheet row of each entry in `data`. */
  rowNumbers: number[];
  issues: ImportIssue[];
  warnings: ExcelWarning[];
  meta: ImportMeta;
}

/** Default size from which the worker is used (docs/api.md §9.3). */
export const DEFAULT_WORKER_THRESHOLD: number = 1024 * 1024;
const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024; // javascript-excel's DEFAULT_READ_LIMITS.maxInputBytes

/**
 * The effective maxFileBytes: the option or the default. Internal (not in
 * index.ts): useDataImport checks it before reading a File's bytes too.
 */
export function resolveMaxFileBytes(options: { maxFileBytes?: number | undefined }): number {
  const max = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (!(Number.isInteger(max) && max > 0)) throw new TypeError(`maxFileBytes must be a positive integer, got ${String(options.maxFileBytes)}`);
  return max;
}
const ENGINE_SHARE = 0.9; // progress share of steps 1–7 when there is validation

const ENGINE_KEYS = [
  'format', 'fileName', 'mimeType', 'sheet', 'header', 'range', 'types', 'locale', 'delimiter', 'encoding',
  'skipTotals', 'errorCells', 'dates', 'dateZone', 'mapping', 'maxRows', 'limits', 'maxIssues', 'delimiterCandidates',
] as const;

function abortError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('This operation was aborted', 'AbortError');
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError(signal);
}

// Validation gives the event loop a turn when a slice of this many ms has passed (one frame at 60 Hz),
// so the page stays responsive and an abort takes effect after the row being checked.
const YIELD_SLICE_MS = 16;
// Rows that run no app code only copy references: the clock is read every this many of them.
const CLOCK_EVERY_ROWS = 1024;

/** Gives the event loop a turn: scheduler.yield() where it exists, else a message on a new MessageChannel, else a timer. */
function yieldToEventLoop(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  if (typeof MessageChannel === 'function') {
    // A new channel each time: Node delivers a message posted while a port's messages are being handled in the
    // same turn, so a reused port would not let timers run. Closing it lets a Node process exit.
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Internal (not in index.ts); an object so tests can watch the calls. */
export const eventLoop: { yield: () => Promise<void> } = { yield: yieldToEventLoop };

/**
 * A Blob's bytes, or the abort reason as soon as `signal` aborts. The read itself can't be cancelled: it may
 * finish in the background, and its late bytes or error are dropped. Internal (not in index.ts); useDataImport
 * reads with it too.
 */
export function readBytes(blob: Blob, signal: AbortSignal | undefined): Promise<ArrayBuffer> {
  if (!signal) return blob.arrayBuffer();
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const onAbort = (): void => reject(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    const settle = (): void => signal.removeEventListener('abort', onAbort);
    let read: Promise<ArrayBuffer>;
    try {
      // Promise.resolve: a Blob-like whose arrayBuffer() returns the bytes directly is accepted, as `await` did.
      read = Promise.resolve(blob.arrayBuffer());
    } catch (err) {
      settle();
      reject(err);
      return;
    }
    // Both handlers attached at once: after an abort, a late result or error settles nothing and is not unhandled.
    read.then(
      (bytes) => {
        settle();
        resolve(bytes);
      },
      (err: unknown) => {
        settle();
        reject(err);
      },
    );
  });
}

function isBlob(x: unknown): x is Blob {
  return typeof x === 'object' && x !== null && typeof (x as Blob).arrayBuffer === 'function' && typeof (x as Blob).size === 'number';
}

function sizeOf(input: ImportInput): number {
  if (typeof input === 'string') return input.length; // characters; UTF-8 bytes are at least as many
  if (isBlob(input)) return input.size;
  return input.byteLength;
}

/** The engine's schema: field names, aliases, required and type. Functions stay here (they can't cross into a worker). */
function engineSchema(schema: ImportSchema): { fields: Record<string, EngineFieldSpec>; unmapped?: 'drop' | 'keep' } {
  const fields: Record<string, EngineFieldSpec> = Object.create(null) as Record<string, EngineFieldSpec>;
  for (const name of Object.keys(schema.fields)) {
    const { validate: _v, ...rest } = schema.fields[name]!;
    fields[name] = rest;
  }
  return schema.unmapped ? { fields, unmapped: schema.unmapped } : { fields };
}

/** A Standard Schema object. ArkType's types are functions with `~standard`, so a function can be one too. */
function isStandard<Row>(v: unknown): v is StandardSchemaLike<Row> {
  return (typeof v === 'object' || typeof v === 'function') && v !== null && '~standard' in v;
}

function toIssues(check: RowCheck, rowNumber: number): ImportIssue[] {
  if (check === undefined || check === null) return [];
  const list = Array.isArray(check) ? check : [check];
  return list.map((c) => {
    const i: ImportIssueInput = typeof c === 'string' ? { message: c } : c;
    return {
      row: rowNumber,
      ...(i.field !== undefined ? { field: i.field } : {}),
      ...(i.column !== undefined ? { column: i.column } : {}),
      ...(i.ref !== undefined ? { ref: i.ref } : {}),
      code: i.code ?? 'INVALID',
      message: i.message,
      severity: i.severity ?? 'error',
    };
  });
}

function pathField(path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined): string | undefined {
  const first = path?.[0];
  if (first === undefined) return undefined;
  const key = typeof first === 'object' && first !== null ? first.key : first;
  return typeof key === 'symbol' ? key.description : String(key);
}

/** Each field's source column key and letter, for validator issues. */
function columnsOf(base: ImportDatasetResult): Map<string, { column: string; letter: string }> {
  const out = new Map<string, { column: string; letter: string }>();
  const { mapping, unmappedColumns } = base.meta;
  for (const c of base.columns) {
    // A schema field: its mapped column. A kept column: its own key, unless it was suffixed. No schema: the column itself.
    const column = c.field !== undefined ? mapping?.[c.field] : mapping === undefined || unmappedColumns?.includes(c.key) ? c.key : undefined;
    if (typeof column === 'string') out.set(c.key, { column, letter: c.letter });
  }
  return out;
}

/** Adds `column` and `ref` to a validator issue on a field with a column, unless the validator set them. */
function locate(issue: ImportIssue, columns: Map<string, { column: string; letter: string }>): ImportIssue {
  const at = issue.field !== undefined ? columns.get(issue.field) : undefined;
  if (!at || (issue.column !== undefined && issue.ref !== undefined)) return issue;
  const { row, field, column, ref, ...rest } = issue;
  return { row, field, column: column ?? at.column, ...(ref !== undefined ? { ref } : at.letter ? { ref: `${at.letter}${row}` } : {}), ...rest };
}

/**
 * Step 8: field checks, then the row validator; rows with an error issue are left out.
 * A field with an engine error in the row (TYPE, REQUIRED), or without a column
 * (MAPPING_MISSING), is not checked again: the engine's issue is the one reported.
 */
async function validateRows<Row>(
  base: ImportDatasetResult,
  options: ImportOptions<Row>,
  progress: (ratio: number) => void,
): Promise<ImportResult<Row>> {
  const { signal } = options;
  const issues: ImportIssue[] = [...base.issues];
  const data: Row[] = [];
  const errorRows = new Set(issues.filter((i) => i.severity === 'error' && i.row > 0).map((i) => i.row));
  // Rows with an error that maxIssues dropped (javascript-excel 2.7): invalid like the rest, but with no issue left to report.
  const droppedErrorRows = new Set<number>(base.meta.droppedIssues?.errorRows ?? []);
  for (const r of droppedErrorRows) errorRows.add(r);
  const unmapped = new Set(issues.filter((i) => i.code === 'MAPPING_MISSING' && i.field !== undefined).map((i) => i.field!));
  const failedCells = new Map<number, Set<string>>();
  for (const i of issues) {
    if (i.severity !== 'error' || i.row === 0 || i.field === undefined) continue;
    let set = failedCells.get(i.row);
    if (!set) failedCells.set(i.row, (set = new Set()));
    set.add(i.field);
  }
  const columns = columnsOf(base);
  if (unmapped.size > 0) keepSamples(data, base.data);
  const fieldChecks = options.schema
    ? Object.entries(options.schema.fields).filter((e): e is [string, FieldSpec & { validate: NonNullable<FieldSpec['validate']> }] => typeof e[1].validate === 'function')
    : [];
  const validator = options.validate;
  const stop = options.validation === 'stop';
  const rowNumbers: number[] = [];
  const n = base.data.length;
  const runsAppCode = fieldChecks.length > 0 || validator !== undefined;
  let sliceStart = performance.now();
  for (let i = 0; i < n; i++) {
    if (i > 0 && (runsAppCode || i % CLOCK_EVERY_ROWS === 0) && performance.now() - sliceStart >= YIELD_SLICE_MS) {
      await eventLoop.yield();
      sliceStart = performance.now();
    }
    throwIfAborted(signal);
    const rowNumber = base.rowNumbers[i]!;
    let row: unknown = base.data[i];
    const failed = failedCells.get(rowNumber);
    const blocked = (field: string | undefined): boolean => field !== undefined && (unmapped.has(field) || failed?.has(field) === true);
    if (droppedErrorRows.has(rowNumber)) {
      // Already invalid, and its engine issues are gone: the checks would only add issues beyond the cap.
      if (stop) {
        const rowIssues = issues.filter((x) => x.row === rowNumber);
        const why = rowIssues.length > 0 ? `${rowIssues.map((x) => x.message).join('; ')}; more issues of this row were dropped by maxIssues` : 'its issues were dropped by maxIssues (raise it to list them)';
        throw new ValidationError('VALIDATION_FAILED', `Row ${rowNumber} is not valid: ${why}`, { details: { issues: rowIssues } });
      }
      if (i % 256 === 0) progress(n ? i / n : 1);
      continue;
    }
    const found: ImportIssue[] = [];
    for (const [field, spec] of fieldChecks) {
      if (blocked(field)) continue;
      const message = spec.validate((row as Record<string, unknown>)[field]);
      if (message !== undefined) found.push({ row: rowNumber, field, code: 'INVALID', message, severity: 'error' });
    }
    if (validator !== undefined) {
      const fromValidator: ImportIssue[] = [];
      if (isStandard<Row>(validator)) {
        const r = await validator['~standard'].validate(row);
        if (r.issues) {
          for (const issue of r.issues) {
            const field = pathField(issue.path);
            fromValidator.push({ row: rowNumber, ...(field !== undefined ? { field } : {}), code: 'INVALID', message: issue.message, severity: 'error' });
          }
        } else row = r.value;
      } else {
        fromValidator.push(...toIssues(await validator(row as Row, { rowNumber, index: i }), rowNumber));
      }
      throwIfAborted(signal);
      // One issue per cell: a field its field check rejected gets no validator issue in this row.
      const rejected = found.length > 0 ? new Set(found.map((f) => f.field)) : undefined;
      for (const f of fromValidator) if (rejected === undefined || f.field === undefined || !rejected.has(f.field)) found.push(f);
    }
    issues.push(...found.filter((f) => !blocked(f.field)).map((f) => locate(f, columns)));
    // Blocked fields' issues are dropped, but the row still fails: its engine error, or the validator, says so.
    const invalid = errorRows.has(rowNumber) || found.some((f) => f.severity === 'error');
    // 'stop' rejects at a row with an engine error or an error on a field that has a column (or no field).
    // A row failing only on fields without a column doesn't: MAPPING_MISSING reports it, and mapping can fix it.
    if (stop && (errorRows.has(rowNumber) || found.some((f) => f.severity === 'error' && (f.field === undefined || !unmapped.has(f.field))))) {
      const rowIssues = issues.filter((x) => x.row === rowNumber);
      throw new ValidationError('VALIDATION_FAILED', `Row ${rowNumber} is not valid: ${rowIssues.map((x) => x.message).join('; ')}`, { details: { issues: rowIssues } });
    }
    if (!invalid) {
      data.push(row as Row);
      rowNumbers.push(rowNumber);
    }
    if (i % 256 === 0) progress(n ? i / n : 1);
  }
  progress(1);
  return { columns: base.columns, data, rowNumbers, issues, warnings: base.warnings, meta: base.meta };
}

async function runEngine(input: ImportInput, options: ImportOptions<unknown>, extra: Partial<ImportDatasetOptions>, scale: number): Promise<ImportDatasetResult> {
  const { signal } = options;
  throwIfAborted(signal);
  const maxFileBytes = resolveMaxFileBytes(options);
  const size = sizeOf(input);
  if (size > maxFileBytes) {
    // Same error class and code as javascript-excel's read limits.
    throw new LimitError('LIMIT_EXCEEDED', `The file is ${size} bytes, more than maxFileBytes (${maxFileBytes}).`, { details: { limit: 'maxFileBytes', value: size, max: maxFileBytes } });
  }
  const engine: ImportDatasetOptions = {};
  for (const k of ENGINE_KEYS) if (options[k] !== undefined) (engine as Record<string, unknown>)[k] = options[k];
  if (options.schema) engine.schema = engineSchema(options.schema);
  // A File's name and type, kept when its bytes are passed on.
  let bytesOrText: string | Uint8Array | ArrayBuffer | Blob = input;
  if (isBlob(input)) {
    const named = input as Blob & { name?: unknown };
    if (engine.fileName === undefined && typeof named.name === 'string') engine.fileName = named.name;
    if (engine.mimeType === undefined && input.type) engine.mimeType = input.type;
    bytesOrText = new Uint8Array(await readBytes(input, signal));
    throwIfAborted(signal);
  }
  Object.assign(engine, extra);
  if (signal) engine.signal = signal;
  const onProgress = options.onProgress;
  if (onProgress) engine.onProgress = (p) => onProgress({ phase: p.phase, ratio: p.ratio * scale });
  if (options.onWarning) engine.onWarning = options.onWarning;
  const threshold = options.workerThreshold ?? DEFAULT_WORKER_THRESHOLD;
  if (options.worker && size >= threshold) return options.worker.importDataset(bytesOrText as string | Uint8Array, engine);
  return importDataset(bytesOrText as string | Uint8Array, engine);
}

/**
 * Imports an .xlsx or .csv file as { columns, data } (docs/api.md §4).
 * Rejects for problems that stop the import (javascript-excel's errors,
 * unchanged); row problems are in `issues`.
 */
export async function importFile<Row = Record<string, unknown>>(input: ImportInput, options: ImportOptions<Row> = {}): Promise<ImportResult<Row>> {
  if (options.validation !== undefined && options.validation !== 'collect' && options.validation !== 'stop') {
    throw new TypeError(`validation must be 'collect' or 'stop', got ${JSON.stringify(options.validation)}`);
  }
  const validates = options.validate !== undefined || (options.schema !== undefined && Object.values(options.schema.fields).some((f) => typeof f.validate === 'function'));
  const scale = validates ? ENGINE_SHARE : 1;
  const base = await runEngine(input, options as ImportOptions<unknown>, {}, scale);
  const onProgress = options.onProgress;
  return validateRows(base, options, (r) => {
    if (validates && onProgress) onProgress({ phase: 'validate', ratio: ENGINE_SHARE + (1 - ENGINE_SHARE) * r });
  });
}

/**
 * The first `rows` data rows (default 20) with the detected header, delimiter,
 * encoding and column types; no mapping or validation (docs/api.md §9.2).
 */
export async function previewFile(input: ImportInput, options: Omit<ImportOptions<Record<string, unknown>>, 'validate' | 'validation' | 'mapping'> & { rows?: number | undefined } = {}): Promise<ImportResult<Record<string, unknown>>> {
  const { rows = 20, ...rest } = options;
  if (!(Number.isInteger(rows) && rows >= 0)) throw new TypeError(`rows must be a non-negative integer, got ${String(rows)}`);
  const base = await runEngine(input, rest as ImportOptions<unknown>, { preview: rows }, 1);
  return { columns: base.columns, data: base.data, rowNumbers: base.rowNumbers, issues: base.issues as ImportIssue[], warnings: base.warnings, meta: base.meta };
}

