import test from 'node:test';
import assert from 'node:assert/strict';
import {
  consumeSseBuffer,
  extractStreamingChinesePreview,
} from '../src/utils/streamingJsonPreview.ts';

test('extractStreamingChinesePreview decodes partial JSON translation chunks and guards dangling $', () => {
  const partialJson =
    '{"titleZh":"量子场论单圈重整化","section":{"sectionNumber":"1","titleZh":"引言","paragraphs":[{"translatedZhText":"考虑标量传播子 $G(x-y) = \\\\frac{1}{p^2 - m^2}$ 的极点结构。\\n随后展开 $S_{eff';

  const preview = extractStreamingChinesePreview(partialJson);
  assert.equal(preview.headingZh, '量子场论单圈重整化');
  assert.equal(preview.paragraphCount, 1);
  assert.ok(preview.previewZh.includes('\\frac{1}{p^2 - m^2}'));
  assert.ok(!preview.previewZh.endsWith('$S_{eff'), 'Incomplete trailing math should not leak unclosed $');
  assert.ok(preview.previewZh.includes('...'));
});

test('consumeSseBuffer parses multi-event frames and preserves incomplete tails', () => {
  const chunk1 = 'event: status\ndata: {"phase":"connecting"}\n\nevent: delta\ndata: {"charsReceived":12';
  const parsed1 = consumeSseBuffer(chunk1);
  assert.equal(parsed1.events.length, 1);
  assert.equal(parsed1.events[0].event, 'status');
  assert.equal(parsed1.remaining, 'event: delta\ndata: {"charsReceived":12');

  const chunk2 = `${parsed1.remaining}0}\n\n`;
  const parsed2 = consumeSseBuffer(chunk2);
  assert.equal(parsed2.events.length, 1);
  assert.equal(parsed2.events[0].event, 'delta');
  assert.equal(parsed2.events[0].data, '{"charsReceived":120}');
  assert.equal(parsed2.remaining, '');
});
