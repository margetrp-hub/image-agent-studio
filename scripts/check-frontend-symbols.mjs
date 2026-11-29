import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parse } = require('@babel/parser');

const globals = new Set([
  'window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage',
  'console', 'Math', 'Date', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean',
  'Symbol', 'BigInt', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'RegExp', 'Error',
  'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'DOMException', 'URL',
  'URLSearchParams', 'Headers', 'Request', 'Response', 'fetch', 'AbortController',
  'AbortSignal', 'FormData', 'Blob', 'File', 'FileReader', 'Image', 'Audio', 'Video',
  'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'MutationObserver',
  'ResizeObserver', 'IntersectionObserver', 'requestAnimationFrame', 'cancelAnimationFrame',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask',
  'structuredClone', 'atob', 'btoa', 'encodeURIComponent', 'decodeURIComponent',
  'encodeURI', 'decodeURI', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'Infinity', 'NaN', 'undefined', 'globalThis', 'crypto', 'TextEncoder', 'TextDecoder',
  'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int32Array', 'ArrayBuffer', 'DataView',
  'Intl', 'Performance', 'performance', 'alert', 'confirm', 'prompt', 'getComputedStyle',
  'matchMedia', 'devicePixelRatio', 'DOMParser', 'XMLSerializer', 'CanvasRenderingContext2D',
  'ImageData', 'createImageBitmap', 'OffscreenCanvas', 'Worker', 'SharedWorker',
  'BroadcastChannel', 'EventSource', 'WebSocket', 'IDBKeyRange', 'process', 'Buffer',
  'global', 'require', 'module', 'exports', '__dirname', '__filename', 'React', 'arguments'
]);

function collectPatternBindings(node, set) {
  if (!node) return;
  if (node.type === 'Identifier') set.add(node.name);
  else if (node.type === 'AssignmentPattern') collectPatternBindings(node.left, set);
  else if (node.type === 'RestElement') collectPatternBindings(node.argument, set);
  else if (node.type === 'ArrayPattern') node.elements.forEach((e) => collectPatternBindings(e, set));
  else if (node.type === 'ObjectPattern') node.properties.forEach((p) => collectPatternBindings(p.type === 'RestElement' ? p.argument : p.value, set));
}

