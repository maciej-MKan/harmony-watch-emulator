import { parseExpression } from '@babel/parser';
import _generate from '@babel/generator';
import * as t from '@babel/types';
import _traverse from '@babel/traverse';
import { ElementType, parseDocument } from 'htmlparser2';
import type { ChildNode, Element } from 'domhandler';
import { convertDeclaration, convertValue, type Warn } from './css.js';

// Te dwa pakiety są w CommonJS i pod ESM trafiają do pola default.
const traverse = ((_traverse as any).default ?? _traverse) as typeof import('@babel/traverse').default;
const generate = ((_generate as any).default ?? _generate) as typeof import('@babel/generator').default;

const GLOBALS = new Set(['undefined', 'NaN', 'Infinity', 'Math', 'Date', 'JSON', 'Object', 'Array', 'String', 'Number',
  'Boolean', 'RegExp', 'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'decodeURI', 'encodeURI', 'decodeURIComponent',
  'encodeURIComponent', 'console', 'evt', '$event']);
const RESERVED = new Set(['show', 'if', 'for', 'else', 'elif', 'tid', 'ref']);

type Locals = ReadonlySet<string>;
interface Code { code: string; dynamic: boolean }

/** Tłumaczy wyrażenie HML: wolne identyfikatory stają się polami `_vm`. */
function expression(source: string, locals: Locals, warn: Warn): Code {
  let ast: t.Expression;
  try {
    ast = parseExpression(source.trim());
  } catch (e) {
    throw new Error(`cannot parse expression \`${source.trim()}\`: ${(e as Error).message}`);
  }
  const file = t.file(t.program([t.expressionStatement(ast)]));
  let outside = false, i18n = false, usesLocal = false;
  traverse(file, {
    ThisExpression(p) { p.replaceWith(t.identifier('_vm')); outside = true; p.skip(); },
    Identifier(p) {
      if (!p.isReferencedIdentifier() || p.node.name === '_vm') return;
      const { name } = p.node;
      if (locals.has(name)) { usesLocal = true; return; }
      if (GLOBALS.has(name) || p.scope.hasBinding(name, true)) return;
      if (RESERVED.has(name)) warn(`\`${name}\` is a reserved word, the official compiler rejects it as a variable name`);
      const inI18n = !!p.findParent((q) => q.isCallExpression() && t.isMemberExpression(q.node.callee)
        && t.isIdentifier(q.node.callee.property) && /^\$tc?$/.test(q.node.callee.property.name))
        || (t.isCallExpression(p.parent) && p.parent.callee === p.node && /^\$tc?$/.test(name));
      if (inI18n) i18n = true; else outside = true;
      if (t.isObjectProperty(p.parent) && p.parent.shorthand) p.parent.shorthand = false;
      p.replaceWith(t.memberExpression(t.identifier('_vm'), t.identifier(name)));
      p.skip();
    },
  });
  const code = generate(file, { compact: true }).code.replace(/;$/, '');
  // Tłumaczenia są liczone raz przy renderowaniu, tak jak w oficjalnym kompilatorze.
  return { code, dynamic: !(i18n && !outside && !usesLocal) };
}

const BINDING = /\{\{([\s\S]+?)\}\}/g;

/** Wartość atrybutu lub tekstu; null oznacza zwykły napis bez wiązań. */
function binding(text: string, locals: Locals, warn: Warn): string | null {
  const parts: Code[] = [];
  let last = 0, found = false;
  const literal = (s: string) => { if (s) parts.push({ code: JSON.stringify(s), dynamic: false }); };
  for (const m of text.matchAll(BINDING)) {
    found = true;
    literal(text.slice(last, m.index));
    const e = expression(m[1], locals, warn);
    parts.push({ code: `(${e.code})`, dynamic: e.dynamic });
    last = m.index + m[0].length;
  }
  if (!found) return null;
  literal(text.slice(last));
  const code = parts.length === 1 ? parts[0].code : `""+${parts.map((p) => p.code).join('+')}`;
  return parts.some((p) => p.dynamic) ? `function(){return ${code}}` : code;
}

function handler(text: string, locals: Locals, warn: Warn): string {
  const source = /^\s*\{\{([\s\S]+)\}\}\s*$/.exec(text)?.[1] ?? text;
  const { code } = expression(source, locals, warn);
  const ast = parseExpression(source.trim());
  if (!t.isCallExpression(ast)) return code;
  return `function(evt){${ast.arguments.length ? code.replace(/\)$/, ',evt)') : code.replace(/\(\)$/, '(evt)')}}`;
}

const isElement = (n: ChildNode): n is Element => n.type === ElementType.Tag;

