import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseCorpusStructure } from '@ctcstack/ctcdocs-core';

import {
  AccessSmokeError,
  markdownPathFromAgentIndex,
  markdownPathFromDocsIndex,
  membersDocumentSlugs,
  parseWikiBaseUrl,
  verifyAccessPreflight,
  verifyAnonymousDenial,
  verifyMcpChallenge,
  readsNoDocument,
  verifyPostDeploy,
} from './access-smoke.mjs';

/*
 * A synthetic deployment. The smoke test reads the title and the mark from the
 * project it runs in; the platform has no project, so the tests supply one.
 */
const siteConfig = {
  brand: {
    faviconPath: '/favicon.svg',
    siteTitle: 'Example [DOCS]',
  },
  deployment: {
    environments: {
      production: { hostname: 'docs.example.com', visibility: 'private' },
    },
  },
};

const publicSiteConfig = {
  ...siteConfig,
  deployment: {
    environments: {
      production: { hostname: 'docs.example.com', visibility: 'public' },
    },
  },
};

const accessRedirect = () =>
  new Response('', {
    status: 302,
    headers: {
      location: 'https://example.cloudflareaccess.com/cdn-cgi/access/login/app',
    },
  });

test('parseWikiBaseUrl accepts only a clean HTTPS origin', () => {
  assert.equal(
    parseWikiBaseUrl('https://docs.example.com').href,
    'https://docs.example.com/',
  );
  for (const value of [
    'http://docs.example.com',
    'https://user:password@docs.example.com',
    'https://docs.example.com/path',
    'https://docs.example.com/?token=secret',
  ]) {
    assert.throws(() => parseWikiBaseUrl(value), AccessSmokeError);
  }
});

test('markdownPathFromDocsIndex accepts only a safe generated slug', () => {
  assert.equal(
    markdownPathFromDocsIndex({ documents: [{ slug: 'section/guide' }] }),
    '/section/guide/index.md',
  );
  assert.equal(
    markdownPathFromDocsIndex({
      documents: [{ slug: 'инструкции/обзор--a1b2c3' }],
    }),
    '/инструкции/обзор--a1b2c3/index.md',
  );
  assert.throws(
    () => markdownPathFromDocsIndex({ documents: [{ slug: '../escape' }] }),
    AccessSmokeError,
  );
});

test("markdownPathFromAgentIndex takes a store site's first safe document", () => {
  const index = [
    '# Docs',
    '',
    '## Section',
    '',
    '- [Section: section index](/section/llms.txt): Every document here.',
    '- [Outside](https://example.invalid/page/index.md): Not this site.',
    '- [Escape](/../escape/index.md): Not a safe address.',
    '- [Guide](/section/guide/index.md): The first document.',
    '- [Later](/section/later/index.md): Another.',
    '',
  ].join('\n');
  assert.equal(markdownPathFromAgentIndex(index), '/section/guide/index.md');
  assert.throws(
    () =>
      markdownPathFromAgentIndex('# Docs\n\n- [Index](/section/llms.txt)\n'),
    AccessSmokeError,
  );
});

test('preflight requires Access denial and service-token admission', async () => {
  const calls = [];
  await verifyAccessPreflight({
    baseUrl: 'https://docs.example.com',
    clientId: 'client-id',
    clientSecret: 'client-secret',
    markdownPath: '/section/guide/index.md',
    site: siteConfig,
    fetchImplementation: async (_url, init) => {
      calls.push(init);
      return init.headers
        ? new Response('synthetic page', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          })
        : accessRedirect();
    },
  });

  // The favicon is served to anyone (ADR-052), so it is not among them.
  assert.equal(calls.length, 6);
  assert.deepEqual(calls.at(-1).headers, {
    'CF-Access-Client-Id': 'client-id',
    'CF-Access-Client-Secret': 'client-secret',
  });
});

test('preflight rejects an anonymously readable origin', async () => {
  await assert.rejects(
    verifyAccessPreflight({
      baseUrl: 'https://docs.example.com',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      markdownPath: '/section/guide/index.md',
      site: siteConfig,
      fetchImplementation: async () => new Response('public', { status: 200 }),
    }),
    /Anonymous request was not denied/u,
  );
});

const notFound = () =>
  new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/html' },
  });

