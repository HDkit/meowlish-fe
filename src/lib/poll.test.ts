import { describe, expect, it, vi } from 'vitest';
import { pollUntil } from './poll';

describe('pollUntil', () => {
  it('returns as soon as the result is done', async () => {
    const fetch = vi.fn<() => Promise<{ url?: string }>>().mockResolvedValueOnce({}).mockResolvedValueOnce({ url: 'u' });
    await expect(pollUntil(fetch, v => !!v.url, { delayMs: 0 })).resolves.toEqual({ url: 'u' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('gives up after the given tries and returns the last result', async () => {
    const fetch = vi.fn().mockResolvedValue({});
    await expect(pollUntil(fetch, () => false, { tries: 3, delayMs: 0 })).resolves.toEqual({});
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('does not wait when the first result is done', async () => {
    const fetch = vi.fn<() => Promise<{ url?: string }>>().mockResolvedValue({ url: 'u' });
    await pollUntil(fetch, v => !!v.url, { delayMs: 10_000 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
