import { existsSync } from 'node:fs';
import path from 'node:path';
import colorNames from 'color-name';
import postcss, { type AtRule, type ChildNode, type Declaration, type Rule } from 'postcss';

import { readStyle } from './styles.js';

/** Plik podaje się tylko wtedy, gdy jest inny niż właśnie kompilowany. */
export type Warn = (message: string, line?: number, file?: string) => void;
type StyleValue = string | number | boolean | object;
type Style = Record<string, StyleValue>;
export interface StyleSheet {
  classSelectors?: Record<string, Style>;
  idSelectors?: Record<string, Style>;
  '@keyframes'?: Record<string, Style[]>;
  '@media'?: (StyleSheet & { condition: string })[];
}

const camel = (name: string) => name.trim().toLowerCase().replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** Reguły konwersji z lite-transform-style.js: liczby i px na number, #kolor na liczbę, true/false na boolean. */
export function convertValue(value: string): StyleValue {
  if (value !== '' && !Number.isNaN(Number(value))) return Number(value);
  if (/^[-+]?[0-9]*\.?[0-9]+(px|cm|em|deg|rad)?$/.test(value)) return parseInt(value, 10);
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return parseInt(value.slice(1), 16);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

export function normalizeColor(value: string): string {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  if (short) return `#${short.slice(1).map((c) => c + c).join('')}`;
  const named = Object.hasOwn(colorNames, value.toLowerCase()) ? colorNames[value.toLowerCase() as keyof typeof colorNames] : null;
  return named ? `#${named.map((c) => c.toString(16).padStart(2, '0')).join('')}` : value;
}

function parseTransform(value: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of value.matchAll(/([a-zA-Z]+)\(([^)]*)\)/g)) {
    const args = m[2].split(',').map((s) => s.trim());
    if (m[1] === 'translate') {
      out.translateX = args[0];
      if (args[1]) out.translateY = args[1];
    } else {
      out[m[1]] = args.join(',');
    }
  }
  return out;
}

/** Zamienia jedną deklarację na właściwości stylu, rozwijając skróty margin i padding. */
export function convertDeclaration(prop: string, raw: string, warn: Warn, line?: number, keyframe = false): Style {
  const name = camel(prop);
  const value = raw.trim();
  const box = /^(margin|padding)$/.exec(name);
  if (box) {
    const v = value.split(/\s+/);
    const sides = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
    return Object.fromEntries(['Top', 'Right', 'Bottom', 'Left'].map((s, i) => [`${name}${s}`, convertValue(sides[i])]));
  }
  const border = /^border(Width|Color)$/.exec(name);
  if (border) {
    const one = border[1] === 'Color' ? normalizeColor(value) : value;
    return Object.fromEntries(['Top', 'Right', 'Bottom', 'Left'].map((s) => [`border${s}${border[1]}`, convertValue(one)]));
  }
  if (name === 'border') warn('`border` shorthand is ignored by watches, use border-width and border-color', line);
  if (name === 'transform') {
    const parsed = parseTransform(value);
    return { transform: keyframe ? parsed : JSON.stringify(parsed) };
  }
  if (name === 'animationDuration' || name === 'animationDelay') return { [name]: value };
  if (name === 'animationIterationCount') return { [name]: value === '-1' ? 'infinite' : value };
  if (name.startsWith('backgroundImage')) return { [name]: value.replace(/["']/g, '') };
  if (/color$/i.test(name)) return { [name]: convertValue(normalizeColor(value)) };
  return { [name]: convertValue(value.replace(/^(["'])(.*)\1$/, '$2')) };
}

export function compileCss(file: string, root: string, report: Warn): StyleSheet {
  let locate = (line: number, _column: number) => ({ file, line });
  const position = (node: ChildNode) => node.source?.start && locate(node.source.start.line, node.source.start.column);
  let current: ChildNode | null = null;
  const warn = (message: string, node: ChildNode | null = current) => {
    const at = node && position(node);
    report(message, at?.line, at?.file);
  };
  const sheet: StyleSheet = {};
  const seen = new Set<string>();

  const addRule = (rule: Rule, target: StyleSheet) => {
    const style = (pseudo: string) => {
      const out: Style = {};
      rule.walkDecls((d: Declaration) => {
        current = d;
        for (const [k, v] of Object.entries(convertDeclaration(d.prop, d.value, (m) => warn(m)))) out[k + pseudo] = v;
      });
      return out;
    };
    for (const selector of rule.selectors) {
      const m = /^([.#])(.+?)(:[a-z]+)?$/.exec(selector.trim());
      if (!m) {
        warn(`selector \`${selector}\` is ignored, watches support only .class and #id`, rule);
        continue;
      }
      if (/[\s>+~]/.test(m[2])) warn(`descendant selector \`${selector}\` has no effect on watches`, rule);
      const group = m[1] === '.' ? (target.classSelectors ??= {}) : (target.idSelectors ??= {});
      Object.assign((group[m[2]] ??= {}), style(m[3] ?? ''));
    }
  };

  const addKeyframes = (at: AtRule) => {
    const frames: Style[] = [];
    let last: Style = {};
    at.walkRules((rule) => {
      for (const selector of rule.selectors) {
        const time = selector === 'from' ? 0 : selector === 'to' ? 100 : parseFloat(selector);
        // Oficjalny kompilator przenosi na kolejne klatki właściwości, których one nie podają.
        const { time: _, ...frame }: Style = last;
        rule.walkDecls((d) => { current = d; Object.assign(frame, convertDeclaration(d.prop, d.value, (m) => warn(m), undefined, true)); });
        last = frame;
        frames.push({ ...frame, time });
      }
    });
    (sheet['@keyframes'] ??= {})[at.params.trim()] = frames.sort((a, b) => (a.time as number) - (b.time as number));
  };

  const load = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const outer = locate, style = readStyle(name, root);
    locate = style.locate;
    const tree = postcss.parse(style.css, { from: name });
    tree.each((node: ChildNode) => {
      if (node.type === 'rule') addRule(node, sheet);
      if (node.type !== 'atrule') return;
      if (node.name === 'import') {
        const target = node.params.replace(/^url\(|\)$/g, '').replace(/["']/g, '').trim();
        const next = target.startsWith('/') ? path.join(root, target) : path.resolve(path.dirname(name), target);
        if (!existsSync(next)) throw Object.assign(new Error(`cannot import ${target}`), position(node));
        load(next);
      } else if (node.name === 'keyframes') {
        addKeyframes(node);
      } else if (node.name === 'media') {
        const media: StyleSheet = {};
        node.each((child) => { if (child.type === 'rule') addRule(child, media); });
        (sheet['@media'] ??= []).push({ condition: node.params, ...media });
      } else {
        warn(`@${node.name} is not supported`, node);
      }
    });
    locate = outer;
  };
  load(file);
  return sheet;
}
