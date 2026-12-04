import type { FetchPage } from '../types';

export type ImportedCardCandidate = {
  sourceFingerprint: string;
  sourceUrl: string;
  issuerName: string;
  cardName: string;
  networkLabels: string[];
  fetchedAt: Date;
};

export type BankCardAdapter = {
  bank: string;
  import(): Promise<ImportedCardCandidate[]>;
};

export type BankCardSourceConfig = {
  bank: string;
  issuerName: string;
  listUrl: string;
  allowedHostnames: string[];
  cardLinkPattern: RegExp;
  cardNameSuffixes?: RegExp;
};

export type { FetchPage };
