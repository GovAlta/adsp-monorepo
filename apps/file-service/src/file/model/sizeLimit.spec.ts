import { Readable } from 'stream';
import { SizeLimitStream } from './sizeLimit';

describe('SizeLimitStream', () => {
  const read = async (limit: number, chunks: Buffer[]) => {
    const limiter = new SizeLimitStream(limit);
    const output: Buffer[] = [];
    for await (const chunk of Readable.from(chunks).pipe(limiter)) {
      output.push(chunk);
    }
    return { limiter, length: Buffer.concat(output).length };
  };

  it('passes content through when under the limit', async () => {
    const { limiter, length } = await read(10, [Buffer.alloc(4), Buffer.alloc(6)]);

    expect(length).toBe(10);
    expect(limiter.exceeded).toBe(false);
  });

  it('ends the output and flags exceeded when over the limit', async () => {
    const { limiter, length } = await read(10, [Buffer.alloc(6), Buffer.alloc(6), Buffer.alloc(6)]);

    expect(length).toBe(6);
    expect(limiter.exceeded).toBe(true);
  });
});
