/*
 * The part of domino the converter uses. The package's own declarations name
 * the module `domino`, not `@mixmark-io/domino`, and assume the DOM library.
 */
declare module '@mixmark-io/domino' {
  interface DominoElement {
    readonly nodeType: number;
  }
  interface DominoDocument {
    getElementById(id: string): DominoElement | null;
  }
  export function createDocument(html?: string): DominoDocument;
}
