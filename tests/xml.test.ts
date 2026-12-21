import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { el, escapeAttr, escapeText, serialize, text } from '../src/xml.js';

describe('xml serializer', () => {
  it('uses canonical escaping', () => {
    assert.equal(escapeText(`a & b < c > d "e" 'f'\r`), `a &amp; b &lt; c &gt; d "e" 'f'&#xD;`);
    assert.equal(escapeAttr(`a & b < c "d"\t\n\r`), 'a &amp; b &lt; c &quot;d&quot;&#x9;&#xA;&#xD;');
  });

  it('writes empty elements as start and end tags unless asked to self-close', () => {
    assert.equal(serialize(el('a', null)), '<a></a>');
    assert.equal(serialize(el('a', { x: '1' }), 0, { selfCloseEmpty: true }), '<a x="1"/>');
  });

  it('indents nested elements and keeps text elements on one line', () => {
    const tree = el('root', null, text('b', 'x'), el('c', null, text('d', 'y')));
    assert.equal(serialize(tree), '<root>\n    <b>x</b>\n    <c>\n        <d>y</d>\n    </c>\n</root>');
  });

  it('keeps the whitespace around skipped nodes, like an XPath filter transform', () => {
    const skipped = text('s', 'gone');
    const tree = el('root', null, text('a', '1'), skipped, text('b', '2'));
    assert.equal(serialize(tree, 0, { skip: (n) => n === skipped }), '<root>\n    <a>1</a>\n    \n    <b>2</b>\n</root>');
  });
});
