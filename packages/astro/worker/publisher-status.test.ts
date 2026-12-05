import { describe, expect, it } from 'vitest';

import { readPublisherStatus } from './publisher-status.js';

const STATUS = {
  checkedAt: '2026-12-05T09:55:00.000Z',
  checkedSecondsAgo: 300,
  publishedAt: null,
  publishedSecondsAgo: null,
  failures: 0,
  running: true,
};

const answering = (response: () => Promise<Response>) => ({
  fetch: () => response(),
});

describe("the publisher's status, as the site reads it", () => {
  it('passes on a status, and only its fields', async () => {
    expect(
      await readPublisherStatus(
        answering(() =>
          Promise.resolve(Response.json({ ...STATUS, instance: 'run-7' })),
        ),
      ),
    ).toEqual(STATUS);
  });

  it('reports a publisher that fails, refuses or answers nonsense as unavailable', async () => {
    for (const response of [
      () => Promise.reject(new Error('The binding is down.')),
      () => Promise.resolve(new Response(null, { status: 500 })),
      () => Promise.resolve(new Response('not json')),
      () => Promise.resolve(Response.json({ ...STATUS, failures: -1 })),
      () => Promise.resolve(Response.json({ ...STATUS, running: 'yes' })),
      () => Promise.resolve(Response.json({ ...STATUS, checkedAt: 5 })),
    ]) {
      expect(await readPublisherStatus(answering(response))).toEqual({
        unavailable: true,
      });
    }
  });

  it('gives up on a publisher that does not answer in time', async () => {
    let signal: AbortSignal | undefined;
    const hanging = {
      fetch: (_input: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>((_, reject) => {
          signal?.addEventListener('abort', () => {
            reject(signal?.reason);
          });
        });
      },
    };
    const answer = readPublisherStatus(hanging);
    expect(signal).toBeDefined();
    expect(await answer).toEqual({ unavailable: true });
  }, 10_000);
});
