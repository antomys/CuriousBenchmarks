#!/usr/bin/env node
// From the repository root. stdout is `suites=...`, plus `tests=...` in the changed-file modes:
//   node scripts/affected-suites.mjs --packages "Jil,LinqKit"         legacy: suites=all|comma-list|empty
//   node scripts/affected-suites.mjs --changed-files FILE|-           explicit newline-separated path list
//                                    [--base BASE --head HEAD [--push]] refs only compare Directory.Packages.props
//   node scripts/affected-suites.mjs --base BASE --head HEAD          PR: diff merge-base(BASE, HEAD)..HEAD
//   node scripts/affected-suites.mjs --base BASE --head HEAD --push   push: diff BASE..HEAD; BASE must be an
//                                                                     ancestor of HEAD (a rewind or force => all)
// suites=all|Benchmarks.A,Benchmarks.B|(empty)   benchmark suites to run
// tests=all|none|FullyQualifiedName~ns1[|FullyQualifiedName~ns2...]   dotnet test --filter for the unit tests
//
// Classification of each changed path (first match wins):
//   global build/benchmark inputs (Directory.Build.* at any level and the files they reference, global.json,
//     *.sln, NuGet.Config, nested Directory.Packages.props, benchmarks.yml,
//     benchmark-leg.yml, the scripts used by the benchmark pipeline)              => suites=all, tests=all
//   docs/, site/, assets/, Markdown, other workflows, other scripts, root housekeeping files
//     (.gitignore, .gitattributes, .dockerignore, Dockerfile, *.DotSettings)       => neither
//   ci.yml, codecov.yml, coverlet.runsettings                                      => all tests, no suites
//   Directory.Packages.props: names whose PackageVersion changed between the refs => suites exactly as
//     --packages resolves them; a name referenced by a test project (or its literal imports) => all tests
//   src/main/<project>/** (and files a project imports) => that project and every project depending on it
//     through literal ProjectReferences (followed through literal imports); linked or property-based item
//     paths that may leave a project directory are unsupported => all, all:
//     the affected suites, plus the tests of each affected suite's test folder (whole folder namespaces);
//     a non-suite library or a suite without a test folder runs all tests, so CI builds the solution
//   src/test: a mapped test folder => its namespaces; shared, unmapped or project-less test files => all tests,
//     never suites
//   anything else, or any error (unresolved reference, missing history, unreadable list) => all, all
// Read literal MSBuild references; never restore, build or evaluate a project. Conditions
// are deliberately not evaluated: a reference on any leg makes that suite a candidate.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { discoverSuites } from './plan-benchmarks.mjs';

const packageName = /^[A-Za-z0-9._-]+$/;
const readXml = file => fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');

function* files(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else yield file;
  }
}

