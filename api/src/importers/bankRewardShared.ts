import { createHash } from 'node:crypto';
import type { BankRewardImportSource } from '../repositories/types';
import { fetchOfficialPage } from './shared';

export { fetchOfficialPage };

export type DateRange = {
  parsedValidityStart: Date | null;
  parsedValidityEnd: Date | null;
};

const htmlEntities: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>'
};

const networkPatterns: Array<[string, RegExp]> = [
  ['VISA', /visa/i],
  ['MASTERCARD', /master\s?card|萬事達/i],
  ['JCB', /jcb/i],
  ['UNIONPAY', /銀聯|unionpay/i],
  ['AMEX', /american express|美國運通/i]
];

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(?:nbsp|amp|quot|#39|lt|gt);/gi, (entity) => htmlEntities[entity.toLowerCase()]);
}

function stripTags(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
}

export function normalizeWhitespace(value: string): string {
  return decodeHtmlEntities(value).replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeSemanticText(value: string): string {
  return normalizeWhitespace(value).replace(/\s*([，。！？、：；,.!?;:~～\-])\s*/g, '$1');
}

export function normalizeHtmlText(html: string): string {
  return normalizeWhitespace(stripTags(html));
}

export function canonicalizeUrl(url: URL): string {
  const normalized = new URL(url.toString());
  normalized.hash = '';
  return normalized.toString();
}

function validUtcDate(year: string, month: string, day: string): Date | null {
  const numericYear = Number(year);
  const numericMonth = Number(month);
  const numericDay = Number(day);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(numericYear, numericMonth - 1, numericDay);
  if (
    date.getUTCFullYear() !== numericYear ||
    date.getUTCMonth() + 1 !== numericMonth ||
    date.getUTCDate() !== numericDay
  ) {
    return null;
  }
  return date;
}

export function parseDateRange(text: string): DateRange {
  const datePattern =
    /(\d{4})[./-](\d{1,2})[./-](\d{1,2})\s*(?:至|到|~|-|－|—)\s*(\d{4})[./-](\d{1,2})[./-](\d{1,2})/;
  const match = text.match(datePattern);

  if (!match) {
    return { parsedValidityStart: null, parsedValidityEnd: null };
  }

  const [, startYear, startMonth, startDay, endYear, endMonth, endDay] = match;
  const start = validUtcDate(startYear, startMonth, startDay);
  const end = validUtcDate(endYear, endMonth, endDay);
  if (!start || !end || start > end) {
    return { parsedValidityStart: null, parsedValidityEnd: null };
  }
  end.setUTCHours(23, 59, 59, 999);

  return {
    parsedValidityStart: start,
    parsedValidityEnd: end
  };
}

export function extractNetworkNames(text: string): string[] {
  const filteredText = text
    .replace(/[(（][^)）]*(?:註|尚未|不支援|不適用|未介接)[^)）]*[)）]/g, ' ')
    .replace(/同一品牌不論何種卡種[^。；\n]*/g, ' ');

  return networkPatterns
    .filter(([, pattern]) => pattern.test(filteredText))
    .map(([label]) => label)
    .sort();
}

function collectUnique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

export function extractCardNames(text: string): string[] {
  const cardPattern = /([\u4e00-\u9fffA-Za-z0-9]+聯名卡)/g;
  const names: string[] = [];

  for (const match of text.matchAll(cardPattern)) {
    const normalized = normalizeWhitespace(match[1])
      .replace(/^刷/, '')
      .replace(/免稅店/g, '')
      .replace(/^(.+?)刷聯名卡$/, '$1聯名卡');

    if (!normalized || normalized === '聯名卡') {
      continue;
    }

    names.push(normalized);
  }

  return collectUnique(names);
}

export function extractMerchantNames(text: string): string[] {
  const merchantPattern = /(易遊網|[\u4e00-\u9fffA-Za-z0-9]{2,}(?:免稅店|旅遊))/g;
  const blocked = /(?:銀行|信用卡|折扣碼|優惠|活動|你可能也喜歡|富邦卡|台新卡|聯名卡)/;
  const names: string[] = [];

  for (const match of text.matchAll(merchantPattern)) {
    const value = normalizeWhitespace(match[1]);
    if (!blocked.test(value)) {
      names.push(value);
    }
  }

  return collectUnique(names);
}

export function createSourceIdentity(source: BankRewardImportSource, detailUrl: string): string {
  return `${source}:${detailUrl}`;
}

export function createSourceVersion(content: string, parsedDateRange: DateRange): string {
  const normalized = normalizeSemanticText(content);
  const start = parsedDateRange.parsedValidityStart?.toISOString() ?? '';
  const end = parsedDateRange.parsedValidityEnd?.toISOString() ?? '';
  return createHash('sha256').update(`${normalized}\n${start}\n${end}`).digest('hex').slice(0, 20);
}

export function createSourceFingerprint(source: BankRewardImportSource, sourceIdentity: string, sourceVersion: string): string {
  return createHash('sha256').update(`${source}\n${sourceIdentity}\n${sourceVersion}`).digest('hex').slice(0, 24);
}

export function isOfficialUrl(url: URL, allowedHostnames: string[], allowedPathPrefix: string): boolean {
  return url.protocol === 'https:' && allowedHostnames.includes(url.hostname) && url.pathname.startsWith(allowedPathPrefix);
}
