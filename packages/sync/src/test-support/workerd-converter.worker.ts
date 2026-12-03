/**
 * A Worker that converts the HTML export it is sent, for the test that runs
 * the converter in `workerd` (ADR-053). It answers with what the test
 * compares against Node's conversion of the same bytes.
 */
import { extractSafeZipEntries } from '../archive/safe-zip.js';
import { convertHtmlArchive } from '../conversion/html-archive-converter.js';

export default {
  async fetch(request: Request): Promise<Response> {
    const archive = new Uint8Array(await request.arrayBuffer());
    try {
      return Response.json(convertedForComparison(archive));
    } catch (error: unknown) {
      return Response.json(
        {
          error:
            error instanceof Error ? `${error.name}: ${error.message}` : '',
          cause:
            error instanceof Error && error.cause instanceof Error
              ? `${error.cause.name}: ${error.cause.message}`
              : '',
        },
        { status: 500 },
      );
    }
  },
};

/** The conversion's result with each asset's bytes as Base64. */
export function convertedForComparison(archive: Uint8Array) {
  const result = convertHtmlArchive(extractSafeZipEntries(archive), {
    documentId: 'synthetic-document',
    documentTitle: 'Synthetic document',
  });
  return {
    body: result.body,
    description: result.description ?? null,
    croppedImages: result.croppedImages,
    undescribedImages: result.undescribedImages,
    warnings: result.warnings,
    assets: result.assets.map((asset) => ({
      path: asset.repositoryPath,
      bytes: Buffer.from(asset.bytes).toString('base64'),
    })),
  };
}
