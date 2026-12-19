import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UI } from '../js/i18n.js';

// L'accueil : deux lignes par jour, qui vont ensemble, et jamais deux « merci » (propriétaire, 19 déc.).
test('front-page daily pairs: two lines each, at most one thank-you per pair, same count in both languages', () => {
  const thanks = { fr: /merci/gi, en: /thank/gi };
  const counts = {};
  for (const lang of Object.keys(thanks)) {
    const pairs = UI[lang].dailyLines;
    counts[lang] = pairs.length;
    assert.ok(pairs.length >= 10, `${lang}: enough variety`);
    for (const p of pairs) {
      assert.equal(p.length, 2, `${lang}: ${p}`);
      const n = p.join(' ').match(thanks[lang])?.length || 0;
      assert.ok(n <= 1, `${lang}: thanks twice in « ${p.join(' / ')} »`);
    }
  }
  assert.equal(counts.fr, counts.en);
});
