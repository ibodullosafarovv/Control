import { describe, expect, it } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/handler';

describe('worker entrypoint', () => {
  it('uses the bindings passed to each invocation', async () => {
    const env = {
      DB: {},
      ATTACHMENTS: {},
      ADMIN_TOKEN_HASH: '',
      IP_SALT: 'test-salt',
    } as unknown as Env;
    const response = await worker.fetch(
      new Request('https://analytics.example.com/v1/health'),
      env,
      {} as ExecutionContext,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });
});
