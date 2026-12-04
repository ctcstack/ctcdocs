import { describe, expect, it } from 'vitest';

import { words } from './leak-check.js';
import {
  drivePlayerUrl,
  FRAME_WORDING,
  MEDIA_NOTE,
  mediaShape,
  pdfFactsLabel,
  sourceLabel,
} from './format-frames.js';

describe('the frames’ words', () => {
  it('names a PDF’s length and size', () => {
    expect(pdfFactsLabel(1_572_864, 12)).toBe('12 pages · 1.5 MB');
    expect(pdfFactsLabel(100, 1)).toBe('1 page · 1 KB');
    expect(pdfFactsLabel(20_480, null)).toBe('20 KB');
  });

  it('keeps a video’s own shape, or the usual one', () => {
    expect(mediaShape(1080, 1920)).toBe('1080 / 1920');
    expect(mediaShape(null, 1080)).toBe('16 / 9');
  });

  it('plays a recording in Drive’s player', () => {
    expect(drivePlayerUrl('a/b')).toBe(
      'https://drive.google.com/file/d/a%2Fb/preview',
    );
  });

  it('leads to the source where it opens', () => {
    expect(sourceLabel('google-doc', {})).toBe('Open in Google Docs');
    expect(sourceLabel('sheet', { googleSheet: true })).toBe(
      'Open in Google Sheets',
    );
    expect(sourceLabel('sheet', { googleSheet: false })).toBe(
      'Open in Google Drive',
    );
    expect(sourceLabel('video', { vids: true })).toBe('Open in Google Vids');
    expect(sourceLabel('pdf', {})).toBe('Open in Google Drive');
  });

  it('allows the sentences a frame repeats on every page, as they read', () => {
    expect(
      FRAME_WORDING.some((text) =>
        words(text).join(' ').includes('watch in google drive if the player'),
      ),
    ).toBe(true);
    expect(FRAME_WORDING.join(' ')).toContain(MEDIA_NOTE);
  });
});
