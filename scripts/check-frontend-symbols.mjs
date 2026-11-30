import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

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

const SKIP_AST_KEYS = new Set(['type', 'loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments']);
const CANVAS_PLANE_GROUPS = ['viewportState', 'graphState', 'editorState', 'generationState', 'previewState', 'nodeActions'];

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
    if (prop.type === 'RestElement' || prop.computed) return null;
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
    if (calleeName === 'memo') return unwrapComponentFunction(node.arguments[0]);
  }
  return null;
}

function resolveRelativeTarget(fromRelPath, specifier, sourceMap) {
  if (!specifier || !specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelPath), specifier));
  for (const candidate of [base, `${base}.js`, `${base}.jsx`, `${base}/index.js`, `${base}/index.jsx`]) {
    if (sourceMap) {
      if (sourceMap.has(candidate)) return candidate;
    } else if (fs.existsSync(path.resolve(candidate)) && fs.statSync(path.resolve(candidate)).isFile()) {
      return candidate;
    }
  }
  return null;
}

function extractObjectLiteralKeys(objExpr) {
  if (!objExpr || objExpr.type !== 'ObjectExpression') return null;
  const keys = new Set();
  for (const prop of objExpr.properties) {
    if (prop.type === 'SpreadElement' || prop.computed) return null;
    if (prop.key?.type === 'Identifier') keys.add(prop.key.name);
    else if (prop.key?.type === 'StringLiteral') keys.add(prop.key.value);
    else return null;
  }
  return keys;
}

function extractObjectExpressionBinding(objExpr) {
  const directKeys = extractObjectLiteralKeys(objExpr);
  if (!directKeys) return null;
  const subObjects = new Map();
  for (const prop of objExpr.properties) {
    if (prop.type === 'ObjectProperty' && !prop.computed && prop.key?.type === 'Identifier' && prop.value?.type === 'ObjectExpression') {
      const subKeys = extractObjectLiteralKeys(prop.value);
      if (subKeys) subObjects.set(prop.key.name, subKeys);
    }
  }
  return { keys: directKeys, subObjects, node: objExpr };
}

function collectObjectBindings(ast) {
  const bindings = new Map();
  function walkObj(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walkObj); return; }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init?.type === 'ObjectExpression') {
      const parsed = extractObjectExpressionBinding(node.init);
      if (parsed) bindings.set(node.id.name, parsed);
    }
    for (const k of Object.keys(node)) {
      if (!SKIP_AST_KEYS.has(k)) walkObj(node[k]);
    }
  }
  walkObj(ast.program);
  return bindings;
}

function collectParamDestructuredKeys(paramNode, sourceName, keys) {
  if (!paramNode || paramNode.type !== 'ObjectPattern') return;
  for (const prop of paramNode.properties) {
    if (prop.type === 'ObjectProperty' && !prop.computed && prop.key?.type === 'Identifier' && prop.key.name === sourceName && prop.value?.type === 'ObjectPattern') {
      for (const sub of prop.value.properties) {
        if (sub.type === 'RestElement' || sub.computed) continue;
        if (sub.key?.type === 'Identifier') keys.add(sub.key.name);
      }
    }
  }
}

