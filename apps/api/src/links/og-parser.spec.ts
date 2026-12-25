import { expect, it } from 'vitest';
import { parseOgMetadata } from './og-parser';

it('prefers OpenGraph values and decodes entities', () => {
  const html = `<!doctype html><html><head><title>Plain</title>
    <META property="og:title" content=" 여우 &amp; fox ">
    <meta property="og:description" content="설명">
    <meta property="og:image" content="https://a.example/i.png?x=1&amp;y=2">
    <meta property="og:site_name" content="A">
    <meta property="og:url" content="https://a.example/post"></head><body></body></html>`;
  expect(parseOgMetadata(html)).toEqual({
    title: '여우 & fox',
    description: '설명',
    image: 'https://a.example/i.png?x=1&y=2',
    siteName: 'A',
    canonical: 'https://a.example/post',
  });
});

it('falls back to the title, description, twitter image and canonical link', () => {
  const html = `<html><head><title> 제목 &lt;1&gt; </title>
    <meta name="Description" content="d">
    <meta name="twitter:image" content="https://a.example/t.png">
    <link rel="stylesheet" href="/x.css"><link rel="canonical" href="https://a.example/c"></head></html>`;
  expect(parseOgMetadata(html)).toEqual({
    title: '제목 <1>',
    description: 'd',
    image: 'https://a.example/t.png',
    siteName: null,
    canonical: 'https://a.example/c',
  });
});

it('returns nothing for empty or broken pages', () => {
  const none = { title: null, description: null, image: null, siteName: null, canonical: null };
  expect(parseOgMetadata('')).toEqual(none);
  expect(parseOgMetadata('<html><head><meta property="og:title"')).toEqual(none);
});

// 받아들이는 최대 크기(256KB)를 가장 불리한 모양으로 채운 페이지들. 예전 파서는 첫 번째에서
// 이벤트 루프를 몇 초 이상 막았다.
const fill = (part: string, size = 256 * 1024): string =>
  part.repeat(Math.floor(size / part.length));
it.each([
  ['deep nesting', fill('<div>')],
  ['deep nesting, short tags', fill('<b>')],
  ['deep nesting, then unmatched closing tags', fill('<b>', 128 * 1024) + fill('</i>', 128 * 1024)],
  ['nested forms', fill('<form>')],
  ['nested svg', fill('<svg>')],
  ['unclosed tags', fill('<')],
  ['unclosed comments', fill('<!--')],
  ['many attributes', '<meta ' + fill('a ') + '>'],
  [
    'distinct attributes',
    '<meta ' + Array.from({ length: 35_000 }, (_, i) => `a${i}`).join(' ') + '>',
  ],
  ['many titles', fill('<title>')],
  ['entities in a title', '<title>' + fill('&amp;')],
])('does not stall on a hostile page: %s', (_name, html) => {
  const started = performance.now();
  expect(parseOgMetadata('<title>t</title>' + html).title).toBe('t');
  expect(performance.now() - started).toBeLessThan(300);
});
