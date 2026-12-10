/**
 * Sections of a document's Markdown for the search measurement (ADR-058):
 * where each second-level section starts and ends, the anchor its heading
 * has on the page, where a chunk the index returned sits among them, and a
 * plain BM25 over the sections as a reference the index can be held to.
 *
 * A section is the text from one second-level heading to the next, its
 * deeper headings included; section 0 is the text before the first one.
 * Headings are read by remark, never by a pattern, and every heading takes
 * a GitHub slug in document order, as the page's headings do.
 */
import GithubSlugger from 'github-slugger';
import { toString } from 'mdast-util-to-string';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';

const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * The sections of `markdown`, in order: each with its anchor (empty for
 * section 0), its heading's text, and its offsets in `markdown`. A section
 * 0 with nothing but white space is left out.
 */
export function sectionsOf(markdown) {
  const tree = parser.parse(markdown);
  const slugger = new GithubSlugger();
  const anchors = new Map();
  visit(tree, 'heading', (node) => {
    anchors.set(node, slugger.slug(toString(node)));
  });
  const starts = tree.children
    .filter((node) => node.type === 'heading' && node.depth === 2)
    .map((node) => ({
      anchor: anchors.get(node),
      heading: toString(node),
      start: node.position.start.offset,
    }));
  const sections = [];
  const firstStart = starts[0]?.start ?? markdown.length;
  if (markdown.slice(0, firstStart).trim().length > 0) {
    sections.push({ anchor: '', heading: '', start: 0, end: firstStart });
  }
  starts.forEach((section, at) => {
    sections.push({
      ...section,
      end: starts[at + 1]?.start ?? markdown.length,
    });
  });
  return sections;
}

/** How much of a chunk's start and end is looked for in the document. */
const PROBE = 80;

/**
 * Where a chunk's text sits in its document's text: the offsets of its
 * start and end, or `undefined` when either cannot be found exactly, as
 * when the index changed the text it chunked.
 */
export function chunkSpan(documentText, chunkText) {
  const text = chunkText.trim();
  if (text.length === 0) {
    return undefined;
  }
  const head = text.slice(0, PROBE);
  const tail = text.slice(-PROBE);
  // A head or a tail that recurs, as boilerplate does, is paired with the
  // other where the chunk has the length it has; none that fits leaves it
  // unplaced.
  let best;
  for (
    let start = documentText.indexOf(head);
    start >= 0;
    start = documentText.indexOf(head, start + 1)
  ) {
    for (
      let tailAt = documentText.indexOf(tail, start);
      tailAt >= 0 && tailAt - start <= text.length * 2;
      tailAt = documentText.indexOf(tail, tailAt + 1)
    ) {
      const end = tailAt + tail.length;
      const misfit = Math.abs(end - start - text.length);
      if (best === undefined || misfit < best.misfit) {
        best = { start, end, misfit };
      }
    }
  }
  return best && best.misfit <= text.length / 2
    ? { start: best.start, end: best.end }
    : undefined;
}

/** The sections a span overlaps, by anchor, in order. */
export function sectionsSpanned(sections, span) {
  return sections
    .filter((section) => span.start < section.end && span.end > section.start)
    .map((section) => section.anchor);
}

/** The words BM25 counts: letters and digits, without case. */
export function words(text) {
  return text.toLocaleLowerCase('en').match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * A BM25 index over `entries` ({ id, anchor, text }), with the usual k1 and
 * b. `search` scores every entry that holds a word of the query, best
 * first, ties by id and anchor so the order is the same on every run.
 */
export function bm25(entries, { k1 = 1.2, b = 0.75 } = {}) {
  const documents = entries.map((entry) => {
    const counts = new Map();
    const list = words(entry.text);
    for (const word of list) {
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    return { entry, counts, length: list.length };
  });
  const frequency = new Map();
  for (const { counts } of documents) {
    for (const word of counts.keys()) {
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
    }
  }
  const total = documents.length;
  const average =
    documents.reduce((sum, document) => sum + document.length, 0) /
    Math.max(total, 1);
  return {
    search(query) {
      const terms = [...new Set(words(query))];
      const scored = [];
      for (const { entry, counts, length } of documents) {
        let score = 0;
        for (const term of terms) {
          const count = counts.get(term);
          if (!count) {
            continue;
          }
          const df = frequency.get(term);
          const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
          score +=
            (idf * count * (k1 + 1)) /
            (count + k1 * (1 - b + (b * length) / average));
        }
        if (score > 0) {
          scored.push({ ...entry, score });
        }
      }
      return scored.sort(
        (x, y) =>
          y.score - x.score ||
          x.id.localeCompare(y.id) ||
          x.anchor.localeCompare(y.anchor),
      );
    },
  };
}

/** Text compared without case, and with every run of spaces as one. */
const normalized = (text) =>
  text.toLocaleLowerCase('en').replace(/\s+/gu, ' ').trim();

/**
 * The section of a document that holds the most of a question's answer
 * words, to propose as the section
 * that answers it; a person checks every proposal before it joins the
 * questions. On a tie the first such section wins, but the opening text,
 * which often only summarises the document, gives way to a headed one.
 * `answer` names the words it holds.
 */
export function proposedSection(documentText, answers) {
  const wanted = answers.map(normalized);
  let best;
  for (const section of sectionsOf(documentText)) {
    const text = normalized(documentText.slice(section.start, section.end));
    const held = answers.filter((_, at) => text.includes(wanted[at]));
    const wins =
      best === undefined ||
      held.length > best.held.length ||
      (held.length === best.held.length && best.section.anchor === '');
    if (held.length > 0 && wins) {
      best = { section, held };
    }
  }
  return best
    ? {
        anchor: best.section.anchor,
        heading: best.section.heading,
        answer: best.held.join(', '),
      }
    : undefined;
}