function collectDestructuredKeysRecursive(node, sourceName, keys, isRoot = true) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((n) => collectDestructuredKeysRecursive(n, sourceName, keys, false)); return; }
  if (!isRoot && (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')) return;
  if (node.type === 'VariableDeclarator' && node.init?.type === 'Identifier' && node.init.name === sourceName && node.id?.type === 'ObjectPattern') {
    for (const prop of node.id.properties) {
      if (prop.type === 'RestElement' || prop.computed) continue;
      if (prop.key?.type === 'Identifier') keys.add(prop.key.name);
    }
  }
  for (const k of Object.keys(node)) {
    if (!SKIP_AST_KEYS.has(k)) collectDestructuredKeysRecursive(node[k], sourceName, keys, false);
  }
}

function extractDestructuredKeysForSource(bodyOrFn, sourceName) {
  const keys = new Set();
  if (Array.isArray(bodyOrFn)) {
    for (const stmt of bodyOrFn) collectDestructuredKeysRecursive(stmt, sourceName, keys, false);
    return keys;
  }
  if (bodyOrFn?.params) {
    for (const p of bodyOrFn.params) collectParamDestructuredKeys(p, sourceName, keys);
  }
  if (bodyOrFn?.body) {
    collectDestructuredKeysRecursive(bodyOrFn.body, sourceName, keys, true);
  }
  return keys;
}

function collectDirectReturnStatements(node, out = [], isRoot = true) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => collectDirectReturnStatements(n, out, false)); return out; }
  if (!isRoot && (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression')) return out;
  if (node.type === 'ReturnStatement') { out.push(node); return out; }
  for (const k of Object.keys(node)) {
    if (!SKIP_AST_KEYS.has(k)) collectDirectReturnStatements(node[k], out, false);
  }
  return out;
}

function collectReassignedVarsInNode(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => collectReassignedVarsInNode(n, out)); return out; }
  if (node.type === 'AssignmentExpression' && node.left?.type === 'Identifier') out.add(node.left.name);
  else if (node.type === 'UpdateExpression' && node.argument?.type === 'Identifier') out.add(node.argument.name);
  for (const k of Object.keys(node)) {
    if (!SKIP_AST_KEYS.has(k)) collectReassignedVarsInNode(node[k], out);
  }
  return out;
}

function populateScopeBindingsFromStmts(stmts, scopeMap, reassignedVars) {
  if (!Array.isArray(stmts)) return;
  for (const st of stmts) {
    if (!st) continue;
    let decls = null;
    let kind = '';
    if (st.type === 'VariableDeclaration') { decls = st.declarations; kind = st.kind; }
    else if (st.type === 'ExportNamedDeclaration' && st.declaration?.type === 'VariableDeclaration') {
      decls = st.declaration.declarations; kind = st.declaration.kind;
    } else if (st.type === 'FunctionDeclaration' && st.id) {
      scopeMap.set(st.id.name, null);
    }
    if (decls) {
      for (const decl of decls) {
        if (decl.id?.type === 'Identifier') {
          const parsed = kind === 'const' && !reassignedVars.has(decl.id.name) && decl.init?.type === 'ObjectExpression'
            ? extractObjectExpressionBinding(decl.init)
            : null;
          scopeMap.set(decl.id.name, parsed);
        } else {
          const names = new Set();
          collectPatternBindings(decl.id, names);
          for (const n of names) scopeMap.set(n, null);
        }
      }
    }
  }
}

function resolveSpreadKeys(expr, resolveObjBinding, factoryVarBundles) {
  if (!expr) return null;
  if (expr.type === 'ObjectExpression') return extractObjectLiteralKeys(expr);
  if (expr.type === 'Identifier') {
    const obj = resolveObjBinding(expr.name);
    if (obj) return obj.keys;
    if (factoryVarBundles.has(expr.name)) {
      const entry = factoryVarBundles.get(expr.name);
      if (entry instanceof Set) return entry;
      if (entry instanceof Map) return new Set(entry.keys());
    }
  }
  if (expr.type === 'MemberExpression' && !expr.computed && expr.property?.type === 'Identifier' && expr.object?.type === 'Identifier') {
    const localObj = resolveObjBinding(expr.object.name);
    if (localObj?.subObjects?.has(expr.property.name)) {
      return localObj.subObjects.get(expr.property.name);
    }
    const factoryBundles = factoryVarBundles.get(expr.object.name);
    if (factoryBundles instanceof Map && factoryBundles.has(expr.property.name)) {
      return factoryBundles.get(expr.property.name);
    }
  }
  return null;
}

function resolveStaticObjectEntry(expr, resolveObjBinding) {
  if (!expr) return null;
  if (expr.type === 'ObjectExpression') return extractObjectExpressionBinding(expr);
  if (expr.type === 'Identifier') return resolveObjBinding(expr.name);
  return null;
}

