'use strict';

// Nhieu shop Pancake POS tren cung 1 he thong:
// - 'main'   : shop hien tai (PANCAKE_API_KEY / PANCAKE_SHOP_ID / Cau hinh) - user role facebook (va oder/kho)
// - 'qashop' : shop do nam (QASHOP_PANCAKE_API_KEY / QASHOP_PANCAKE_SHOP_ID) - user role qashop
// Don cua moi shop deu nam trong bang Order, phan biet bang rawData.shopId (orderId = "<shopId>_<id>").
// User qashop dung toan bo chuc nang QC Facebook (normalizeProvider('qashop') = 'facebook') nhung chi thay
// don cua shop do nam, khong co Dat hang / Kho.

const QASHOP_SCOPE = 'qashop';
const MAIN_SCOPE = 'main';

function getQaShopConfig() {
  return {
    scope: QASHOP_SCOPE,
    apiKey: String(process.env.QASHOP_PANCAKE_API_KEY || '').trim(),
    shopId: String(process.env.QASHOP_PANCAKE_SHOP_ID || '').trim(),
    backfillFrom: String(process.env.QASHOP_POS_BACKFILL_FROM || process.env.POS_BACKFILL_FROM || '2026-02-01').trim()
  };
}

function isQaShopConfigured() {
  const config = getQaShopConfig();
  return Boolean(config.apiKey && config.shopId);
}

// Role cua user (khac normalizeProvider: giu nguyen 'qashop' de luu vao User.provider)
function normalizeUserRole(value) {
  const normalized = String(value || 'facebook').trim().toLowerCase();
  if (['shopee', 'oder', 'kho', QASHOP_SCOPE].includes(normalized)) return normalized;
  return 'facebook';
}

function getShopScopeForUser(user) {
  return String(user?.provider || '').trim().toLowerCase() === QASHOP_SCOPE ? QASHOP_SCOPE : MAIN_SCOPE;
}

function getShopScopeFromReq(req) {
  return getShopScopeForUser(req?.currentUser);
}

function normalizeShopScope(scope) {
  return scope === QASHOP_SCOPE ? QASHOP_SCOPE : MAIN_SCOPE;
}

// Dieu kien loc don theo shop, ghep vao buildOrderQuery.
// main: moi don KHONG thuoc shop do nam (giu ca don shop cu truoc lan doi shop + don sheet cu khong co shopId).
// qashop: chi don co rawData.shopId = shop do nam (chua cau hinh -> khong thay don nao, khong lo don shop chinh).
function getShopOrderFilter(scope = MAIN_SCOPE) {
  const { shopId } = getQaShopConfig();
  if (normalizeShopScope(scope) === QASHOP_SCOPE) {
    return { 'rawData.shopId': shopId || '__qashop_chua_cau_hinh__' };
  }
  return shopId ? { 'rawData.shopId': { $ne: shopId } } : {};
}

// Tinh nang theo user (an menu + chan API): shop do nam khong co Dat hang / Kho.
// Sale / Listing tam tat: cau hinh (page Pancake, nhan vien, sheet listing) dang la cua shop chinh.
function getUserFeatureOverrides(user) {
  if (getShopScopeForUser(user) === QASHOP_SCOPE) {
    return { purchaseOrders: false, inventory: false, saleListing: false };
  }
  return {};
}

module.exports = {
  MAIN_SCOPE,
  QASHOP_SCOPE,
  getQaShopConfig,
  isQaShopConfigured,
  normalizeUserRole,
  getShopScopeForUser,
  getShopScopeFromReq,
  normalizeShopScope,
  getShopOrderFilter,
  getUserFeatureOverrides
};
