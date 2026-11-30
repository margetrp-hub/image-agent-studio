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

function extractDirectObjectParamProps(fnNode) {
  if (!fnNode || !Array.isArray(fnNode.params) || !fnNode.params.length) return null;
  let first = fnNode.params[0];
  if (first.type === 'AssignmentPattern') first = first.left;
  if (!first || first.type !== 'ObjectPattern') return null;
  const keys = new Set();
  for (const prop of first.properties) {
    if (prop.type === 'RestElement') return null;
    if (prop.computed) return null;
    if (prop.key?.type === 'Identifier') keys.add(prop.key.name);
    else if (prop.key?.type === 'StringLiteral') keys.add(prop.key.value);
    else return null;
  }
  return keys;
}

function unwrapComponentFunction(node) {
  if (!node) return null;
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
    return node;
  }
  if (node.type === 'CallExpression' && node.arguments?.length) {
    const calleeName = node.callee.type === 'Identifier'
      ? node.callee.name
      : (node.callee.type === 'MemberExpression' && node.callee.property?.type === 'Identifier' ? node.callee.property.name : '');
    if (calleeName === 'memo') {
      return unwrapComponentFunction(node.arguments[0]);
    }
  }
  return null;
}

function resolveRelativeTarget(fromRelPath, specifier) {
  if (!specifier || !specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelPath), specifier));
  for (const candidate of [base, `${base}.js`, `${base}.jsx`, `${base}/index.js`, `${base}/index.jsx`]) {
    if (fs.existsSync(path.resolve(candidate)) && fs.statSync(path.resolve(candidate)).isFile()) {
      return candidate;
    }
  }
  return null;
}

function extractObjectLiteralKeys(objExpr) {
  if (!objExpr || objExpr.type !== 'ObjectExpression') return null;
  const keys = new Set();
  for (const prop of objExpr.properties) {
    if (prop.type === 'SpreadElement') return null;
    if (prop.computed) return null;
    if (prop.key?.type === 'Identifier') keys.add(prop.key.name);
    else if (prop.key?.type === 'StringLiteral') keys.add(prop.key.value);
    else return null;
  }
  return keys;
}

function collectObjectBindings(ast) {
  const bindings = new Map();
  function walkObj(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walkObj); return; }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init?.type === 'ObjectExpression') {
      const directKeys = extractObjectLiteralKeys(node.init);
      if (directKeys) {
        const subObjects = new Map();
        for (const prop of node.init.properties) {
          if (prop.type === 'ObjectProperty' && prop.key?.type === 'Identifier' && prop.value?.type === 'ObjectExpression') {
            const subKeys = extractObjectLiteralKeys(prop.value);
            if (subKeys) subObjects.set(prop.key.name, subKeys);
          }
        }
        bindings.set(node.id.name, { keys: directKeys, subObjects });
      }
    }
    for (const k of Object.keys(node)) {
      if (!['type', 'loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(k)) {
        walkObj(node[k]);
      }
    }
  }
  walkObj(ast.program);
  return bindings;
}

function resolveSpreadKeys(expr, objectBindings, exportedFactoryBundles) {
  if (!expr) return null;
  if (expr.type === 'ObjectExpression') return extractObjectLiteralKeys(expr);
  if (expr.type === 'Identifier') {
    if (objectBindings.has(expr.name)) {
      return objectBindings.get(expr.name).keys;
    }
    for (const bundleMap of exportedFactoryBundles.values()) {
      if (bundleMap.has(expr.name)) {
        return bundleMap.get(expr.name);
      }
    }
  }
  if (expr.type === 'MemberExpression' && !expr.computed && expr.property?.type === 'Identifier') {
    if (expr.object?.type === 'Identifier') {
      const localObj = objectBindings.get(expr.object.name);
      if (localObj?.subObjects?.has(expr.property.name)) {
        return localObj.subObjects.get(expr.property.name);
      }
    }
    for (const bundleMap of exportedFactoryBundles.values()) {
      if (bundleMap.has(expr.property.name)) {
        return bundleMap.get(expr.property.name);
      }
    }
  }
  return null;
}

