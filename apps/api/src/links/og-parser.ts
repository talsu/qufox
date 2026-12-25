import { Parser } from 'htmlparser2';

/**
 * task-045 iter2: OpenGraph + fallback 메타데이터 추출.
 *
 * 우선순위:
 *  - title: og:title > <title>
 *  - description: og:description > <meta name="description">
 *  - image: og:image > <meta name="twitter:image">
 *  - siteName: og:site_name > location.host (호출자 설정)
 *  - canonical: og:url > <link rel="canonical">
 *
 * 입력은 raw HTML 문자열. 256KB 까지만 (호출자가 자릅니다).
 * 출력은 모두 string | null — 비어있으면 null.
 *
 * DOM 트리를 만들지 않고 한 번 훑으며 필요한 태그만 읽는다. 트리를 만들면 깊게 중첩된
 * 페이지 하나가 이벤트 루프를 몇 초씩 막을 수 있다.
 */

export type OgMetadata = {
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  canonical: string | null;
};

// 정상 페이지는 이만큼 깊어지지 않는다. 넘으면 그때까지 읽은 값만 쓴다.
const MAX_DEPTH = 1000;
const TOO_DEEP = Symbol('too deep');

export function parseOgMetadata(html: string): OgMetadata {
  const meta = new Map<string, string>();
  let title: string | null = null;
  let inTitle = false;
  let depth = 0;
  let canonical: string | null = null;

  const keep = (key: string, content: string): void => {
    if (!meta.has(key)) meta.set(key, content);
  };
  const parser = new Parser({
    onopentag(name, attrs) {
      if (++depth > MAX_DEPTH) throw TOO_DEEP;
      if (name === 'title') {
        if (title === null) {
          title = '';
          inTitle = true;
        }
      } else if (name === 'meta') {
        const content = attrs.content?.trim();
        if (!content) return;
        if (attrs.property) keep(`property:${attrs.property.trim().toLowerCase()}`, content);
        if (attrs.name) keep(`name:${attrs.name.trim().toLowerCase()}`, content);
      } else if (name === 'link' && canonical === null) {
        if (attrs.rel?.trim().toLowerCase() === 'canonical') canonical = attrs.href?.trim() || null;
      }
    },
    ontext(text) {
      if (inTitle) title += text;
    },
    onclosetag(name) {
      depth--;
      if (name === 'title') inTitle = false;
    },
  });
  try {
    parser.end(html);
  } catch (e) {
    if (e !== TOO_DEEP) throw e;
  }

  const pick = (key: string): string | null => meta.get(key) ?? null;
  return {
    title: pick('property:og:title') ?? ((title ?? '').trim() || null),
    description: pick('property:og:description') ?? pick('name:description'),
    image: pick('property:og:image') ?? pick('name:twitter:image'),
    siteName: pick('property:og:site_name'),
    canonical: pick('property:og:url') ?? canonical,
  };
}
