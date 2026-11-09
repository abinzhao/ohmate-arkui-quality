import lazy { zlib } from '@kit.BasicServicesKit';
import lazy { hash } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { ArchiveCodec } from './IssueArchive';

export class SystemArchiveCodec implements ArchiveCodec {
  encode(text: string): Uint8Array {
    // The native encoder can return undefined for empty input; empty attachments are valid.
    return text.length === 0 ? new Uint8Array(0) : new util.TextEncoder().encodeInto(text);
  }
  decode(bytes: Uint8Array): string { return util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes); }
  async digest(bytes: Uint8Array): Promise<string> {
    const stream = hash.createHash('sha256');
    stream.update(bytes.slice().buffer);
    return stream.digest().toLowerCase();
  }
  async compress(bytes: Uint8Array): Promise<Uint8Array> {
    if (bytes.length > 8388608) { throw new Error('ARCHIVE_LIMIT'); }
    const zip = await zlib.createZip();
    const output = new ArrayBuffer(bytes.length + Math.ceil(bytes.length / 8) + 256);
    const stream: zlib.ZStream = { nextIn: bytes.slice().buffer, availableIn: bytes.length,
      nextOut: output, availableOut: output.byteLength };
    const initialized = await zip.deflateInit2(stream, zlib.CompressLevel.COMPRESS_LEVEL_BEST_SPEED,
      zlib.CompressMethod.DEFLATED, -15, zlib.MemLevel.MEM_LEVEL_DEFAULT,
      zlib.CompressStrategy.COMPRESS_STRATEGY_DEFAULT_STRATEGY);
    if (initialized !== zlib.ReturnStatus.OK) { throw new Error('DEFLATE_INIT_' + initialized); }
    try {
      const result = await zip.deflate(stream, zlib.CompressFlushMode.FINISH);
      // Native zlib owns the counters; the input ZStream object is not updated in place.
      const completed = await zip.getZStream();
      if (result !== zlib.ReturnStatus.STREAM_END || completed.totalIn !== bytes.length ||
        !Number.isInteger(completed.totalOut) || (completed.totalOut ?? -1) < 0 ||
        (completed.totalOut ?? 0) > output.byteLength) {
        throw new Error('DEFLATE_INCOMPLETE_' + result);
      }
      return new Uint8Array(output.slice(0, completed.totalOut));
    } finally { await zip.deflateEnd(stream); }
  }
  async decompress(bytes: Uint8Array, expectedSize: number): Promise<Uint8Array> {
    if (!Number.isInteger(expectedSize) || expectedSize < 0 || expectedSize > 8388608) { throw new Error('ARCHIVE_LIMIT'); }
    const zip = await zlib.createZip(), output = new ArrayBuffer(Math.max(1, expectedSize));
    const stream: zlib.ZStream = { nextIn: bytes.slice().buffer, availableIn: bytes.length,
      nextOut: output, availableOut: output.byteLength };
    const initialized = await zip.inflateInit2(stream, -15);
    if (initialized !== zlib.ReturnStatus.OK) { throw new Error('INFLATE_INIT_' + initialized); }
    try {
      const result = await zip.inflate(stream, zlib.CompressFlushMode.FINISH);
      const completed = await zip.getZStream();
      if (result !== zlib.ReturnStatus.STREAM_END || completed.totalOut !== expectedSize ||
        completed.totalIn !== bytes.length) { throw new Error('INFLATE_SIZE_OR_TRAILING_DATA_' + result); }
      return new Uint8Array(output.slice(0, expectedSize));
    } finally { await zip.inflateEnd(stream); }
  }
}
