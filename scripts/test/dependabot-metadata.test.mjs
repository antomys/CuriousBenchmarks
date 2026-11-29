// Tests the Dependabot commit-metadata parser embedded in .github/workflows/dependabot-automerge.yml
// (step 5 of the merge job): it is extracted from the workflow file and run exactly as the workflow runs it.
// Run: node --test scripts/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'dependabot-automerge.yml'), 'utf8').replace(/\r\n?/g, '\n');
const block = /^( *)parser=\$\(cat <<'JS'\n([\s\S]*?)\n\1JS\n/m.exec(workflow);
assert.ok(block, 'parser heredoc found in the workflow');
// YAML removes the block scalar's indentation (that of the "parser=" line).
const parser = block[2].split('\n').map(l => l.slice(block[1].length)).join('\n');

function parse(message) {
  const r = spawnSync(process.execPath, ['-e', parser], { input: message, encoding: 'utf8' });
  return { ok: r.status === 0, out: r.status === 0 ? JSON.parse(r.stdout) : r.stdout, err: r.stderr };
}
const meta = entries => 'Bump things\n\nBody text\n\n---\nupdated-dependencies:\n' + entries + '...\n\nSigned-off-by: dependabot[bot] <support@github.com>\n';
const dep = (name, type) => '- dependency-name: ' + name + '\n  dependency-version: 1.2.3\n  dependency-type: direct:production\n' + (type ? '  update-type: ' + type + '\n' : '');

test('single patch/minor updates are accepted', () => {
  assert.deepEqual(parse(meta(dep('BenchmarkDotNet', 'version-update:semver-patch'))), { ok: true, out: { packages: 'BenchmarkDotNet', actions_only: false }, err: '' });
  assert.equal(parse(meta(dep('X', 'version-update:semver-minor')).replace(/\n/g, '\r\n')).ok, true, 'CRLF');
  assert.equal(parse(meta(dep('X', '"version-update:semver-minor"'))).ok, true, 'quoted values');
});

test('grouped updates need an allowed update-type on EVERY entry', () => {
  const ok = parse(meta(dep('A', 'version-update:semver-patch') + dep('B', 'version-update:semver-minor')));
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.out, { packages: 'A,B', actions_only: false });
  const missing = parse(meta(dep('A', 'version-update:semver-patch') + dep('B', null)));
  assert.equal(missing.ok, false);
  assert.match(missing.err, /update-type null of B/);
  assert.equal(missing.out, '', 'nothing is reported as accepted');
  assert.equal(parse(meta(dep('A', 'version-update:semver-patch') + dep('B', 'version-update:semver-major'))).ok, false);
  assert.equal(parse(meta(dep('A', 'version-update:semver-minor') + dep('B', 'security-update'))).ok, false);
});

test('one indirect dependency prevents narrowing the entire group', () => {
  const patch = name => dep(name, 'version-update:semver-patch');
  assert.deepEqual(parse(meta(patch('A') + patch('B').replace('direct:production', 'indirect'))).out,
    { packages: '', actions_only: false });
  assert.deepEqual(parse(meta(patch('actions/checkout'))).out, { packages: '', actions_only: true });
});

test('missing, empty, ambiguous or malformed metadata is refused', () => {
  const bad = {
    'no block': 'Bump X from 1 to 2\n\nupdate-type: version-update:semver-patch\n',
    'zero entries': meta(''),
    'no terminator': meta(dep('X', 'version-update:semver-patch')).replace('...\n', ''),
    'two blocks': meta(dep('X', 'version-update:semver-patch')) + meta(dep('Y', 'version-update:semver-major')),
    'duplicate key': meta('- dependency-name: X\n  update-type: version-update:semver-major\n  update-type: version-update:semver-patch\n'),
    'no dependency-name': meta('- dependency-type: direct:production\n  update-type: version-update:semver-patch\n'),
    'unknown line': meta(dep('X', 'version-update:semver-patch') + 'garbage\n'),
    'mixed indentation': meta(dep('X', 'version-update:semver-patch') + '  - dependency-name: Y\n    update-type: version-update:semver-major\n'),
  };
  for (const [name, message] of Object.entries(bad)) assert.equal(parse(message).ok, false, name);
});
