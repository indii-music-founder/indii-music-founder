/**
 * Keeps the banned word out of on-screen copy (directives/brand_voice_and_copy.md, Absolute Rule 1).
 *
 * Covers text the page renders: JSX text and attributes, plus label-like properties, in the app and
 * the website. Model prompts, tool descriptions, code identifiers and logs are not on-screen copy.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const BANNED = /(?<![A-Za-z0-9_./@$-])AI(?![A-Za-z0-9_])|[Aa]rtificial [Ii]ntelligence/;
const COPY_PROPS = new Set(['label', 'title', 'text', 'description', 'placeholder', 'tooltip', 'subtitle', 'heading', 'detail', 'name', 'actionLabel']);
const COPY_ATTRS = new Set(['title', 'alt', 'placeholder', 'label', 'description', 'aria-label', 'aria-description']);

/**
 * Legal and store-disclosure wording keeps the defined term (owner decision, 2026-11-30; see
 * directives/brand_voice_and_copy.md). Counts may only go down.
 */
export const LEGAL_TERM_EXCEPTIONS = {
  'packages/renderer/src/modules/legal/components/CreatorProtectionCenter.tsx': 3,
  'packages/renderer/src/modules/publishing/components/ReleaseWizard.tsx': 1,
  'packages/renderer/src/modules/publishing/components/ReleaseReviewStep.tsx': 3,
  'packages/renderer/src/modules/publishing/components/ReleaseDisclosureStep.tsx': 7,
};

/** Text inside a JSX expression is rendered copy only when the expression is a child, not a prop. */
function isRenderedString(node) {
  let current = node;
  while (current.parent && (ts.isConditionalExpression(current.parent) || ts.isParenthesizedExpression(current.parent) || ts.isBinaryExpression(current.parent) || ts.isTemplateExpression(current.parent) || ts.isTemplateSpan(current.parent))) {
    current = current.parent;
  }
  const parent = current.parent;
  if (!parent) return false;
  if (ts.isJsxExpression(parent)) return !ts.isJsxAttribute(parent.parent) || COPY_ATTRS.has(parent.parent.name.getText());
  if (ts.isJsxAttribute(parent)) return COPY_ATTRS.has(parent.name.getText());
  if (ts.isPropertyAssignment(parent)) return COPY_PROPS.has(parent.name.getText().replace(/['"]/g, ''));
  return ts.isCallExpression(parent) && /^toast\.|^set(Error|Message|Status)$/.test(parent.expression.getText());
}

export function findBannedCopy(fileName, source) {
  if (!BANNED.test(source)) return [];
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits = [];
  const visit = (node) => {
    const literal = ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node);
    if ((ts.isJsxText(node) || (literal && isRenderedString(node))) && BANNED.test(node.text)) {
      hits.push({ line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: node.text.replace(/\s+/g, ' ').trim() });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hits;
}

function main() {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ':(glob)packages/renderer/src/**/*.tsx', ':(glob)packages/landing/src/**/*.tsx'], { encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && !/\.(test|stories)\.tsx$|__tests__/.test(file));
  const problems = [];
  for (const file of files) {
    let source;
    try { source = readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const hits = findBannedCopy(file, source);
    const held = LEGAL_TERM_EXCEPTIONS[file] ?? 0;
    if (hits.length > held) problems.push(...hits.map(({ line, text }) => `${file}:${line}  ${text.slice(0, 110)}`));
    else if (hits.length < held) problems.push(`${file}: lower LEGAL_TERM_EXCEPTIONS to ${hits.length}.`);
  }
  for (const file of ['packages/renderer/index.html', 'packages/landing/index.html', 'packages/renderer/public/manifest.json']) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (BANNED.test(line)) problems.push(`${file}:${i + 1}  ${line.trim().slice(0, 110)}`); });
  }
  if (problems.length) {
    console.error(`On-screen copy must not say "AI". Use the words in directives/brand_voice_and_copy.md.\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(`On-screen copy check passed (${files.length} components).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
