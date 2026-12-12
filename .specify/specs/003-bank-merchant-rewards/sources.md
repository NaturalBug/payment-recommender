# Bank merchant reward source coverage (Task 1)

Checked date: 2026-12-12 (UTC+8)
User agent used for probes: `Mozilla/5.0 (compatible; reward-import-research/1.0; +https://github.com/)`
Request timeout: 30s

## Taishin Bank (台新銀行)

- **Decision**: Supported
- **Official entry page**: `https://www.taishinbank.com.tw/TSB/personal/credit/`
- **Supported list URL**: `https://mkp.taishinbank.com.tw/tscccms/promotion/offerList/A`
- **Supported detail URL pattern**: `https://mkpcard.taishinbank.com.tw/tscccms/promotion/detail/{promotionId}`
- **Hostnames used**: `mkp.taishinbank.com.tw`, `mkpcard.taishinbank.com.tw`
- **HTTP evidence**:
  - `GET /tscccms/promotion/offerList/A` → `200 text/html;charset=UTF-8`
  - `GET /tscccms/promotion/detail/WM_20260630112228562` → `200 text/html;charset=UTF-8`
- **Offer link structure evidence**:
  - List cards contain `<a class="card-holder" href="/tscccms/promotion/detail/WM_...">`
  - Example list text fields include `.card-title` and `.card-detail-list` with date text (`活動期間：2026-10-01~2026-12-31`)
- **Field-location evidence**:
  - Title: `<h1 class="content-title">...` and `<meta property="og:title" ...>`
  - Date: `.offer-subtitle`/`.subtitle` = `活動期間` with `<p>2026-10-01~2027-03-31</p>`
  - Terms/benefit: `.content-body` under `優惠內容`
- **Multiple offers on one detail page**: Not observed (single primary offer per detail URL in sampled page)

## E.SUN Bank (玉山銀行)

- **Decision**: Unsupported in this phase
- **Official entry page**: `https://www.esunbank.com/zh-tw/personal/credit-card/discount/`
- **Tested list URL**: `https://www.esunbank.com/zh-tw/personal/credit-card/discount/shops/all?category=food`
- **Tested detail URL pattern**: `https://www.esunbank.com/zh-tw/personal/credit-card/discount/shopInfo?sno={id}`
- **Hostname used**: `www.esunbank.com`
- **HTTP evidence**:
  - `GET /zh-tw/personal/credit-card/discount/shops/all?category=food` → `200 text/html; charset=utf-8`
  - `GET /zh-tw/personal/credit-card/discount/shopInfo?sno=3182` → `200 text/html; charset=utf-8`
- **Support rationale**:
  - The list HTML does not include stable server-rendered offer anchors (no visible `shopInfo?sno=` links in initial markup).
  - Offer results are populated by client-side JS calling `/api/client/CreditCardDiscount/DiscountSearchResult?sc_lang=zh-TW`.
  - Task constraints require using ordinary page fetches without script execution/workarounds; therefore this source is documented unsupported for this phase.
- **Multiple offers on one detail page**: Not confirmed in a static, script-free list flow.

## Taipei Fubon Bank (台北富邦銀行)

- **Decision**: Supported
- **Official entry page**: `https://www.fubon.com/banking/personal/credit_card/`
- **Supported list URL**: `https://cardpromote.taipeifubon.com.tw/promotion/Type?category=C`
- **Supported detail URL pattern**: `https://cardpromote.taipeifubon.com.tw/promotion/Detail?sn={sn}`
- **Hostname used**: `cardpromote.taipeifubon.com.tw`
- **HTTP evidence**:
  - `GET /promotion/Type?category=C` → `200 text/html;charset=UTF-8`
  - `GET /promotion/Detail?sn=C000279` → `200 text/html;charset=UTF-8`
- **Offer link structure evidence**:
  - List cards contain `<a href="Detail?sn=C000279" class="discount-link"></a>`
  - List card content includes `.discount-name`, `.discount-date`, `.discount-text`
- **Field-location evidence**:
  - Title: `<h2 class="detail-title">...` and `<title>富邦信用卡 - ...</title>`
  - Date: `<div class="detail-date">2026/01/01~2026/12/31</div>`
  - Terms/benefit: `<div class="detail-content">...前3期免息...</div>` and notice list
- **Multiple offers on one detail page**: Yes (sample detail page includes additional related offer cards under `你可能也喜歡` with more `Detail?sn=...` links)

## Fixture mapping

- `api/src/tests/fixtures/bankRewards/taishin-list.html` ← Taishin list URL
- `api/src/tests/fixtures/bankRewards/taishin-offer.html` ← Taishin detail URL sample
- `api/src/tests/fixtures/bankRewards/fubon-list.html` ← Fubon category list URL
- `api/src/tests/fixtures/bankRewards/fubon-offer.html` ← Fubon detail URL sample
- No E.SUN fixture is created because source is unsupported in this phase.
