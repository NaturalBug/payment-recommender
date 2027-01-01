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

const listUrl = 'https://mkp.taishinbank.com.tw/tscccms/promotion/offerList/A';
const detailBaseUrl = 'https://mkpcard.taishinbank.com.tw';
const detailPathPrefix = '/tscccms/promotion/detail/';
const listHostnames = ['mkp.taishinbank.com.tw'];
const detailHostnames = ['mkpcard.taishinbank.com.tw'];

function extractTaishinDetailUrls(html: string): URL[] {
  const urls = new Set<string>();

  for (const match of html.matchAll(/<a\b[^>]*class=(['"]).*?card-holder.*?\1[^>]*href=(['"])(.*?)\2/gi)) {
    const href = match[3].trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(href, listUrl);
    } catch {
      continue;
    }

    if (!isOfficialUrl(resolved, listHostnames, detailPathPrefix)) {
      continue;
    }

    const canonical = new URL(resolved.pathname + resolved.search, detailBaseUrl);
    if (!isOfficialUrl(canonical, detailHostnames, detailPathPrefix)) {
      continue;
    }

    urls.add(canonicalizeUrl(canonical));
  }

  return [...urls].map((url) => new URL(url));
}

function parseTaishinDetail(html: string): { title: string; content: string } | null {
  const titleMatch = html.match(/<h1\b[^>]*class=(['"]).*?content-title.*?\1[^>]*>([\s\S]*?)<\/h1>/i);

  if (!titleMatch) {
    return null;
  }

  const title = normalizeHtmlText(titleMatch[2]);
  if (!title) {
    return null;
  }

  const rows = [...html.matchAll(/<div\b[^>]*class=(['"]).*?offer-row.*?\1[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)]
    .map(([, , section]) => normalizeHtmlText(section))
    .filter(Boolean);

  if (rows.length === 0) {
    return null;
  }

  const content = normalizeHtmlText(`${title}\n${rows.join('\n')}`);
  return { title, content };
}

export function createTaishinRewardImporter(fetchPage: FetchPage = fetchOfficialPage): BankRewardSourceAdapter {
  return {
    bank: 'taishin',
    source: 'bank-taishin',
    async import() {
      const html = await fetchPage(listUrl);
      const detailUrls = extractTaishinDetailUrls(html);

      if (detailUrls.length === 0) {
        throw new Error('unrecognized list layout for taishin');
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

        const parsedDetail = parseTaishinDetail(detailHtml);
        if (!parsedDetail) {
          warnings.push(`failed to parse detail page: ${detailPageUrl} (unrecognized detail layout)`);
          continue;
        }

        const parsedValidity = parseDateRange(parsedDetail.content);
        const sourceIdentity = createSourceIdentity('bank-taishin', detailPageUrl);
        const sourceVersion = createSourceVersion(parsedDetail.content, parsedValidity);

        candidates.push({
          source: 'bank-taishin' as const,
          sourceUrl: detailPageUrl,
          sourceTitle: parsedDetail.title,
          sourceContent: parsedDetail.content,
          sourceIdentity,
          sourceVersion,
          sourceFingerprint: createSourceFingerprint('bank-taishin', sourceIdentity, sourceVersion),
          fetchedAt: new Date(),
          suggestions: {
            merchantNames: extractMerchantNames(parsedDetail.content),
            issuerNames: ['台新銀行'],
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
        throw new Error(`no reward details could be read from official taishin pages${diagnostics}`);
      }

      return { candidates, warnings };
    }
  };
}