/**
 * Serves the deployed production surface, optionally hiding routes that the
 * running deployment does not expose yet.
 */
const deployedProduction = ({ missingPaths = () => false } = {}) => {
  const requested = [];
  const fetchImplementation = async (url, init) => {
    if (!init.headers) {
      return accessRedirect();
    }
    const path = new URL(url).pathname;
    requested.push(path);
    if (missingPaths(path, requested)) {
      return notFound();
    }
    if (path === '/') {
      return new Response(
        `<meta name="robots" content="noindex"><h1>${siteConfig.brand.siteTitle}</h1>`,
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      );
    }
    if (path === '/pagefind/pagefind.js') {
      return new Response('export const Pagefind = {};', {
        headers: { 'content-type': 'application/javascript' },
      });
    }
    if (path === '/section/guide/index.md') {
      return new Response('---\ncontent_hash: "sha256:abc"\n---\n\n# Guide\n', {
        headers: {
          'content-type': 'text/markdown; charset=utf-8',
          'cache-control': 'private, max-age=60, must-revalidate',
          'x-robots-tag': 'noindex, noarchive',
        },
      });
    }
    if (path === '/llms.txt') {
      return new Response(
        '# Example\n\n## Section\n\n- [Guide](/section/guide/index.md)\n',
        { headers: { 'content-type': 'text/plain; charset=utf-8' } },
      );
    }
    if (path === '/_kb/status/search') {
      return Response.json({ search: 'found', records: 'taken' });
    }
    if (path === '/favicon.svg') {
      return new Response('<svg/>', {
        headers: { 'content-type': 'image/svg+xml' },
      });
    }
    if (path === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', {
        headers: { 'content-type': 'text/plain' },
      });
    }
    return notFound();
  };
  return { fetchImplementation, requested };
};

const postDeployOptions = (fetchImplementation, overrides = {}) => ({
  baseUrl: 'https://docs.example.com',
  site: siteConfig,
  clientId: 'client-id',
  clientSecret: 'client-secret',
  markdownPath: '/section/guide/index.md',
  fetchImplementation,
  propagationPollIntervalMs: 0,
  ...overrides,
});

test('post-deploy verifies protected content, search, assets, robots, and 404', async () => {
  const { fetchImplementation, requested } = deployedProduction();
  await verifyPostDeploy(postDeployOptions(fetchImplementation));
  assert.ok(requested.includes('/llms.txt'));
});

test('post-deploy reads an agent index larger than a page', async () => {
  const { fetchImplementation: deployed } = deployedProduction();
  const filler = `- [Other](/other/index.md): ${'x'.repeat(80)}\n`.repeat(
    20_000,
  );
  await verifyPostDeploy(
    postDeployOptions(async (url, init) =>
      init.headers && new URL(url).pathname === '/llms.txt'
        ? new Response(`${filler}- [Guide](/section/guide/index.md)\n`, {
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          })
        : deployed(url, init),
    ),
  );
});

test('post-deploy rejects an agent index served without its charset', async () => {
  const { fetchImplementation: deployed } = deployedProduction();
  await assert.rejects(
    verifyPostDeploy(
      postDeployOptions(
        async (url, init) =>
          init.headers && new URL(url).pathname === '/llms.txt'
            ? new Response('- [Guide](/section/guide/index.md)\n', {
                headers: { 'content-type': 'text/plain' },
              })
            : deployed(url, init),
        { propagationTimeoutMs: 0 },
      ),
    ),
    /Unexpected content type for \/llms\.txt/u,
  );
});

test('post-deploy rejects an agent index that does not list the document', async () => {
  const { fetchImplementation: deployed } = deployedProduction();
  await assert.rejects(
    verifyPostDeploy(
      postDeployOptions(
        async (url, init) =>
          init.headers && new URL(url).pathname === '/llms.txt'
            ? new Response('# Example\n', {
                headers: { 'content-type': 'text/plain; charset=utf-8' },
              })
            : deployed(url, init),
        { propagationTimeoutMs: 0 },
      ),
    ),
    /Expected marker was missing from \/llms\.txt/u,
  );
});

