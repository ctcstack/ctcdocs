/**
 * A store project's publisher, as the site Worker's status route reads it
 * (ADR-053): the probe's age, through the service binding to the publisher,
 * which has no route of its own. A publisher that does not answer in time,
 * or answers what is not a status, is reported unavailable: the status
 * route still answers, and an outside monitor sees the probe is not known
 * to be alive.
 */
import type { PublisherStatus } from './publisher/probe.js';

/** How long the status route waits for the publisher. */
const PUBLISHER_STATUS_TIMEOUT_MILLISECONDS = 5_000;

export type PublisherStatusAnswer =
  PublisherStatus | { readonly unavailable: true };

/** The part of the service binding the site Worker uses. */
export interface PublisherBinding {
  fetch(input: string, init?: RequestInit): Promise<Response>;
}

const time = (value: unknown) => value === null || typeof value === 'string';
const seconds = (value: unknown) =>
  value === null || (Number.isInteger(value) && (value as number) >= 0);

function isPublisherStatus(value: unknown): value is PublisherStatus {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const status = value as Record<string, unknown>;
  return (
    time(status.checkedAt) &&
    seconds(status.checkedSecondsAgo) &&
    time(status.publishedAt) &&
    seconds(status.publishedSecondsAgo) &&
    Number.isInteger(status.failures) &&
    (status.failures as number) >= 0 &&
    typeof status.running === 'boolean'
  );
}

export async function readPublisherStatus(
  publisher: PublisherBinding,
): Promise<PublisherStatusAnswer> {
  try {
    const response = await publisher.fetch('https://publisher/status', {
      signal: AbortSignal.timeout(PUBLISHER_STATUS_TIMEOUT_MILLISECONDS),
    });
    if (!response.ok) {
      return { unavailable: true };
    }
    const body: unknown = await response.json();
    if (!isPublisherStatus(body)) {
      return { unavailable: true };
    }
    // Only the fields a status has, whatever else the answer held.
    return {
      checkedAt: body.checkedAt,
      checkedSecondsAgo: body.checkedSecondsAgo,
      publishedAt: body.publishedAt,
      publishedSecondsAgo: body.publishedSecondsAgo,
      failures: body.failures,
      running: body.running,
    };
  } catch {
    return { unavailable: true };
  }
}
