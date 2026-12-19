import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';
import {test} from 'node:test';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const config = name => JSON.parse(read('src-tauri/' + name + '.json')).bundle;

for (const target of ['bundle-windows', 'bundle-linux', 'bundle-linux-app-only']) {
  test(target + ' only packages editor notices and documentation as resources', () => {
    const base = config('tauri.conf'), extra = config(target);
    for (const bundle of [base, extra]) {
      assert.deepEqual(bundle.externalBin ?? [], []);
    }
    const files = {...base.resources, ...extra.resources};
    assert.ok(Object.values(files).includes('notices/UI-COMPONENT-LICENSES.txt'));
    for (const [file, dest] of Object.entries(files)) {
      assert.match(dest, /^notices\/[\w-]+\.txt$/);
      assert.match(file, /(?:\.txt|\/LICENSE)$/);
      assert.ok(statSync(new URL('src-tauri/' + file, root)).isFile());
    }
    assert.doesNotMatch(JSON.stringify(extra.linux?.deb?.depends ?? []), /codex|tectonic|texlive/i);
  });
}

test('release and preview builds do not download or stage external engines', () => {
  for (const file of ['.github/workflows/release.yml', 'scripts/packaging/build-windows-cross.sh',
    'scripts/packaging/windows-review.nsi', 'scripts/packaging/windows-app-only.nsi']) {
    assert.doesNotMatch(read(file), /prepare-sidecars|\.bundle-inputs|^\s*File\s+.*(?:codex|tectonic)\.exe/im, file);
  }
});
