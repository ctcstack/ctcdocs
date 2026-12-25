/**
 * What the page of a Drive file says about it: the facts a generated page
 * records in its frontmatter, and the store manifest records for each
 * document (ADR-053). The schemas are the one statement of each shape: the
 * sync writes them, reads them back to reuse a page, and validates them
 * before publishing. Web-standard only.
 */
import { z } from 'zod';

/** What the page of a PDF says about the file (ADR-027). */
export const pdfFactsSchema = z.strictObject({
  /** The published file's name in the document's asset directory. */
  file: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*\.pdf$/u)
    .optional(),
  bytes: z.number().int().nonnegative(),
  pages: z.number().int().nonnegative().nullable(),
});

/** What the page of a spreadsheet says about it (ADR-046). */
export const sheetFactsSchema = z.strictObject({
  /** Sheets the page shows. */
  sheets: z.number().int().nonnegative(),
  /** Cells with a formula the page shows. */
  formulas: z.number().int().nonnegative(),
  /**
   * A Google Sheet, which opens in Google Sheets rather than Drive. Absent
   * from a page written before 0.22.1, which the next sync writes again.
   */
  googleSheet: z.boolean().optional(),
});

/**
 * What the page of a recording says about it (ADR-047), each fact `null` when
 * Drive does not report it.
 */
export const mediaFactsSchema = z.strictObject({
  kind: z.enum(['video', 'audio']),
  /** A Google Vids video, which plays in Google Vids rather than Drive. */
  vids: z.boolean(),
  seconds: z.number().int().positive().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});

/**
 * What a document says of itself by the project's rules (ADR-061), each part
 * absent where it says nothing or the project has no rule for it.
 */
export const documentLabelsSchema = z.strictObject({
  /** The label its title starts with. */
  type: z.string().min(1).optional(),
  /** The status in its header. */
  status: z.string().min(1).optional(),
  /**
   * What that status tells a reader: the document waits for a review, or is
   * no longer in use. Absent for any other status.
   */
  mark: z.enum(['review', 'retired']).optional(),
  /** Who answers for it, from its header. */
  owner: z.string().min(1).optional(),
});

export type DocumentLabels = z.infer<typeof documentLabelsSchema>;
export type GeneratedPdfFacts = z.infer<typeof pdfFactsSchema>;
export type GeneratedSheetFacts = z.infer<typeof sheetFactsSchema>;
export type GeneratedMediaFacts = z.infer<typeof mediaFactsSchema>;
