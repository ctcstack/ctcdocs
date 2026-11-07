// The publisher prototype (ADR-053). No routes: the cron starts the
// container, and the container reaches the state bucket through the outbound
// handler below, as plain HTTP to `state.r2`. The image holds no credential
// for the bucket.
import { Container, ContainerProxy } from '@cloudflare/containers';

export { ContainerProxy };

interface Env {
  PUBLISHER: DurableObjectNamespace<Publisher>;
  STATE: R2Bucket;
  SCENARIO?: string;
  SYNC_FULL?: string;
  DEPLOY?: string;
  WRITE_STATE?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  GOOGLE_DRIVE_ID?: string;
  GOOGLE_ROOT_FOLDER_ID?: string;
  GOOGLE_IGNORED_FOLDER_IDS?: string;
  // Secrets.
  GOOGLE_ACCESS_TOKEN?: string;
  DEPLOY_TOKEN?: string;
}

// The only keys the container may name.
const STATE_KEY =
  /^(?:current\.json|manifest\.json|archives\/[\w.-]+\.tar\.zst|cache\/[\w.-]+\.tar\.zst|reports\/[\w.-]+\.json|prototype\/[\w.-]+)$/;

async function state(request: Request, env: Env): Promise<Response> {
  const key = decodeURIComponent(new URL(request.url).pathname.slice(1));
  if (!STATE_KEY.test(key)) {
    return new Response('Unknown key', { status: 404 });
  }

  switch (request.method) {
    case 'GET': {
      const object = await env.STATE.get(key);
      if (object === null) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(object.body, {
        headers: {
          etag: object.httpEtag,
          'content-length': String(object.size),
        },
      });
    }
    case 'PUT': {
      // `If-Match` makes the write conditional: the pointer moves only from
      // the state the publish started from.
      const object = await env.STATE.put(key, request.body, {
        onlyIf: request.headers,
      });
      if (object === null) {
        return new Response('Precondition failed', { status: 412 });
      }
      return new Response(null, {
        status: 201,
        headers: { etag: object.httpEtag },
      });
    }
    case 'DELETE':
      await env.STATE.delete(key);
      return new Response(null, { status: 204 });
    default:
      return new Response('Method not allowed', { status: 405 });
  }
}

function defined(
  values: Record<string, string | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}

export class Publisher extends Container<Env> {
  // No request ever renews the activity timer, so this is a hard limit on a
  // job's run time.
  sleepAfter = '40m';
  enableInternet = true;

  async run(trigger: string): Promise<string> {
    if (this.ctx.container?.running) {
      console.log(JSON.stringify({ event: 'skipped', trigger }));
      return 'skipped';
    }

    const requestedAt = Date.now();
    await this.ctx.storage.put('requestedAt', requestedAt);
    const env = this.env;
    await this.start({
      envVars: defined({
        SCENARIO: env.SCENARIO,
        SYNC_FULL: env.SYNC_FULL,
        DEPLOY: env.DEPLOY,
        WRITE_STATE: env.WRITE_STATE,
        REQUESTED_AT: String(requestedAt),
        CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
        CLOUDFLARE_API_TOKEN: env.DEPLOY_TOKEN,
        GOOGLE_ACCESS_TOKEN: env.GOOGLE_ACCESS_TOKEN,
        GOOGLE_DRIVE_ID: env.GOOGLE_DRIVE_ID,
        GOOGLE_ROOT_FOLDER_ID: env.GOOGLE_ROOT_FOLDER_ID,
        GOOGLE_IGNORED_FOLDER_IDS: env.GOOGLE_IGNORED_FOLDER_IDS,
      }),
      // Names the image that actually started, for images built before
      // run.mjs logged it.
      entrypoint: [
        'sh',
        '-c',
        'echo "{\\"event\\":\\"image\\",\\"imageVersion\\":\\"$IMAGE_VERSION\\"}"; exec node /publisher/run.mjs',
      ],
    });
    console.log(
      JSON.stringify({
        event: 'start_issued',
        trigger,
        ms: Date.now() - requestedAt,
      }),
    );
    return 'started';
  }

  override async onStart(): Promise<void> {
    const requestedAt =
      (await this.ctx.storage.get<number>('requestedAt')) ?? Date.now();
    console.log(
      JSON.stringify({
        event: 'container_started',
        ms: Date.now() - requestedAt,
      }),
    );
  }

  override async onStop(params: {
    exitCode: number;
    reason: string;
  }): Promise<void> {
    const requestedAt =
      (await this.ctx.storage.get<number>('requestedAt')) ?? Date.now();
    console.log(
      JSON.stringify({
        event: 'container_stopped',
        exitCode: params.exitCode,
        reason: params.reason,
        ms: Date.now() - requestedAt,
      }),
    );
  }
}

Publisher.outboundByHost = {
  'state.r2': (request, env) => state(request, env as Env),
};

export default {
  fetch(): Response {
    return new Response(null, { status: 404 });
  },

  async scheduled(controller, env): Promise<void> {
    if ((env.SCENARIO ?? 'off') === 'off') {
      return;
    }
    const trigger = new Date(controller.scheduledTime).toISOString();
    await env.PUBLISHER.getByName('publisher').run(trigger);
  },
} satisfies ExportedHandler<Env>;
