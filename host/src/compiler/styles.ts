import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import less from 'less';
import * as sass from 'sass';

export const STYLE_EXTENSIONS = ['css', 'less', 'scss', 'sass'];
export interface StyleText {
  css: string;
  /** Zamienia wiersz i kolumnę CSS (liczone od 1) na miejsce w źródle. */
  locate(line: number, column: number): { file: string; line: number };
}

function mapped(css: string, map: string | object, file: string): StyleText {
  const trace = new TraceMap(map as string, file);
  return { css, locate: (line, column) => {
    const at = originalPositionFor(trace, { line, column: column - 1 });
    if (!at.source) return { file, line };
    return { file: at.source.startsWith('file:') ? fileURLToPath(at.source) : path.resolve(path.dirname(file), at.source), line: at.line };
  } };
}
const failure = (message: string, line?: number, file?: string) => Object.assign(new Error(message), { line, file });

/** Czyta arkusz i w razie potrzeby zamienia Less albo Sass na CSS. */
export function readStyle(file: string, root: string): StyleText {
  const source = readFileSync(file, 'utf8');
  if (file.endsWith('.css')) return { css: source, locate: (line) => ({ file, line }) };
  if (file.endsWith('.less')) {
    let done: { css: string; map: string } | undefined, error: Less.RenderError | undefined;
    // syncImport sprawia, że wywołanie zwrotne przychodzi od razu.
    // Wtyczki i JavaScript w arkuszu wykonywałyby kod projektu na komputerze użytkownika.
    less.render(source, { filename: file, paths: [root], syncImport: true, javascriptEnabled: false, disablePluginRule: true, sourceMap: {} } as Less.Options,
      (e, output) => { if (e) error = e; else done = output as { css: string; map: string }; });
    if (error) throw failure(error.message ?? String(error), error.line, error.filename);
    return done!.map ? mapped(done!.css, done!.map, file) : { css: done!.css, locate: (line) => ({ file, line }) };
  }
  try {
    const out = sass.compileString(source, { url: pathToFileURL(file), syntax: file.endsWith('.sass') ? 'indented' : 'scss', loadPaths: [root], sourceMap: true, charset: false, logger: sass.Logger.silent });
    return mapped(out.css, out.sourceMap!, file);
  } catch (e) {
    if (!(e instanceof sass.Exception)) throw e;
    throw failure(e.sassMessage, e.span.start.line + 1, e.span.url?.protocol === 'file:' ? fileURLToPath(e.span.url) : undefined);
  }
}