test('post-deploy waits for a route the new deployment has just added', async () => {
  let staleResponses = 3;
  const { fetchImplementation, requested } = deployedProduction({
    missingPaths: (path) => {
      if (path !== '/section/guide/index.md' || staleResponses === 0) {
        return false;
      }
      staleResponses -= 1;
      return true;
    },
  });

  await verifyPostDeploy(
    postDeployOptions(fetchImplementation, { propagationTimeoutMs: 60_000 }),
  );

  assert.equal(staleResponses, 0);
  assert.equal(
    requested.filter((path) => path === '/section/guide/index.md').length,
    4,
  );
});

test('post-deploy fails once the propagation deadline has passed', async () => {
  const { fetchImplementation, requested } = deployedProduction({
    missingPaths: (path) => path === '/section/guide/index.md',
  });

  await assert.rejects(
    verifyPostDeploy(
      postDeployOptions(fetchImplementation, { propagationTimeoutMs: 0 }),
    ),
    /Unexpected status for \/section\/guide\/index\.md/u,
  );
  assert.equal(
    requested.filter((path) => path === '/section/guide/index.md').length,
    1,
  );
});

/*
 * The check that matters most is that this check runs at all.
 *
 * A package manager installs a bin as a symlink, so the entry point comparison
 * has to survive that. When it did not, the command exited zero without
 * verifying anything, and a deployment with no Access in front of it reported a
 * green boundary.
 */
