import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const docTargets = [
  'README.md',
  'README.zh-CN.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'CONTRIBUTING.zh-CN.md',
  'RELEASE_NOTES.md',
  'SECURITY.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'docs'
];
const suspiciousPatterns = [
  /\uFFFD/,
  /鈹[^\n]*/,
  /\?{4,}/,
  /鎴[^\n]*/,
  /杩[^\n]*/,
  /瀵[^\n]*/,
  /涓[^\n]*/,
  /鐢[^\n]*/,
  /鍥[^\n]*/,
  /乣/,
  /乚/
];
const allowedFiles = new Set();

function walk(target) {
  const fullPath = path.join(root, target);
  if (!fs.existsSync(fullPath)) return [];
  const stat = fs.statSync(fullPath);
  if (stat.isFile()) return [target];
  return fs.readdirSync(fullPath, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(target, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) return walk(child);
    return entry.isFile() ? [child] : [];
  });
}

const files = docTargets
  .flatMap(walk)
  .filter((file) => /\.md$/i.test(file))
  .filter((file) => !allowedFiles.has(file));

const failures = [];
for (const file of files) {
  const body = fs.readFileSync(path.join(root, file), 'utf8');
  const lines = body.split(/\r?\n/);
  let inFence = false;
  let fenceChar = '`';
  let fenceStartLine = 0;

  lines.forEach((line, index) => {
    const lineNum = index + 1;
    for (const pattern of suspiciousPatterns) {
      if (pattern.test(line)) {
        failures.push(`${file}:${lineNum}: suspicious encoding artifact: ${line.slice(0, 160)}`);
        break;
      }
    }

    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
        fenceStartLine = lineNum;
      } else if (marker === fenceChar) {
        inFence = false;
      }
      return;
    }

    if (inFence) return;

    // Strip inline code spans before scanning Markdown links.
    const cleanLine = line.replace(/`[^`]*`/g, '');
    for (const linkMatch of cleanLine.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const rawTarget = linkMatch[1].trim();
      if (!rawTarget || /^(?:https?:|mailto:|tel:|data:|#)/i.test(rawTarget)) continue;
      const targetWithoutHash = rawTarget.split('#')[0].split('?')[0];
      if (!targetWithoutHash) continue;
      const fileDir = path.dirname(path.join(root, file));
      const resolved = path.resolve(fileDir, targetWithoutHash);
      if (!fs.existsSync(resolved)) {
        failures.push(`${file}:${lineNum}: broken local link "${rawTarget}"`);
      }
    }
  });

  if (inFence) {
    failures.push(`${file}:${fenceStartLine}: unclosed Markdown code fence`);
  }
}

if (failures.length) {
  console.error(`Documentation verification failed:\n${failures.map((item) => `- ${item}`).join('\n')}`);
  process.exit(1);
}

console.log(`Documentation encoding, link, and code-fence check passed (${files.length} files).`);
