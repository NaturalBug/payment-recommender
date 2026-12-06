import { RepositoryValidationError } from '../../repositories/errors';
import { createBankCardAdapter } from './shared';
import type { BankCardAdapter, BankCardSourceConfig, FetchPage } from './types';

export type { BankCardAdapter, ImportedCardCandidate } from './types';

const bankConfigs: Record<string, BankCardSourceConfig> = {
  taishin: {
    bank: 'taishin',
    issuerName: '台新銀行',
    listUrl: 'https://www.taishinbank.com.tw/TSB/personal/credit/intro/overview/',
    allowedHostnames: ['www.taishinbank.com.tw'],
    cardLinkPattern: /^\/TSB\/personal\/credit\/intro\/overview\/cg\d+\/card\d+\/?$/
  },
  esun: {
    bank: 'esun',
    issuerName: '玉山銀行',
    listUrl: 'https://www.esunbank.com/zh-tw/personal/credit-card/intro',
    allowedHostnames: ['www.esunbank.com'],
    cardLinkPattern: /^\/zh-tw\/personal\/credit-card\/intro\/(?!debit)[^/]+\/[^/]+$/,
    cardNameSuffixes: /\s*[-–|]\s*玉山銀行.*$/
  },
  fubon: {
    bank: 'fubon',
    issuerName: '台北富邦銀行',
    listUrl: 'https://www.fubon.com/banking/personal/credit_card/all_card/all_card.htm',
    allowedHostnames: ['www.fubon.com'],
    cardLinkPattern: /^\/banking\/personal\/credit_card\/all_card\/(?!Visa_Debit)([^/]+)\/\1\.htm$/i,
    cardNameSuffixes: /^信用卡-|\s*-\s*台北富邦銀行.*$/
  }
};

export const supportedBanks = Object.keys(bankConfigs);

export function getBankCardAdapter(bank: string, fetchPage?: FetchPage): BankCardAdapter {
  const config = bankConfigs[bank];
  if (!config) {
    throw new RepositoryValidationError(`unsupported bank: ${bank}`);
  }

  return createBankCardAdapter(config, fetchPage);
}
