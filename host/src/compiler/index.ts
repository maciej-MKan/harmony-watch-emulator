import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as babel from '@babel/core';
import presetEnv from '@babel/preset-env';
import JSON5 from 'json5';
import { compileHml } from './hml.js';
import { compileCss, type Warn } from './css.js';

export interface Diagnostic { level: 'warn' | 'error'; file: string; line?: number; message: string }

export class CompileError extends Error {
  constructor(readonly diagnostics: Diagnostic[]) {
    super(diagnostics.filter((d) => d.level === 'error')
      .map((d) => `${d.file}${d.line ? `:${d.line}` : ''}: ${d.message}`).join('\n'));
  }
}

const NATIVE = /^@(system|ohos|hms)\./;

function resolveModule(request: string, dir: string, roots: string[]): string {
  const bases = request.startsWith('.') ? [path.resolve(dir, request)] : request.startsWith('/') ? [path.join(roots[0], request)]
    : roots.map((r) => path.join(r, request));
  for (const base of bases) {
    const pkg = path.join(base, 'package.json');
    const main = existsSync(pkg) ? path.join(base, JSON5.parse(readFileSync(pkg, 'utf8')).main ?? 'index.js') : null;
    const hit = [base, `${base}.js`, `${base}.json`, main, path.join(base, 'index.js')].find((f) => f && statSync(f, { throwIfNoEntry: false })?.isFile());
    if (hit) return hit;
  }
  throw new Error(`cannot resolve "${request}"`);
}

/**
 * Składa moduły w jeden plik ES5 o wartości `new ViewModel(...)`, w tym samym układzie co oficjalny ace-loader.
 * Zegarek wykonuje cały plik jednym eval, więc nie ma tam ładowania modułów.
 */
async function bundle(entry: string, dir: string, name: string, roots: string[], warn: (file: string) => Warn, dest: string): Promise<void> {
  const ids = new Map<string, number>([['', 0]]);
  const modules: string[] = [];
  const add = async (file: string, code: string, from: string): Promise<void> => {
    const id = ids.get(file)!;
    const label = file || name;
    if (file.endsWith('.json')) { modules[id] = `function(module){module.exports=${JSON.stringify(JSON5.parse(code))}}`; return; }
    const imports: string[] = [];
    let out;
    try {
      const options = { babelrc: false, configFile: false, retainLines: true, comments: false, filename: label };
      const lowered = await babel.transformAsync(code, {
        ...options, sourceType: 'unambiguous', ast: true, code: false,
        presets: [[presetEnv, { targets: { ie: '9' }, modules: 'commonjs' }]],
        plugins: [() => ({ visitor: {
          RegExpLiteral: (p: babel.NodePath) => warn(label)('regular expressions do not work: the watch JavaScript engine is built without RegExp', p.node.loc?.start.line),
        } })],
      });
      // Osobny przebieg, bo dopiero po nim każdy import jest już wywołaniem require.
      out = await babel.transformFromAstAsync(lowered!.ast!, code, {
        ...options,
        plugins: [() => ({ visitor: {
            CallExpression: (p: babel.NodePath<babel.types.CallExpression>) => {
              const { callee, arguments: args } = p.node;
              if (callee.type !== 'Identifier' || callee.name !== 'require' || args[0]?.type !== 'StringLiteral') return;
              const request = args[0].value;
              if (NATIVE.test(request)) {
                callee.name = 'requireNative';
                args[0] = babel.types.stringLiteral(request.slice(1));
                return;
              }
              let target: string;
              try { target = resolveModule(request, from, roots); } catch (e) {
                throw Object.assign(e as Error, { line: p.node.loc?.start.line });
              }
              if (!ids.has(target)) { ids.set(target, ids.size); imports.push(target); }
              args[0] = babel.types.numericLiteral(ids.get(target)!);
            },
        } })],
      });
    } catch (e) {
      const error = e as Error & { loc?: { line: number }; line?: number };
      throw Object.assign(new Error(error.message.split('\n')[0].replace(`${label}: `, '')), { line: error.line ?? error.loc?.line, file: label });
    }
    modules[id] = `function(module,exports,require){${out!.code}\n}`;
    for (const target of imports) await add(target, readFileSync(target, 'utf8'), path.dirname(target));
  };
  await add('', entry, dir);
  // Wiersz pliku wynikowego, od którego zaczyna się każdy moduł. Sesja tłumaczy tak miejsca błędów.
  let line = 1;
  const starts = [...ids.keys()].map((file, id) => {
    const start: [number, string] = [line, file ? path.relative(roots[0], file) : ''];
    line += modules[id].split('\n').length;
    return start;
  });
  writeFileSync(`${dest}.lines`, JSON.stringify(starts));
  writeFileSync(dest, `(function(){var m=[${modules.join(',\n')}],c=[];function r(i){if(c[i])return c[i].exports;var o=c[i]={exports:{}};`
    + 'm[i].call(o.exports,o,o.exports,r);return o.exports}return r(0)})();\n');
}

