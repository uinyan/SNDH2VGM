import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {en} from '../src/locales/en';
import {ja} from '../src/locales/ja';

test('locale dictionaries cover the same keys and all HTML labels', () => {
  assert.deepEqual(Object.keys(en).sort(),Object.keys(ja).sort());
  assert.deepEqual(Object.keys(en.ui).sort(),Object.keys(ja.ui).sort());
  assert.deepEqual(Object.keys(en.validation).sort(),Object.keys(ja.validation).sort());
  const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
  for (const [,key] of html.matchAll(/data-i18n(?:-aria|-placeholder)?="([^"]+)"/g)) {
    assert.ok(Object.hasOwn(en.ui,key),`Missing English label: ${key}`);
    assert.ok(Object.hasOwn(ja.ui,key),`Missing Japanese label: ${key}`);
  }
  for (const dictionary of [en,ja]) {
    assert.ok(Object.values(dictionary.ui).every(label => label.trim()));
    assert.ok(Object.values(dictionary.validation).every(label => label.trim()));
  }
});
