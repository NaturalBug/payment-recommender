import { fetchOfficialPage, normalizeHtmlText } from '../shared';
import type { BankCardAdapter, BankCardSourceConfig, FetchPage, ImportedCardCandidate } from './types';

const networkPatterns: Array<[string, RegExp]> = [
  ['VISA', /visa/i],
  ['MASTERCARD', /master\s?card|萬事達/i],
  ['JCB', /jcb/i],
  ['UNIONPAY', /銀聯|unionpay/i],
  ['AMEX', /american express|美國運通/i]
];

// Announcement and debit-card links (e.g. site-wide notices) name networks unrelated to the card.
function removeNoticeLinks(html: string): string {
  return html.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, (link) => (/公告|金融卡|簽帳/.test(link) ? ' ' : link));
}

export function extractNetworkLabels(text: string): string[] {
  // Drop notes that name networks only to exclude them or in generic application terms.
  const mainText = text
    .replace(/[(（][^)）]*(?:註|尚未|不支援|不適用|未介接)[^)）]*[)）]/g, ' ')
    .replace(/不論[^，。；]*/g, ' ');
  return networkPatterns
    .filter(([, pattern]) => pattern.test(mainText))
    .map(([label]) => label)
    .sort();
}

function extractCardLinks(html: string, config: BankCardSourceConfig): string[] {
  const urls = new Set<string>();

  for (const match of html.matchAll(/<a\b[^>]*href=(["'])(.*?)\1/gi)) {
    const href = match[2].trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) {
      continue;
    }

    let url: URL;
    try {
      url = new URL(href, config.listUrl);
    } catch {
      continue;
    }

    if (
      url.protocol === 'https:' &&
      config.allowedHostnames.includes(url.hostname) &&
      config.cardLinkPattern.test(url.pathname)
    ) {
      url.hash = '';
      url.search = '';
      urls.add(url.toString());
    }
  }

  return [...urls];
}

export function extractCardName(html: string, suffixes?: RegExp): string {
  const heading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const headingText = heading ? normalizeHtmlText(heading[1]) : '';
  if (headingText) {
    return headingText;
  }

  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = title ? normalizeHtmlText(title[1]) : '';
  return suffixes ? titleText.replace(suffixes, '').trim() : titleText;
}

export function createBankCardAdapter(
  config: BankCardSourceConfig,
  fetchPage: FetchPage = fetchOfficialPage
): BankCardAdapter {
  const listUrl = new URL(config.listUrl);
  if (listUrl.protocol !== 'https:' || !config.allowedHostnames.includes(listUrl.hostname)) {
    throw new Error(`unsupported official url: ${config.listUrl}`);
  }

  return {
    bank: config.bank,
    async import() {
      const links = extractCardLinks(await fetchPage(listUrl.toString()), config);
      if (links.length === 0) {
        throw new Error(`no card links found at ${listUrl.toString()}; the page may require scripts or block automated access`);
      }

      const candidates: ImportedCardCandidate[] = [];
      for (const link of links) {
        let html: string;
        try {
          html = await fetchPage(link);
        } catch {
          continue;
        }

        const cardName = extractCardName(html, config.cardNameSuffixes);
        if (!cardName) {
          continue;
        }

        candidates.push({
          sourceFingerprint: `${config.bank}:${link}`,
          sourceUrl: link,
          issuerName: config.issuerName,
          cardName,
          networkLabels: extractNetworkLabels(normalizeHtmlText(removeNoticeLinks(html))),
          fetchedAt: new Date()
        });
      }

      if (candidates.length === 0) {
        throw new Error('no card details could be read from the official pages');
      }

      return candidates;
    }
  };
}