/** Kompiluje src/main projektu DevEco do układu katalogów, który ma zainstalowana aplikacja. */
export async function compileProject(main: string, out: string): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];
  const config = JSON5.parse(readFileSync(path.join(main, 'config.json'), 'utf8'));
  const moduleConfig = config.module ?? {};
  const js = moduleConfig.js?.[0];
  if (!js?.pages?.length) throw new CompileError([{ level: 'error', file: 'config.json', message: 'module.js[0].pages is empty' }]);
  const ability = moduleConfig.abilities?.[0]?.srcPath
    ?? [String(js.name ?? '').replace(/^\./, ''), 'MainAbility', 'default'].find((n) => n && existsSync(path.join(main, 'js', n)));
  const src = path.join(main, 'js', ability ?? 'default');
  if (!existsSync(path.join(src, 'app.js'))) {
    throw new CompileError([{ level: 'error', file: path.relative(main, src), message: 'app.js not found' }]);
  }
  const dest = path.join(out, 'assets/js', path.basename(src));
  mkdirSync(dest, { recursive: true });

  for (const dir of ['common', 'i18n']) {
    if (existsSync(path.join(src, dir))) cpSync(path.join(src, dir), path.join(dest, dir), { recursive: true });
  }
  if (existsSync(path.join(main, 'resources'))) {
    cpSync(path.join(main, 'resources'), path.join(out, 'assets/entry/resources'), { recursive: true });
  }
  writeFileSync(path.join(out, 'config.json'), JSON.stringify(config, null, 2));
  const api = config.app?.apiVersion?.compatible ?? 6;
  writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify({
    appID: config.app?.bundleName, versionName: config.app?.version?.name, versionCode: config.app?.version?.code,
    minPlatformVersion: api, appName: moduleConfig.abilities?.[0]?.label, deviceType: moduleConfig.deviceType, pages: js.pages,
  }));

  const roots = [src, path.resolve(main, '../../oh_modules'), path.resolve(main, '../../../oh_modules'), path.resolve(main, '../../../node_modules')]
    .filter(existsSync);
  const relative = (file: string) => (path.isAbsolute(file) ? path.relative(src, file) : file);
  const warn = (file: string): Warn => (message, line) => {
    // Babel może odwiedzić ten sam węzeł kilka razy.
    if (!diagnostics.some((d) => d.file === relative(file) && d.line === line && d.message === message)) {
      diagnostics.push({ level: 'warn', file: relative(file), line, message });
    }
  };
  const attempt = async (file: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      const e = error as Error & { line?: number; reason?: string; file?: string };
      diagnostics.push({ level: 'error', file: e.file ? relative(e.file) : file, line: e.line, message: e.reason ?? e.message });
    }
  };

  const app = attempt('app.js', async () => {
    await bundle(
      `var app = require('./app.js');\nmodule.exports = new ViewModel(app.__esModule ? app.default : app);`, src, 'app.js', roots, warn, path.join(dest, 'app.js'));
  });
  const pages = js.pages.map((page: string) => attempt(`${page}.hml`, async () => {
    const base = path.join(src, page), dir = path.dirname(base);
    if (!existsSync(`${base}.hml`)) throw new Error('page is listed in config.json but the file does not exist');
    for (const ext of ['less', 'scss', 'sass']) {
      if (existsSync(`${base}.${ext}`)) throw new Error(`.${ext} styles are not supported yet, use .css`);
    }
    const render = compileHml(readFileSync(`${base}.hml`, 'utf8'), warn(`${base}.hml`));
    let sheet = {};
    if (existsSync(`${base}.css`)) {
      await attempt(`${page}.css`, async () => { sheet = compileCss(`${base}.css`, src, warn(`${base}.css`)); });
    }
    const name = path.basename(base);
    const script = existsSync(`${base}.js`) ? `var page = require('./${name}.js');\npage = page.__esModule ? page.default : page;` : 'var page = {};';
    const code = `${script}\npage.styleSheet = ${JSON.stringify(sheet)};\npage.render = ${render};\nmodule.exports = new ViewModel(page);`;
    mkdirSync(path.join(dest, path.dirname(page)), { recursive: true });
    await bundle(code, dir, `${page}.hml`, roots, warn, path.join(dest, `${page}.js`));
  }));
  await Promise.all([app, ...pages]);
  if (diagnostics.some((d) => d.level === 'error')) throw new CompileError(diagnostics);
  return diagnostics;
}