function collectComponentContracts(relPath, ast, exportedComponentProps, exportedFactoryBundles, sourceMap) {
  const localComponentProps = new Map();
  const localComponentFns = new Map();
  const importTargets = new Map();
  const namespaceTargets = new Map();
  const selfFactoryTargets = new Map();
  const objectBindings = collectObjectBindings(ast);
  const localFactoryReturnTargets = new Map();
  const contractIssues = [];

  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration') {
      const targetRelPath = resolveRelativeTarget(relPath, stmt.source?.value, sourceMap);
      if (!targetRelPath) continue;
      for (const sp of stmt.specifiers) {
        if (sp.type === 'ImportDefaultSpecifier') {
          importTargets.set(sp.local.name, { targetRelPath, importedName: 'default' });
        } else if (sp.type === 'ImportNamespaceSpecifier') {
          namespaceTargets.set(sp.local.name, targetRelPath);
        } else if (sp.type === 'ImportSpecifier' && sp.imported?.type === 'Identifier') {
          importTargets.set(sp.local.name, { targetRelPath, importedName: sp.imported.name });
        }
      }
    } else if (stmt.type === 'FunctionDeclaration' && stmt.id && /^[A-Z]/.test(stmt.id.name)) {
      localComponentFns.set(stmt.id.name, stmt);
      const props = extractDirectObjectParamProps(stmt);
      if (props) localComponentProps.set(stmt.id.name, props);
    } else if (stmt.type === 'VariableDeclaration') {
      for (const decl of stmt.declaration?.declarations || stmt.declarations) {
        if (decl.id?.type === 'Identifier' && /^[A-Z]/.test(decl.id.name)) {
          const unwrapped = unwrapComponentFunction(decl.init);
          if (unwrapped) localComponentFns.set(decl.id.name, unwrapped);
          const props = extractDirectObjectParamProps(unwrapped);
          if (props) localComponentProps.set(decl.id.name, props);
        }
      }
    }
  }

  function registerCanvasPlaneContract(fnNode, line) {
    const schema = new Map();
    for (const g of CANVAS_PLANE_GROUPS) {
      const keys = extractDestructuredKeysForSource(fnNode, g);
      if (keys.size) {
        schema.set(g, keys);
      } else {
        contractIssues.push(`${relPath}:${line} CanvasPlane is missing destructured domain group "${g}"`);
      }
    }
    exportedFactoryBundles.set(`${relPath}#contract:CanvasPlane`, schema);
  }

  for (const stmt of ast.program.body) {
    if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.declaration?.type === 'FunctionDeclaration' && stmt.declaration.id) {
        const fnNode = stmt.declaration;
        const fnName = fnNode.id.name;
        const bodyStmts = fnNode.body?.body || [];
        if (/^[A-Z]/.test(fnName)) {
          const props = extractDirectObjectParamProps(fnNode);
          if (props) exportedComponentProps.set(`${relPath}#${fnName}`, props);
          if (fnName === 'CanvasPlane') {
            registerCanvasPlaneContract(fnNode, fnNode.loc?.start.line || 0);
          }
        } else if (fnName === 'buildDeskPanelProps') {
          selfFactoryTargets.set(fnName, { targetRelPath: relPath, importedName: fnName });
          const topParamKeys = extractDirectObjectParamProps(fnNode);
          if (topParamKeys) {
            exportedFactoryBundles.set(`${relPath}#topContract:${fnName}`, topParamKeys);
          }
          const fnBindings = collectObjectBindings({ program: fnNode.body });
          const bundleMap = new Map();
          for (const [k, v] of fnBindings.entries()) bundleMap.set(k, v.keys);
          exportedFactoryBundles.set(`${relPath}#${fnName}`, bundleMap);

          const derivedKeys = extractDestructuredKeysForSource(fnNode, 'derived');
          if (derivedKeys.size) {
            exportedFactoryBundles.set(`${relPath}#derivedContract:${fnName}`, derivedKeys);
          }
          if (fnBindings.has('canvasPlaneProps')) {
            exportedFactoryBundles.set(`${relPath}#canvasPlaneProduced:${fnName}`, fnBindings.get('canvasPlaneProps').subObjects);
          } else {
            contractIssues.push(`${relPath}:${fnNode.loc?.start.line || 0} buildDeskPanelProps must define a static canvasPlaneProps object literal`);
          }
        } else if (fnName === 'buildCreationDeskProps' || fnName === 'buildGalleryWorkspaceProps') {
          selfFactoryTargets.set(fnName, { targetRelPath: relPath, importedName: fnName });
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
        } else if (fnName === 'useDeskViewModels') {
          let panelVarName = '';
          let panelCalleeSource = 'buildDeskPanelProps';
          for (const s of bodyStmts) {
            if (s.type !== 'VariableDeclaration') continue;
            for (const d of s.declarations) {
              if (d.id?.type !== 'Identifier' || d.init?.type !== 'CallExpression') continue;
              const callee = d.init.callee;
              const isDirect = callee?.type === 'Identifier' && callee.name === 'buildDeskPanelProps';
              const isMember = callee?.type === 'MemberExpression' && !callee.computed && callee.property?.type === 'Identifier' && callee.property.name === 'buildDeskPanelProps';
              if (isDirect || isMember) {
                panelVarName = d.id.name;
                panelCalleeSource = isMember ? `${callee.object.name}.buildDeskPanelProps` : 'buildDeskPanelProps';
                break;
              }
            }
            if (panelVarName) break;
          }
          const returns = collectDirectReturnStatements(fnNode.body);
          if (!panelVarName || !returns.length) {
            contractIssues.push(`${relPath}:${fnNode.loc?.start.line || 0} useDeskViewModels must assign buildDeskPanelProps() and return an object literal`);
          } else {
            const vmReturnKeys = new Set();
            for (const ret of returns) {
              if (ret.argument?.type !== 'ObjectExpression') {
                contractIssues.push(`${relPath}:${ret.loc?.start.line || 0} useDeskViewModels return must be an object literal spreading ...${panelVarName}`);
                continue;
              }
              const hasSpread = ret.argument.properties.some(
                (p) => p.type === 'SpreadElement' && p.argument?.type === 'Identifier' && p.argument.name === panelVarName
              );
              if (!hasSpread) {
                contractIssues.push(`${relPath}:${ret.loc?.start.line || 0} useDeskViewModels return must spread ...${panelVarName}`);
              }
              for (const p of ret.argument.properties) {
                if (p.type === 'ObjectProperty' && !p.computed && p.key?.type === 'Identifier') vmReturnKeys.add(p.key.name);
              }
            }
            localFactoryReturnTargets.set(fnName, { spreadVar: panelVarName, sourceCallee: panelCalleeSource });
            exportedFactoryBundles.set(`${relPath}#returnKeys:${fnName}`, vmReturnKeys);
          }
        }
      } else if (stmt.declaration?.type === 'VariableDeclaration') {
        for (const decl of stmt.declaration.declarations) {
          if (decl.id?.type === 'Identifier' && /^[A-Z]/.test(decl.id.name)) {
            const fnNode = unwrapComponentFunction(decl.init);
            const props = extractDirectObjectParamProps(fnNode);
            if (props) exportedComponentProps.set(`${relPath}#${decl.id.name}`, props);
            if (decl.id.name === 'CanvasPlane' && fnNode) {
              registerCanvasPlaneContract(fnNode, decl.loc?.start.line || 0);
            }
          }
        }
      } else if (!stmt.source) {
        for (const sp of stmt.specifiers) {
          if (sp.local?.type === 'Identifier' && sp.exported?.type === 'Identifier') {
            if (localComponentProps.has(sp.local.name)) {
              exportedComponentProps.set(`${relPath}#${sp.exported.name}`, localComponentProps.get(sp.local.name));
            }
            if (sp.exported.name === 'CanvasPlane' && localComponentFns.has(sp.local.name)) {
              registerCanvasPlaneContract(localComponentFns.get(sp.local.name), sp.loc?.start.line || 0);
            }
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

  return { localComponentProps, importTargets, namespaceTargets, selfFactoryTargets, objectBindings, localFactoryReturnTargets, issues: contractIssues };
}

function linkFactorySpreads(parsedFiles, exportedFactoryBundles) {
  for (const { relPath, contractMeta } of parsedFiles) {
    for (const [fnName, meta] of contractMeta.localFactoryReturnTargets.entries()) {
      const imp = contractMeta.importTargets.get(meta.sourceCallee);
      if (!imp) continue;
      const upstreamBundles = exportedFactoryBundles.get(`${imp.targetRelPath}#${imp.importedName}`);
      if (!(upstreamBundles instanceof Map)) continue;
      const combined = new Map(upstreamBundles);
      const extraKeys = exportedFactoryBundles.get(`${relPath}#returnKeys:${fnName}`);
      if (extraKeys instanceof Set) {
        for (const k of extraKeys) combined.set(k, new Set([k]));
      }
      exportedFactoryBundles.set(`${relPath}#${fnName}`, combined);
    }
  }
}

function collectFactoryVarBindings(ast, importTargets, exportedFactoryBundles) {
  const bindings = new Map();
  const helperReturnsFactory = new Map();

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      if (node.init.type === 'ArrowFunctionExpression' && node.init.body?.type === 'CallExpression' && node.init.body.callee?.type === 'Identifier') {
        const innerImp = importTargets.get(node.init.body.callee.name);
        if (innerImp) {
          const contractSchema = exportedFactoryBundles.get(`${innerImp.targetRelPath}#contract:${innerImp.importedName}`);
          if (contractSchema instanceof Map) helperReturnsFactory.set(node.id.name, new Set(contractSchema.keys()));
        }
      } else if (node.init.type === 'CallExpression' && node.init.callee?.type === 'Identifier') {
        const calleeName = node.init.callee.name;
        if (importTargets.has(calleeName)) {
          const imp = importTargets.get(calleeName);
          const bundleMap = exportedFactoryBundles.get(`${imp.targetRelPath}#${imp.importedName}`);
          if (bundleMap instanceof Map) {
            bindings.set(node.id.name, bundleMap);
          } else {
            const contractSchema = exportedFactoryBundles.get(`${imp.targetRelPath}#contract:${imp.importedName}`);
            if (contractSchema instanceof Map) bindings.set(node.id.name, new Set(contractSchema.keys()));
          }
        } else if (helperReturnsFactory.has(calleeName)) {
          bindings.set(node.id.name, helperReturnsFactory.get(calleeName));
        }
      }
    }
    for (const k of Object.keys(node)) {
      if (!SKIP_AST_KEYS.has(k)) walk(node[k]);
    }
  }
  walk(ast.program);
  return bindings;
}

