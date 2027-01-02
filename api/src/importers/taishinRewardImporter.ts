import { DomUtils, parseDocument } from 'htmlparser2';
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

function parseTaishinDetail(html: string): {
  offers: Array<{
    title: string;
    content: string;
    validityContent?: string;
    registrationId?: string;
    ambiguousValidity?: boolean;
  }>;
  warnings: string[];
  sharedContent?: string;
} | null {
  const titleMatch = html.match(/<h1\b[^>]*class=(['"]).*?content-title.*?\1[^>]*>([\s\S]*?)<\/h1>/i);

  if (!titleMatch) {
    return null;
  }

  const title = normalizeHtmlText(titleMatch[2]);
  if (!title) {
    return null;
  }

  const document = parseDocument(html);
  const accordion = DomUtils.findOne((element) => element.attribs.id === 'offer-accordion', document.children);
  if (accordion) {
    const cards = accordion.children.filter(DomUtils.isTag).filter((element) =>
      (element.attribs.class ?? '').split(/\s+/).includes('card')
    );
    const parsedCards = cards.map((card) => {
      const heading = DomUtils.findOne((element) =>
        element.name === 'button' && Boolean(element.attribs['data-bs-target']), card.children);
      const body = DomUtils.findOne((element) =>
        (element.attribs.class ?? '').split(/\s+/).includes('card-body'), card.children);
      const registrationButtons = body ? DomUtils.findAll((element) =>
        element.name === 'button' && Boolean(element.attribs.value), body.children) : [];
      const registrationIds = registrationButtons
        .map((button) => button.attribs.value.match(/^\/tscccms\/register\/selectOther\/(CC\d+)$/)?.[1])
        .filter((id): id is string => Boolean(id));
      const sectionTitle = heading ? normalizeHtmlText(DomUtils.getOuterHTML(heading, { encodeEntities: 'utf8' })) : '';
      const bodyText = body ? normalizeHtmlText(DomUtils.getOuterHTML(body, { encodeEntities: 'utf8' })) : '';
      return {
        title: sectionTitle ? `${title} - ${sectionTitle}` : title,
        content: sectionTitle && bodyText ? normalizeHtmlText(`${title} ${sectionTitle} ${bodyText}`) : '',
        validityContent: bodyText,
        registrationId: registrationIds.length === 1 ? registrationIds[0] : undefined
      };
    });
    const offers = parsedCards.filter((offer) =>
      offer.content && offer.registrationId &&
      parsedCards.filter((other) => other.registrationId === offer.registrationId).length === 1
    );
    const warnings = parsedCards.filter((offer) => !offers.includes(offer)).map((offer) =>
      `could not identify an independent offer reliably: ${offer.title}`
    );
    if (cards.length === 0) {
      warnings.push('unrecognized offer accordion layout');
    }
    DomUtils.removeElement(accordion);
    const sharedContent = DomUtils.findAll((element) =>
      (element.attribs.class ?? '').split(/\s+/).includes('offer-row'), document.children)
      .map((row) => normalizeHtmlText(DomUtils.getOuterHTML(row, { encodeEntities: 'utf8' })))
      .join('\n');
    warnings.push('check the official page for shared terms not included in individual offers');
    return { offers, warnings, sharedContent };
  }

  const rows = DomUtils.findAll((element) =>
    (element.attribs.class ?? '').split(/\s+/).includes('offer-row'), document.children)
    .map((section) => normalizeHtmlText(DomUtils.getOuterHTML(section, { encodeEntities: 'utf8' })))
    .filter(Boolean);

  if (rows.length === 0) {
    return null;
  }

  const content = normalizeHtmlText(`${title}\n${rows.join('\n')}`);
  const ranges = [...content.matchAll(/\d{4}[./-]\d{1,2}[./-]\d{1,2}\s*(?:至|到|~|～|-|－|—)\s*(?:\d{4}[./-])?\d{1,2}[./-]\d{1,2}/g)]
    .map(([range]) => {
      const { parsedValidityStart, parsedValidityEnd } = parseSectionValidity(`活動期間：${range}`);
      return parsedValidityStart && parsedValidityEnd
        ? `${parsedValidityStart.toISOString()}-${parsedValidityEnd.toISOString()}`
        : range;
    });
  const ambiguousValidity = new Set(ranges).size > 1;
  return {
    offers: [{ title, content, ambiguousValidity }],
    warnings: ambiguousValidity ? ['multiple date ranges on an unstructured detail page require manual review'] : []
  };
}

function parseSectionValidity(content: string) {
  const empty = { parsedValidityStart: null, parsedValidityEnd: null };
  const match = content.match(
    /活動期間\s*[：:]\s*(\d{4})[./-](\d{1,2})[./-](\d{1,2})\s*(?:至|到|~|～|-|－|—)\s*(?:(\d{4})[./-])?(\d{1,2})[./-](\d{1,2})/
  );
  if (!match) {
    return empty;
  }
  const [, startYear, startMonth, startDay, explicitEndYear, endMonth, endDay] = match;
  const endYear = explicitEndYear ?? startYear;
  const dates = parseDateRange(`${startYear}-${startMonth}-${startDay}~${endYear}-${endMonth}-${endDay}`);
  const start = dates.parsedValidityStart;
  const end = dates.parsedValidityEnd;
  if (!start || !end || start > end ||
      start.getUTCFullYear() !== Number(startYear) || start.getUTCMonth() + 1 !== Number(startMonth) ||
      start.getUTCDate() !== Number(startDay) || end.getUTCFullYear() !== Number(endYear) ||
      end.getUTCMonth() + 1 !== Number(endMonth) || end.getUTCDate() !== Number(endDay)) {
    return empty;
  }
  return dates;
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

        warnings.push(...parsedDetail.warnings.map((warning) => `${detailPageUrl}: ${warning}`));
        for (const offer of parsedDetail.offers) {
          const parsedValidity = offer.ambiguousValidity
            ? { parsedValidityStart: null, parsedValidityEnd: null }
            : offer.registrationId
              ? parseSectionValidity(offer.validityContent ?? '')
              : parseDateRange(offer.content);
          const legacySourceIdentity = createSourceIdentity('bank-taishin', detailPageUrl);
          const sourceIdentity = offer.registrationId
            ? `${legacySourceIdentity}#registration=${offer.registrationId}`
            : legacySourceIdentity;
          const sourceVersion = createSourceVersion(`${offer.content}\n${parsedDetail.sharedContent ?? ''}`, parsedValidity);

          candidates.push({
            source: 'bank-taishin' as const,
            sourceUrl: detailPageUrl,
            sourceTitle: offer.title,
            sourceContent: offer.content,
            sourceIdentity,
            ...(offer.registrationId ? { legacySourceIdentity } : {}),
            sourceVersion,
            sourceFingerprint: createSourceFingerprint('bank-taishin', sourceIdentity, sourceVersion),
            fetchedAt: new Date(),
            suggestions: {
              merchantNames: extractMerchantNames(offer.content),
              issuerNames: ['台新銀行'],
              cardNames: extractCardNames(offer.content),
              networkNames: extractNetworkNames(offer.content)
            },
            parsedBenefitType: null,
            parsedCashbackRate: null,
            parsedFixedDiscountAmount: null,
            parsedAmountThreshold: null,
            parsedValidityStart: parsedValidity.parsedValidityStart,
            parsedValidityEnd: parsedValidity.parsedValidityEnd
          });
        }
      }

      if (candidates.length === 0) {
        const diagnostics = warnings.length > 0 ? `\n${warnings.join('\n')}` : '';
        throw new Error(`no reward details could be read from official taishin pages${diagnostics}`);
      }

      return { candidates, warnings };
    }
  };
}