test('runs when invoked through a bin symlink, as a project runs it', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ctcdocs-bin-'));
  const link = join(directory, 'ctcdocs-access-smoke');
  symlinkSync(
    fileURLToPath(new URL('./access-smoke.mjs', import.meta.url)),
    link,
  );

  let exitCode = 0;
  let output = '';
  try {
    execFileSync(process.execPath, [link, '--preflight'], {
      cwd: fileURLToPath(new URL('../../../fixtures/project', import.meta.url)),
      encoding: 'utf8',
      env: {
        ...process.env,
        CF_ACCESS_CLIENT_ID: '',
        CF_ACCESS_CLIENT_SECRET: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    exitCode = error.status;
    output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
  }

  assert.notEqual(
    exitCode,
    0,
    'the command exited zero without verifying anything',
  );
  assert.match(output, /service-token credentials are required/u);
});

test('a public portal must answer anonymous readers', async () => {
  const requested = [];
  await verifyAccessPreflight({
    baseUrl: 'https://docs.example.com',
    markdownPath: '/section/guide/index.md',
    site: publicSiteConfig,
    fetchImplementation: async (url) => {
      requested.push(new URL(url).pathname);
      return new URL(url).pathname === '/missing-access-boundary-probe'
        ? notFound()
        : new Response('<h1>Example [DOCS]</h1>', {
            headers: { 'content-type': 'text/html' },
          });
    },
  });

  // No service token is asked for, and none is needed: there is no boundary.
  assert.equal(requested.length, 5);
});

test('a public portal behind an identity boundary is a defect', async () => {
  await assert.rejects(
    verifyAccessPreflight({
      baseUrl: 'https://docs.example.com',
      markdownPath: '/section/guide/index.md',
      site: publicSiteConfig,
      fetchImplementation: async () => accessRedirect(),
    }),
    /A public deployment refused an anonymous reader/u,
  );
});

test('an address the configuration does not know is treated as private', async () => {
  await assert.rejects(
    verifyAccessPreflight({
      baseUrl: 'https://unknown.example.com',
      markdownPath: '/section/guide/index.md',
      site: publicSiteConfig,
      fetchImplementation: async () => new Response('public', { status: 200 }),
    }),
    /service-token credentials are required/u,
  );
});

test('the Worker sending a reader to sign in is a refusal', async () => {
  const calls = [];
  await verifyAccessPreflight({
    baseUrl: 'https://docs.example.com',
    machineKey: 'kbk_synthetic',
    markdownPath: '/section/guide/index.md',
    site: siteConfig,
    fetchImplementation: async (url, init) => {
      calls.push(init);
      if (init.headers) {
        return new Response('page', { status: 200 });
      }
      return new URL(url).pathname.endsWith('.md')
        ? new Response('Sign in to read this site.', { status: 401 })
        : new Response('', {
            status: 302,
            headers: { location: '/auth/sign-in?return=%2F' },
          });
    },
  });
  assert.deepEqual(calls.at(-1).headers, {
    Authorization: 'Bearer kbk_synthetic',
  });
});

test('a private run needs a machine key or an Access service token', async () => {
  await assert.rejects(
    verifyAccessPreflight({
      baseUrl: 'https://docs.example.com',
      markdownPath: '/section/guide/index.md',
      site: siteConfig,
      fetchImplementation: async () => new Response('', { status: 401 }),
    }),
    /machine key \(CTCDOCS_MACHINE_KEY\) or Cloudflare Access/u,
  );
});

test('post-deploy checks a store environment without Pagefind, with Markdown kept from every cache', async () => {
  const storeSite = {
    ...siteConfig,
    deployment: {
      environments: {
        production: {
          hostname: 'docs.example.com',
          visibility: 'private',
          content: 'store',
        },
      },
    },
  };
  const { fetchImplementation, requested } = deployedProduction({
    missingPaths: (path) => path === '/pagefind/pagefind.js',
  });
  await verifyPostDeploy(
    postDeployOptions(
      async (url, init) => {
        const response = await fetchImplementation(url, init);
        if (init.headers && new URL(url).pathname.endsWith('.md')) {
          return new Response('# Guide\n\nText.\n', {
            headers: {
              'content-type': 'text/markdown; charset=utf-8',
              'cache-control': 'no-store',
              'x-robots-tag': 'noindex',
            },
          });
        }
        return response;
      },
      { site: storeSite, propagationTimeoutMs: 0 },
    ),
  );
  assert.ok(!requested.includes('/pagefind/pagefind.js'));
});

const driveSite = () => ({
  ...siteConfig,
  access: { source: 'drive', admins: ['admins@example.com'] },
  deployment: {
    environments: {
      production: {
        hostname: 'docs.example.com',
        visibility: 'private',
        content: 'store',
      },
    },
  },
});

/** A store site where Drive decides, its index served as `llms`. */
const driveDeployment = (llms) => {
  const { fetchImplementation, requested } = deployedProduction({
    missingPaths: (path) => path === '/pagefind/pagefind.js',
  });
  const privately = {
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex, nofollow',
  };
  return {
    requested,
    fetchImplementation: async (url, init) => {
      const path = new URL(url).pathname;
      if (init.headers && path === '/llms.txt') {
        requested.push(path);
        return new Response(llms, {
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            ...privately,
          },
        });
      }
      const response = await fetchImplementation(url, init);
      if (init.headers && path === '/') {
        return new Response(await response.text(), {
          headers: { 'content-type': 'text/html; charset=utf-8', ...privately },
        });
      }
      return response;
    },
  };
};

test('a machine key reads no document when Drive decides who reads', () => {
  assert.equal(readsNoDocument(driveSite()), true);
  assert.equal(readsNoDocument(siteConfig), false);
});

test('post-deploy, when Drive decides, proves the machine key is served no document', async () => {
  const { fetchImplementation, requested } = driveDeployment('# Example\n');
  await verifyPostDeploy(
    postDeployOptions(fetchImplementation, {
      site: driveSite(),
      markdownPath: undefined,
      propagationTimeoutMs: 0,
    }),
  );
  assert.ok(!requested.some((path) => path.endsWith('.md')));
  assert.ok(requested.includes('/llms.txt'));

  const leaking = driveDeployment(
    '# Example\n\n- [Guide](/section/guide/index.md)\n',
  );
  await assert.rejects(
    verifyPostDeploy(
      postDeployOptions(leaking.fetchImplementation, {
        site: driveSite(),
        markdownPath: undefined,
        propagationTimeoutMs: 0,
      }),
    ),
    /lists a document the machine key may not read/u,
  );
});

test('post-deploy on a store site fails when search or the records of use do not work', async () => {
  const run = (answer, overrides = {}) => {
    const { fetchImplementation } = driveDeployment('# Example\n');
    return verifyPostDeploy(
      postDeployOptions(
        async (url, init) =>
          init.headers && new URL(url).pathname === '/_kb/status/search'
            ? answer()
            : fetchImplementation(url, init),
        {
          site: driveSite(),
          markdownPath: undefined,
          propagationTimeoutMs: 0,
          ...overrides,
        },
      ),
    );
  };
  const says = (search, records) => () => Response.json({ search, records });
  await run(says('none', 'off'));
  await assert.rejects(run(says('missed', 'taken')), /did not find.*missed/u);
  await assert.rejects(run(says('found', 'refused')), /did not take a record/u);
  await assert.rejects(run(notFound), /did not answer \(404\)/u);
  // The version a rollback serves may predate the check.
  await run(notFound, { rollback: true });
});

test('post-deploy proves the boundary before it asks about search, and asks again once', async () => {
  const { fetchImplementation } = driveDeployment('# Example\n');
  const asked = [];
  await assert.rejects(
    verifyPostDeploy(
      postDeployOptions(
        async (url, init) => {
          const path = new URL(url).pathname;
          asked.push(init.headers ? path : 'anonymous');
          return init.headers && path === '/_kb/status/search'
            ? Response.json({ search: 'missed', records: 'taken' })
            : fetchImplementation(url, init);
        },
        { site: driveSite(), markdownPath: undefined },
      ),
    ),
    /did not find/u,
  );
  assert.deepEqual(asked.slice(-2), [
    '/_kb/status/search',
    '/_kb/status/search',
  ]);
  assert.equal(asked.filter((path) => path === '/_kb/status/search').length, 2);
  assert.ok(asked.includes('anonymous'));
});

test('post-deploy, when Drive decides, refuses a home page that lists a document or may be cached', async () => {
  const home = (body, cacheControl) => {
    const { fetchImplementation } = driveDeployment('# Example\n');
    return async (url, init) => {
      if (init.headers && new URL(url).pathname === '/') {
        return new Response(body, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': cacheControl,
            'x-robots-tag': 'noindex',
          },
        });
      }
      return fetchImplementation(url, init);
    };
  };
  const page = `<meta name="robots" content="noindex"><h1>${siteConfig.brand.siteTitle}</h1><p class="agents-pattern"><code>/&lt;document&gt;/index.md</code></p>`;
  const options = (fetchImplementation) =>
    postDeployOptions(fetchImplementation, {
      site: driveSite(),
      markdownPath: undefined,
      propagationTimeoutMs: 0,
    });
  await assert.rejects(
    verifyPostDeploy(
      options(
        home(`${page}<a href="/section/guide/index.md">Guide</a>`, 'no-store'),
      ),
    ),
    /lists a document the machine key may not read/u,
  );
  // The home page's pattern for Markdown addresses names no document.
  await verifyPostDeploy(options(home(page, 'no-store')));
  await assert.rejects(
    verifyPostDeploy(options(home(page, 'public, max-age=600'))),
    /Unexpected cache-control/u,
  );
});

