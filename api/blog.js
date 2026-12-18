// 오요가 블로그 목록: 네이버 블로그(ojyyoga)의 최근 글을 가져와 홈 '인스타그램과 블로그'에 준다. index.html 이 읽는다.
//
//   GET /api/blog?n=4    최근 글 n개(1–8). { posts: [{ no, t, d, cat, img }] }
//                        no 원문 번호(logNo), t 제목, d 올린 날(서울, YYYY-MM-DD), cat 분류, img 썸네일(없으면 null)
//
// - 모바일 블로그의 글 목록 API를 먼저 쓴다(Referer 머리글이 있어야 답한다). 안 되면 RSS에서 제목과 날짜만 가져온다.
// - 시간표 글은 가장 최근 것 하나만 남기고, 그 글도 이번 달이나 다음 달 시간표일 때만 쓴다(서울 기준).
//   새 달 시간표가 늦게 올라와도 지난달 시간표가 목록에 남지 않게 하려는 것이다.
// - 제목 앞의 검색용 말("마포 아현동 요가 | 오요가스튜디오 | …")과 이모지는 뗀다. 본문은 가져오지 않는다.
// - CDN이 30분 동안 응답을 쓰고, 네이버가 안 될 때는 하루 안의 지난 응답을 쓴다.
//   다 실패하면 502를 주고, 화면은 사이트 자료(js/data.js 의 JOURNAL)로 그린 목록을 그대로 둔다.

const BLOG = 'ojyyoga';
const UA = 'Mozilla/5.0 (compatible; oyoga.kr blog list)';
const SCHEDULE_CAT = 10;
// 네이버 분류 번호 → 사이트에서 쓰는 이름
const CAT = { 10: '시간표', 11: '소식', 18: '프로그램', 21: '수련 노트', 24: '지도자 과정' };
// RSS에는 분류 번호가 없어서 이름으로 번호를 찾는다
const CAT_NO = { '수업 시간표': 10, '오요가 이야기': 11, '프로그램 구성': 18, '요가와 운동': 21, '국제요가지도자과정 RYT200': 24 };

async function get(url, headers) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

const kstDate = (ms) => new Date(Number(ms) + 9 * 3600e3).toISOString().slice(0, 10);

// 목록 사진은 화면에서 88px라서 320px이면 고해상도 화면에도 넉넉하다. 네이버 사진 주소만 받는다.
function thumb(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:' || !/(^|\.)pstatic\.net$/.test(x.hostname)) return null;
    x.search = '?type=w320';
    return x.toString();
  } catch {
    return null;
  }
}

function decode(s) {
  return String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function cleanTitle(t) {
  let s = String(t || '').replace(/\s+/g, ' ').trim();
  if (s.includes(' | ')) s = s.split(' | ').pop().trim();
  s = s.replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim();
  return s.slice(0, 80);
}

async function fromList(count) {
  const r = await get(`https://m.blog.naver.com/api/blogs/${BLOG}/post-list?categoryNo=0&itemCount=${count}&page=1`, {
    Referer: `https://m.blog.naver.com/${BLOG}`,
    Accept: 'application/json',
  });
  const d = await r.json();
  const items = d && d.result && Array.isArray(d.result.items) ? d.result.items : [];
  return items
    .filter((p) => p && p.logNo && !p.notOpen && !p.postBlocked && p.allOpenPost !== false)
    .map((p) => ({
      no: String(p.logNo),
      t: p.titleWithInspectMessage,
      d: kstDate(p.addDate),
      catNo: Number(p.categoryNo),
      img: p.hasThumbnail ? thumb(p.thumbnailUrl) : null,
    }));
}

async function fromRss() {
  const xml = await (await get(`https://rss.blog.naver.com/${BLOG}.xml`, { Accept: 'application/rss+xml, application/xml' })).text();
  const pick = (it, tag) => {
    const m = it.match(new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${tag}>`));
    return m ? decode(m[1].trim()) : '';
  };
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const when = Date.parse(pick(it, 'pubDate'));
    return {
      no: (pick(it, 'guid').match(/\/(\d{6,})/) || [])[1],
      t: pick(it, 'title'),
      d: Number.isFinite(when) ? kstDate(when) : '',
      catNo: CAT_NO[pick(it, 'category')] || 0,
      img: null,
    };
  });
}

const kstMonth = () => new Date(Date.now() + 9 * 3600e3).getUTCMonth() + 1;

function tidy(posts, n, month = kstMonth()) {
  const next = (month % 12) + 1;
  const out = [];
  let seenSchedule = false;
  for (const p of posts) {
    const t = cleanTitle(p.t);
    if (!t || !/^\d{6,}$/.test(String(p.no || ''))) continue;
    if (p.catNo === SCHEDULE_CAT || /^\d{1,2}월 (수업 )?시간표$/.test(t)) {
      if (seenSchedule) continue;
      seenSchedule = true;
      const m = Number((t.match(/^(\d{1,2})월/) || [])[1]);
      if (m && m !== month && m !== next) continue;
    }
    out.push({ no: String(p.no), t, d: p.d, cat: CAT[p.catNo] || '', img: p.img });
    if (out.length >= n) break;
  }
  return out;
}

function send(res, code, body, cache) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.status(code);
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET');
    return send(res, 405, { error: 'method' }, 'no-store');
  }
  const url = new URL(req.url || '/', 'http://blog.local');
  const n = Math.min(Math.max(parseInt(url.searchParams.get('n'), 10) || 4, 1), 8);

  let posts = [];
  try {
    posts = tidy(await fromList(16), n);
  } catch (e) {
    console.warn('[blog] list', e.message);
  }
  if (!posts.length) {
    try {
      posts = tidy(await fromRss(), n);
    } catch (e) {
      console.warn('[blog] rss', e.message);
    }
  }
  if (!posts.length) return send(res, 502, { error: 'unavailable' }, 'no-store');
  send(res, 200, { posts }, 'public, max-age=0, s-maxage=1800, stale-while-revalidate=86400');
}

// 로컬에서 node 로 시험할 때 쓴다
export { tidy, cleanTitle, fromList, fromRss };