function collectComponentContracts(relPath, ast, exportedComponentProps, exportedFactoryBundles) {
  const localComponentProps = new Map();
  const importTargets = new Map();
  const objectBindings = collectObjectBindings(ast);

  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration') {
      const targetRelPath = resolveRelativeTarget(relPath, stmt.source?.value);
      if (!targetRelPath) continue;
      for (const sp of stmt.specifiers) {
        if (sp.type === 'ImportDefaultSpecifier') {
          importTargets.set(sp.local.name, { targetRelPath, importedName: 'default' });
        } else if (sp.type === 'ImportSpecifier' && sp.imported?.type === 'Identifier') {
          importTargets.set(sp.local.name, { targetRelPath, importedName: sp.imported.name });
        }
      }
    } else if (stmt.type === 'FunctionDeclaration' && stmt.id && /^[A-Z]/.test(stmt.id.name)) {
      const props = extractDirectObjectParamProps(stmt);
      if (props) localComponentProps.set(stmt.id.name, props);
    } else if (stmt.type === 'VariableDeclaration') {
      for (const decl of stmt.declarations) {
        if (decl.id?.type === 'Identifier' && /^[A-Z]/.test(decl.id.name)) {
          const props = extractDirectObjectParamProps(unwrapComponentFunction(decl.init));
          if (props) localComponentProps.set(decl.id.name, props);
        }
      }
    }
  }

  for (const stmt of ast.program.body) {
    if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.declaration?.type === 'FunctionDeclaration' && stmt.declaration.id) {
        const fnName = stmt.declaration.id.name;
        if (/^[A-Z]/.test(fnName)) {
          const props = extractDirectObjectParamProps(stmt.declaration);
          if (props) exportedComponentProps.set(`${relPath}#${fnName}`, props);
        } else if (fnName === 'buildDeskPanelProps') {
          const fnBindings = collectObjectBindings({ program: stmt.declaration.body });
          const bundleMap = new Map();
          for (const [k, v] of fnBindings.entries()) bundleMap.set(k, v.keys);
          exportedFactoryBundles.set(`${relPath}#${fnName}`, bundleMap);
        } else if (fnName === 'buildCreationDeskProps' || fnName === 'buildGalleryWorkspaceProps') {
          const bodyStmts = stmt.declaration.body?.body || [];
          const ret = bodyStmts.find((s) => s.type === 'ReturnStatement' && s.argument?.type === 'ObjectExpression');
          if (ret) {
            const schema = new Map();
            for (const prop of ret.argument.properties) {
              if (prop.type !== 'ObjectProperty' || prop.key?.type !== 'Identifier') continue;
              if (prop.value?.type === 'ObjectExpression') {
                const subKeys = extractObjectLiteralKeys(prop.value);
                if (subKeys) schema.set(prop.key.name, subKeys);
              } else {
                schema.set(prop.key.name, null);
              }
            }
            exportedFactoryBundles.set(`${relPath}#contract:${fnName}`, schema);
          }
        }
      } else if (stmt.declaration?.type === 'VariableDeclaration') {
        for (const decl of stmt.declaration.declarations) {
          if (decl.id?.type === 'Identifier' && /^[A-Z]/.test(decl.id.name)) {
            const props = extractDirectObjectParamProps(unwrapComponentFunction(decl.init));
            if (props) exportedComponentProps.set(`${relPath}#${decl.id.name}`, props);
          }
        }
      } else if (!stmt.source) {
        for (const sp of stmt.specifiers) {
          if (sp.local?.type === 'Identifier' && sp.exported?.type === 'Identifier' && localComponentProps.has(sp.local.name)) {
            exportedComponentProps.set(`${relPath}#${sp.exported.name}`, localComponentProps.get(sp.local.name));
          }
        }
      }
    } else if (stmt.type === 'ExportDefaultDeclaration') {
      if (stmt.declaration?.type === 'Identifier' && localComponentProps.has(stmt.declaration.name)) {
        exportedComponentProps.set(`${relPath}#default`, localComponentProps.get(stmt.declaration.name));
      } else {
        const props = extractDirectObjectParamProps(unwrapComponentFunction(stmt.declaration));
        if (props) exportedComponentProps.set(`${relPath}#default`, props);
      }
    }
  }

  return { localComponentProps, importTargets, objectBindings };
}

const builtinHookNames = new Set([
  'useState', 'useEffect', 'useLayoutEffect', 'useMemo', 'useCallback',
  'useRef', 'useContext', 'useReducer', 'useId', 'useImperativeHandle'
]);