const builtinHookNames = new Set([
  'useState', 'useEffect', 'useLayoutEffect', 'useMemo', 'useCallback',
  'useRef', 'useContext', 'useReducer', 'useId', 'useImperativeHandle'
]);

function checkJsxPropsPass(relPath, ast, contractMeta, exportedComponentProps, exportedFactoryBundles) {
  const issues = [];
  const { localComponentProps, importTargets, namespaceTargets, selfFactoryTargets } = contractMeta;
  const factoryVarBindings = collectFactoryVarBindings(ast, importTargets, exportedFactoryBundles);
  const builtinReactProps = new Set(['key', 'ref', 'children']);
  const reassignedVars = collectReassignedVarsInNode(ast.program);
  const scopeStack = [];
  const resolveObjBinding = (name) => {
    for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
      if (scopeStack[i].has(name)) return scopeStack[i].get(name);
    }
    return null;
  };
  const resolveCallContractTarget = (callee) => {
    if (callee?.type === 'Identifier') {
      return importTargets.get(callee.name) || selfFactoryTargets.get(callee.name) || null;
    }
    if (callee?.type === 'MemberExpression' && !callee.computed && callee.object?.type === 'Identifier' && callee.property?.type === 'Identifier') {
      const nsRelPath = namespaceTargets.get(callee.object.name);
      if (nsRelPath) return { targetRelPath: nsRelPath, importedName: callee.property.name };
    }
    return null;
  };
  const callDisplayName = (callee) => {
    if (callee?.type === 'Identifier') return callee.name;
    if (callee?.type === 'MemberExpression' && callee.object?.type === 'Identifier' && callee.property?.type === 'Identifier') {
      return `${callee.object.name}.${callee.property.name}`;
    }
    return 'factory';
  };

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
      if (!SKIP_AST_KEYS.has(k)) checkHooksTopLevel(node[k], nextConditional);
    }
  }

  function walkJsx(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walkJsx); return; }

    let pushedScope = false;
    if (node.type === 'Program') {
      const s = new Map();
      populateScopeBindingsFromStmts(node.body, s, reassignedVars);
      scopeStack.push(s);
      pushedScope = true;
    } else if (node.type === 'BlockStatement') {
      const s = new Map();
      populateScopeBindingsFromStmts(node.body, s, reassignedVars);
      scopeStack.push(s);
      pushedScope = true;
    } else if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
      const s = new Map();
      const paramNames = new Set();
      (node.params || []).forEach((p) => collectPatternBindings(p, paramNames));
      for (const pn of paramNames) s.set(pn, null);
      scopeStack.push(s);
      pushedScope = true;
    } else if (node.type === 'CatchClause' && node.param) {
      const s = new Map();
      const paramNames = new Set();
      collectPatternBindings(node.param, paramNames);
      for (const pn of paramNames) s.set(pn, null);
      scopeStack.push(s);
      pushedScope = true;
    }

    try {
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
              if (builtinReactProps.has(propName) || propName.startsWith('data-') || propName.startsWith('aria-')) continue;
              if (!allowedProps.has(propName)) {
                const line = attr.loc?.start.line || node.loc?.start.line || 0;
                issues.push(`${relPath}:${line} unknown prop "${propName}" passed to <${compName}>`);
              }
            } else if (attr.type === 'JSXSpreadAttribute') {
              const spreadKeys = resolveSpreadKeys(attr.argument, resolveObjBinding, factoryVarBindings);
              if (spreadKeys) {
                for (const propName of spreadKeys) {
                  if (builtinReactProps.has(propName) || propName.startsWith('data-') || propName.startsWith('aria-')) continue;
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

    if (node.type === 'CallExpression') {
      const imp = resolveCallContractTarget(node.callee);
      const calleeLabel = callDisplayName(node.callee);
      if (imp) {
        const schema = exportedFactoryBundles.get(`${imp.targetRelPath}#contract:${imp.importedName}`);
        const callLine = node.loc?.start.line || 0;
        if (schema) {
          const topObj = resolveStaticObjectEntry(node.arguments?.[0], resolveObjBinding);
          if (!topObj) {
            issues.push(`${relPath}:${callLine} non-static argument passed to contract factory ${calleeLabel}()`);
          } else {
            const providedGroups = new Set();
            for (const prop of topObj.node.properties) {
              if (prop.type === 'SpreadElement') {
                issues.push(`${relPath}:${prop.loc?.start.line || callLine} unexpected spread inside contract factory ${calleeLabel}()`);
                continue;
              }
              if (prop.type !== 'ObjectProperty' || prop.computed || prop.key?.type !== 'Identifier') continue;
              const groupName = prop.key.name;
              providedGroups.add(groupName);
              const line = prop.loc?.start.line || callLine;
              if (!schema.has(groupName)) {
                issues.push(`${relPath}:${line} unknown group "${groupName}" passed to ${calleeLabel}()`);
                continue;
              }
              const allowedSubKeys = schema.get(groupName);
              if (allowedSubKeys) {
                const subObj = resolveStaticObjectEntry(prop.value, resolveObjBinding);
                if (!subObj) {
                  issues.push(`${relPath}:${line} non-static domain group "${groupName}" passed to ${calleeLabel}()`);
                  continue;
                }
                const providedSubKeys = new Set();
                for (const subProp of subObj.node.properties) {
                  if (subProp.type === 'SpreadElement') {
                    issues.push(`${relPath}:${subProp.loc?.start.line || line} unexpected spread inside domain group "${groupName}" passed to ${calleeLabel}()`);
                    continue;
                  }
                  if (subProp.type === 'ObjectProperty' && !subProp.computed && subProp.key?.type === 'Identifier') {
                    providedSubKeys.add(subProp.key.name);
                    if (!allowedSubKeys.has(subProp.key.name)) {
                      const subLine = subProp.loc?.start.line || line;
                      issues.push(`${relPath}:${subLine} unknown nested key "${groupName}.${subProp.key.name}" passed to ${calleeLabel}()`);
                    }
                  }
                }
                for (const requiredSub of allowedSubKeys) {
                  if (!providedSubKeys.has(requiredSub)) {
                    issues.push(`${relPath}:${line} missing nested key "${groupName}.${requiredSub}" passed to ${calleeLabel}()`);
                  }
                }
              }
            }
            for (const requiredGroup of schema.keys()) {
              if (!providedGroups.has(requiredGroup)) {
                issues.push(`${relPath}:${callLine} missing group "${requiredGroup}" passed to ${calleeLabel}()`);
              }
            }
          }
        }

        const topSchema = exportedFactoryBundles.get(`${imp.targetRelPath}#topContract:${imp.importedName}`);
        const derivedSchema = exportedFactoryBundles.get(`${imp.targetRelPath}#derivedContract:${imp.importedName}`);
        if (topSchema || derivedSchema) {
          const topObj = resolveStaticObjectEntry(node.arguments?.[0], resolveObjBinding);
          if (!topObj) {
            issues.push(`${relPath}:${callLine} non-static argument passed to ${calleeLabel}()`);
          } else {
            if (topObj.node.properties.some((p) => p.type === 'SpreadElement')) {
              issues.push(`${relPath}:${callLine} unexpected spread passed to ${calleeLabel}()`);
            }
            if (topSchema) {
              for (const k of topObj.keys) {
                if (!topSchema.has(k)) issues.push(`${relPath}:${callLine} unknown top-level prop "${k}" passed to ${calleeLabel}()`);
              }
              for (const reqTop of topSchema) {
                if (!topObj.keys.has(reqTop)) issues.push(`${relPath}:${callLine} missing top-level prop "${reqTop}" passed to ${calleeLabel}()`);
              }
            }
            if (derivedSchema) {
              const derivedProp = topObj.node.properties.find((p) => p.type === 'ObjectProperty' && !p.computed && p.key?.type === 'Identifier' && p.key.name === 'derived');
              if (!derivedProp) {
                issues.push(`${relPath}:${callLine} missing "derived" bundle passed to ${calleeLabel}()`);
              } else {
                const line = derivedProp.loc?.start.line || callLine;
                const derivedObj = resolveStaticObjectEntry(derivedProp.value, resolveObjBinding);
                if (!derivedObj) {
                  issues.push(`${relPath}:${line} non-static derived bundle passed to ${calleeLabel}()`);
                } else {
                  const providedDerived = derivedObj.keys;
                  for (const key of providedDerived) {
                    if (!derivedSchema.has(key)) issues.push(`${relPath}:${line} unknown key "derived.${key}" passed to ${calleeLabel}()`);
                  }
                  for (const reqKey of derivedSchema) {
                    if (!providedDerived.has(reqKey)) issues.push(`${relPath}:${line} missing key "derived.${reqKey}" passed to ${calleeLabel}()`);
                  }
                }
              }
            }
          }
        }
      }
    }

    for (const k of Object.keys(node)) {
      if (!SKIP_AST_KEYS.has(k)) walkJsx(node[k]);
    }
    } finally {
      if (pushedScope) scopeStack.pop();
    }
  }

  checkHooksTopLevel(ast.program, false);
  walkJsx(ast.program);
  return issues;
}

