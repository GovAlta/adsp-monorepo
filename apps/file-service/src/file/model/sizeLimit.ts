import { Transform, TransformCallback } from 'stream';

export const MAX_FILE_TYPE_SIZE_LIMIT = 1024 * 1024 * 1024;

/**
 * Passes content through until it exceeds the limit, then ends the output and discards the rest of the input.
 * The output ends normally so storage providers finish cleanly; callers check exceeded and discard the result.
 */
export class SizeLimitStream extends Transform {
  private bytes = 0;
  exceeded = false;

  constructor(private readonly limit: number) {
    super();
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    if (!this.exceeded) {
      this.bytes += chunk.length;
      if (this.bytes > this.limit) {
        this.exceeded = true;
        this.push(null);
      } else {
        this.push(chunk);
      }
    }
    callback();
  }
}
