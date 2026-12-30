import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSON5 from 'json5';
import { unzipSync } from 'fflate';
import { isBin, readBin } from './bin.js';
import { compileProject, type Diagnostic } from './compiler/index.js';

export interface AppPackage {
  source: string;
  kind: 'hap' | 'bin' | 'build' | 'project';
  bundleName: string;
  appName: string;
  versionName: string;
  versionCode: number;
  compatibleApi: number;
  targetApi: number;
  pages: string[];
  permissions: string[];
  /** Katalog zawierający app.js|app.bc i manifest.json. */
  appPath: string;
  icon: string | null;
  diagnostics: Diagnostic[];
  /** Katalog źródeł do śledzenia zmian albo null dla gotowych paczek. */
  watchDir: string | null;
  dispose(): void;
}

type Json = Record<string, any>;
const readJson = (file: string): Json => JSON5.parse(readFileSync(file, 'utf8'));

/** Zapisuje pliki paczki, odrzucając ścieżki wychodzące poza katalog docelowy. */
function extract(files: Iterable<[string, Uint8Array]>, dest: string): void {
  let total = 0;
  for (const [name, data] of files) {
    if (name.endsWith('/')) continue;
    const target = path.resolve(dest, name);
    if (!target.startsWith(dest + path.sep)) throw new Error(`Unsafe path in package: ${name}`);
    if ((total += data.length) > 512 * 1024 * 1024) throw new Error('Package is too large');
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}

/** Łatwy do pomylenia przypadek: aplikacje ArkTS mają module.json i bytecode .abc. */
function rejectArkTs(names: string[]): void {
  if (names.some((n) => n === 'module.json' || n.endsWith('.abc'))) {
    throw new Error('This is an ArkTS/Stage-model package (module.json, .abc). Only lite wearable (JS/HML) apps are supported.');
  }
}

export async function openPackage(source: string): Promise<AppPackage> {
  const full = path.resolve(source);
  if (!existsSync(full)) throw new Error(`No such file or directory: ${source}`);
  const work = mkdtempSync(path.join(tmpdir(), 'hwemu-app-'));
  const dispose = () => rmSync(work, { recursive: true, force: true });
  try {
    if (statSync(full).isDirectory()) return await openDirectory(full, work, dispose);
    let data: Uint8Array = readFileSync(full);
    let kind: AppPackage['kind'] = 'bin';
    if (data[0] === 0x50 && data[1] === 0x4b) {
      kind = 'hap';
      const zip = unzipSync(data);
      const inner = Object.keys(zip).find((n) => isBin(zip[n]));
      const nested = Object.keys(zip).find((n) => n.endsWith('.hap'));
      if (inner) data = zip[inner];
      else if (nested && !zip['config.json']) data = zip[nested]; // plik .app z App Gallery
      else {
        rejectArkTs(Object.keys(zip));
        extract(Object.entries(zip), work);
        return describe(full, kind, work, null, [], dispose);
      }
      if (nested && !inner) {
        const nestedZip = unzipSync(data);
        const bin = Object.keys(nestedZip).find((n) => isBin(nestedZip[n]));
        if (bin) data = nestedZip[bin];
        else {
          rejectArkTs(Object.keys(nestedZip));
          extract(Object.entries(nestedZip), work);
          return describe(full, kind, work, null, [], dispose);
        }
      }
    }
    extract(readBin(data).files.map((f) => [f.path, f.data]), work);
    return describe(full, kind, work, null, [], dispose);
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Znajduje katalog main modułu w projekcie DevEco Studio. */
export function findModuleMain(dir: string): string | null {
  const candidates = [dir, path.join(dir, 'src/main')];
  const profile = path.join(dir, 'build-profile.json5');
  if (existsSync(profile)) {
    for (const m of readJson(profile).modules ?? []) candidates.push(path.join(dir, m.srcPath ?? m.name, 'src/main'));
  }
  candidates.push(path.join(dir, 'entry/src/main'));
  return candidates.find((c) => existsSync(path.join(c, 'config.json')) && existsSync(path.join(c, 'js'))) ?? null;
}

async function openDirectory(full: string, work: string, dispose: () => void): Promise<AppPackage> {
  if (existsSync(path.join(full, 'config.json')) && existsSync(path.join(full, 'assets/js'))) {
    return describe(full, 'build', full, null, [], dispose);
  }
  const main = findModuleMain(full);
  if (!main) {
    if (existsSync(path.join(full, 'entry/src/main/module.json5')) || existsSync(path.join(full, 'src/main/module.json5'))) {
      rejectArkTs(['module.json']);
    }
    throw new Error(`No lite wearable app in ${full}: expected a DevEco project with entry/src/main/config.json, or a build output with assets/js`);
  }
  const diagnostics = await compileProject(main, work);
  return describe(full, 'project', work, main, diagnostics, dispose);
}

function describe(source: string, kind: AppPackage['kind'], root: string, watchDir: string | null,
  diagnostics: Diagnostic[], dispose: () => void): AppPackage {
  const config = readJson(path.join(root, 'config.json'));
  const module: Json = config.module ?? {};
  const ability: Json = module.abilities?.[0] ?? {};
  const js: Json = module.js?.find((j: Json) => (j.type ?? 'normal') === 'normal') ?? {};
  const names = [ability.srcPath, js.name, js.name?.replace(/^\./, ''), 'MainAbility', 'default'].filter(Boolean);
  const appPath = names.map((n) => path.join(root, 'assets/js', n)).find((p) =>
    existsSync(path.join(p, 'app.js')) || existsSync(path.join(p, 'app.bc')));
  if (!appPath) throw new Error('No app.js or app.bc in the package; is it a lite wearable app?');
  const types: string[] = module.deviceType ?? [];
  if (types.length && !types.includes('liteWearable')) {
    diagnostics = [...diagnostics, { level: 'warn', file: 'config.json', message: `deviceType is ${types.join(', ')}, not liteWearable` }];
  }
  const api: Json = config.app?.apiVersion ?? {};
  const manifestFile = path.join(appPath, 'manifest.json');
  const manifest: Json = existsSync(manifestFile) ? readJson(manifestFile) : {};
  const label = String(ability.label ?? manifest.appName ?? config.app?.bundleName ?? '');
  const resource = path.join(root, 'assets/entry/resources/base');
  const icon = [ability.icon?.replace('$media:', ''), 'icon', 'icon_small'].filter(Boolean)
    .map((n) => path.join(resource, 'media', `${n}.png`)).find(existsSync) ?? null;
  return {
    source, kind, appPath, icon, diagnostics, watchDir, dispose,
    bundleName: String(config.app?.bundleName ?? manifest.appID ?? 'unknown.bundle'),
    appName: resolveLabel(label, root),
    versionName: String(config.app?.version?.name ?? manifest.versionName ?? ''),
    versionCode: Number(config.app?.version?.code ?? manifest.versionCode ?? 0),
    compatibleApi: Number(api.compatible ?? manifest.minPlatformVersion ?? 6),
    targetApi: Number(api.target ?? api.compatible ?? 6),
    pages: js.pages ?? manifest.pages ?? [],
    permissions: (module.reqPermissions ?? []).map((p: Json) => String(p.name)),
  };
}

function resolveLabel(label: string, root: string): string {
  const key = /^\$string:(.+)$/.exec(label)?.[1];
  if (!key) return label;
  const file = path.join(root, 'assets/entry/resources/base/element/string.json');
  if (existsSync(file)) {
    return readJson(file).string?.find((s: Json) => s.name === key)?.value ?? key;
  }
  // Skompilowane zasoby: wpis to [u16 dł.][wartość\0][u16 dł.][nazwa\0]
  const index = path.join(root, 'assets/entry/resources.index');
  if (!existsSync(index)) return key;
  const data = readFileSync(index);
  const at = data.indexOf(Buffer.concat([Buffer.from([key.length + 1, 0]), Buffer.from(`${key}\0`)]));
  if (at < 2 || data[at - 1] !== 0) return key;
  const start = data.lastIndexOf(0, at - 2) + 1;
  return data.toString('utf8', start, at - 1) || key;
}
