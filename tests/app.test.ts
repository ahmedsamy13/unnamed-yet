import assert from 'node:assert/strict';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import app from '../src/app.js';

// These tests intentionally avoid the database: routing 404, malformed JSON,
// and request validation that runs before any DB call.

/** Parsed JSON body shape the assertions below rely on. */
interface TestBody {
  status?: string;
  message?: string;
  [key: string]: unknown;
}

interface TestResponse {
  status: number;
  body: TestBody;
}

/**
 * request — tiny promisified HTTP client for talking to the test server.
 * Resolves with { status, body } where body is the parsed JSON response.
 */
const request = (
  server: Server,
  method: string,
  path: string,
  body?: string,
): Promise<TestResponse> =>
  new Promise<TestResponse>((resolve, reject) => {
    const address = server.address() as AddressInfo;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: address.port,
        method,
        path,
        headers: { 'Content-Type': 'application/json' },
      },
      // Response callback: collect chunks, then parse the finished body as JSON.
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve({
              status: res.statusCode as number,
              body: JSON.parse(data) as TestBody,
            });
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('Request timed out')));
    if (body !== undefined) req.end(body);
    else req.end();
  });

/**
 * The single test group: boots the real app on a random port (0 = OS picks)
 * in production error mode, then runs each subtest against it over HTTP and
 * always closes the server afterwards (finally), so the test process can exit.
 */
test('app basics (no DB required)', async (t) => {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const server: Server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', () => resolve());
    server.once('error', (err: Error) => reject(err));
  });

  try {
    /** Unknown URL must produce our 404 AppError shape: { status: 'fail', message }. */
    await t.test('unknown route returns 404 AppError', async () => {
      const res = await request(server, 'GET', '/api/v1/does-not-exist');
      assert.equal(res.status, 404);
      assert.equal(res.body.status, 'fail');
      assert.match(res.body.message as string, /does-not-exist/);
    });

    /** A body that is not valid JSON (non-breaking space) must yield the friendly 400. */
    await t.test('malformed JSON returns a parsing message', async () => {
      const res = await request(
        server,
        'POST',
        '/api/v1/users/signup',
        '{\n\u00a0 "name": "Bob"\n}',
      );
      assert.equal(res.status, 400);
      assert.deepEqual(res.body, {
        status: 'fail',
        message: 'Invalid JSON body. Use valid JSON with ordinary spaces.',
      });
    });

    /** Missing fields are rejected by validation BEFORE any database access. */
    await t.test(
      'signup without password returns 400 before touching the DB',
      async () => {
        const res = await request(
          server,
          'POST',
          '/api/v1/users/signup',
          '{"name":"Bob","email":"bob@example.com"}',
        );
        assert.equal(res.status, 400);
        assert.match(res.body.message as string, /name, email and password/);
      },
    );

    /** Same validation-first behaviour for login. */
    await t.test('login without password returns 400', async () => {
      const res = await request(
        server,
        'POST',
        '/api/v1/users/login',
        '{"email":"bob@example.com"}',
      );
      assert.equal(res.status, 400);
      assert.match(res.body.message as string, /email and password/);
    });

    /** The protect guard must reject requests that carry no Bearer token. */
    await t.test('protected route without a token returns 401', async () => {
      const res = await request(
        server,
        'PATCH',
        '/api/v1/users/updatePassword',
      );
      assert.equal(res.status, 401);
      assert.match(res.body.message as string, /not logged in/);
    });
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
  }
});
