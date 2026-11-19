import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ClamAvScanner, detectImageType } from './storage';

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function scannerServer(response: string): Promise<number> {
  const server = createServer((socket) => {
    socket.on('data', (chunk) => {
      if (chunk.includes(Buffer.alloc(4))) {
        socket.write(response);
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  return address.port;
}

describe('image type detection', () => {
  it('recognizes JPEG from its magic bytes', () => {
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toEqual({
      contentType: 'image/jpeg',
      extension: 'jpg',
    });
  });

  it('recognizes PNG and WebP', () => {
    expect(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toEqual({
      contentType: 'image/png',
      extension: 'png',
    });
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([0x10, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP'),
    ]);
    expect(detectImageType(webp)).toEqual({ contentType: 'image/webp', extension: 'webp' });
  });

  it('rejects HTML, SVG and truncated buffers', () => {
    expect(detectImageType(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect(detectImageType(Buffer.from('<html>'))).toBeNull();
    expect(detectImageType(Buffer.from([0xff, 0xd8]))).toBeNull();
  });
});

describe('ClamAV INSTREAM scanner', () => {
  it('reports clean content', async () => {
    const port = await scannerServer('stream: OK\0');
    await expect(
      new ClamAvScanner('127.0.0.1', port, 2000).scan(Buffer.from('hello')),
    ).resolves.toBe('clean');
  });

  it('reports infected content', async () => {
    const port = await scannerServer('stream: Eicar-Signature FOUND\0');
    await expect(
      new ClamAvScanner('127.0.0.1', port, 2000).scan(Buffer.from('eicar')),
    ).resolves.toBe('infected');
  });

  it('fails closed when the scanner is unavailable', async () => {
    await expect(
      new ClamAvScanner('127.0.0.1', 9, 500).scan(Buffer.from('hello')),
    ).rejects.toBeTruthy();
  });
});
