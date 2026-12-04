import { describe, expect, it } from 'vitest';

import { SCAN_FILES } from '../test-support/publisher-run-fixture.js';
import { publisherScan, ScanExemptionError } from './scan.js';

const encode = (text: string) => new TextEncoder().encode(text);
const FLAGGED = 'zebra-a1b2c3d4';

describe('the publisher scan', () => {
  it('fingerprints the project files it scans with', async () => {
    const setup = (await publisherScan(SCAN_FILES)).setup;

    expect(setup).toMatch(/^[0-9a-f]{16}$/u);
    expect((await publisherScan(SCAN_FILES)).setup).toBe(setup);
    expect(
      (await publisherScan({ ...SCAN_FILES, ignore: 'a:b:1\n' })).setup,
    ).not.toBe(setup);
    expect(
      (
        await publisherScan({
          ...SCAN_FILES,
          configuration: `${SCAN_FILES.configuration}# comment\n`,
        })
      ).setup,
    ).not.toBe(setup);
  });

  it('refuses a configuration the port does not follow', async () => {
    await expect(
      publisherScan({
        configuration: '[extend]\npath = "other.toml"\n',
        ignore: '',
      }),
    ).rejects.toThrow(/useDefault/u);
  });

  it('holds nothing back for output without a finding', async () => {
    const scan = await publisherScan(SCAN_FILES);

    expect(
      scan.scanDocument({
        fileId: 'doc-a',
        text: encode('Plain words.\n'),
        facts: { title: 'Alpha', description: 'Plain words.' },
        files: [],
      }),
    ).toBeUndefined();
  });

  it('finds what only the plain-text view shows, and names a place once', async () => {
    const scan = await publisherScan(SCAN_FILES);

    expect(
      scan.scanDocument({
        fileId: 'doc-a',
        // Markdown splits the value; its plain text joins it again.
        text: encode(`One.\n\nzebra-**a1b2c3d4**\n\nThen ${FLAGGED}.\n`),
        files: [],
      }),
    ).toEqual({
      reason: 'secret-found',
      detail: 'zebra at line 3, zebra at line 5',
    });
  });

  it('names a finding in the title or the description', async () => {
    const scan = await publisherScan(SCAN_FILES);

    expect(
      scan.scanDocument({
        fileId: 'doc-a',
        facts: { title: `Alpha ${FLAGGED}` },
        files: [],
      })?.detail,
    ).toBe('zebra in the title');
    expect(
      scan.scanDocument({
        fileId: 'doc-a',
        facts: { title: 'Alpha', description: `Key ${FLAGGED}` },
        files: [],
      })?.detail,
    ).toBe('zebra in the description');
  });

  it("names a file's finding by its name, and skips what the default rules exempt", async () => {
    const scan = await publisherScan(SCAN_FILES);
    const directory = 'src/assets/generated/doc-a';

    expect(
      scan.scanDocument({
        fileId: 'doc-a',
        files: [
          { path: `${directory}/notes.txt`, bytes: encode(`\n${FLAGGED}\n`) },
          // Images are exempt in gitleaks' default allowlist.
          { path: `${directory}/image.png`, bytes: encode(FLAGGED) },
        ],
      })?.detail,
    ).toBe('zebra at line 2 of notes.txt');
  });

  it('ignores a fingerprint under the Git path of the document', async () => {
    const scan = await publisherScan({
      ...SCAN_FILES,
      ignore: 'src/content/docs/_generated/doc-a.md:zebra:1\n',
    });

    expect(
      scan.scanDocument({ fileId: 'doc-a', text: encode(FLAGGED), files: [] }),
    ).toBeUndefined();
    expect(
      scan.scanDocument({ fileId: 'doc-b', text: encode(FLAGGED), files: [] }),
    ).toBeDefined();
  });

  it('stops when the project exempts a path it would scan', async () => {
    const scan = await publisherScan({
      configuration: `${SCAN_FILES.configuration}\n[[allowlists]]\ntargetRules = ["zebra"]\npaths = ['''^src/content$''']\n`,
      ignore: '',
    });

    // The folder above the file counts, as gitleaks' walk meets it.
    expect(() =>
      scan.scanDocument({ fileId: 'doc-a', text: encode('x'), files: [] }),
    ).toThrow(ScanExemptionError);
    // A file it does not scan is no reason to stop.
    expect(scan.scanDocument({ fileId: 'doc-a', files: [] })).toBeUndefined();
  });
});