// Literal package names, plus resolved ProjectReference/Import links ({ link, anchored }: anchored means
// $(MSBuildThisFileDirectory)). `links` holds both kinds for the legacy --packages traversal.
function references(file) {
  const packages = [], links = [], projects = [], imports = [];
  for (const tag of readXml(file).matchAll(/<(PackageReference|ProjectReference|Import)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const kind = tag[1].toLowerCase();
    const attrs = new Map([...tag[2].matchAll(/([^\s=]+)\s*=\s*(["'])(.*?)\2/gs)].map(m => [m[1].toLowerCase(), m[3]]));
    if (kind === 'import' && (!attrs.has('project') || attrs.has('sdk'))) throw new Error('Unresolved Import in ' + file);
    const items = kind === 'import' ? [attrs.get('project')] : (attrs.get('include') ?? '').split(';').filter(Boolean);
    for (const raw of items) {
      const item = raw.trim();
      if (kind === 'packagereference') {
        if (!packageName.test(item)) throw new Error('Non-literal PackageReference in ' + file);
        packages.push(item.toLowerCase());
      } else {
        // MSBuildThisFileDirectory denotes the importing file's directory, including its separator.
        const anchored = /^\$\(MSBuildThisFileDirectory\)/i.test(item);
        const rel = item.replace(/^\$\(MSBuildThisFileDirectory\)/i, '').replaceAll('\\', '/');
        if (!rel || /[$%@*?;:&]/.test(rel) || path.isAbsolute(rel)) throw new Error('Non-literal reference in ' + file);
        const link = path.resolve(path.dirname(file), rel);
        links.push(link);
        (kind === 'import' ? imports : projects).push({ link, anchored });
      }
    }
  }
  return { packages, links, projects, imports };
}

function affected(root, names) {
  if (!names || names.some(n => !packageName.test(n))) return 'all';
  const wanted = new Set(names.map(n => n.toLowerCase()));
  const cache = new Map();
  function refs(file) {
    if (!cache.has(file)) {
      const rel = path.relative(root, fs.realpathSync(file));
      if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('Reference outside repository');
      cache.set(file, references(file));
    }
    return cache.get(file);
  }
  function collect(file, found, seen = new Set()) {
    if (seen.has(file)) return;
    seen.add(file);
    const { packages, links } = refs(file);
    for (const p of packages) if (wanted.has(p)) found.add(p);
    for (const link of links) collect(link, found, seen);
  }

  const tests = new Set(), production = new Set();
  for (const file of files(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (/\/Directory\.Build\.(props|targets)$/i.test(rel)) return 'all';
    if (path.basename(file) === 'Directory.Packages.props' && /<GlobalPackageReference\b/i.test(readXml(file))) return 'all';
    if (/^src\/.*\.[^/\.]*proj$/i.test(rel)) {
      const found = rel.startsWith('src/test/') ? tests : production;
      for (const p of refs(file).packages) if (wanted.has(p)) found.add(p);
    }
  }
  const global = new Set();
  for (const name of ['Directory.Build.props', 'Directory.Build.targets']) {
    const file = path.join(root, name);
    if (fs.existsSync(file)) collect(file, global);
  }
  if (global.size) return 'all';

  const suites = discoverSuites(root), resolved = new Set();
  const hits = suites.filter(s => {
    const found = new Set();
    collect(path.join(root, 'src/main', s, s + '.csproj'), found);
    for (const p of found) resolved.add(p);
    return found.size > 0;
  });
  // An unresolved name could be indirect. Only a confirmed test-only reference is safe to skip.
  for (const p of wanted) if (!resolved.has(p) && (!tests.has(p) || production.has(p))) return 'all';
  return hits.length === suites.length ? 'all' : hits.join(',');
}

// ---- changed-file selection -------------------------------------------------------------------------------
// The unit-test project and its layout, read from the repository: folder (relative to TEST_DIR) per suite.
// Keys are suite names without "Benchmarks." and without dots, lowercase (Serializers.Binary => serializersbinary).
// Test filters use the namespaces actually declared by every .cs file in the folder, not this table.
export const TEST_DIR = 'src/test/Benchmarks.Tests.Unit';
export const TEST_FOLDERS = {
  collectionsize: 'Benchmark.CollectionSize',
  dynamicpredicateparser: 'Benchmark.DynamicPredicateParser',
  enum: 'Benchmark.Enum',
  flattening: 'Benchmark.Flattening',
  groupbyvsdistinct: 'Benchmark.GroupByVsDistinct',
  iterators: 'Benchmark.Iterators',
  querybuilder: 'Benchmark.QueryBuilder',
  serializersjson: 'Benchmark.Serializers/Json', // namespace Benchmarks.Tests.Unit.Benchmark.Serializers.Json
  serializersbinary: 'Benchmark.SerializersBinary', // namespace Benchmarks.Tests.Unit.SerializersBinary
  sortarraybyarray: 'Benchmark.SortArrayByArray',
  string: 'Benchmark.String',
};
// Test files used by several folders; a change runs all tests. Benchmarks.Stopwatch has no tests and is
// not referenced by the test project: its changes run all tests so that CI builds the whole solution.
const SHARED_TEST_FILES = [/^GlobalUsings\.cs$/i, /^Benchmark\.Serializers\/Models\//i];

const GLOBAL = [
  /(^|\/)Directory\.Build\.(props|targets)$/i,
  /(^|\/)global\.json$/i,
  /\.slnx?$/i,
  /(^|\/)nuget\.config$/i,
  /.\/Directory\.Packages\.props$/i, // nested; the root file is compared by package
  /^\.github\/workflows\/(benchmarks|benchmark-leg)\.ya?ml$/i,
  /^scripts\/(plan-benchmarks|ingest|verify-bdn|env-manifest|affected-suites|workflow-history)\.mjs$/i,
];
const IGNORED = [
  /^(docs|site|assets)\//i,
  /\.md$/i,
  /^scripts\//i,
  /^\.github\/workflows\/(?!ci\.ya?ml$)/i,
  /^\.github\/(dependabot\.ya?ml|CODEOWNERS|FUNDING\.ya?ml|ISSUE_TEMPLATE\/.*|PULL_REQUEST_TEMPLATE(\/.*|\.md)?)$/i,
  /^(LICENSE(\.[a-z]+)?|docfx\.json|toc\.yml)$/i,
  // Root only: the same names inside a project directory belong to that project.
  /^(\.gitignore|\.gitattributes|\.dockerignore|Dockerfile|[^/]*\.DotSettings(\.user)?)$/i,
];
const TESTS_ONLY = [/(^|\/)coverlet\.runsettings$/i, /^\.github\/workflows\/ci\.ya?ml$/i, /^(\.github\/)?\.?codecov\.ya?ml$/i];

class Full extends Error {}
const full = reason => { throw new Full(reason); };
const posix = p => p.split(path.sep).join('/');
const suiteKey = name => name.replace(/^Benchmarks?\./i, '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
const under = (file, dir) => file.startsWith(dir + '/');
const stripXml = text => text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
const attrsOf = raw => new Map([...raw.matchAll(/([^\s=/]+)\s*=\s*(["'])(.*?)\2/gs)].map(m => [m[1].toLowerCase(), m[3]]));
const elements = xml => [...xml.matchAll(/<([A-Za-z_][\w.-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g)]
  .filter(m => !m[0].startsWith('</')).map(m => ({ name: m[1], attrs: attrsOf(m[2]) }));

function* walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'bin', 'obj'].includes(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(file);
    else yield file;
  }
}

const inside = (root, abs, what) => {
  const rel = posix(path.relative(root, abs));
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) throw new Error(what + ' outside the repository: ' + abs);
  return rel;
};

// A literal item path relative to the repository root; throws for anything it cannot resolve.
function literalPath(root, file, value, what) {
  const v = value.trim().replace(/^\$\(MSBuildThisFileDirectory\)/i, '').replaceAll('\\', '/');
  if (!v || /[$@%*?;]/.test(v) || /^[A-Za-z]:|^\//.test(v)) throw new Error('Non-literal ' + what + ' "' + value + '" in ' + posix(path.relative(root, file)));
  return inside(root, path.resolve(path.dirname(file), v), what);
}

const NOT_PATHS = /^(PackageReference|ProjectReference|Import|PackageVersion|GlobalPackageReference|FrameworkReference|Using|AssemblyAttribute|InternalsVisibleTo|ProjectCapability|SupportedPlatform)$/i;

// Files every project compiles or imports through Directory.Build.props/targets (at any level): literal imports
// (followed transitively) and literal item paths. Items inside <Target> run at build time and are not source inputs.
function globalInputs(root) {
  const inputs = new Set(), queue = [];
  for (const file of walk(root)) if (/^Directory\.Build\.(props|targets)$/i.test(path.basename(file))) queue.push(file);
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i];
    const refs = references(file);
    if (refs.projects.length) throw new Error('ProjectReference in a file imported by every project: ' + file);
    for (const { link } of refs.imports) {
      const rel = inside(root, link, 'Import');
      if (!inputs.has(rel)) { inputs.add(rel); queue.push(link); }
    }
    const xml = stripXml(fs.readFileSync(file, 'utf8')).replace(/<Target\b[\s\S]*?<\/Target\s*>/gi, '');
    for (const { name, attrs } of elements(xml)) {
      if (!attrs.has('include') || NOT_PATHS.test(name)) continue;
      for (const item of attrs.get('include').split(';').filter(s => s.trim())) inputs.add(literalPath(root, file, item, name));
    }
  }
  return inputs;
}

// Item paths that may leave the declaring file's directory (linked sources, globs from elsewhere, properties)
// are not followed: they make the selection unsupported (everything) instead of silently incomplete.
const ESCAPING = /^(\.\.|\$\(|@\(|%\(|[\\/]|[A-Za-z]:)|[\\/]\.\.([\\/]|$)/;
function rejectEscapingItems(root, file) {
  for (const { name, attrs } of elements(stripXml(fs.readFileSync(file, 'utf8')))) {
    if (/^(PackageReference|ProjectReference|Import)$/i.test(name)) continue;
    for (const key of ['include', 'update', 'remove', 'exclude', 'link']) {
      const value = attrs.get(key);
      if (value !== undefined && value.split(';').some(s => ESCAPING.test(s.trim()))) {
        throw new Error('Unsupported ' + name + ' ' + key + '="' + value + '" in ' + posix(path.relative(root, file)));
      }
    }
  }
}

// Every project under src with its literal ProjectReferences, followed through literal imports (the shared
// references() parser). files = the project file plus everything it imports; importers maps imported files back.
function projectGraph(root) {
  const projects = new Map(); // rel project -> { dir, file, files: [abs], links: Set<rel project> }
  for (const file of walk(path.join(root, 'src'))) {
    if (!/\.(cs|fs|vb)?proj$/i.test(file)) continue;
    const rel = posix(path.relative(root, file));
    projects.set(rel, { dir: path.posix.dirname(rel), file, files: [file], links: new Set() });
  }
  const importers = new Map(); // rel imported file -> Set<rel project>
  for (const [rel, proj] of projects) {
    for (let i = 0; i < proj.files.length; i++) {
      const file = proj.files[i];
      rejectEscapingItems(root, file);
      const refs = references(file);
      for (const { link, anchored } of refs.projects) {
        // MSBuild resolves an imported item against the project, not the imported file: only anchored paths are unambiguous.
        if (file !== proj.file && !anchored) throw new Error('Relative ProjectReference in imported ' + posix(path.relative(root, file)));
        const target = inside(root, link, 'ProjectReference');
        if (!projects.has(target)) throw new Error('Unresolved ProjectReference ' + target + ' in ' + rel);
        proj.links.add(target);
      }
      for (const { link } of refs.imports) {
        const target = inside(root, link, 'Import');
        if (!importers.has(target)) importers.set(target, new Set());
        importers.get(target).add(rel);
        if (!proj.files.includes(link)) proj.files.push(link);
      }
    }
  }
  const dependents = new Map([...projects.keys()].map(k => [k, new Set([k])]));
  for (const k of projects.keys()) {
    const seen = new Set([k]);
    for (const cur of seen) for (const l of projects.get(cur).links) seen.add(l);
    for (const d of seen) dependents.get(d).add(k);
  }
  return { projects, importers, dependents };
}

// Projects a changed file belongs to: the nearest enclosing project directory plus every project importing it.
function ownersOf(graph, f) {
  const owners = new Set(graph.importers.get(f) ?? []), nearest = new Set();
  for (let dir = path.posix.dirname(f); nearest.size === 0 && dir !== 'src' && dir !== '.'; dir = path.posix.dirname(dir)) {
    for (const [rel, proj] of graph.projects) if (proj.dir === dir) nearest.add(rel);
  }
  nearest.forEach(o => owners.add(o));
  return owners;
}

// PackageVersion entries keyed by lowercase name; everything else in the file must stay identical. Conditional
// groups would let an entry move between conditions unnoticed, so they are rejected (everything).
function packageVersions(text) {
  const xml = stripXml(text);
  if (/<(Choose|When|Otherwise)\b/i.test(xml) || /<ItemGroup\b(?:[^>"']|"[^"]*"|'[^']*')*\bCondition\s*=/i.test(xml)) {
    throw new Error('Directory.Packages.props uses conditional groups');
  }
  const map = new Map();
  const rest = xml.replace(/<PackageVersion\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/>|>([\s\S]*?)<\/PackageVersion\s*>)/gi, (m, raw, _end, inner) => {
    const attrs = attrsOf(raw), name = attrs.get('include');
    if (!name || attrs.has('update') || !packageName.test(name.trim())) throw new Error('Unsupported PackageVersion ' + m.trim());
    const key = name.trim().toLowerCase();
    const value = JSON.stringify([...attrs].filter(([k]) => k !== 'include').sort()) + (inner ?? '').replace(/\s+/g, ' ').trim();
    map.set(key, (map.has(key) ? map.get(key) + '\n' : '') + value);
    return '';
  });
  return { map, rest: rest.replace(/\s+/g, '') };
}

export function changedPackages(before, after) {
  const a = packageVersions(before), b = packageVersions(after);
  if (a.rest !== b.rest) full('Directory.Packages.props changed outside PackageVersion entries');
  return [...new Set([...a.map.keys(), ...b.map.keys()])].filter(k => a.map.get(k) !== b.map.get(k)).sort();
}

const namespacesOf = file => [...stripXml(fs.readFileSync(file, 'utf8')).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
  .matchAll(/^\s*namespace\s+([\w.]+)/gm)].map(m => m[1]);

// Selects what a set of changed files affects: { suites: 'all' | string[], tests: 'all' | string[] (namespaces) }.
// readPackages() returns [before, after] texts of the root Directory.Packages.props, or null when unknown.
export function selectChanges(root, changed, readPackages = () => null) {
  try {
    return select(root, changed, readPackages);
  } catch (error) {
    console.error('Selecting everything: ' + (error instanceof Full ? error.message : 'could not resolve the selection: ' + JSON.stringify(error.message)));
    return { suites: 'all', tests: 'all' };
  }
}

function select(root, changed, readPackages) {
  const list = [...new Set(changed.map(f => f.replace(/\\/g, '/').replace(/^(\.\/)+/, '')).filter(Boolean))];
  const suiteNames = discoverSuites(root);
  const suiteProject = new Map(suiteNames.map(s => ['src/main/' + s + '/' + s + '.csproj', s]));
  let graph = null, globals = null;
  const affectedProjects = new Set(), suites = new Set(), testFolders = new Set();
  let testsAll = false;
  const why = reason => { if (!testsAll) console.error('All tests: ' + reason); testsAll = true; };

  for (const f of list) {
    if (/^\/|^[A-Za-z]:|(^|\/)\.\.?(\/|$)/.test(f)) full('unsafe path ' + JSON.stringify(f));
    if (GLOBAL.some(re => re.test(f))) full('global build input ' + JSON.stringify(f));
    if (IGNORED.some(re => re.test(f))) continue;
    if (TESTS_ONLY.some(re => re.test(f))) { why('test configuration ' + JSON.stringify(f)); continue; }
    if (f === 'Directory.Packages.props') {
      const texts = readPackages();
      if (!texts) full('Directory.Packages.props changed and the refs to compare are unavailable');
      const names = changedPackages(...texts);
      if (!names.length) continue;
      graph ??= projectGraph(root);
      // Test packages: test project files and their literal imports, not the production projects they reference.
      for (const [rel, proj] of graph.projects) {
        if (!under(rel, 'src/test')) continue;
        for (const file of proj.files) {
          const hit = references(file).packages.find(p => names.includes(p));
          if (hit) why('test package ' + JSON.stringify(hit) + ' (' + JSON.stringify(rel) + ')');
        }
      }
      // Suites: exactly the legacy --packages resolution.
      const hit = affected(root, names);
      if (hit === 'all') full('package change reaches every suite or cannot be narrowed: ' + JSON.stringify(names));
      hit.split(',').filter(Boolean).forEach(s => suites.add(s));
      continue;
    }
    globals ??= globalInputs(root);
    if (globals.has(f)) full('file shared by every project through Directory.Build.*: ' + JSON.stringify(f));
    if (!/^src\/(main|test)\//.test(f)) full('unclassified path ' + JSON.stringify(f));
    graph ??= projectGraph(root);
    const owners = [...ownersOf(graph, f)];
    if (under(f, 'src/test')) {
      // Test sources never select suites (global build inputs were handled above).
      if (owners.some(o => !under(o, 'src/test'))) full('a production project imports ' + JSON.stringify(f));
      const relToTests = under(f, TEST_DIR) ? f.slice(TEST_DIR.length + 1) : null;
      const folder = relToTests && Object.values(TEST_FOLDERS).find(dir => under(relToTests, dir));
      if (folder && owners.length === 1 && graph.projects.get(owners[0]).dir === TEST_DIR) testFolders.add(folder);
      else why('shared or unmapped test file ' + JSON.stringify(f));
      continue;
    }
    if (!owners.length) full('no project owns ' + JSON.stringify(f));
    for (const owner of owners) {
      if (under(owner, 'src/test')) why('test project input ' + JSON.stringify(f));
      else affectedProjects.add(owner);
    }
  }

  if (affectedProjects.size) {
    const testProjects = [...graph.projects.keys()].filter(p => under(p, 'src/test'));
    for (const p of affectedProjects) {
      if (under(p, 'src/main') && !suiteProject.has(p)) why('non-suite project ' + JSON.stringify(p));
      const reach = graph.dependents.get(p);
      const reachedSuites = [...reach].filter(x => suiteProject.has(x));
      const reachedTests = testProjects.filter(t => reach.has(t));
      if (!reachedSuites.length && !reachedTests.length) full(JSON.stringify(p) + ' is not used by any suite or test project');
      reachedSuites.forEach(x => suites.add(suiteProject.get(x)));
      for (const t of reachedTests) {
        if (graph.projects.get(t).dir !== TEST_DIR) why('other test project ' + JSON.stringify(t));
      }
    }
  }
  for (const suite of suites) {
    const folder = TEST_FOLDERS[suiteKey(suite)];
    if (folder) testFolders.add(folder);
    else why(JSON.stringify(suite) + ' has no unit-test folder (CI must build the whole solution)');
  }

  const namespaces = new Set();
  if (!testsAll && testFolders.size) {
    const testCs = [...walk(path.join(root, TEST_DIR))].filter(f => f.endsWith('.cs')).map(f => posix(path.relative(path.join(root, TEST_DIR), f)));
    const mapped = Object.values(TEST_FOLDERS);
    const stray = testCs.find(f => !mapped.some(dir => under(f, dir)) && !SHARED_TEST_FILES.some(re => re.test(f)));
    if (stray) why('unmapped test file ' + JSON.stringify(TEST_DIR + '/' + stray));
    for (const folder of testFolders) {
      const files = testCs.filter(f => under(f, folder));
      if (!files.length) why('test folder ' + JSON.stringify(folder) + ' has no sources');
      for (const f of files) {
        const ns = namespacesOf(path.join(root, TEST_DIR, f));
        if (!ns.length) why(JSON.stringify(TEST_DIR + '/' + f) + ' declares no namespace');
        ns.forEach(n => namespaces.add(n));
      }
    }
    if (mapped.every(dir => testFolders.has(dir) || !testCs.some(f => under(f, dir)))) testsAll = true;
  }
  const ordered = suiteNames.filter(s => suites.has(s));
  return {
    suites: ordered.length && ordered.length === suiteNames.length ? 'all' : ordered,
    tests: testsAll ? 'all' : [...namespaces].sort(),
  };
}

export function formatSelection(sel) {
  const suites = sel.suites === 'all' ? 'all' : sel.suites.join(',');
  const tests = sel.tests === 'all' ? 'all' : sel.tests.length ? sel.tests.map(n => 'FullyQualifiedName~' + n).join('|') : 'none';
  return 'suites=' + suites + '\ntests=' + tests;
}

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

// The commit to compare HEAD with: BASE for a push (which must be an ancestor), else merge-base(BASE, HEAD).
export function comparisonBase(root, base, head, push) {
  if (!base || !head) full('both --base and --head are required');
  if (/^0+$/.test(base)) full('no base commit (new branch or unknown "before")');
  if ([base, head].some(r => r.startsWith('-') || /\s/.test(r))) full('invalid ref');
  if (push) {
    try { git(root, 'merge-base', '--is-ancestor', base, head); } catch { full(base + ' is not an ancestor of ' + head + ' (forced push, rewind or missing history)'); }
    return base;
  }
  try { return git(root, 'merge-base', base, head).trim(); } catch { full('no merge base of ' + base + ' and ' + head + ' (missing history?)'); }
}

const readList = source => fs.readFileSync(source === '-' ? 0 : source, 'utf8').replace(/^\uFEFF/, '')
  .split(/\r?\n|\0/).map(l => l.replace(/^\uFEFF/, '')).filter(l => l.trim().length);

function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: {
      packages: { type: 'string' }, 'changed-files': { type: 'string' },
      base: { type: 'string' }, head: { type: 'string' }, push: { type: 'boolean' },
    } }));
  } catch (error) {
    console.error('Usage error: ' + JSON.stringify(error.message));
    process.exit(2);
  }
  const root = process.cwd();
  const fileMode = values['changed-files'] !== undefined || values.base !== undefined || values.head !== undefined || values.push;
  if (!fileMode) {
    try {
      console.log('suites=' + affected(root, values.packages?.split(',')));
    } catch (error) {
      console.error('Could not resolve affected suites: ' + JSON.stringify(error.message));
      console.log('suites=all');
    }
    return;
  }
  if (values.packages !== undefined) {
    console.error('Usage error: --packages cannot be combined with --changed-files, --base, --head or --push');
    process.exit(2);
  }
  let sel;
  try {
    const refs = values.base !== undefined || values.head !== undefined || values.push;
    const from = refs ? comparisonBase(root, values.base, values.head, values.push) : null;
    const list = values['changed-files'] !== undefined
      ? readList(values['changed-files'])
      : git(root, 'diff', '--name-only', '--no-renames', '-z', from, values.head, '--').split('\0').filter(Boolean);
    const readPackages = () => from && [from, values.head].map(ref => git(root, 'show', ref + ':Directory.Packages.props'));
    sel = selectChanges(root, list, readPackages);
  } catch (error) {
    console.error('Selecting everything: ' + (error instanceof Full ? error.message : JSON.stringify(error.message)));
    sel = { suites: 'all', tests: 'all' };
  }
  console.log(formatSelection(sel));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();