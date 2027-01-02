const ruleMerchantSelect = document.getElementById('rule-merchant');
const merchantForm = document.getElementById('merchant-form');
const paymentMethodForm = document.getElementById('payment-method-form');
const physicalOutletForm = document.getElementById('physical-outlet-form');
const branchForm = document.getElementById('branch-form');
const rewardRuleForm = document.getElementById('reward-rule-form');
const refreshCatalogButton = document.getElementById('refresh-catalog');
const catalogStatus = document.getElementById('catalog-status');
const merchantsContainer = document.getElementById('merchants');
const paymentMethodsContainer = document.getElementById('payment-methods');
const paymentMethodTypeForm = document.getElementById('payment-method-type-form');
const paymentMethodTypesContainer = document.getElementById('payment-method-types');
const paymentMethodTypeUsage = document.getElementById('payment-method-type-usage');
const paymentMethodTypeSelect = document.getElementById('payment-method-type');
const outletsContainer = document.getElementById('outlets');
const branchesContainer = document.getElementById('branches');
const acceptanceMerchantSelect = document.getElementById('acceptance-merchant');
const branchMerchantSelect = document.getElementById('branch-merchant');
const branchOutletSelect = document.getElementById('branch-outlet');
const acceptedPaymentMethods = document.getElementById('accepted-payment-methods');
const rewardRules = document.getElementById('reward-rules');
const publishedPromotionsContainer = document.getElementById('published-promotions');
const ruleOutletSelect = document.getElementById('rule-outlet');
const benefitTypeSelect = document.getElementById('benefit-type');
const cashbackRateInput = document.getElementById('cashback-rate');
const fixedDiscountAmountInput = document.getElementById('fixed-discount-amount');
const promotionDraftStatusFilter = document.getElementById('promotion-draft-status');
const importRunsContainer = document.getElementById('import-runs');
const bankRewardImportBankSelect = document.getElementById('bank-reward-import-bank');
const bankRewardImportTrigger = document.getElementById('bank-reward-import-trigger');
const promotionDraftsContainer = document.getElementById('promotion-drafts');
const cardDraftStatusFilter = document.getElementById('card-draft-status');
const cardDraftsContainer = document.getElementById('card-drafts');
const adminApiKeyInput = document.getElementById('admin-api-key');
const connectAdminButton = document.getElementById('connect-admin');
const catalogControls = document.getElementById('catalog-controls');
const issuerForm = document.getElementById('issuer-form');
const issuersContainer = document.getElementById('issuers');
const cardForm = document.getElementById('card-form');
const cardIssuerSelect = document.getElementById('card-issuer');
const cardNetworkSelect = document.getElementById('card-network');
const cardsContainer = document.getElementById('cards');
const cardRulesForm = document.getElementById('card-rules-form');
const cardRulesNetworks = document.getElementById('card-rules-networks');
const cardRulesWarning = document.getElementById('card-rules-warning');
const cardRulesSubmitButton = cardRulesForm.querySelector('button[type="submit"]');
const apiBaseUrl = `http://${window.location.hostname}:4000`;
const today = new Date().toISOString().slice(0, 10);

let adminApiKey = '';
let merchants = [];
let paymentMethods = [];
let publishedPromotions = [];
let paymentMethodTypes = [];
let physicalOutlets = [];
let merchantBranches = [];
let importRuns = [];
let promotionDrafts = [];
let cardDrafts = [];
let issuers = [];
let cards = [];
let acceptanceRequestGeneration = 0;
let cardRulesMerchantId = null;
let hiddenCardRuleState = { hiddenIssuerIdsByNetwork: {}, hiddenExcludedCardIds: [] };
let loadedCardRulesBaseline = null;

refreshCatalogButton.disabled = true;
document.getElementById('validity-start').value = today;
document.getElementById('validity-end').value = today;
cashbackRateInput.required = true;
fixedDiscountAmountInput.required = false;

function syncBenefitInputs() {
  const isCashback = benefitTypeSelect.value === 'cashback';
  cashbackRateInput.required = isCashback;
  fixedDiscountAmountInput.required = !isCashback;
  cashbackRateInput.disabled = !isCashback;
  fixedDiscountAmountInput.disabled = isCashback;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function formatOptionalValue(value, fallback = '—') {
  return value === null || value === undefined || value === '' ? fallback : String(value);
}

function findMerchantName(merchantId) {
  return merchants.find((merchant) => merchant.id === merchantId)?.name || `Merchant #${merchantId}`;
}

async function requestJson(path, options = {}) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-API-Key': adminApiKey,
      ...options.headers
    }
  });
  const json = await response.json();

  if (!response.ok) {
    throw new Error(json.message || 'Request failed');
  }

  return json;
}

async function connectAdmin() {
  const candidateKey = adminApiKeyInput.value.trim();

  if (!candidateKey) {
    setCatalogStatus('Enter an Admin API key before connecting.', true);
    return;
  }

  adminApiKey = candidateKey;
  catalogControls.disabled = true;
  refreshCatalogButton.disabled = true;
  connectAdminButton.disabled = true;
  connectAdminButton.textContent = 'Connecting...';
  setCatalogStatus('Connecting...');

  try {
    await refreshCatalog();
    catalogControls.disabled = false;
    refreshCatalogButton.disabled = false;
    connectAdminButton.textContent = 'Connected';
  } catch (error) {
    adminApiKey = '';
    connectAdminButton.textContent = 'Connect';
    setCatalogStatus(error.message, true);
  } finally {
    connectAdminButton.disabled = false;
  }
}

async function fetchMerchants() {
  const json = await requestJson('/api/admin/merchants');
  return json.data || [];
}

async function fetchPaymentMethods() {
  const json = await requestJson('/api/admin/payment-methods');
  return json.data || [];
}

async function fetchPaymentMethodTypes() {
  const json = await requestJson('/api/admin/payment-method-types');
  return json.data || [];
}

async function fetchMerchantBranches(merchantId) {
  const json = await requestJson(`/api/admin/merchants/${encodeURIComponent(merchantId)}/branches`);
  return json.data || [];
}

async function fetchOutlets() {
  const json = await requestJson('/api/admin/outlets');
  return json.data || [];
}

async function fetchPublishedPromotions() {
  const json = await requestJson('/api/admin/promotions');
  return json.data || [];
}

async function fetchRewardRules() {
  const json = await requestJson('/api/admin/reward-rules');
  return json.data || [];
}

async function fetchImportRuns() {
  const json = await requestJson('/api/admin/import-runs');
  return json.data || [];
}

async function triggerBankRewardImport(bank) {
  const json = await requestJson('/api/admin/bank-reward-imports', {
    method: 'POST',
    body: JSON.stringify({ bank })
  });
  return json.data;
}

async function fetchPromotionDrafts(status = promotionDraftStatusFilter.value) {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const json = await requestJson(`/api/admin/promotion-drafts${query}`);
  return json.data || [];
}

async function fetchCardDrafts(status = cardDraftStatusFilter.value) {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const json = await requestJson(`/api/admin/card-drafts${query}`);
  return json.data || [];
}

function cardLabel(card) {
  const issuerName = issuers.find((issuer) => issuer.id === card.issuerId)?.name;
  return issuerName ? issuerName + ' ' + card.name : card.name;
}

async function fetchIssuers() {
  const json = await requestJson('/api/admin/issuers');
  return json.data || [];
}

async function fetchCards() {
  const json = await requestJson('/api/admin/cards');
  return json.data || [];
}

async function fetchCardRules(merchantId) {
  const json = await requestJson(`/api/admin/merchants/${encodeURIComponent(merchantId)}/card-rules`);
  return json.data || { issuerIdsByNetwork: {}, excludedCardIds: [] };
}

async function fetchAcceptedPaymentMethods(merchantId) {
  const json = await requestJson(`/api/admin/merchants/${encodeURIComponent(merchantId)}/payment-methods`);
  return json.data || [];
}

function renderMerchantOptions() {
  const options = merchants.length
    ? merchants.map((merchant) => `<option value="${merchant.id}">${escapeHtml(merchant.name)}</option>`).join('')
    : '<option value="">Add a merchant first</option>';

  ruleMerchantSelect.innerHTML = options;
  acceptanceMerchantSelect.innerHTML = options;
  branchMerchantSelect.innerHTML = options;
  branchOutletSelect.innerHTML = [
    '<option value="">No Outlet association</option>',
    ...physicalOutlets.map((outlet) => `<option value="${outlet.id}">${escapeHtml(outlet.name)}${outlet.location ? ` — ${escapeHtml(outlet.location)}` : ''}</option>`)
  ].join('');
  renderOutletOptions(ruleOutletSelect, ruleMerchantSelect.value, null);
}