const checkFile = (relPath, sourceMap) => {
  const code = sourceMap ? sourceMap.get(relPath) : fs.readFileSync(path.resolve(relPath), 'utf8');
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
      if (!SKIP_AST_KEYS.has(k)) walk(node[k], node);
    }
  }

  walk(ast.program, null);

  const issues = [];
  for (const [name, line] of unresolved.entries()) issues.push(`${relPath}:${line} undeclared identifier "${name}"`);
  for (const [name, line] of importedLocals.entries()) {
    if (name === 'React') continue;
    if (!usedNames.has(name)) issues.push(`${relPath}:${line} unused import "${name}"`);
  }
  return { ast, issues };
};

function collectTargets(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTargets(fullPath, out);
    else if (/\.(js|jsx)$/.test(entry.name) && !/\.(test|contract)\./.test(entry.name)) {
      out.push(path.relative(process.cwd(), fullPath).replaceAll(path.sep, '/'));
    }
  }
  return out;
}

export function analyzeFrontendSources({ targets, sourceMap = null }) {
  const exportedComponentProps = new Map();
  const exportedFactoryBundles = new Map();
  const parsedFiles = [];
  const allIssues = [];

  for (const relPath of targets) {
    const { ast, issues } = checkFile(relPath, sourceMap);
    allIssues.push(...issues);
    const contractMeta = collectComponentContracts(relPath, ast, exportedComponentProps, exportedFactoryBundles, sourceMap);
    allIssues.push(...contractMeta.issues);
    parsedFiles.push({ relPath, ast, contractMeta });
  }

  linkFactorySpreads(parsedFiles, exportedFactoryBundles);

  const canvasPlaneSchema = exportedFactoryBundles.get('src/studio/components/CanvasPlane.jsx#contract:CanvasPlane')
    || [...exportedFactoryBundles.entries()].find(([k]) => k.endsWith('#contract:CanvasPlane'))?.[1];
  const canvasPlaneProduced = exportedFactoryBundles.get('src/studio/hooks/useDeskPanelProps.js#canvasPlaneProduced:buildDeskPanelProps')
    || [...exportedFactoryBundles.entries()].find(([k]) => k.endsWith('#canvasPlaneProduced:buildDeskPanelProps'))?.[1];
  if (canvasPlaneSchema instanceof Map && canvasPlaneProduced instanceof Map) {
    for (const group of CANVAS_PLANE_GROUPS) {
      const expected = canvasPlaneSchema.get(group) || new Set();
      const actual = canvasPlaneProduced.get(group) || new Set();
      for (const k of actual) {
        if (!expected.has(k)) allIssues.push(`src/studio/hooks/useDeskPanelProps.js unknown canvasPlaneProps key "${group}.${k}" not consumed by CanvasPlane`);
      }
      for (const k of expected) {
        if (!actual.has(k)) allIssues.push(`src/studio/hooks/useDeskPanelProps.js missing canvasPlaneProps key "${group}.${k}" required by CanvasPlane`);
      }
    }
  }

  for (const { relPath, ast, contractMeta } of parsedFiles) {
    allIssues.push(...checkJsxPropsPass(relPath, ast, contractMeta, exportedComponentProps, exportedFactoryBundles));
  }

  return { issues: allIssues, targetCount: targets.length, contractCount: exportedComponentProps.size };
}

export function checkFrontendSourcesInMemory(fileEntries) {
  const sourceMap = new Map(Object.entries(fileEntries));
  const targets = [...sourceMap.keys()].sort();
  return analyzeFrontendSources({ targets, sourceMap });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const targets = collectTargets('src').sort();
  const result = analyzeFrontendSources({ targets });
  if (result.issues.length) {
    console.error(`Frontend symbol check failed:\n${result.issues.map((x) => `- ${x}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`Frontend AST symbol, unused-import, hook-order & JSX props/spread check passed (${result.targetCount} files, ${result.contractCount} component prop contracts, 0 issues).`);
}
