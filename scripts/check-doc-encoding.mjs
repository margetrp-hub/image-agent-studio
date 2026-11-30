import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const docTargets = [
  'README.md',
  'README.zh-CN.md',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'CONTRIBUTING.zh-CN.md',
  'RELEASE_NOTES.md',
  'SECURITY.md',
  '.github',
  'apps',
  'deploy',
  'docs',
  'packages',
  'scripts'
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
    if (entry.name === 'node_modules' || entry.name === '.git') return [];
    const child = path.join(target, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) return walk(child);
    return entry.isFile() ? [child] : [];
  });
}

const files = docTargets
  .flatMap(walk)
  .filter((file) => /\.md$/i.test(file))
  .filter((file) => !allowedFiles.has(file));

const anchorCache = new Map();

function slugifyHeading(text, seen) {
  let plain = String(text || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '')
    .replace(/ /g, '-');
  if (!plain) plain = 'section';
  const count = seen.get(plain) || 0;
  seen.set(plain, count + 1);
  return count === 0 ? plain : `${plain}-${count}`;
}

function getDocAnchors(absPath) {
  if (anchorCache.has(absPath)) return anchorCache.get(absPath);
  const anchors = new Set();
  const seen = new Map();
  const lines = fs.readFileSync(absPath, 'utf8').split(/\r?\n/);
  let inFence = false;
  let fenceChar = '`';
  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = marker;
      } else if (marker === fenceChar) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    const headingMatch = line.match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      anchors.add(slugifyHeading(headingMatch[1], seen));
    }
  }
  anchorCache.set(absPath, anchors);
  return anchors;
}

function verifyLocalTarget(file, absFile, lineNum, rawTarget, failures) {
  const trimmed = String(rawTarget || '').trim();
  if (!trimmed || /^(?:https?:|mailto:|tel:|data:)/i.test(trimmed)) return;
  const hashIdx = trimmed.indexOf('#');
  const rawBeforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const rawHash = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : '';
  const targetWithoutHash = rawBeforeHash.split('?')[0];
  let targetPath = absFile;
  if (targetWithoutHash) {
    const fileDir = path.dirname(absFile);
    targetPath = path.resolve(fileDir, targetWithoutHash);
    if (!fs.existsSync(targetPath)) {
      failures.push(`${file}:${lineNum}: broken local link "${trimmed}"`);
      return;
    }
  }
  if (rawHash && /\.md$/i.test(targetPath) && fs.statSync(targetPath).isFile()) {
    let decodedHash = rawHash;
    try {
      decodedHash = decodeURIComponent(rawHash);
    } catch {
      // Keep raw hash if malformed percent encoding
    }
    const anchors = getDocAnchors(targetPath);
    if (!anchors.has(decodedHash) && !anchors.has(decodedHash.toLowerCase())) {
      failures.push(`${file}:${lineNum}: broken Markdown anchor "#${rawHash}" in "${trimmed}"`);
    }
  }
}

const failures = [];
for (const file of files) {
  const absFile = path.join(root, file);
  const body = fs.readFileSync(absFile, 'utf8');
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

    // Strip inline code spans before scanning Markdown and inline HTML links.
    const cleanLine = line.replace(/`[^`]*`/g, '');
    for (const linkMatch of cleanLine.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      verifyLocalTarget(file, absFile, lineNum, linkMatch[1], failures);
    }
    for (const htmlMatch of cleanLine.matchAll(/<(?:img|a)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
      verifyLocalTarget(file, absFile, lineNum, htmlMatch[1], failures);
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
