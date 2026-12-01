import { Tokenizer, TokenParser, TokenType } from '@streamparser/json';
import { AppError } from '../../errors';
import type { Row } from '../../types';
// Preserve source IDs and money before JavaScript can round JSON numbers.
class ExactTokenizer extends Tokenizer {
  protected override parseNumber(value: string): number {
    return value as unknown as number;
  }
}
export async function* jsonRows(
  body: ReadableStream<Uint8Array>,
  paths: string[],
): AsyncGenerator<Row> {
  const tokenizer = new ExactTokenizer({
      stringBufferSize: 65536,
      numberBufferSize: 1024,
      emitPartialTokens: true,
    }),
    parser = new TokenParser({ paths, keepStack: false });
  let queue: Row[] = [],
    error: Error | undefined,
    bytes = 0,
    depth = 0,
    container = false,
    field = '',
    expectKey = false;
  const rootArray = paths.includes('$.*'),
    arrayFields = new Set(paths.map((p) => /^\$\.([^.*]+)\.\*$/.exec(p)?.[1]).filter(Boolean));
  tokenizer.onToken = (token) => {
    if (typeof token.value === 'string' && token.value.length > 1024 * 1024)
      throw new AppError('row_too_large', 'A JSON field exceeds 1 MiB.', 422);
    if (token.partial) return;
    if (token.token === TokenType.STRING && depth === 1 && expectKey) {
      field = String(token.value);
      expectKey = false;
    }
    if (token.token === TokenType.COMMA && depth === 1) expectKey = true;
    if (token.token === TokenType.LEFT_BRACKET) {
      if ((depth === 0 && rootArray) || (depth === 1 && arrayFields.has(field))) container = true;
      depth++;
    } else if (token.token === TokenType.LEFT_BRACE) {
      depth++;
      if (depth === 1) expectKey = true;
    } else if (token.token === TokenType.RIGHT_BRACKET || token.token === TokenType.RIGHT_BRACE)
      depth--;
    parser.write(token);
  };
  tokenizer.onEnd = () => {
    if (!parser.isEnded) parser.end();
  };
  // Malformed JSON is a bad source file, not a read failure: keep it blocked.
  tokenizer.onError = () => {
    error ??= new AppError('invalid_source', 'Report is not valid JSON.', 422);
  };
  parser.onError = () => {
    error ??= new AppError('invalid_source', 'Report is not valid JSON.', 422);
  };
  parser.onValue = ({ value }) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new AppError('invalid_source', 'Report rows must be JSON objects.', 422);
    queue.push(value as Row);
  };
  const reader = body.getReader();
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      bytes += item.value.byteLength;
      if (bytes > 512 * 1024 * 1024)
        throw new AppError(
          'decode_limit',
          'Decoded report exceeds the supported 512 MiB limit.',
          422,
        );
      for (let i = 0; i < item.value.length; i += 16384) {
        tokenizer.write(item.value.subarray(i, i + 16384));
        if (error) throw error;
        for (const row of queue) yield row;
        queue = [];
      }
    }
    tokenizer.end();
    if (error) throw error;
    if (!container)
      throw new AppError('invalid_source', 'The expected report array is missing.', 422);
    for (const row of queue) yield row;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function* tsvRows(
  body: ReadableStream<Uint8Array>,
  requiredHeaders: string[][] = [],
): AsyncGenerator<Row> {
  const reader = body
    .pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>)
    .getReader();
  let field = '',
    row: string[] = [],
    headers: string[] | undefined,
    quoted = false,
    pendingQuote = false,
    first = true;
  const finish = () => {
    row.push(field);
    field = '';
    const current = row;
    row = [];
    if (!headers) {
      headers = current.map((s) =>
        s
          .replace(/^\uFEFF/, '')
          .trim()
          .replace(/[\s-]+/g, '_')
          .toLowerCase(),
      );
      if (new Set(headers).size !== headers.length)
        throw new AppError('invalid_headers', 'Report has duplicate headers.', 422);
      if (requiredHeaders.some((choices) => !choices.some((h) => headers!.includes(h))))
        throw new AppError('invalid_headers', 'A required report header is missing.', 422);
      return;
    }
    if (current.every((v) => v === '')) return;
    if (current.length !== headers.length)
      throw new AppError('invalid_tsv', 'Report row has the wrong field count.', 422);
    return Object.fromEntries(headers.map((h, i) => [h, current[i] || null]));
  };
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      for (const char of chunk.value) {
        if (pendingQuote) {
          pendingQuote = false;
          if (char === '"') {
            field += '"';
            continue;
          }
          quoted = false;
        }
        if (quoted) {
          if (char === '"') pendingQuote = true;
          else field += char;
          if (field.length > 1024 * 1024)
            throw new AppError('row_too_large', 'A source field exceeds 1 MiB.', 422);
          continue;
        }
        if (char === '"' && field === '') {
          quoted = true;
          continue;
        }
        if (char === '\t') {
          row.push(field);
          field = '';
        } else if (char === '\n') {
          const result = finish();
          if (result) yield result;
        } else if (char !== '\r') field += char;
        if (field.length > 1024 * 1024)
          throw new AppError('row_too_large', 'A source field exceeds 1 MiB.', 422);
        first = false;
      }
    }
    if (quoted && !pendingQuote)
      throw new AppError('invalid_tsv', 'Report ends inside a quoted field.', 422);
    if (field !== '' || row.length) {
      const result = finish();
      if (result) yield result;
    }
    if (first) throw new AppError('invalid_tsv', 'Report has no header.', 422);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
