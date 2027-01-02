import type { BankRewardSourceAdapter, FetchPage } from './bankRewardTypes';
import {
  canonicalizeUrl,
  createSourceFingerprint,
  createSourceIdentity,
  createSourceVersion,
  extractCardNames,
  extractMerchantNames,
  extractNetworkNames,
  fetchOfficialPage,
  isOfficialUrl,
  normalizeHtmlText,
  parseDateRange
} from './bankRewardShared';

const listUrl = 'https://cardpromote.taipeifubon.com.tw/promotion/Type?category=C';
const detailPathPrefix = '/promotion/Detail';
const allowedHostnames = ['cardpromote.taipeifubon.com.tw'];

function extractFubonDetailUrls(html: string): URL[] {
  const urls = new Set<string>();

  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const anchor = match[0];
    if (!/class=(['"]).*?discount-link.*?\1/i.test(anchor)) {
      continue;
    }

    const hrefMatch = anchor.match(/href=(['"])(.*?)\1/i);
    const href = hrefMatch ? hrefMatch[2].trim() : '';
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(href, listUrl);
    } catch {
      continue;
    }

    const serial = resolved.searchParams.get('sn') ?? '';
    const canonical = new URL(resolved.pathname, resolved.origin);
    if (serial) {
      canonical.searchParams.set('sn', serial);
    }

    if (!isOfficialUrl(canonical, allowedHostnames, detailPathPrefix) || !/^C\d+$/i.test(serial)) {
      continue;
    }

    urls.add(canonicalizeUrl(canonical));
  }

  return [...urls].map((url) => new URL(url));
}

function parseFubonDetail(html: string): { title: string; content: string } | null {
  const titleMatch = html.match(/<h2\b[^>]*class=(['"]).*?detail-title.*?\1[^>]*>([\s\S]*?)<\/h2>/i);
  if (!titleMatch) {
    return null;
  }

  const title = normalizeHtmlText(titleMatch[2]);
  if (!title) {
    return null;
  }

  const discount = html.match(/<h5\b[^>]*class=(['"]).*?detail-discount.*?\1[^>]*>([\s\S]*?)<\/h5>/i);
  const date = html.match(/<div\b[^>]*class=(['"]).*?detail-date.*?\1[^>]*>([\s\S]*?)<\/div>/i);
  const content = html.match(/<div\b[^>]*class=(['"]).*?detail-content.*?\1[^>]*>([\s\S]*?)<\/div>/i);
  const notice = html.match(/<div\b[^>]*class=(['"]).*?notice-content.*?\1[^>]*>([\s\S]*?)<\/div>/i);

  const detailMarkers = [
    discount ? normalizeHtmlText(discount[2]) : '',
    date ? normalizeHtmlText(date[2]) : '',
    content ? normalizeHtmlText(content[2]) : '',
    notice ? normalizeHtmlText(notice[2]) : ''
  ].filter(Boolean);
  if (detailMarkers.length === 0) {
    return null;
  }

  const sourceContent = normalizeHtmlText([title, ...detailMarkers].join('\n'));

  return { title, content: sourceContent };
}

export function createFubonRewardImporter(fetchPage: FetchPage = fetchOfficialPage): BankRewardSourceAdapter {
  return {
    bank: 'fubon',
    source: 'bank-fubon',
    async import() {
      const html = await fetchPage(listUrl);
      const detailUrls = extractFubonDetailUrls(html);

      if (detailUrls.length === 0) {
        throw new Error('unrecognized list layout for fubon');
      }

      const warnings: string[] = [];
      const candidates = [];

      for (const detailUrl of detailUrls) {
        const detailPageUrl = canonicalizeUrl(detailUrl);

        let detailHtml: string;
        try {
          detailHtml = await fetchPage(detailPageUrl);
        } catch (error) {
          warnings.push(`failed to fetch detail page: ${detailPageUrl} (${(error as Error).message})`);
          continue;
        }

        const parsedDetail = parseFubonDetail(detailHtml);
        if (!parsedDetail) {
          warnings.push(`failed to parse detail page: ${detailPageUrl} (unrecognized detail layout)`);
          continue;
        }

        const parsedValidity = parseDateRange(parsedDetail.content);
        const sourceIdentity = createSourceIdentity('bank-fubon', detailPageUrl);
        const sourceVersion = createSourceVersion(parsedDetail.content, parsedValidity);

        candidates.push({
          source: 'bank-fubon' as const,
          sourceUrl: detailPageUrl,
          sourceTitle: parsedDetail.title,
          sourceContent: parsedDetail.content,
          sourceIdentity,
          sourceVersion,
          sourceFingerprint: createSourceFingerprint('bank-fubon', sourceIdentity, sourceVersion),
          fetchedAt: new Date(),
          suggestions: {
            merchantNames: extractMerchantNames(parsedDetail.content),
            issuerNames: ['台北富邦銀行'],
            cardNames: extractCardNames(parsedDetail.content),
            networkNames: extractNetworkNames(parsedDetail.content)
          },
          parsedBenefitType: null,
          parsedCashbackRate: null,
          parsedFixedDiscountAmount: null,
          parsedAmountThreshold: null,
          parsedValidityStart: parsedValidity.parsedValidityStart,
          parsedValidityEnd: parsedValidity.parsedValidityEnd
        });
      }

      if (candidates.length === 0) {
        const diagnostics = warnings.length > 0 ? `\n${warnings.join('\n')}` : '';
        throw new Error(`no reward details could be read from official fubon pages${diagnostics}`);
      }

      return { candidates, warnings };
    }
  };
}
