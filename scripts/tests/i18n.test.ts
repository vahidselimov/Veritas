import test from 'node:test';
import assert from 'node:assert/strict';
import { hardcodedStrings, uiFiles } from '../lib/ui-strings';
import { LANGUAGES, messages, translate } from '@/lib/i18n/messages';

test('every message exists in every language with the same placeholders', () => {
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [key, texts] of Object.entries(messages)) {
    assert.equal(texts.length, LANGUAGES.length, key);
    for (const text of texts) {
      assert.ok(text.trim(), key);
      assert.equal(holes(text), holes(texts[0]), key);
    }
  }
});

test('fills placeholders in the chosen language', () => {
  assert.equal(translate('ru', 'corpus.selected_count', { n: 2 }), 'Выбрано: 2');
});

test('no interface text is written straight into a component', () => {
  const found = uiFiles().flatMap(hardcodedStrings).map((s) => `${s.file}:${s.line} ${s.text}`);
  assert.deepEqual(found, []);
});