test('post-deploy, when rules decide, still needs a document to read', async () => {
  const { fetchImplementation } = deployedProduction();
  await assert.rejects(
    verifyPostDeploy(
      postDeployOptions(fetchImplementation, { markdownPath: undefined }),
    ),
    /No document to check/u,
  );
});

test('post-deploy refuses Markdown served without its privacy headers', async () => {
  const { fetchImplementation } = deployedProduction();
  await assert.rejects(
    verifyPostDeploy(
      postDeployOptions(
        async (url, init) => {
          const response = await fetchImplementation(url, init);
          if (new URL(url).pathname.endsWith('.md')) {
            return new Response(await response.text(), {
              headers: { 'content-type': 'text/markdown; charset=utf-8' },
            });
          }
          return response;
        },
        { propagationTimeoutMs: 0 },
      ),
    ),
    /Unexpected cache-control/u,
  );
});

test('the Markdown read is a document every member may open', () => {
  const index = {
    documents: [{ slug: 'team/plan' }, { slug: 'handbook/guide' }],
  };
  assert.equal(
    markdownPathFromDocsIndex(index, new Set(['handbook/guide'])),
    '/handbook/guide/index.md',
  );
  assert.equal(markdownPathFromDocsIndex(index), '/team/plan/index.md');
});

