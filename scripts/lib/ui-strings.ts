/** Finds text written straight into the UI instead of coming from the dictionaries. */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** Brand, identifiers and units that read the same in every language. */
const SAME_EVERYWHERE =
  /VERITAS|\/\/ CORPUS|\b(VK|ms|MB|pt|FP16|RRF|RR|BM25|UTC|ID|COL|XY-CUT|GEOM|BBox|CHUNK|Score|Cosine|Live|searches|wD|wS|138ms|142ms|OPENAI_API_KEY|DATABASE_URL|PINNED_DIRECT_DMA|cross-proximity-v1|gpt-4o|context|claude-3-5-sonnet-\d+|local-vllm|Llama-[\d.]+-\d+B|text-embedding-3-(large|small)|bge-large-en-v1\.5|dim|stream|0x9af4|Δt)\b|pinned memory ring buffer cuda bypass|DMA physical host registers asynchronous tensor|Span chars|Chars|Col|k=|X:/g;

/** The sample paper on the Evidence Canvas is document content, not interface text. */
const SAMPLE_DOCUMENT = { file: 'EvidenceCanvas.tsx', from: 'MIT CSAIL', to: 'MIT CSAIL Systems' };

const ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label']);

export interface UiString {
  file: string;
  line: number;
  text: string;
}

export function uiFiles(): string[] {
  const dir = 'src/components/workspace';
  return [...readdirSync(dir).map((f) => path.join(dir, f)), 'src/app/page.tsx'].filter((f) => f.endsWith('.tsx'));
}

export function hardcodedStrings(file: string): UiString[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: UiString[] = [];
  const content = source.text;
  const sampleStart = file.endsWith(SAMPLE_DOCUMENT.file) ? content.indexOf(SAMPLE_DOCUMENT.from) : -1;
  const sampleEnd = content.lastIndexOf(SAMPLE_DOCUMENT.to);
  const add = (node: ts.Node, raw: string) => {
    if (sampleStart >= 0 && node.getStart() >= sampleStart - 400 && node.getStart() <= sampleEnd) return;
    const text = raw.replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
    if (/\p{L}{2,}/u.test(text.replace(SAME_EVERYWHERE, ''))) {
      found.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
    }
  };
  // String literals that end up on screen through {cond ? 'a' : 'b'}, {x && 'a'} or template text.
  const literals = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node)) add(node, node.text);
    else if (ts.isCallExpression(node)) return;
    else if (ts.isTemplateExpression(node)) {
      add(node, [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' '));
    } else if (ts.isConditionalExpression(node)) {
      literals(node.whenTrue);
      literals(node.whenFalse);
    } else if (ts.isBinaryExpression(node)) {
      literals(node.right);
      if (node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) literals(node.left);
    } else if (ts.isParenthesizedExpression(node)) literals(node.expression);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node, node.text);
    else if (ts.isJsxAttribute(node) && ATTRIBUTES.has(node.name.getText()) && node.initializer) {
      if (ts.isStringLiteral(node.initializer)) add(node, node.initializer.text);
      else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) literals(node.initializer.expression);
    } else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      literals(node.expression);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
