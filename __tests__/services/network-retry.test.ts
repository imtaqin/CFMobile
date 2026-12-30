import { rest } from '../../test-utils/msw';
import { server } from '../../test-utils/server';
import { API_BASE, initTestClient } from '../../test-utils/cf-client';
import { cfResponse } from '../../test-utils/cf-response';
import * as api from '@/services/cloudflare';
import * as rateLimit from '@/services/rate-limit';

beforeAll(async () => {
  await initTestClient();
});

afterEach(() => {
  rateLimit.reset();
});

describe('transient network failure handling', () => {
  it('retries an idempotent GET after a network blip and then succeeds', async () => {
    let calls = 0;
    const payload = { id: 'tok1', status: 'active' };
    server.use(
      rest.get(`${API_BASE}/user/tokens/verify`, (_req, res, ctx) => {
        calls += 1;
        if (calls === 1) return res.networkError('Network request failed');
        return res(ctx.json(cfResponse(payload)));
      })
    );

    const res = await api.verifyToken();
    expect(calls).toBe(2); // first blip + one successful retry
    expect(res.result).toEqual(payload);
  });

  it('gives up on a GET after exhausting retries and surfaces the error', async () => {
    let calls = 0;
    server.use(
      rest.get(`${API_BASE}/user/tokens/verify`, (_req, res) => {
        calls += 1;
        return res.networkError('Network request failed');
      })
    );

    await expect(api.verifyToken()).rejects.toBeDefined();
    expect(calls).toBe(3); // original attempt + MAX_NET_RETRIES (2)
  });

  it('never retries a write after a network error (a POST might have applied)', async () => {
    let calls = 0;
    server.use(
      rest.post(`${API_BASE}/zones/zoneX/dns_records`, (_req, res) => {
        calls += 1;
        return res.networkError('Network request failed');
      })
    );

    await expect(
      api.createDnsRecord('zoneX', { type: 'A', name: 'example.com', content: '1.2.3.4', ttl: 1 })
    ).rejects.toBeDefined();
    expect(calls).toBe(1); // sent exactly once, not retried
  });
});
