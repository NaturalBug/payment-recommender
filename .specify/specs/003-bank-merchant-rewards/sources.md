# Bank merchant reward source coverage (Task 1)

Checked date: 2026-12-12 (UTC+8)
User agent used for probes: `Mozilla/5.0 (compatible; reward-import-research/1.0; +https://github.com/)`
Request timeout: 30s

## Taishin Bank (台新銀行)

- **Decision**: Supported
- **Official entry page**: `https://www.taishinbank.com.tw/TSB/personal/credit/`
- **Supported list URL**: `https://mkp.taishinbank.com.tw/tscccms/promotion/offerList/A`
- **Supported detail URL pattern**: `https://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/{promotionId}`
- **Merchant-specific detail sample**: `https://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/WM_20260903141803056`
- **Hostnames used**: `mkp.taishinbank.com.tw`, `mkpcard.taishinbank.com.tw`
- **HTTP evidence**:
  - `GET /tscccms/promotion/offerList/A` → `200 text/html;charset=UTF-8`
  - `GET /tscccms/promotion/detail/WM_20260903141803056` → `200 text/html;charset=UTF-8`
- **Offer link structure evidence**:
  - List cards contain `<a class="card-holder" href="/tscccms/promotion/detail/WM_...">`
  - Merchant card example text: `昇恆昌免稅店刷聯名卡，滿額贈20吋雙開式行李箱、刷卡金2千元`
- **Field-location evidence**:
  - Title: `<h1 class="content-title">昇恆昌免稅店刷聯名卡...` and `<meta property="og:title" ...>`
  - Date: `活動期間` blocks (e.g. `2026/12/1-2027/01/11`, `2026/10/1-12/31`)
  - Terms/benefit: `優惠內容` block with merchant-specific benefits (`刷卡金`, `Moomin行李箱`)
- **Multiple offers on one detail page**: Yes (same detail page contains multiple merchant campaign segments by period)
- **Accordion handling**: The sample's `#offer-accordion` contains separate `.card` sections.
  Three sections contain distinct `/tscccms/register/selectOther/CC...` registration codes;
  their codes, scoped to the detail URL, identify individual draft lineages. The accordion's
  `heading1` / `collapse1` identifiers are positional and are not used as identities.
  Sections without a unique registration code are skipped with a diagnostic rather than
  guessed. Registration codes can change or disappear; existing published split offers are
  not automatically retired when that happens and must be checked manually.
  Section dates are taken from the section's `活動期間`; ambiguous dates remain unset.
  Page-level terms are tracked for version changes but must be checked on the official page,
  since they can describe several offers. The first published split offer replaces any
  previously published combined-page promotion; the remaining offers require separate review.
  An unstructured page with conflicting date ranges retains a review draft with dates unset.

## E.SUN Bank (玉山銀行)

- **Decision**: Unsupported in this phase
- **Official entry page**: `https://www.esunbank.com/zh-tw/personal/credit-card/discount/`
- **Tested list URL**: `https://www.esunbank.com/zh-tw/personal/credit-card/discount/shops/all?category=travel`
- **Tested detail URL pattern**: `https://www.esunbank.com/zh-tw/personal/credit-card/discount/shopInfo?sno={id}`
- **Hostname used**: `www.esunbank.com`
- **HTTP evidence**:
  - `GET /zh-tw/personal/credit-card/discount/shops/all?category=travel` → `200 text/html; charset=utf-8`
- **Support rationale**:
  - Static list HTML does not expose stable server-rendered `shopInfo?sno=` anchors.
  - Offer results are populated by client-side JS calling `/api/client/CreditCardDiscount/DiscountSearchResult?sc_lang=zh-TW`.
  - Under no-script/no-workaround constraints, static list-to-detail extraction is not reliably supported.
- **Field-location evidence**:
  - Title/content/date/benefit locations are intentionally **not mapped** for this phase because there is no stable script-free list-to-detail path to extract candidate offers.
- **Multiple offers on one detail page**: Not confirmed in a static, script-free list flow.

## Taipei Fubon Bank (台北富邦銀行)

- **Decision**: Supported
- **Official entry page**: `https://www.fubon.com/banking/personal/credit_card/`
- **Supported list URL**: `https://cardpromote.taipeifubon.com.tw/promotion/Type?category=C`
- **Supported detail URL pattern**: `https://cardpromote.taipeifubon.com.tw/promotion/Detail?sn={sn}`
- **Merchant-specific detail sample**: `https://cardpromote.taipeifubon.com.tw/promotion/Detail?sn=C000331`
- **Hostname used**: `cardpromote.taipeifubon.com.tw`
- **HTTP evidence**:
  - `GET /promotion/Type?category=C` → `200 text/html;charset=UTF-8`
  - `GET /promotion/Detail?sn=C000331` → `200 text/html;charset=UTF-8`
- **Offer link structure evidence**:
  - List cards contain `<a href="Detail?sn=C000331" class="discount-link"></a>`
  - Merchant list entries include `易遊網1212年終慶`, `雄獅旅遊 鐵道旅遊季`, `東南旅遊`
- **Field-location evidence**:
  - Title: `<h2 class="detail-title">易遊網1212年終慶</h2>` and `<title>富邦信用卡 - 易遊網1212年終慶</title>`
  - Date: `<div class="detail-date">2026/12/11~2026/12/17</div>`
  - Terms/benefit: `<div class="detail-content">...折扣碼...` and notice block
- **Multiple offers on one detail page**: Yes (related offers under `你可能也喜歡` with additional `Detail?sn=...` links)

## Fixture mapping

- `api/src/tests/fixtures/bankRewards/taishin-list.html` ← Taishin list URL
- `api/src/tests/fixtures/bankRewards/taishin-offer.html` ← Taishin merchant detail sample `WM_20260903141803056`
- `api/src/tests/fixtures/bankRewards/fubon-list.html` ← Fubon category list URL
- `api/src/tests/fixtures/bankRewards/fubon-offer.html` ← Fubon merchant detail sample `C000331`
- No E.SUN fixture is created because source is unsupported in this phase.