function checkJsxPropsPass(relPath, ast, contractMeta, exportedComponentProps, exportedFactoryBundles) {
  const issues = [];
  const { localComponentProps, importTargets, objectBindings } = contractMeta;
  const builtinReactProps = new Set(['key', 'ref', 'children']);

  function checkHooksTopLevel(node, inConditional = false) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((n) => checkHooksTopLevel(n, inConditional)); return; }
    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && builtinHookNames.has(node.callee.name)) {
      if (inConditional) {
        const line = node.loc?.start.line || 0;
        issues.push(`${relPath}:${line} conditional or looped React hook call "${node.callee.name}"`);
      }
    }
    const entersBranch = ['IfStatement', 'ConditionalExpression', 'SwitchStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'WhileStatement', 'DoWhileStatement', 'LogicalExpression'].includes(node.type);
    const isNestedFunction = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type);
    const nextConditional = isNestedFunction ? false : (inConditional || entersBranch);
    for (const k of Object.keys(node)) {
      if (!['type', 'loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(k)) {
        checkHooksTopLevel(node[k], nextConditional);
      }
    }
  }

  function walkJsx(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walkJsx); return; }
    if (node.type === 'JSXOpeningElement') {
      if (node.name.type === 'JSXIdentifier' && /^[A-Z]/.test(node.name.name)) {
        const compName = node.name.name;
        let allowedProps = null;
        if (importTargets.has(compName)) {
          const imp = importTargets.get(compName);
          allowedProps = exportedComponentProps.get(`${imp.targetRelPath}#${imp.importedName}`) || null;
        } else if (localComponentProps.has(compName)) {
          allowedProps = localComponentProps.get(compName);
        }
        if (allowedProps) {
          for (const attr of node.attributes) {
            if (attr.type === 'JSXAttribute' && attr.name?.type === 'JSXIdentifier') {
              const propName = attr.name.name;
              if (builtinReactProps.has(propName) || propName.startsWith('data-') || propName.startsWith('aria-')) {
                continue;
              }
              if (!allowedProps.has(propName)) {
                const line = attr.loc?.start.line || node.loc?.start.line || 0;
                issues.push(`${relPath}:${line} unknown prop "${propName}" passed to <${compName}>`);
              }
            } else if (attr.type === 'JSXSpreadAttribute') {
              const spreadKeys = resolveSpreadKeys(attr.argument, objectBindings, exportedFactoryBundles);
              if (spreadKeys) {
                for (const propName of spreadKeys) {
                  if (builtinReactProps.has(propName) || propName.startsWith('data-') || propName.startsWith('aria-')) {
                    continue;
                  }
                  if (!allowedProps.has(propName)) {
                    const line = attr.loc?.start.line || node.loc?.start.line || 0;
                    issues.push(`${relPath}:${line} unknown spread prop "${propName}" passed to <${compName}>`);
                  }
                }
              }
            }
          }
        }
      }
      node.attributes.forEach(walkJsx);
      return;
    }
    if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && importTargets.has(node.callee.name)) {
      const imp = importTargets.get(node.callee.name);
      const schema = exportedFactoryBundles.get(`${imp.targetRelPath}#contract:${imp.importedName}`);
      if (schema && node.arguments?.[0]?.type === 'ObjectExpression') {
        const providedGroups = new Set();
        let hasTopSpread = false;
        for (const prop of node.arguments[0].properties) {
          if (prop.type === 'SpreadElement') {
            hasTopSpread = true;
            continue;
          }
          if (prop.type !== 'ObjectProperty' || prop.computed || prop.key?.type !== 'Identifier') continue;
          const groupName = prop.key.name;
          providedGroups.add(groupName);
          const line = prop.loc?.start.line || node.loc?.start.line || 0;
          if (!schema.has(groupName)) {
            issues.push(`${relPath}:${line} unknown group "${groupName}" passed to ${node.callee.name}()`);
            continue;
          }
          const allowedSubKeys = schema.get(groupName);
          if (allowedSubKeys && prop.value?.type === 'ObjectExpression') {
            const providedSubKeys = new Set();
            let hasSubSpread = false;
            for (const subProp of prop.value.properties) {
              if (subProp.type === 'SpreadElement') {
                hasSubSpread = true;
                continue;
              }
              if (subProp.type === 'ObjectProperty' && !subProp.computed && subProp.key?.type === 'Identifier') {
                providedSubKeys.add(subProp.key.name);
                if (!allowedSubKeys.has(subProp.key.name)) {
                  const subLine = subProp.loc?.start.line || line;
                  issues.push(`${relPath}:${subLine} unknown nested key "${groupName}.${subProp.key.name}" passed to ${node.callee.name}()`);
                }
              }
            }
            if (!hasSubSpread) {
              for (const requiredSub of allowedSubKeys) {
                if (!providedSubKeys.has(requiredSub)) {
                  issues.push(`${relPath}:${line} missing nested key "${groupName}.${requiredSub}" passed to ${node.callee.name}()`);
                }
              }
            }
          }
        }
        if (!hasTopSpread) {
          const callLine = node.loc?.start.line || 0;
          for (const requiredGroup of schema.keys()) {
            if (!providedGroups.has(requiredGroup)) {
              issues.push(`${relPath}:${callLine} missing group "${requiredGroup}" passed to ${node.callee.name}()`);
            }
          }
        }
      }
    }
    for (const k of Object.keys(node)) {
      if (!['type', 'loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(k)) {
        walkJsx(node[k]);
      }
    }
  }

  checkHooksTopLevel(ast.program, false);
  walkJsx(ast.program);
  return issues;
}

const checkFile = (relPath) => {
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
  return { ast, issues };
};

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
const exportedComponentProps = new Map();
const exportedFactoryBundles = new Map();
const parsedFiles = [];
const allIssues = [];

for (const relPath of targets) {
  const { ast, issues } = checkFile(relPath);
  allIssues.push(...issues);
  const contractMeta = collectComponentContracts(relPath, ast, exportedComponentProps, exportedFactoryBundles);
  parsedFiles.push({ relPath, ast, contractMeta });
}

for (const { relPath, ast, contractMeta } of parsedFiles) {
  allIssues.push(...checkJsxPropsPass(relPath, ast, contractMeta, exportedComponentProps, exportedFactoryBundles));
}

if (allIssues.length) {
  console.error(`Frontend symbol check failed:\n${allIssues.map((x) => `- ${x}`).join('\n')}`);
  process.exit(1);
}

console.log(`Frontend AST symbol, unused-import, hook-order & JSX props/spread check passed (${targets.length} files, ${exportedComponentProps.size} component prop contracts, 0 issues).`);