function checkFile(relPath) {
  const code = fs.readFileSync(path.resolve(relPath), 'utf8');
  const ast = parse(code, { sourceType: 'module', plugins: ['jsx'] });
  const scopes = [new Set(globals)];
  const unresolved = new Map();
  const importedLocals = new Map();
  const usedNames = new Set();

  const declare = (name) => scopes[scopes.length - 1].add(name);
  const isDeclared = (name) => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return true;
    return false;
  };

  function hoist(stmts) {
    if (!Array.isArray(stmts)) return;
    for (const st of stmts) {
      if (!st) continue;
      if (st.type === 'FunctionDeclaration' && st.id) declare(st.id.name);
      else if (st.type === 'ClassDeclaration' && st.id) declare(st.id.name);
      else if (st.type === 'VariableDeclaration') st.declarations.forEach((d) => collectPatternBindings(d.id, scopes[scopes.length - 1]));
      else if (st.type === 'ImportDeclaration') {
        for (const sp of st.specifiers) {
          declare(sp.local.name);
          importedLocals.set(sp.local.name, sp.loc?.start.line || st.loc?.start.line || 0);
        }
      } else if (st.type === 'ExportNamedDeclaration' && st.declaration) hoist([st.declaration]);
      else if (st.type === 'ExportDefaultDeclaration' && st.declaration?.id) declare(st.declaration.id.name);
    }
  }

  function walk(node, parent) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, parent)); return; }
    if (node.type === 'MetaProperty') return;
    if (node.type === 'Program') { hoist(node.body); node.body.forEach((n) => walk(n, node)); return; }
    if (node.type === 'BlockStatement') { scopes.push(new Set()); hoist(node.body); node.body.forEach((n) => walk(n, node)); scopes.pop(); return; }
    if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
      scopes.push(new Set());
      if (node.id && node.type === 'FunctionExpression') declare(node.id.name);
      node.params.forEach((p) => { collectPatternBindings(p, scopes[scopes.length - 1]); walk(p, node); });
      if (node.body.type === 'BlockStatement') { hoist(node.body.body); node.body.body.forEach((n) => walk(n, node.body)); }
      else walk(node.body, node);
      scopes.pop();
      return;
    }
    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      scopes.push(new Set());
      if (node.id) declare(node.id.name);
      walk(node.superClass, node); walk(node.body, node);
      scopes.pop();
      return;
    }
    if (node.type === 'CatchClause') {
      scopes.push(new Set());
      if (node.param) collectPatternBindings(node.param, scopes[scopes.length - 1]);
      hoist(node.body.body); node.body.body.forEach((n) => walk(n, node.body));
      scopes.pop();
      return;
    }
    if (['ForStatement', 'ForInStatement', 'ForOfStatement'].includes(node.type)) {
      scopes.push(new Set());
      if (node.init?.type === 'VariableDeclaration') node.init.declarations.forEach((d) => collectPatternBindings(d.id, scopes[scopes.length - 1]));
      if (node.left?.type === 'VariableDeclaration') node.left.declarations.forEach((d) => collectPatternBindings(d.id, scopes[scopes.length - 1]));
      for (const k of Object.keys(node)) if (!['type', 'loc', 'start', 'end'].includes(k)) walk(node[k], node);
      scopes.pop();
      return;
    }
    if (node.type === 'ImportDeclaration' || node.type === 'BreakStatement' || node.type === 'ContinueStatement' || node.type === 'JSXClosingElement') return;
    if (node.type === 'LabeledStatement') { walk(node.body, node); return; }
    if (node.type === 'ExportNamedDeclaration' && node.source) return;
    if (node.type === 'ClassProperty') {
      if (node.computed) walk(node.key, node);
      walk(node.value, node);
      return;
    }
    if (node.type === 'ExportSpecifier') {
      usedNames.add(node.local.name);
      if (!isDeclared(node.local.name)) unresolved.set(node.local.name, node.loc?.start.line);
      return;
    }
    if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
      walk(node.object, node);
      if (node.computed) walk(node.property, node);
      return;
    }
    if (node.type === 'ObjectProperty') {
      if (node.computed) walk(node.key, node);
      walk(node.value, node);
      return;
    }
    if (node.type === 'ObjectMethod' || node.type === 'ClassMethod') {
      if (node.computed) walk(node.key, node);
      scopes.push(new Set());
      node.params.forEach((p) => { collectPatternBindings(p, scopes[scopes.length - 1]); walk(p, node); });
      hoist(node.body.body); node.body.body.forEach((n) => walk(n, node.body));
      scopes.pop();
      return;
    }
    function walkPattern(pat) {
      if (!pat) return;
      if (pat.type === 'AssignmentPattern') { walkPattern(pat.left); walk(pat.right, pat); }
      else if (pat.type === 'RestElement') walkPattern(pat.argument);
      else if (pat.type === 'ArrayPattern') pat.elements.forEach(walkPattern);
      else if (pat.type === 'ObjectPattern') {
        pat.properties.forEach((p) => {
          if (p.type === 'RestElement') walkPattern(p.argument);
          else { if (p.computed) walk(p.key, p); walkPattern(p.value); }
        });
      }
    }
    if (node.type === 'VariableDeclarator') { walkPattern(node.id); walk(node.init, node); return; }
    if (node.type === 'ObjectPattern' || node.type === 'ArrayPattern' || node.type === 'AssignmentPattern') { walkPattern(node); return; }
    if (node.type === 'JSXOpeningElement') {
      if (node.name.type === 'JSXIdentifier' && /^[A-Z]/.test(node.name.name)) {
        usedNames.add(node.name.name);
        if (!isDeclared(node.name.name)) unresolved.set(node.name.name, node.loc?.start.line);
      } else if (node.name.type === 'JSXMemberExpression') {
        let obj = node.name.object;
        while (obj.type === 'JSXMemberExpression') obj = obj.object;
        if (obj.type === 'JSXIdentifier') {
          usedNames.add(obj.name);
          if (!isDeclared(obj.name)) unresolved.set(obj.name, node.loc?.start.line);
        }
      }
      node.attributes.forEach((a) => walk(a, node));
      return;
    }
    if (node.type === 'JSXAttribute') { walk(node.value, node); return; }
    if (node.type === 'Identifier') {
      if (parent && (
        ['ObjectPattern', 'ArrayPattern'].includes(parent.type)
        || (parent.type === 'RestElement' && parent.argument === node)
        || (['FunctionDeclaration', 'FunctionExpression', 'ClassDeclaration', 'ClassExpression'].includes(parent.type) && parent.id === node)
        || (parent.type === 'VariableDeclarator' && parent.id === node)
        || (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod'].includes(parent.type) && parent.params.includes(node))
      )) return;
      usedNames.add(node.name);
      if (!isDeclared(node.name)) unresolved.set(node.name, node.loc?.start.line);
      return;
    }
    for (const k of Object.keys(node)) {
      if (!['type', 'loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(k)) {
        walk(node[k], node);
      }
    }
  }

  walk(ast.program, null);

  const issues = [];
  for (const [name, line] of unresolved.entries()) {
    issues.push(`${relPath}:${line} undeclared identifier "${name}"`);
  }
  for (const [name, line] of importedLocals.entries()) {
    if (name === 'React') continue;
    if (!usedNames.has(name)) issues.push(`${relPath}:${line} unused import "${name}"`);
  }
  return issues;
}

function collectTargets(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTargets(fullPath, out);
    } else if (/\.(js|jsx)$/.test(entry.name) && !/\.(test|contract)\./.test(entry.name)) {
      out.push(path.relative(process.cwd(), fullPath).replaceAll(path.sep, '/'));
    }
  }
  return out;
}

const targets = collectTargets('src').sort();

const allIssues = targets.flatMap(checkFile);
if (allIssues.length) {
  console.error(`Frontend symbol check failed:\n${allIssues.map((x) => `- ${x}`).join('\n')}`);
  process.exit(1);
}

console.log(`Frontend AST symbol & unused-import check passed (${targets.length} files, 0 issues).`);
