import { fetchOfficialPage, normalizeHtmlText } from '../shared';
import { cardNetworkOverrides } from './networkOverrides';
import type { BankCardAdapter, BankCardSourceConfig, FetchPage, ImportedCardCandidate } from './types';

const networkPatterns: Array<[string, RegExp]> = [
  ['VISA', /visa/i],
  ['MASTERCARD', /master\s?card/i],
  ['JCB', /jcb/i],
  ['UNIONPAY', /銀聯|unionpay/i],
  ['AMEX', /american express|美國運通/i]
];

export function extractNetworkLabels(text: string): string[] {
  // Parenthetical notes often name networks that are explicitly unsupported.
  const mainText = text.replace(/[(（][^)）]*[)）]/g, ' ');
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
  fetchPage: FetchPage = fetchOfficialPage,
  networkOverrides: Record<string, string[]> = cardNetworkOverrides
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

        const sourceFingerprint = `${config.bank}:${link}`;
        const overrides = networkOverrides[sourceFingerprint];
        candidates.push({
          sourceFingerprint,
          sourceUrl: link,
          issuerName: config.issuerName,
          cardName,
          networkLabels: overrides
            ? [...overrides].sort()
            : extractNetworkLabels(normalizeHtmlText(html.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, ' '))),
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
