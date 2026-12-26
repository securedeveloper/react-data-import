// A File that reports any `size` while holding a small text, for testing size
// limits without allocating the bytes. Every way of reading it is counted:
// arrayBuffer gives the small text; stream, text, slice and bytes throw.
export function sizedFile(size: number, text = 'a,b\n1,2\n', name = 'big.csv'): { file: File; readCount: () => number } {
  const file = new File([text], name, { type: 'text/csv' });
  const bytes = new TextEncoder().encode(text);
  const refuse = (method: string) => () => {
    throw new Error(`sizedFile: ${method}() was called`);
  };
  const reads = {
    arrayBuffer: vi.fn(async () => bytes.slice().buffer),
    stream: vi.fn(refuse('stream')),
    text: vi.fn(refuse('text')),
    slice: vi.fn(refuse('slice')),
    bytes: vi.fn(refuse('bytes')),
  };
  Object.defineProperty(file, 'size', { value: size });
  for (const [method, fn] of Object.entries(reads)) Object.defineProperty(file, method, { value: fn });
  return { file, readCount: () => Object.values(reads).reduce((n, fn) => n + fn.mock.calls.length, 0) };
}
