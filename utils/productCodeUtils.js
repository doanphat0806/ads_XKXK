'use strict';

// Xu ly ma san pham (thuan, khong phu thuoc DB) dung chung cho auto rule, kho va deal stop.

function normalizeInventoryProductCode(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function extractInventoryProductCode(value) {
  const raw = String(value || '')
    .replace(/["']/g, ' ')
    .replace(/,\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';

  let tokens = raw.split(' ').filter(Boolean);
  if (tokens[0] && String(tokens[0]).toUpperCase() === 'MS' && tokens[1] && /[A-Z]*\d/i.test(tokens[1])) {
    tokens = tokens.slice(1);
  }

  return normalizeInventoryProductCode(tokens[0] || '');
}

// Cac ma SKU co the co trong ten camp/ad (kem ca dang "MS<ma>" va "<ma>")
function getCampaignSkuCandidates(campaignName) {
  const rawName = String(campaignName || '').toUpperCase().trim();
  const compactName = rawName.replace(/\s+/g, '');
  const firstNineChars = rawName.slice(0, 9).replace(/\s+/g, '');
  const firstToken = rawName.split(/\s+/)[0]?.replace(/\s+/g, '') || '';
  const tokenMatches = rawName.match(/[A-Z]{1,3}\d{5,}/g) || [];
  const compactMatches = compactName.match(/[A-Z]{1,3}\d{5,}/g) || [];

  return [...new Set([
    firstNineChars,
    firstToken,
    compactName,
    ...tokenMatches,
    ...compactMatches
  ].filter(Boolean))]
    .flatMap(code => {
      const normalized = String(code).replace(/\s+/g, '');
      if (!normalized) return [];
      if (normalized.startsWith('MS')) {
        return [normalized, normalized.slice(2)].filter(Boolean);
      }
      return [`MS${normalized}`, normalized];
    });
}

const CAMPAIGN_CODE_TOKEN_RE = /^[A-Z]{1,3}\d{5,}$/;

// Cac ma rieng biet trong ten camp (vd "GS0711377 GS0711436 08/11 TEST").
// Chi tra ve khi co >= 2 ma; 1 ma thi dung logic getCampaignSkuCandidates nhu cu.
function getCampaignMultiSkuCodes(campaignName) {
  const tokens = String(campaignName || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const codes = [...new Set(tokens
    .map(token => (token.startsWith('MS') && CAMPAIGN_CODE_TOKEN_RE.test(token.slice(2)) ? token.slice(2) : token))
    .filter(token => CAMPAIGN_CODE_TOKEN_RE.test(token)))];
  return codes.length >= 2 ? codes : [];
}

// ── Ghep kieu "ten camp CHUA ma" (shop do nam QAShop) ──
// Ma SP lay tu khoa SKU trong don: bo "MS" dau, lay cum chu+so dau tien.
// "MSCC02DÃNCỔ" (POS: "MS CC02 Dãn Cổ") -> "CC02", "MSQA01" -> "QA01". Khong co dang chu+so -> ''.
function getSkuProductCode(skuKey) {
  const compact = String(skuKey || '').toUpperCase().replace(/\s+/g, '');
  const body = compact.startsWith('MS') ? compact.slice(2) : compact;
  const match = body.match(/^[A-Z]+\d+/);
  return match ? match[0] : '';
}

// Ten camp co chua ma (dung rieng, hoac dinh "MS" phia truoc): "TEST CC02 13/12", "MSCC02", "CC02-NAM" -> co.
// Khong khop khi dinh chu/so khac: "XCC02", "CC021" -> khong (tranh QA01 an vao QA010).
function campaignNameContainsCode(campaignName, code) {
  if (!campaignName || !code) return false;
  const name = String(campaignName).toUpperCase();
  return new RegExp(`(?:^|[^A-Z0-9]|MS)${code}(?![0-9])`).test(name);
}

// Danh dau bang dem don (counts theo SKU) la cua shop ghep kieu "chua ma"
const SKU_MATCH_CONTAINS = Symbol('skuMatchContains');
function markContainsSkuMatch(skuCounts) {
  if (skuCounts && typeof skuCounts === 'object') {
    Object.defineProperty(skuCounts, SKU_MATCH_CONTAINS, { value: true });
  }
  return skuCounts;
}

// Cong don moi SKU co ma SP nam trong ten camp (1 camp nhieu ma -> cong tat ca)
function getCampaignOrderCountContains(campaignName, skuCounts = {}) {
  let total = 0;
  for (const [skuKey, count] of Object.entries(skuCounts || {})) {
    const value = Number(count || 0);
    if (value > 0 && campaignNameContainsCode(campaignName, getSkuProductCode(skuKey))) total += value;
  }
  return total;
}

// So don cua camp: camp nhieu ma -> cong don cua tat ca cac ma
function getCampaignOrderCount(campaignName, skuCounts = {}) {
  if (!campaignName || !skuCounts) return 0;
  if (skuCounts[SKU_MATCH_CONTAINS]) return getCampaignOrderCountContains(campaignName, skuCounts);
  const countOf = key => Number(skuCounts[key] || 0);
  const multiCodes = getCampaignMultiSkuCodes(campaignName);
  if (multiCodes.length) {
    return multiCodes.reduce((sum, code) => {
      const key = [`MS${code}`, code].find(candidate => countOf(candidate) > 0);
      return sum + (key ? countOf(key) : 0);
    }, 0);
  }
  for (const skuKey of getCampaignSkuCandidates(campaignName)) {
    const count = countOf(skuKey);
    if (count > 0) return count;
  }
  return 0;
}

module.exports = {
  normalizeInventoryProductCode,
  extractInventoryProductCode,
  getCampaignSkuCandidates,
  getCampaignMultiSkuCodes,
  getCampaignOrderCount,
  getSkuProductCode,
  campaignNameContainsCode,
  markContainsSkuMatch,
  getCampaignOrderCountContains
};
