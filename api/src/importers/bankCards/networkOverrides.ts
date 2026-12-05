// Curated card networks for pages whose text does not state them reliably.
// Key: sourceFingerprint (`<bank>:<card page url>`). Value: labels from
// VISA, MASTERCARD, JCB, UNIONPAY, AMEX. An entry replaces detected labels.
const taishin = 'taishin:https://www.taishinbank.com.tw/TSB/personal/credit/intro/overview';

export const cardNetworkOverrides: Record<string, string[]> = {
  [`${taishin}/cg008/card001/`]: ['VISA'],
  [`${taishin}/cg013/card0001/`]: ['MASTERCARD', 'VISA'],
  [`${taishin}/cg019/card001/`]: ['MASTERCARD'],
  [`${taishin}/cg038/card001/`]: ['JCB', 'MASTERCARD']
};
