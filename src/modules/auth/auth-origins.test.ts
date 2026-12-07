import { describe, it, expect } from 'vitest';
import 'dotenv/config';
import app from '../../app.js';
import { auth } from '../../lib/auth.js';

// Better Auth skips its origin check when NODE_ENV is 'test', so compare against its trusted list instead
const trustedByAuth = async (origin: string) => (await auth.$context).trustedOrigins.includes(origin);

const preflightFrom = (origin: string) =>
  app.request('/v1/student/courses', {
    method: 'OPTIONS',
    headers: { 'Origin': origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
  });

describe.each(['https://ashishshukla.dev', 'https://www.ashishshukla.dev', 'https://learn.ashishshukla.dev', 'https://live.ashishshukla.dev', 'https://codekaro.in'])('origin %s', (origin) => {
  it('is trusted by auth', async () => {
    expect(await trustedByAuth(origin)).toBe(true);
  });

  it('is allowed by CORS with credentials', async () => {
    const res = await preflightFrom(origin);

    expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });
});

describe('unknown origin', () => {
  it('is still rejected by auth', async () => {
    expect(await trustedByAuth('https://evil.example')).toBe(false);
  });

  it('is not echoed by CORS', async () => {
    const res = await preflightFrom('https://evil.example');

    expect(res.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });
});
