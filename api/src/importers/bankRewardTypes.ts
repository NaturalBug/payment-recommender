import type { BankRewardBankId, BankRewardImportSource } from '../repositories/types';

export type BankRewardSuggestions = {
  merchantNames: string[];
  issuerNames: string[];
  cardNames: string[];
  networkNames: string[];
};

export type BankRewardCandidate = {
  source: BankRewardImportSource;
  sourceFingerprint: string;
  sourceIdentity: string;
  legacySourceIdentity?: string;
  sourceVersion: string;
  sourceUrl: string;
  sourceTitle: string;
  sourceContent: string;
  fetchedAt: Date;
  suggestions: BankRewardSuggestions;
  parsedBenefitType: 'cashback' | 'fixed_discount' | null;
  parsedCashbackRate: number | null;
  parsedFixedDiscountAmount: number | null;
  parsedAmountThreshold: number | null;
  parsedValidityStart: Date | null;
  parsedValidityEnd: Date | null;
};

export type BankRewardImportResult = {
  candidates: BankRewardCandidate[];
  warnings: string[];
};

export type FetchPage = (url: string) => Promise<string>;

export type BankRewardSourceAdapter = {
  bank: BankRewardBankId;
  source: BankRewardImportSource;
  import(): Promise<BankRewardImportResult>;
};