test('members documents are found from the configuration and the manifest', () => {
  const corpus = parseCorpusStructure({
    rootFolderId: 'root',
    folders: {
      root: { googleParentId: null, googleName: 'R', displayLabel: 'R' },
      team: {
        googleParentId: 'root',
        googleName: 'Team',
        displayLabel: 'Team',
        stableSlug: 'team',
      },
      open: {
        googleParentId: 'root',
        googleName: 'Open',
        displayLabel: 'Open',
        stableSlug: 'handbook',
      },
    },
    documents: {
      plan: { googleParentId: 'team', stableSlug: 'team/plan' },
      guide: { googleParentId: 'open', stableSlug: 'handbook/guide' },
    },
  });
  const access = {
    admins: ['admins@example.com'],
    rules: [
      { folder: 'team', label: 'Team', readers: ['team@example.com'] },
      { folder: 'open', label: 'Open', readers: ['*'] },
    ],
  };
  assert.deepEqual(
    [...membersDocumentSlugs({ access }, corpus)],
    ['handbook/guide'],
  );
  assert.equal(membersDocumentSlugs({}, corpus), undefined);
});

test('the probe fails when an anonymous request is admitted', async () => {
  const options = {
    baseUrl: 'https://docs.example.com',
    markdownPath: '/section/guide/index.md',
    site: siteConfig,
  };
  await verifyAnonymousDenial({
    ...options,
    fetchImplementation: async () => new Response('', { status: 401 }),
  });
  await assert.rejects(
    verifyAnonymousDenial({
      ...options,
      fetchImplementation: async (url) =>
        new URL(url).pathname === '/llms.txt'
          ? new Response('# leaked', { status: 200 })
          : new Response('', { status: 401 }),
    }),
    /Anonymous request was admitted: \/llms\.txt/u,
  );
});

test('the MCP server must challenge an anonymous assistant', async () => {
  const origin = 'https://docs.example.com';
  const withMcp = { ...siteConfig, mcp: { enabled: true } };
  const server =
    ({ mcpStatus = 401, challenge = true, issuer = origin } = {}) =>
    async (url) => {
      const path = new URL(url).pathname;
      if (path === '/mcp') {
        return new Response('', {
          status: mcpStatus,
          headers: challenge
            ? {
                'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
              }
            : {},
        });
      }
      if (path === '/.well-known/oauth-protected-resource/mcp') {
        return Response.json({ resource: `${origin}/mcp` });
      }
      if (path === '/.well-known/oauth-authorization-server') {
        return Response.json({ issuer });
      }
      return new Response('', { status: 404 });
    };

  await verifyMcpChallenge({
    baseUrl: origin,
    site: withMcp,
    fetchImplementation: server(),
  });
  // Off: nothing is asked.
  await verifyMcpChallenge({
    baseUrl: origin,
    site: siteConfig,
    fetchImplementation: async () => {
      throw new Error('asked');
    },
  });
  // A version without the server, after a rollback or before a deploy.
  await verifyMcpChallenge({
    baseUrl: origin,
    site: withMcp,
    fetchImplementation: server({ mcpStatus: 405, challenge: false }),
  });
  // Right after deploying a version that has it, the server must answer.
  await assert.rejects(
    verifyMcpChallenge({
      baseUrl: origin,
      site: withMcp,
      fetchImplementation: server({ mcpStatus: 405, challenge: false }),
      serverRequired: true,
    }),
    (error) =>
      error instanceof AccessSmokeError &&
      error.retryable &&
      /does not serve the MCP server \(405\)/u.test(error.message),
  );
  for (const [broken, message] of [
    [{ mcpStatus: 200 }, /was not challenged \(200\)/u],
    [{ mcpStatus: 200, challenge: false }, /was not challenged \(200\)/u],
    [{ challenge: false }, /was not challenged \(401\)/u],
    [
      { issuer: 'https://other.example' },
      /oauth-authorization-server did not name/u,
    ],
  ]) {
    await assert.rejects(
      verifyMcpChallenge({
        baseUrl: origin,
        site: withMcp,
        fetchImplementation: server(broken),
      }),
      message,
    );
  }
});

test('post-deploy requires the MCP server it deployed, not one a rollback removed', async () => {
  const { fetchImplementation: deployed } = deployedProduction();
  // The version serving refuses POST /mcp as any write: it has no server.
  const withoutServer = async (url, init) =>
    new URL(url).pathname === '/mcp'
      ? new Response('Method not allowed', { status: 405 })
      : deployed(url, init);
  const options = postDeployOptions(withoutServer, {
    site: { ...siteConfig, mcp: { enabled: true } },
    propagationTimeoutMs: 0,
  });
  await assert.rejects(
    verifyPostDeploy(options),
    /does not serve the MCP server \(405\)/u,
  );
  await verifyPostDeploy({ ...options, rollback: true });
});