function renderOutletOptions(select, merchantId, selectedOutletId, readOnly = false) {
  const options = merchantBranches.filter((branch) => String(branch.merchantId) === String(merchantId));
  const disabled = readOnly ? ' disabled' : '';
  select.innerHTML = [
    '<option value="">All branches</option>',
    ...options.map((outlet) => `
      <option value="${outlet.id}"${String(outlet.id) === String(selectedOutletId ?? '') ? ' selected' : ''}${disabled}>
        ${escapeHtml(outlet.name)}${outlet.location ? ` — ${escapeHtml(outlet.location)}` : ''}
      </option>
    `)
  ].join('');
  if (readOnly && selectedOutletId && !options.some((outlet) => outlet.id === selectedOutletId)) {
    select.innerHTML += `<option value="${selectedOutletId}" selected disabled>Branch #${selectedOutletId}</option>`;
  }
}

function renderPaymentMethodOptions() {
  document.getElementById('payment-method').innerHTML = paymentMethods.length
    ? paymentMethods.map((method) => `<option value="${method.id}">${escapeHtml(method.name)}</option>`).join('')
    : '<option value="">Add a payment method first</option>';
}

function renderMerchants() {
  if (!merchants.length) {
    merchantsContainer.innerHTML = '<p class="muted">No merchants configured.</p>';
    return;
  }

  merchantsContainer.innerHTML = `
    <table>
      <thead><tr><th>Merchant</th><th></th></tr></thead>
      <tbody>
        ${merchants.map((merchant) => `
          <tr>
            <td>${escapeHtml(merchant.name)}</td>
            <td class="table-actions">
              <button class="secondary-button edit-merchant" type="button" data-merchant-id="${merchant.id}" data-merchant-name="${escapeHtml(merchant.name)}">Edit</button>
              <button class="danger-button delete-merchant" type="button" data-merchant-id="${merchant.id}">Delete</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function paymentMethodTypeOptions(selected) {
  const names = paymentMethodTypes.map((type) => type.name);
  if (selected && !names.includes(selected)) {
    names.unshift(selected);
  }
  return names.map((name) => `<option value="${escapeHtml(name)}"${name === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
}

function renderPaymentMethodTypes() {
  const previous = paymentMethodTypeSelect.value;
  paymentMethodTypeSelect.innerHTML = paymentMethodTypeOptions(previous);
  paymentMethodTypeUsage.hidden = true;

  if (!paymentMethodTypes.length) {
    paymentMethodTypesContainer.innerHTML = '<p class="muted">No payment method types configured.</p>';
    return;
  }

  paymentMethodTypesContainer.innerHTML = `
    <table>
      <thead><tr><th>Type</th><th>Payment methods</th><th></th></tr></thead>
      <tbody>
        ${paymentMethodTypes.map((type) => `
          <tr>
            <td>${escapeHtml(type.name)}</td>
            <td>${escapeHtml(type.paymentMethodCount)}</td>
            <td class="table-actions">
              <button class="danger-button delete-payment-method-type" type="button" data-type-id="${type.id}">Delete</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderTypeUsage(type, users) {
  const others = paymentMethodTypes.filter((item) => item.id !== type.id);
  paymentMethodTypeUsage.dataset.typeId = String(type.id);
  paymentMethodTypeUsage.hidden = false;
  paymentMethodTypeUsage.innerHTML = `
    <p>Type "${escapeHtml(type.name)}" is still used by ${users.length} payment method(s). Choose what to do with each one, then delete the type again.</p>
    <table>
      <tbody>
        ${users.map((method) => `
          <tr>
            <td>${escapeHtml(method.name)}</td>
            <td>
              <select data-payment-method-id="${method.id}" aria-label="New type for ${escapeHtml(method.name)}">
                ${others.map((item) => `<option value="${escapeHtml(item.name)}">${escapeHtml(item.name)}</option>`).join('')}
              </select>
            </td>
            <td class="table-actions">
              <button class="secondary-button type-usage-move" type="button" data-payment-method-id="${method.id}"${others.length ? '' : ' disabled'}>Change type</button>
              <button class="danger-button type-usage-delete" type="button" data-payment-method-id="${method.id}">Delete method</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
    <button class="secondary-button type-usage-close" type="button">Keep as is</button>
  `;
}

function renderPaymentMethods() {
  if (!paymentMethods.length) {
    paymentMethodsContainer.innerHTML = '<p class="muted">No payment methods configured.</p>';
    return;
  }

  paymentMethodsContainer.innerHTML = `
    <table>
      <thead><tr><th>Payment method</th><th>Type</th><th></th></tr></thead>
      <tbody>
        ${paymentMethods.map((method) => `
          <tr>
            <td>${escapeHtml(method.name)}</td>
            <td>
              <select class="payment-method-type-select" data-payment-method-id="${method.id}" aria-label="Type for ${escapeHtml(method.name)}">
                ${paymentMethodTypeOptions(method.type)}
              </select>
            </td>
            <td class="table-actions">
              <button class="secondary-button edit-payment-method" type="button" data-payment-method-id="${method.id}">Rename</button>
              <button class="danger-button delete-payment-method" type="button" data-payment-method-id="${method.id}">Delete</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderRewardRules(rules) {
  if (!rules.length) {
    rewardRules.innerHTML = '<p class="muted">No reward rules configured.</p>';
    return;
  }

  rewardRules.innerHTML = `
    <table>
      <thead><tr><th>Merchant</th><th>Method</th><th>Benefit</th><th>Branch</th><th>Validity</th><th></th></tr></thead>
      <tbody>
        ${rules.map((rule) => `
          <tr>
            <td>${escapeHtml(rule.merchantName)}</td>
            <td>${escapeHtml(paymentMethods.find((method) => method.id === rule.paymentMethodId)?.name ?? rule.paymentMethodId)}</td>
            <td>${rule.benefitType === 'fixed_discount'
              ? `NT$ ${escapeHtml(rule.fixedDiscountAmount)} off`
              : `${(Number(rule.cashbackRate) * 100).toFixed(2)}% cashback`}</td>
            <td>${escapeHtml(rule.outletName || 'All branches')}</td>
            <td>${escapeHtml(rule.validityStart)} - ${escapeHtml(rule.validityEnd)}</td>
            <td><button class="danger-button delete-rule" type="button" data-rule-id="${escapeHtml(rule.id)}">Delete</button></td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderPublishedPromotions() {
  if (!publishedPromotions.length) {
    publishedPromotionsContainer.innerHTML = '<p class="muted">No published promotions.</p>';
    return;
  }

  const names = (ids, items) => ids
    .map((id) => items.find((item) => item.id === id)?.name ?? `#${id}`)
    .join(', ');
  const branchNames = (ids) => ids.map((id) => {
    const branch = merchantBranches.find((item) => item.id === id);
    return branch ? `${findMerchantName(branch.merchantId)} — ${branch.name}` : `#${id}`;
  }).join(', ');
  const cardNames = (ids) => ids
    .map((id) => {
      const card = cards.find((item) => item.id === id);
      return card ? cardLabel(card) : `#${id}`;
    })
    .join(', ');
  const scopeLabel = (promotion) => promotion.eligibilityType === 'selected_branches'
    ? names(promotion.eligibleBranchIds, merchantBranches) || '-'
    : 'All branches';
  const origin = (promotion) => promotion.originType === 'outlet'
    ? names(promotion.originOutletIds, physicalOutlets)
    : names(promotion.originMerchantIds, merchants);

  publishedPromotionsContainer.innerHTML = `
    <table>
      <thead><tr><th>Origin</th><th>Scope</th><th>Payment methods</th><th>Issuers / cards</th><th>Benefit</th><th>Excluded</th><th>Validity</th></tr></thead>
      <tbody>
        ${publishedPromotions.map((promotion) => `
          <tr>
            <td>${escapeHtml(origin(promotion))}</td>
            <td>${escapeHtml(scopeLabel(promotion))}</td>
            <td>${escapeHtml(names(promotion.paymentMethodIds, paymentMethods))}</td>
            <td>${escapeHtml([
              names(promotion.issuerIds || [], issuers),
              cardNames(promotion.cardIds || [])
            ].filter(Boolean).join('; ') || 'All cards')}</td>
            <td>${promotion.benefitType === 'fixed_discount'
              ? `NT$ ${escapeHtml(promotion.fixedDiscountAmount)} off`
              : `${(Number(promotion.cashbackRate) * 100).toFixed(2)}% cashback`}, min NT$ ${escapeHtml(promotion.amountThreshold)}</td>
            <td>${escapeHtml([
              names(promotion.excludedMerchantIds, merchants),
              branchNames(promotion.excludedBranchIds)
            ].filter(Boolean).join(', ') || '-')}</td>
            <td>${escapeHtml(promotion.validityStart)} - ${escapeHtml(promotion.validityEnd)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderOutlets() {
  if (!physicalOutlets.length) {
    outletsContainer.innerHTML = '<p class="muted">No outlets configured.</p>';
    return;
  }

  outletsContainer.innerHTML = `
    <table>
      <thead><tr><th>Shopping Outlet/Mall</th><th>Location</th></tr></thead>
      <tbody>${physicalOutlets.map((outlet) => `
        <tr>
          <td>${escapeHtml(outlet.name)}</td>
          <td>${escapeHtml(outlet.location || '—')}</td>
        </tr>
      `).join('')}</tbody>
    </table>
  `;
}

function renderBranches() {
  if (!merchantBranches.length) {
    branchesContainer.innerHTML = '<p class="muted">No merchant branches configured.</p>';
    return;
  }

  branchesContainer.innerHTML = `
    <table>
      <thead><tr><th>Merchant</th><th>Branch</th><th>Location</th><th>Shopping Outlet/Mall</th></tr></thead>
      <tbody>${merchantBranches.map((branch) => `
        <tr>
          <td>${escapeHtml(findMerchantName(branch.merchantId))}</td>
          <td>${escapeHtml(branch.name)}</td>
          <td>${escapeHtml(branch.location || '—')}</td>
          <td>${escapeHtml(physicalOutlets.find((outlet) => outlet.id === branch.outletId)?.name || '—')}</td>
        </tr>
      `).join('')}</tbody>
    </table>
  `;
}

function extractFailedDetailUrl(text) {
  if (!text) {
    return null;
  }

  const match = String(text).match(/https:\/\/\S+/);
  if (!match) {
    return null;
  }

  return match[0].replace(/[),.]+$/, '');
}

function formatImportRunOutcomeMarkup(run) {
  if (run.status === 'completed') {
    const draftCount = Number(run.draftCount) || 0;
    return `<p>Imported ${escapeHtml(draftCount)} draft${draftCount === 1 ? '' : 's'}.</p>`;
  }

  const diagnostics = formatOptionalValue(run.errorMessage, 'No diagnostics recorded.');
  const detailUrl = safeHttpsUrl(extractFailedDetailUrl(run.errorMessage));
  const detailLink = detailUrl
    ? `<p class="promotion-import-run-outcome-link"><a href="${escapeHtml(detailUrl)}" target="_blank" rel="noopener noreferrer">Failed detail URL</a></p>`
    : '';

  if (run.status === 'partial') {
    const draftCount = Number(run.draftCount) || 0;
    return `<p>Partial import: ${escapeHtml(draftCount)} draft${draftCount === 1 ? '' : 's'} saved.</p><p>${escapeHtml(diagnostics)}</p>${detailLink}`;
  }

  if (run.status === 'failed') {
    return `<p>Import failed.</p><p>${escapeHtml(diagnostics)}</p>${detailLink}`;
  }

  return '<p>Import is still running.</p>';
}

function renderImportRuns() {
  if (!importRuns.length) {
    importRunsContainer.innerHTML = '<p class="muted">No import runs recorded yet.</p>';
    return;
  }

  importRunsContainer.innerHTML = `
    <div class="table-wrapper">
      <table>
        <thead>
          <tr>
            <th>Started</th>
            <th>Source</th>
            <th>Status</th>
            <th>Drafts</th>
            <th>Completed</th>
            <th>Outcome</th>
          </tr>
        </thead>
        <tbody>
          ${importRuns.map((run) => `
            <tr>
              <td>${escapeHtml(new Date(run.startedAt).toLocaleString())}</td>
              <td>${escapeHtml(run.source)}</td>
              <td><span class="promotion-draft-status promotion-draft-status-${escapeHtml(run.status)}">${escapeHtml(run.status)}</span></td>
              <td>${escapeHtml(formatOptionalValue(run.draftCount, '0'))}</td>
              <td>${escapeHtml(run.completedAt ? new Date(run.completedAt).toLocaleString() : '—')}</td>
              <td class="promotion-import-run-outcome">${formatImportRunOutcomeMarkup(run)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function formatSuggestionList(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '<span class="muted">none</span>';
  }

  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function getReviewedDraftValue(draft, reviewedField, reviewedValue, parsedValue) {
  if (draft[reviewedField]) {
    return draft[reviewedValue] ?? '';
  }

  return draft[parsedValue] ?? '';
}

function renderPromotionScopeOptions({ draft, disabled }) {
  const disabledAttribute = disabled ? ' disabled' : '';
  const selectedPaymentMethodIds = new Set(draft.paymentMethodIds || []);
  const selectedEligibleBranchIds = new Set(draft.eligibleBranchIds || []);
  const selectedExcludedMerchantIds = new Set(draft.excludedMerchantIds || []);
  const selectedExcludedBranchIds = new Set(draft.excludedBranchIds || []);

  const options = (items, selectedIds, label) => items.map((item) => `
    <option value="${item.id}"${selectedIds.has(item.id) ? ' selected' : ''}>${escapeHtml(label(item))}</option>
  `).join('');
  const originMerchantOptions = options(merchants, new Set(draft.originMerchantIds || []), (merchant) => merchant.name);
  const originOutletOptions = options(
    physicalOutlets,
    new Set(draft.originOutletIds || []),
    (outlet) => `${outlet.name}${outlet.location ? ` — ${outlet.location}` : ''}`
  );
  const branchOptions = (selectedIds) => merchantBranches.map((branch) => {
    const outlet = physicalOutlets.find((item) => item.id === branch.outletId);
    const location = [branch.location, outlet ? `at ${outlet.name}` : ''].filter(Boolean).join(' ');
    const label = `${findMerchantName(branch.merchantId)} — ${branch.name}${location ? ` (${location})` : ''}`;
    return `<option value="${branch.id}" data-merchant-id="${branch.merchantId}" data-outlet-id="${branch.outletId ?? ''}"${selectedIds.has(branch.id) ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  }).join('');

  return `
    <label>
      Promotion origin
      <select name="originType"${disabledAttribute}>
        <option value="">Select origin</option>
        <option value="merchant"${draft.originType === 'merchant' ? ' selected' : ''}>Merchant</option>
        <option value="outlet"${draft.originType === 'outlet' ? ' selected' : ''}>Shopping Outlet/Mall</option>
      </select>
    </label>
    <label>
      Origin Merchants (select one or more)
      <select name="originMerchantIds" multiple${disabledAttribute}>${originMerchantOptions}</select>
    </label>
    <label>
      Origin Shopping Outlets/Malls (select one or more)
      <select name="originOutletIds" multiple${disabledAttribute}>${originOutletOptions}</select>
    </label>
    <label>
      Eligibility
      <select name="eligibilityType"${disabledAttribute}>
        <option value="">Select eligibility</option>
        <option value="merchant_wide"${draft.eligibilityType === 'merchant_wide' ? ' selected' : ''}>Merchant-wide</option>
        <option value="selected_branches"${draft.eligibilityType === 'selected_branches' ? ' selected' : ''}>Selected Merchant branches</option>
        <option value="outlet"${draft.eligibilityType === 'outlet' ? ' selected' : ''}>Selected Outlet</option>
      </select>
    </label>
    <label>
      Payment methods (select one or more)
      <select name="paymentMethodIds" multiple${disabledAttribute}>
        ${options(paymentMethods, selectedPaymentMethodIds, (method) => method.name)}
      </select>
    </label>
    <label>
      Issuers (optional; leave empty for all issuers)
      <select name="issuerIds" multiple${disabledAttribute}>
        ${options(issuers, new Set(draft.issuerIds || []), (issuer) => issuer.name)}
      </select>
    </label>
    <label>
      Cards (optional; leave empty for all cards)
      <select name="cardIds" multiple${disabledAttribute}>
        ${options(cards, new Set(draft.cardIds || []), cardLabel)}
      </select>
    </label>
    <label>
      Eligible branches
      <select name="eligibleBranchIds" multiple${disabledAttribute}>
        ${branchOptions(selectedEligibleBranchIds)}
      </select>
    </label>
    <label>
      Excluded Merchants
      <select name="excludedMerchantIds" multiple${disabledAttribute}>
        ${options(merchants, selectedExcludedMerchantIds, (merchant) => merchant.name)}
      </select>
    </label>
    <label>
      Excluded branches
      <select name="excludedBranchIds" multiple${disabledAttribute}>
        ${branchOptions(selectedExcludedBranchIds)}
      </select>
    </label>
  `;
}

function renderPromotionDrafts() {
  if (!promotionDrafts.length) {
    const selectedStatus = promotionDraftStatusFilter.value.replace('_', ' ');
    promotionDraftsContainer.innerHTML = `<p class="muted">No imported promotions with status ${escapeHtml(selectedStatus)}.</p>`;
    return;
  }

  promotionDraftsContainer.innerHTML = promotionDrafts.map((draft) => {
    const readOnly = draft.status !== 'pending_review';
    const cashbackRate = getReviewedDraftValue(
      draft,
      'cashbackRateReviewed',
      'cashbackRate',
      'parsedCashbackRate'
    );
    const benefitType = draft.benefitTypeReviewed
      ? draft.benefitType
      : draft.parsedBenefitType || 'cashback';
    const fixedDiscountAmount = getReviewedDraftValue(
      draft,
      'fixedDiscountAmountReviewed',
      'fixedDiscountAmount',
      'parsedFixedDiscountAmount'
    );
    const amountThreshold = getReviewedDraftValue(
      draft,
      'amountThresholdReviewed',
      'amountThreshold',
      'parsedAmountThreshold'
    );
    const validityStart = getReviewedDraftValue(
      draft,
      'validityStartReviewed',
      'validityStart',
      'parsedValidityStart'
    );
    const validityEnd = getReviewedDraftValue(
      draft,
      'validityEndReviewed',
      'validityEnd',
      'parsedValidityEnd'
    );
    const promotionNote = draft.promotionNote ?? '';
    const safeUrl = safeHttpsUrl(draft.sourceUrl);
    const sourceUrlMarkup = safeUrl
      ? `<a class="promotion-draft-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noreferrer noopener">${escapeHtml(draft.sourceUrl)}</a>`
      : `<span class="promotion-draft-link-text">${escapeHtml(draft.sourceUrl)}</span>`;
    const sourceUpdatedNotice = draft.status === 'pending_review' &&
      draft.reviewedAt &&
      new Date(draft.fetchedAt) > new Date(draft.reviewedAt)
      ? '<p class="promotion-draft-readonly-note">Source data was refreshed after the last review. Check the latest captured text and parsed values before publishing.</p>'
      : '';
    const disabled = readOnly ? ' disabled' : '';
    const readOnlySummary = draft.status === 'published'
      ? '<p class="promotion-draft-readonly-note">Published as a canonical Promotion.</p>'
      : draft.status === 'rejected'
        ? `<p class="promotion-draft-readonly-note">Rejected reason: ${escapeHtml(formatOptionalValue(draft.rejectionReason, 'Not provided'))}</p>
          <button type="button" class="secondary-button" data-action="reopen">Reopen for review</button>`
        : draft.status === 'superseded'
          ? '<p class="promotion-draft-readonly-note">Superseded by a newer imported version. This draft is read-only for review history.</p>'
        : '';
    const sourceIdentity = formatOptionalValue(draft.sourceIdentity, '—');
    const sourceVersion = formatOptionalValue(draft.sourceVersion, '—');
    const supersedesDraftId = draft.supersedesDraftId ?? null;
    const supersededByDraftId = draft.supersededByDraftId ?? null;

    return `
      <article class="promotion-draft-card" id="draft-${escapeHtml(draft.id)}" data-draft-id="${escapeHtml(draft.id)}">
        <div class="promotion-draft-header">
          <div>
            <p class="eyebrow">Imported promotion</p>
            <h3>${escapeHtml(draft.sourceTitle || `Draft #${draft.id}`)}</h3>
          </div>
          <span class="promotion-draft-status promotion-draft-status-${escapeHtml(draft.status)}">${escapeHtml(draft.status.replaceAll('_', ' '))}</span>
        </div>
        <dl class="promotion-draft-meta">
          <div><dt>Source</dt><dd>${escapeHtml(draft.source)}</dd></div>
          <div><dt>Fetched</dt><dd>${escapeHtml(new Date(draft.fetchedAt).toLocaleString())}</dd></div>
          <div><dt>Source identity</dt><dd>${escapeHtml(sourceIdentity)}</dd></div>
          <div><dt>Source version</dt><dd>${escapeHtml(sourceVersion)}</dd></div>
          <div><dt>Supersedes draft</dt><dd>${supersedesDraftId ? `<a href="#draft-${escapeHtml(supersedesDraftId)}" data-lineage-draft-id="${escapeHtml(supersedesDraftId)}">#${escapeHtml(supersedesDraftId)}</a>` : '—'}</dd></div>
          <div><dt>Superseded by draft</dt><dd>${supersededByDraftId ? `<a href="#draft-${escapeHtml(supersededByDraftId)}" data-lineage-draft-id="${escapeHtml(supersededByDraftId)}">#${escapeHtml(supersededByDraftId)}</a>` : '—'}</dd></div>
          <div class="promotion-draft-meta-wide"><dt>Source URL</dt><dd>${sourceUrlMarkup}</dd></div>
        </dl>
        <div class="promotion-draft-suggestions">
          <h4>Unconfirmed extraction suggestions</h4>
          <p class="muted">These are suggestions from source text only. Confirm issuer/card/network/merchant selections manually before publishing.</p>
          <div><strong>Merchants:</strong>${formatSuggestionList(draft.suggestions?.merchantNames)}</div>
          <div><strong>Issuers:</strong>${formatSuggestionList(draft.suggestions?.issuerNames)}</div>
          <div><strong>Cards:</strong>${formatSuggestionList(draft.suggestions?.cardNames)}</div>
          <div><strong>Networks:</strong>${formatSuggestionList(draft.suggestions?.networkNames)}</div>
        </div>
        <div class="promotion-draft-source-block">
          <h4>Captured source text</h4>
          <pre class="promotion-draft-source-content">${escapeHtml(draft.sourceContent)}</pre>
        </div>
        ${sourceUpdatedNotice}
        <form class="promotion-draft-form" data-draft-id="${escapeHtml(draft.id)}" data-draft-status="${escapeHtml(draft.status)}">
          <div class="promotion-draft-grid">
            ${renderPromotionScopeOptions({ draft, disabled: readOnly })}
            <label>
              Benefit type
              <select name="benefitType"${disabled}>
                <option value="cashback"${benefitType === 'cashback' ? ' selected' : ''}>Percentage cashback</option>
                <option value="fixed_discount"${benefitType === 'fixed_discount' ? ' selected' : ''}>Fixed cash discount</option>
              </select>
            </label>
            <label>
              Cashback rate
              <input name="cashbackRate" type="number" min="0" step="0.001" value="${escapeHtml(cashbackRate)}"${disabled} />
            </label>
            <label>
              Fixed discount (TWD)
              <input name="fixedDiscountAmount" type="number" min="1" step="1" value="${escapeHtml(fixedDiscountAmount)}"${disabled} />
            </label>
            <label>
              Amount threshold
              <input name="amountThreshold" type="number" min="0" step="1" value="${escapeHtml(amountThreshold)}"${disabled} />
            </label>
            <label>
              Valid from
              <input name="validityStart" type="date" value="${escapeHtml(validityStart)}"${disabled} />
            </label>
            <label>
              Valid until
              <input name="validityEnd" type="date" value="${escapeHtml(validityEnd)}"${disabled} />
            </label>
            <label class="promotion-draft-grid-wide">
              Review note
              <textarea name="promotionNote" rows="3" maxlength="500" placeholder="User-facing exclusions, limits, or quantity caveats"${disabled}>${escapeHtml(promotionNote)}</textarea>
            </label>
            <label class="promotion-draft-grid-wide">
              Reject reason
              <input name="rejectReason" type="text" maxlength="500" placeholder="Explain why this draft should be rejected"${readOnly ? ` value="${escapeHtml(draft.rejectionReason ?? '')}" disabled` : ''} />
            </label>
          </div>
          <p class="promotion-draft-hint">A Merchant's accepted payment methods are checked when recommendations are generated.</p>
          ${readOnlySummary}
          ${readOnly ? '' : `
            <div class="promotion-draft-actions">
              <button type="button" class="secondary-button" data-action="save">Save review</button>
              <button type="button" data-action="publish">Publish</button>
              <button type="button" class="danger-button" data-action="reject">Reject</button>
            </div>
          `}
        </form>
      </article>
    `;
  }).join('');
  promotionDraftsContainer.querySelectorAll('.promotion-draft-form').forEach(updatePromotionScopeControls);
}

async function navigateToPromotionDraft(draftId) {
  const currentStatus = promotionDraftStatusFilter.value;
  const draftsByStatus = { [currentStatus]: promotionDrafts };
  let targetStatus = window.adminLineageState.findPromotionDraftStatus(draftId, draftsByStatus);

  if (!targetStatus) {
    for (const status of ['pending_review', 'published', 'rejected', 'superseded']) {
      if (!draftsByStatus[status]) {
        draftsByStatus[status] = await fetchPromotionDrafts(status);
      }
    }
    targetStatus = window.adminLineageState.findPromotionDraftStatus(draftId, draftsByStatus);
  }

  if (!targetStatus) {
    throw new Error(`Promotion draft #${draftId} was not found.`);
  }

  promotionDraftStatusFilter.value = targetStatus;
  promotionDrafts = draftsByStatus[targetStatus];
  renderPromotionDrafts();
  const target = document.getElementById(`draft-${draftId}`);
  target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function updatePromotionScopeControls(form) {
  const editable = form.dataset.draftStatus === 'pending_review';
  const originType = form.elements.namedItem('originType').value;
  const eligibilityType = form.elements.namedItem('eligibilityType').value;
  form.elements.namedItem('originMerchantIds').disabled = !editable || originType !== 'merchant';
  form.elements.namedItem('originOutletIds').disabled = !editable || originType !== 'outlet';
  const eligibilitySelect = form.elements.namedItem('eligibilityType');
  eligibilitySelect.disabled = !editable || !originType;
  [...eligibilitySelect.options].forEach((option) => {
    option.disabled = option.value !== '' && (
      (originType === 'merchant' && option.value === 'outlet') ||
      (originType === 'outlet' && option.value !== 'outlet') ||
      !originType
    );
  });
  form.elements.namedItem('eligibleBranchIds').disabled =
    !editable || originType !== 'merchant' || eligibilityType !== 'selected_branches';
  form.elements.namedItem('excludedMerchantIds').disabled = !editable || originType !== 'outlet';
  form.elements.namedItem('excludedBranchIds').disabled = !editable || originType !== 'outlet';
}

async function renderAcceptedPaymentMethods() {
  const merchantId = acceptanceMerchantSelect.value;
  const generation = ++acceptanceRequestGeneration;
  const isCurrent = () =>
    generation === acceptanceRequestGeneration && merchantId === acceptanceMerchantSelect.value;
  cardRulesMerchantId = null;
  cardRulesForm.hidden = true;
  cardRulesNetworks.innerHTML = '';
  cardRulesWarning.hidden = true;
  cardRulesWarning.textContent = '';
  hiddenCardRuleState = { hiddenIssuerIdsByNetwork: {}, hiddenExcludedCardIds: [] };
  loadedCardRulesBaseline = null;
  cardRulesSubmitButton.disabled = false;
  acceptedPaymentMethods.innerHTML = '';

  if (!merchantId) {
    acceptedPaymentMethods.innerHTML = '<p class="muted">Add a merchant first.</p>';
    return;
  }

  let accepted;
  try {
    accepted = await fetchAcceptedPaymentMethods(merchantId);
  } catch (error) {
    if (!isCurrent()) return;
    throw error;
  }
  if (!isCurrent()) return;
  const acceptedIds = new Set(accepted.map((method) => method.id));
  const acceptedWithTypes = paymentMethods.filter((method) => acceptedIds.has(method.id));

  acceptedPaymentMethods.innerHTML = paymentMethods.length
    ? paymentMethods.map((method) => `
      <label class="checkbox-row">
        <input type="checkbox" data-payment-method-id="${method.id}" ${acceptedIds.has(method.id) ? 'checked' : ''} />
        ${escapeHtml(method.name)}
      </label>
    `).join('')
    : '<p class="muted">Add a payment method first.</p>';

  await renderCardRules(acceptedWithTypes, merchantId, isCurrent);
}

function renderCardDrafts() {
  const creditNetworks = paymentMethods.filter((method) => method.type === 'credit_card');
  if (!cardDrafts.length) {
    cardDraftsContainer.innerHTML = '<p class="muted">No card drafts for this status.</p>';
    return;
  }

  cardDraftsContainer.innerHTML = cardDrafts.map((draft) => {
    const editable = draft.status === 'pending_review';
    const detected = draft.suggestedNetworks.length ? draft.suggestedNetworks.join(', ') : 'none';
    const unmapped = draft.suggestedNetworks.length && !draft.networkIds.length
      ? ' (not matched to any payment method in the catalog; tick the right network manually or add it under Payment methods first)'
      : '';
    return `
      <article class="card-draft" data-card-draft-id="${draft.id}">
        <div class="card-draft-fields">
          <label>Issuer<input name="issuerName" value="${escapeHtml(draft.issuerName)}" ${editable ? '' : 'disabled'} /></label>
          <label>Card name<input name="cardName" value="${escapeHtml(draft.cardName)}" ${editable ? '' : 'disabled'} /></label>
        </div>
        <fieldset class="card-draft-networks" ${editable ? '' : 'disabled'}>
          <legend>Payment networks this card supports (tick at least one)</legend>
          ${creditNetworks.length ? creditNetworks.map((method) => `
            <label class="card-draft-network"><input type="checkbox" name="networkIds" value="${method.id}" ${draft.networkIds.includes(method.id) ? 'checked' : ''} /> ${escapeHtml(method.name)}</label>`).join('') : '<span class="muted">No credit_card payment methods in the catalog yet.</span>'}
        </fieldset>
        <p class="muted card-draft-note">Detected on the bank page: ${escapeHtml(detected)}${escapeHtml(unmapped)}. <a href="${escapeHtml(draft.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open official page</a></p>
        <div class="card-draft-actions">
          ${editable ? `
            <button type="button" data-card-draft-action="publish">Publish</button>
            <button type="button" class="danger-button" data-card-draft-action="reject">Reject</button>` : ''}
          ${draft.status === 'rejected' ? '<button type="button" data-card-draft-action="reopen">Reopen</button>' : ''}
        </div>
      </article>`;
  }).join('');
}

function collectCardDraftPayload(row) {
  return {
    issuerName: row.querySelector('[name="issuerName"]').value,
    cardName: row.querySelector('[name="cardName"]').value,
    networkIds: [...row.querySelectorAll('input[name="networkIds"]:checked')].map((input) => Number(input.value))
  };
}

cardDraftStatusFilter.addEventListener('change', async () => {
  try {
    cardDrafts = await fetchCardDrafts();
    renderCardDrafts();
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

cardDraftsContainer.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-card-draft-action]');
  const row = button?.closest('[data-card-draft-id]');
  if (!row) {
    return;
  }

  const id = encodeURIComponent(row.dataset.cardDraftId);
  const action = button.dataset.cardDraftAction;
  button.disabled = true;

  try {
    if (action === 'publish') {
      await requestJson(`/api/admin/card-drafts/${id}`, { method: 'PATCH', body: JSON.stringify(collectCardDraftPayload(row)) });
    }
    await requestJson(`/api/admin/card-drafts/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) });
    if (action === 'reopen') {
      cardDraftStatusFilter.value = 'pending_review';
    }
    await refreshCatalog();
    setCatalogStatus(`Card draft #${row.dataset.cardDraftId}: ${action} succeeded.`);
  } catch (error) {
    button.disabled = false;
    setCatalogStatus(error.message, true);
  }
});

function renderIssuersAndCards() {
  const creditNetworks = paymentMethods.filter((method) => method.type === 'credit_card');
  const issuerName = (id) => issuers.find((issuer) => issuer.id === id)?.name || id;
  const networkName = (id) => paymentMethods.find((method) => method.id === id)?.name || id;

  cardIssuerSelect.innerHTML = issuers.length
    ? issuers.map((issuer) => `<option value="${issuer.id}">${escapeHtml(issuer.name)}</option>`).join('')
    : '<option value="">Add an issuer first</option>';
  cardNetworkSelect.innerHTML = creditNetworks.length
    ? creditNetworks.map((method) => `<option value="${method.id}">${escapeHtml(method.name)}</option>`).join('')
    : '<option value="">Add a credit_card payment method first</option>';

  issuersContainer.innerHTML = issuers.length
    ? `<table><thead><tr><th>Issuer</th><th></th></tr></thead><tbody>${issuers.map((issuer) => `
      <tr>
        <td>${escapeHtml(issuer.name)}</td>
        <td class="table-actions"><button type="button" class="danger-button delete-issuer" data-issuer-id="${issuer.id}">Delete</button></td>
      </tr>`).join('')}</tbody></table>`
    : '<p class="muted">No issuers yet.</p>';
  cardsContainer.innerHTML = cards.length
    ? `<table><thead><tr><th>Card</th><th>Kind</th><th>Issuer</th><th>Networks</th><th></th></tr></thead><tbody>${cards.map((card) => `
      <tr>
        <td>${escapeHtml(card.name)}</td>
        <td>${escapeHtml(card.kind)}</td>
        <td>${escapeHtml(issuerName(card.issuerId))}</td>
        <td>
          <div class="card-network-edit">${creditNetworks.map((method) => `
            <label class="card-draft-network"><input type="checkbox" name="cardNetworkIds" value="${method.id}" ${card.networkIds.includes(method.id) ? 'checked' : ''} /> ${escapeHtml(method.name)}</label>`).join('')}</div>
        </td>
        <td class="table-actions">
          <button type="button" class="secondary-button save-card-networks" data-card-id="${card.id}">Save networks</button>
          <button type="button" class="danger-button delete-card" data-card-id="${card.id}">Delete</button>
        </td>
      </tr>`).join('')}</tbody></table>`
    : '<p class="muted">No cards yet.</p>';
}

async function renderCardRules(acceptedMethods, merchantId, isCurrent) {
  const creditNetworks = acceptedMethods.filter((method) => method.type === 'credit_card');

  if (!merchantId || !creditNetworks.length) {
    cardRulesForm.hidden = true;
    cardRulesNetworks.innerHTML = '';
    cardRulesWarning.hidden = true;
    hiddenCardRuleState = { hiddenIssuerIdsByNetwork: {}, hiddenExcludedCardIds: [] };
    return;
  }

  let rules;
  try {
    rules = await fetchCardRules(merchantId);
  } catch (error) {
    if (!isCurrent()) return;
    throw error;
  }
  if (!isCurrent()) return;
  loadedCardRulesBaseline = rules;
  let currentIssuers;
  let currentCards;
  try {
    [currentIssuers, currentCards] = await Promise.all([fetchIssuers(), fetchCards()]);
  } catch (error) {
    if (!isCurrent()) return;
    throw error;
  }
  if (!isCurrent()) return;
  const visibleNetworkIds = creditNetworks.map((network) => network.id);
  const visibleIssuerIds = currentIssuers.map((issuer) => issuer.id);
  const visibleCardIds = currentCards.map((card) => card.id);
  hiddenCardRuleState = window.cardRulesState.deriveHiddenCardRuleState(rules, {
    visibleNetworkIds,
    visibleIssuerIds,
    visibleCardIds
  });
  const hiddenIssuerCount = Object.values(hiddenCardRuleState.hiddenIssuerIdsByNetwork)
    .reduce((sum, ids) => sum + ids.length, 0);
  const hiddenCardCount = hiddenCardRuleState.hiddenExcludedCardIds.length;
  if (hiddenIssuerCount > 0 || hiddenCardCount > 0) {
    cardRulesWarning.hidden = false;
    cardRulesWarning.textContent =
      `Some existing rules reference ${hiddenIssuerCount} unavailable issuer entries and ` +
      `${hiddenCardCount} unavailable cards. Saving will preserve them until the catalog is refreshed.`;
  } else {
    cardRulesWarning.hidden = true;
    cardRulesWarning.textContent = '';
  }
  cardRulesSubmitButton.disabled = false;
  const excluded = new Set(rules.excludedCardIds);
  const networkSections = creditNetworks.map((network) => {
    const allowed = new Set(rules.issuerIdsByNetwork[network.id] || []);
    return `
      <fieldset class="card-rules-network" data-network-id="${network.id}">
        <legend>${escapeHtml(network.name)} issuer allowlist <span class="muted">(none checked = all issuers)</span></legend>
        <div class="checkbox-grid">
          ${currentIssuers.map((issuer) => `
            <label class="checkbox-row">
              <input type="checkbox" name="allowedIssuer" data-issuer-id="${issuer.id}" ${allowed.has(issuer.id) ? 'checked' : ''} />
              ${escapeHtml(issuer.name)}
            </label>`).join('') || '<p class="muted">No issuers yet.</p>'}
        </div>
      </fieldset>`;
  }).join('');
  const issuerName = (id) => currentIssuers.find((issuer) => issuer.id === id)?.name || id;
  const exclusions = currentCards.length
    ? currentCards.map((card) => `
        <label class="checkbox-row">
          <input type="checkbox" name="excludedCard" data-card-id="${card.id}" ${excluded.has(card.id) ? 'checked' : ''} />
          ${escapeHtml(issuerName(card.issuerId))} — ${escapeHtml(card.name)}
        </label>`).join('')
    : '<p class="muted">No cards yet.</p>';

  cardRulesNetworks.innerHTML = `${networkSections}
    <fieldset class="card-rules-exclusions">
      <legend>Excluded cards</legend>
      <div class="checkbox-grid">${exclusions}</div>
    </fieldset>`;
  cardRulesMerchantId = merchantId;
  cardRulesForm.hidden = false;
}

function collectCardRules() {
  const issuerIdsByNetwork = {};
  cardRulesNetworks.querySelectorAll('.card-rules-network').forEach((fieldset) => {
    issuerIdsByNetwork[fieldset.dataset.networkId] = [...fieldset.querySelectorAll('input[name="allowedIssuer"]:checked')]
      .map((input) => Number(input.dataset.issuerId));
  });
  const excludedCardIds = [...cardRulesNetworks.querySelectorAll('input[name="excludedCard"]:checked')]
    .map((input) => Number(input.dataset.cardId));
  return window.cardRulesState.mergeCardRulePayload(
    { issuerIdsByNetwork, excludedCardIds },
    hiddenCardRuleState
  );
}

function setCatalogStatus(message, isError = false) {
  catalogStatus.textContent = message;
  catalogStatus.className = `status${isError ? ' error' : ''}`;
}

async function refreshCatalog() {
  const [merchantData, paymentMethodData, paymentMethodTypeData, promotionData, rewardRuleData, importRunData, promotionDraftData, outletData, issuerData, cardData, cardDraftData] = await Promise.all([
    fetchMerchants(),
    fetchPaymentMethods(),
    fetchPaymentMethodTypes(),
    fetchPublishedPromotions(),
    fetchRewardRules(),
    fetchImportRuns(),
    fetchPromotionDrafts(),
    fetchOutlets(),
    fetchIssuers(),
    fetchCards(),
    fetchCardDrafts()
  ]);
  merchants = merchantData;
  paymentMethods = paymentMethodData;
  paymentMethodTypes = paymentMethodTypeData;
  publishedPromotions = promotionData;
  physicalOutlets = outletData;
  issuers = issuerData;
  cards = cardData;
  merchantBranches = (await Promise.all(merchants.map((merchant) => fetchMerchantBranches(merchant.id)))).flat();
  importRuns = importRunData;
  promotionDrafts = promotionDraftData;
  cardDrafts = cardDraftData;
  renderMerchantOptions();
  renderPaymentMethodOptions();
  renderMerchants();
  renderPaymentMethodTypes();
  renderPaymentMethods();
  renderIssuersAndCards();
  renderOutlets();
  renderBranches();
  renderRewardRules(rewardRuleData);
  renderPublishedPromotions();
  renderImportRuns();
  await renderAcceptedPaymentMethods();
  renderPromotionDrafts();
  renderCardDrafts();
  setCatalogStatus(`Loaded ${merchants.length} merchants, ${paymentMethods.length} payment methods, ${rewardRuleData.length} reward rules, ${importRuns.length} import runs, and ${promotionDrafts.length} imported promotion drafts.`);
}

function collectPromotionDraftReviewPayload(form) {
  const selectedIds = (fieldName) => [...form.elements.namedItem(fieldName).selectedOptions].map((option) => Number(option.value));
  const eligibleBranchIds = selectedIds('eligibleBranchIds');
  const paymentMethodIds = selectedIds('paymentMethodIds');
  const benefitType = form.elements.namedItem('benefitType').value;
  const cashbackRateRaw = form.elements.namedItem('cashbackRate').value.trim();
  const fixedDiscountAmountRaw = form.elements.namedItem('fixedDiscountAmount').value.trim();
  const amountThresholdRaw = form.elements.namedItem('amountThreshold').value.trim();
  const validityStart = form.elements.namedItem('validityStart').value;
  const validityEnd = form.elements.namedItem('validityEnd').value;
  const promotionNote = form.elements.namedItem('promotionNote').value.trim();

  const payload = {
    originType: form.elements.namedItem('originType').value || null,
    originMerchantIds: selectedIds('originMerchantIds'),
    originOutletIds: selectedIds('originOutletIds'),
    eligibilityType: form.elements.namedItem('eligibilityType').value || null,
    eligibleBranchIds,
    excludedMerchantIds: selectedIds('excludedMerchantIds'),
    excludedBranchIds: selectedIds('excludedBranchIds'),
    paymentMethodIds,
    issuerIds: selectedIds('issuerIds'),
    cardIds: selectedIds('cardIds'),
    benefitType,
    cashbackRate: cashbackRateRaw ? Number(cashbackRateRaw) : null,
    fixedDiscountAmount: fixedDiscountAmountRaw ? Number(fixedDiscountAmountRaw) : null,
    amountThreshold: amountThresholdRaw ? Number(amountThresholdRaw) : null,
    validityStart: validityStart || null,
    validityEnd: validityEnd || null,
    promotionNote: promotionNote || null
  };

  return payload;
}

function setDraftFormPending(form, isPending) {
  form.querySelectorAll('button').forEach((button) => {
    button.disabled = isPending;
  });
  form.classList.toggle('is-pending', isPending);
}

connectAdminButton.addEventListener('click', connectAdmin);
refreshCatalogButton.addEventListener('click', async () => {
  try {
    await refreshCatalog();
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

merchantForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const merchantName = document.getElementById('merchant-name').value.trim();

  try {
    await requestJson('/api/admin/merchants', {
      method: 'POST',
      body: JSON.stringify({ merchantName })
    });
    merchantForm.reset();
    await refreshCatalog();
    setCatalogStatus(`Added merchant "${merchantName}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

paymentMethodForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('payment-method-name').value.trim();
  const type = document.getElementById('payment-method-type').value.trim();

  try {
    await requestJson('/api/admin/payment-methods', {
      method: 'POST',
      body: JSON.stringify({ name, type })
    });
    paymentMethodForm.reset();
    await refreshCatalog();
    setCatalogStatus(`Added payment method "${name}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

rewardRuleForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(rewardRuleForm);
  const payload = Object.fromEntries(formData.entries());
  const merchant = merchants.find((item) => String(item.id) === String(payload.merchantName));
  payload.merchantName = merchant?.name || '';
  payload.paymentMethodId = Number(payload.paymentMethodId);
  payload.outletId = payload.outletId ? Number(payload.outletId) : null;
  if (payload.benefitType === 'cashback') {
    payload.cashbackRate = Number(payload.cashbackRate);
    delete payload.fixedDiscountAmount;
  } else {
    payload.fixedDiscountAmount = Number(payload.fixedDiscountAmount);
    delete payload.cashbackRate;
  }
  payload.amountThreshold = Number(payload.amountThreshold);
  payload.sourceUrl = String(payload.sourceUrl || '').trim() || null;

  try {
    await requestJson('/api/admin/reward-rules', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    rewardRuleForm.reset();
    document.getElementById('validity-start').value = today;
    document.getElementById('validity-end').value = today;
    await refreshCatalog();
    setCatalogStatus('Added reward rule.');
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

benefitTypeSelect.addEventListener('change', syncBenefitInputs);
document.getElementById('rule-merchant').addEventListener('change', () => {
  renderOutletOptions(ruleOutletSelect, ruleMerchantSelect.value, null);
});

physicalOutletForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('physical-outlet-name').value.trim();
  const location = document.getElementById('physical-outlet-location').value.trim();

  try {
    await requestJson('/api/admin/outlets', {
      method: 'POST',
      body: JSON.stringify({ name, location: location || undefined })
    });
    physicalOutletForm.reset();
    await refreshCatalog();
    setCatalogStatus(`Added shopping Outlet/Mall "${name}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

branchForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const merchantId = branchMerchantSelect.value;
  const name = document.getElementById('branch-name').value.trim();
  const location = document.getElementById('branch-location').value.trim();
  const outletId = branchOutletSelect.value ? Number(branchOutletSelect.value) : null;

  try {
    await requestJson(`/api/admin/merchants/${encodeURIComponent(merchantId)}/branches`, {
      method: 'POST',
      body: JSON.stringify({ name, location: location || undefined, outletId })
    });
    branchForm.reset();
    await refreshCatalog();
    setCatalogStatus(`Added merchant branch "${name}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

merchantsContainer.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) {
    return;
  }

  const merchantId = button.dataset.merchantId;
  try {
    if (button.classList.contains('edit-merchant')) {
      const name = window.prompt('Merchant name', button.dataset.merchantName);
      if (!name?.trim()) {
        return;
      }
      await requestJson(`/api/admin/merchants/${encodeURIComponent(merchantId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ merchantName: name.trim() })
      });
      setCatalogStatus('Updated merchant.');
    } else if (button.classList.contains('delete-merchant')) {
      await requestJson(`/api/admin/merchants/${encodeURIComponent(merchantId)}`, { method: 'DELETE' });
      setCatalogStatus('Deleted merchant.');
    } else {
      return;
    }
    await refreshCatalog();
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

paymentMethodsContainer.addEventListener('change', async (event) => {
  const select = event.target.closest('.payment-method-type-select');
  if (!select) {
    return;
  }
  try {
    await requestJson(`/api/admin/payment-methods/${encodeURIComponent(select.dataset.paymentMethodId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ type: select.value })
    });
    await refreshCatalog();
    setCatalogStatus('Updated payment method type.');
  } catch (error) {
    setCatalogStatus(error.message, true);
    await refreshCatalog();
  }
});

paymentMethodTypeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('payment-method-type-name').value.trim();
  try {
    await requestJson('/api/admin/payment-method-types', {
      method: 'POST',
      body: JSON.stringify({ name })
    });
    paymentMethodTypeForm.reset();
    await refreshCatalog();
    setCatalogStatus(`Added payment method type "${name.toLowerCase()}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

paymentMethodTypesContainer.addEventListener('click', async (event) => {
  const button = event.target.closest('.delete-payment-method-type');
  if (!button) {
    return;
  }
  const type = paymentMethodTypes.find((item) => String(item.id) === button.dataset.typeId);
  if (!type) {
    return;
  }
  const users = paymentMethods.filter((method) => method.type === type.name);
  if (users.length) {
    renderTypeUsage(type, users);
    return;
  }
  try {
    await requestJson(`/api/admin/payment-method-types/${encodeURIComponent(type.id)}`, { method: 'DELETE' });
    await refreshCatalog();
    setCatalogStatus(`Deleted payment method type "${type.name}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

paymentMethodTypeUsage.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) {
    return;
  }
  if (button.classList.contains('type-usage-close')) {
    paymentMethodTypeUsage.hidden = true;
    return;
  }
  const methodId = button.dataset.paymentMethodId;
  try {
    if (button.classList.contains('type-usage-delete')) {
      await requestJson(`/api/admin/payment-methods/${encodeURIComponent(methodId)}`, { method: 'DELETE' });
    } else if (button.classList.contains('type-usage-move')) {
      const select = paymentMethodTypeUsage.querySelector(`select[data-payment-method-id="${methodId}"]`);
      await requestJson(`/api/admin/payment-methods/${encodeURIComponent(methodId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ type: select.value })
      });
    } else {
      return;
    }
    const typeId = paymentMethodTypeUsage.dataset.typeId;
    await refreshCatalog();
    const type = paymentMethodTypes.find((item) => String(item.id) === typeId);
    const users = type ? paymentMethods.filter((method) => method.type === type.name) : [];
    if (type && users.length) {
      renderTypeUsage(type, users);
    }
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

paymentMethodsContainer.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) {
    return;
  }

  const paymentMethodId = button.dataset.paymentMethodId;
  const method = paymentMethods.find((item) => String(item.id) === paymentMethodId);
  if (!method) {
    return;
  }

  try {
    if (button.classList.contains('edit-payment-method')) {
      const name = window.prompt('Payment method name', method.name);
      if (!name?.trim()) {
        return;
      }
      await requestJson(`/api/admin/payment-methods/${encodeURIComponent(paymentMethodId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: name.trim() })
      });
      setCatalogStatus('Renamed payment method.');
    } else if (button.classList.contains('delete-payment-method')) {
      await requestJson(`/api/admin/payment-methods/${encodeURIComponent(paymentMethodId)}`, { method: 'DELETE' });
      setCatalogStatus('Deleted payment method.');
    } else {
      return;
    }
    await refreshCatalog();
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

issuerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = document.getElementById('issuer-name').value.trim();
  try {
    await requestJson('/api/admin/issuers', { method: 'POST', body: JSON.stringify({ name }) });
    issuerForm.reset();
    await refreshCatalog();
    setCatalogStatus(`Added issuer "${name}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

issuersContainer.addEventListener('click', async (event) => {
  const button = event.target.closest('.delete-issuer');
  if (!button) {
    return;
  }
  try {
    await requestJson(`/api/admin/issuers/${encodeURIComponent(button.dataset.issuerId)}`, { method: 'DELETE' });
    await refreshCatalog();
    setCatalogStatus('Deleted issuer.');
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

cardForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(cardForm);
  const payload = {
    name: String(form.get('name')).trim(),
    kind: form.get('kind'),
    issuerId: Number(form.get('issuerId')),
    networkIds: form.getAll('networkIds').map(Number)
  };
  if (payload.networkIds.length === 0) {
    setCatalogStatus('Select at least one network.', true);
    return;
  }
  try {
    await requestJson('/api/admin/cards', { method: 'POST', body: JSON.stringify(payload) });
    cardForm.reset();
    await refreshCatalog();
    setCatalogStatus(`Added card "${payload.name}".`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

cardsContainer.addEventListener('click', async (event) => {
  const saveButton = event.target.closest('.save-card-networks');
  if (saveButton) {
    const networkIds = [...saveButton.closest('tr').querySelectorAll('input[name="cardNetworkIds"]:checked')]
      .map((input) => Number(input.value));
    if (networkIds.length === 0) {
      setCatalogStatus('Tick at least one payment network.', true);
      return;
    }
    try {
      await requestJson(`/api/admin/cards/${encodeURIComponent(saveButton.dataset.cardId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ networkIds })
      });
      await refreshCatalog();
      setCatalogStatus('Saved card networks.');
    } catch (error) {
      setCatalogStatus(error.message, true);
    }
    return;
  }

  const button = event.target.closest('.delete-card');
  if (!button) {
    return;
  }
  try {
    await requestJson(`/api/admin/cards/${encodeURIComponent(button.dataset.cardId)}`, { method: 'DELETE' });
    await refreshCatalog();
    setCatalogStatus('Deleted card.');
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

cardRulesForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const merchantId = acceptanceMerchantSelect.value;
  if (!merchantId || cardRulesMerchantId !== merchantId || cardRulesForm.hidden) {
    return;
  }
  try {
    await requestJson(`/api/admin/merchants/${encodeURIComponent(merchantId)}/card-rules`, {
      method: 'PUT',
      body: JSON.stringify({
        ...collectCardRules(),
        expectedCurrentRules: loadedCardRulesBaseline
      })
    });
    await renderAcceptedPaymentMethods();
    setCatalogStatus('Saved card restrictions.');
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

acceptanceMerchantSelect.addEventListener('change', async () => {
  try {
    await renderAcceptedPaymentMethods();
    renderPromotionDrafts();
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

acceptedPaymentMethods.addEventListener('change', async (event) => {
  const checkbox = event.target.closest('input[type="checkbox"]');
  if (!checkbox || !acceptanceMerchantSelect.value) {
    return;
  }

  const merchantId = acceptanceMerchantSelect.value;
  const paymentMethodId = checkbox.dataset.paymentMethodId;
  try {
    await requestJson(
      `/api/admin/merchants/${encodeURIComponent(merchantId)}/payment-methods/${encodeURIComponent(paymentMethodId)}`,
      { method: checkbox.checked ? 'PUT' : 'DELETE' }
    );
    await renderAcceptedPaymentMethods();
    setCatalogStatus('Updated accepted payment methods.');
  } catch (error) {
    checkbox.checked = !checkbox.checked;
    setCatalogStatus(error.message, true);
  }
});

promotionDraftsContainer.addEventListener('change', (event) => {
  const form = event.target.closest('.promotion-draft-form');
  if (!form) {
    return;
  }

  const originType = form.elements.namedItem('originType');
  const originMerchantIds = form.elements.namedItem('originMerchantIds');
  const originOutletIds = form.elements.namedItem('originOutletIds');
  const clearSelection = (select) => {
    [...select.options].forEach((option) => {
      option.selected = false;
    });
  };
  const selectedValues = (select) => new Set([...select.selectedOptions].map((option) => option.value));
  const eligibilityType = form.elements.namedItem('eligibilityType');
  const eligibleBranchIds = form.elements.namedItem('eligibleBranchIds');
  const excludedBranchIds = form.elements.namedItem('excludedBranchIds');

  if (event.target === originType) {
    if (originType.value === 'merchant') {
      clearSelection(originOutletIds);
      if (eligibilityType.value === 'outlet') {
        eligibilityType.value = 'merchant_wide';
      }
      [...eligibleBranchIds.options].forEach((option) => {
        option.selected = false;
      });
      [...form.elements.namedItem('excludedMerchantIds').options].forEach((option) => {
        option.selected = false;
      });
      [...excludedBranchIds.options].forEach((option) => {
        option.selected = false;
      });
    } else if (originType.value === 'outlet') {
      clearSelection(originMerchantIds);
      eligibilityType.value = 'outlet';
      [...eligibleBranchIds.options].forEach((option) => {
        option.selected = false;
      });
    } else {
      clearSelection(originMerchantIds);
      clearSelection(originOutletIds);
      eligibilityType.value = '';
      [...eligibleBranchIds.options].forEach((option) => {
        option.selected = false;
      });
      [...form.elements.namedItem('excludedMerchantIds').options].forEach((option) => {
        option.selected = false;
      });
      [...excludedBranchIds.options].forEach((option) => {
        option.selected = false;
      });
    }
  }

  if (event.target === eligibilityType && eligibilityType.value !== 'selected_branches') {
    [...eligibleBranchIds.options].forEach((option) => {
      option.selected = false;
    });
  }

  if (event.target === originMerchantIds) {
    const merchantIds = selectedValues(originMerchantIds);
    [...eligibleBranchIds.options].forEach((option) => {
      if (!merchantIds.has(option.dataset.merchantId)) {
        option.selected = false;
      }
    });
  }

  if (event.target === originOutletIds && originOutletIds.selectedOptions.length) {
    const outletIds = selectedValues(originOutletIds);
    [...excludedBranchIds.options].forEach((option) => {
      if (!outletIds.has(option.dataset.outletId)) {
        option.selected = false;
      }
    });
  }

  updatePromotionScopeControls(form);
});

rewardRules.addEventListener('click', async (event) => {
  const button = event.target.closest('.delete-rule');
  if (!button) {
    return;
  }

  try {
    await requestJson(`/api/admin/reward-rules/${encodeURIComponent(button.dataset.ruleId)}`, {
      method: 'DELETE'
    });
    await refreshCatalog();
    setCatalogStatus('Deleted reward rule.');
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

promotionDraftStatusFilter.addEventListener('change', async () => {
  try {
    await refreshCatalog();
  } catch (error) {
    setCatalogStatus(error.message, true);
  }
});

bankRewardImportTrigger.addEventListener('click', async () => {
  const bank = bankRewardImportBankSelect.value;
  bankRewardImportTrigger.disabled = true;
  setCatalogStatus(`Running ${bank} reward import...`);

  try {
    const run = await triggerBankRewardImport(bank);
    await refreshCatalog();
    setCatalogStatus(`Started ${bank} import run #${run.id} (${run.status}).`);
  } catch (error) {
    setCatalogStatus(error.message, true);
  } finally {
    bankRewardImportTrigger.disabled = false;
  }
});

promotionDraftsContainer.addEventListener('click', async (event) => {
  const lineageLink = event.target.closest('a[data-lineage-draft-id]');
  if (lineageLink) {
    event.preventDefault();
    try {
      await navigateToPromotionDraft(lineageLink.dataset.lineageDraftId);
    } catch (error) {
      setCatalogStatus(error.message, true);
    }
    return;
  }

  const button = event.target.closest('button[data-action]');
  if (!button) {
    return;
  }

  const form = button.closest('.promotion-draft-form');
  if (!form) {
    return;
  }

  const draftId = form.dataset.draftId;
  const action = button.dataset.action;

  setDraftFormPending(form, true);

  try {
    if (action === 'save') {
      await requestJson(`/api/admin/promotion-drafts/${encodeURIComponent(draftId)}`, {
        method: 'PATCH',
        body: JSON.stringify(collectPromotionDraftReviewPayload(form))
      });
      await refreshCatalog();
      setCatalogStatus(`Saved review fields for draft #${draftId}.`);
      return;
    }

    if (action === 'publish') {
      await requestJson(`/api/admin/promotion-drafts/${encodeURIComponent(draftId)}`, {
        method: 'PATCH',
        body: JSON.stringify(collectPromotionDraftReviewPayload(form))
      });
      const response = await requestJson(`/api/admin/promotion-drafts/${encodeURIComponent(draftId)}/publish`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      await refreshCatalog();
      setCatalogStatus(`Published draft #${draftId} as Promotion #${response.data.promotion.id}.`);
      return;
    }

    if (action === 'reopen') {
      await requestJson(`/api/admin/promotion-drafts/${encodeURIComponent(draftId)}/reopen`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      promotionDraftStatusFilter.value = 'pending_review';
      await refreshCatalog();
      setCatalogStatus(`Reopened draft #${draftId} for review.`);
      return;
    }

    if (action === 'reject') {
      const reason = form.elements.namedItem('rejectReason').value.trim();
      if (!reason) {
        throw new Error('Enter a rejection reason before rejecting a draft.');
      }
      await requestJson(`/api/admin/promotion-drafts/${encodeURIComponent(draftId)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason })
      });
      await refreshCatalog();
      setCatalogStatus(`Rejected draft #${draftId}.`);
    }
  } catch (error) {
    setCatalogStatus(error.message, true);
  } finally {
    setDraftFormPending(form, false);
  }
});

const tabNames = ['review', 'catalog', 'rules'];

function showTab(name) {
  const active = tabNames.includes(name) ? name : tabNames[0];
  document.querySelectorAll('.tab-button').forEach((button) => {
    const isActive = button.dataset.tab === active;
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-selected', String(isActive));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.hidden = panel.dataset.tabPanel !== active;
  });
}

document.querySelector('.tab-bar').addEventListener('click', (event) => {
  const button = event.target.closest('.tab-button');
  if (!button) {
    return;
  }
  window.location.hash = button.dataset.tab;
});
window.addEventListener('hashchange', () => showTab(window.location.hash.slice(1)));
showTab(window.location.hash.slice(1));

document.querySelectorAll('.management-section > h2, .acceptance-section > h2, .rules-section > h2').forEach((heading) => {
  heading.addEventListener('click', () => heading.parentElement.classList.toggle('is-collapsed'));
});

setCatalogStatus('Enter your Admin API key and connect to load the catalog.');