export function compileHml(source: string, warnRaw: Warn): string {
  const doc = parseDocument(source, { recognizeSelfClosing: true, lowerCaseTags: true, lowerCaseAttributeNames: false, withStartIndices: true });
  const lineAt = (n: ChildNode) => source.slice(0, n.startIndex ?? 0).split('\n').length;

  const conditionOf = (node: Element, name: string, locals: Locals, warn: Warn) => {
    const text = node.attribs[name];
    const inner = /^\s*\{\{([\s\S]+)\}\}\s*$/.exec(text)?.[1] ?? text;
    return expression(inner, locals, warn).code;
  };

  const children = (nodes: ChildNode[], locals: Locals): string[] => {
    const out: string[] = [];
    let chain: string[] = [];
    for (const node of nodes) {
      if (!isElement(node)) continue;
      const warn: Warn = (m) => warnRaw(m, lineAt(node));
      try {
        const a = node.attribs;
        if ('if' in a) {
          chain = [conditionOf(node, 'if', locals, warn)];
          if ('for' in a) {
            warn('`if` and `for` on one element are rejected by the official compiler');
            out.push(repeat(node, locals, warn, chain[0]));
          } else {
            out.push(`_i(function(){return ${chain[0]}},function(){return ${element(node, locals, warn)}})`);
          }
        } else if ('elif' in a || 'else' in a) {
          if (!chain.length) throw new Error('`elif`/`else` without a preceding `if`');
          const negated = chain.map((c) => `!(${c})`);
          if ('elif' in a) {
            const own = conditionOf(node, 'elif', locals, warn);
            chain.push(own);
            negated.unshift(`(${own})`);
          } else {
            chain = [];
          }
          out.push(`_i(function(){return ${negated.join('&&')}},function(){return ${element(node, locals, warn)}})`);
        } else {
          chain = [];
          out.push('for' in a ? repeat(node, locals, warn) : element(node, locals, warn));
        }
      } catch (e) {
        throw Object.assign(e as Error, { line: (e as { line?: number }).line ?? lineAt(node) });
      }
    }
    return out;
  };

  const repeat = (node: Element, locals: Locals, warn: Warn, condition?: string): string => {
    const text = (/^\s*\{\{([\s\S]+)\}\}\s*$/.exec(node.attribs.for)?.[1] ?? node.attribs.for).trim();
    const m = /^(?:\(\s*([\w$]+)\s*,\s*([\w$]+)\s*\)|([\w$]+))\s+in\s+([\s\S]+)$/.exec(text);
    const index = m?.[1] ?? '$idx', item = m?.[2] ?? m?.[3] ?? '$item';
    const list = expression(m?.[4] ?? text, locals, warn).code;
    const inner = new Set([...locals, index, item]);
    const tid = node.attribs.tid;
    const key = tid ? (tid.startsWith('$') ? tid : `${item}.${tid}`) : null;
    const body = element(node, inner, warn, key);
    return `_l(function(){return ${list}},function(${item},${index}){return ${condition
      ? `_i(function(){return ${condition}},function(){return ${body}})` : body}})`;
  };

  const element = (node: Element, locals: Locals, warn: Warn, key: string | null = null): string => {
    const attrs: string[] = [], bubble: string[] = [], caught: string[] = [], fixed: string[] = [], dynamic: string[] = [];
    let cls = '';
    const put = (list: string[], k: string, v: string) => list.push(`${JSON.stringify(k)}:${v}`);
    for (const [name, value] of Object.entries(node.attribs)) {
      if (['if', 'elif', 'else', 'for', 'tid'].includes(name)) continue;
      const event = /^(on:|on|@|grab:|catch:)([a-z]+)(?:\.\w+)?$/i.exec(name);
      if (event) {
        const target = /^(grab|catch):/.test(event[1]) ? caught : bubble;
        put(target, event[2].toLowerCase(), handler(value, locals, warn));
      } else if (name === 'class') {
        const bound = binding(value, locals, warn);
        if (bound) warn('data binding in `class` is rejected by the official compiler, bind `style` instead');
        cls = bound ? `dynamicClass:function(){return String(${bound.startsWith('function') ? `(${bound})()` : bound}).split(/\\s+/)}`
          : `staticClass:${JSON.stringify(value.trim().split(/\s+/).filter(Boolean))}`;
      } else if (name === 'style') {
        // Średnik wewnątrz {{ }} nie kończy deklaracji.
        for (const decl of value.match(/(?:\{\{[\s\S]*?\}\}|[^;])+/g) ?? []) {
          const cut = decl.indexOf(':');
          if (cut < 0) {
            if (decl.trim()) warn(`\`${decl.trim()}\` in style is not a "name: value" pair`);
            continue;
          }
          const prop = decl.slice(0, cut).trim(), raw = decl.slice(cut + 1).trim();
          const bound = binding(raw, locals, warn);
          if (bound) {
            put(dynamic, prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()), bound);
          } else {
            for (const [k, v] of Object.entries(convertDeclaration(prop, raw, warn))) put(fixed, k, JSON.stringify(v));
          }
        }
      } else {
        put(attrs, name, binding(value, locals, warn) ?? JSON.stringify(name === 'value' ? value : convertValue(value)));
      }
    }
    const text = node.children.filter((c) => c.type === ElementType.Text).map((c) => (c as { data: string }).data).join('').trim();
    if (text) {
      if (['text', 'option', 'marquee', 'button', 'span', 'a'].includes(node.name)) {
        put(attrs, 'value', binding(text, locals, warn) ?? JSON.stringify(text));
      } else {
        warn(`text directly inside <${node.name}> is not displayed, wrap it in <text>`);
      }
    }
    const options = [
      attrs.length && `attrs:{${attrs}}`, cls, fixed.length && `staticStyle:{${fixed}}`, dynamic.length && `dynamicStyle:{${dynamic}}`,
      bubble.length && `onBubbleEvents:{${bubble}}`, caught.length && `catchBubbleEvents:{${caught}}`, key && `key:${key}`,
    ].filter(Boolean);
    const kids = children(node.children, locals);
    if (node.name === 'video' || node.name === 'camera') warn(`<${node.name}> is not available on lite wearables and displays nothing`);
    // htmlparser2 naśladuje przeglądarki i zamienia <image> na <img>.
    return `_c(${[JSON.stringify(node.name === 'img' ? 'image' : node.name), (options.length || kids.length) ? `{${options}}` : '', kids.length ? `[${kids}]` : ''].filter(Boolean)})`;
  };

  const roots = doc.children.filter(isElement);
  if (roots.length !== 1) throw new Error(`a page needs exactly one root element, found ${roots.length}`);
  const [root] = children(roots, new Set());
  return `function(vm){var _vm=vm||this;return ${root}}`;
}
