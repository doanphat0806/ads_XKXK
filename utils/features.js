'use strict';

const { getUserFeatureOverrides } = require('../services/posShopService');

// Tat tinh nang:
// - Ca he thong qua .env: DISABLED_FEATURES=purchase-orders,inventory
// - Theo user: role qashop (shop do nam) tu tat dat hang / kho / sale-listing (xem posShopService)
// Khong dat bien + user role cu = bat tat ca (he thong dang chay khong doi gi).
const FEATURE_API_PREFIXES = {
  // Dat hang + DATA dat hang + Dashboard dat hang
  'purchase-orders': ['/api/purchase-orders', '/api/data-purchase-orders', '/api/oder', '/api/public/shop/purchase-orders'],
  // Kho + Thong ke kho
  inventory: ['/api/inventory', '/api/public/shop/inventory'],
  // Hieu qua Sale / Listing: cau hinh (page, nhan vien, sheet listing) dang dung chung cua shop chinh
  'sale-listing': ['/api/sale-stats', '/api/listing']
};

// Ten co gui cho client
const FEATURE_FLAG_NAMES = {
  'purchase-orders': 'purchaseOrders',
  inventory: 'inventory',
  'sale-listing': 'saleListing'
};

const globallyDisabled = new Set(
  String(process.env.DISABLED_FEATURES || '')
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(item => Object.prototype.hasOwnProperty.call(FEATURE_API_PREFIXES, item))
);

function getDisabledFeatures(user) {
  const disabled = new Set(globallyDisabled);
  const overrides = user ? getUserFeatureOverrides(user) : {};
  for (const [feature, flagName] of Object.entries(FEATURE_FLAG_NAMES)) {
    if (overrides[flagName] === false) disabled.add(feature);
  }
  return disabled;
}

function isFeatureEnabled(name, user) {
  return !getDisabledFeatures(user).has(name);
}

// Gui cho client (login, /auth/me) de an menu/route
function getFeatureFlags(user) {
  const disabled = getDisabledFeatures(user);
  return Object.fromEntries(
    Object.entries(FEATURE_FLAG_NAMES).map(([feature, flagName]) => [flagName, !disabled.has(feature)])
  );
}

function matchesPrefix(path, prefix) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

function rejectIfDisabled(disabled, req, res, next) {
  if (!disabled.size) return next();
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  for (const feature of disabled) {
    if (FEATURE_API_PREFIXES[feature].some(prefix => matchesPrefix(path, prefix))) {
      return res.status(404).json({ error: 'Tinh nang nay khong duoc bat cho tai khoan nay' });
    }
  }
  return next();
}

// Chan API tinh nang tat ca he thong (dat truoc moi route, chua co user)
function disabledFeatureGuard(req, res, next) {
  return rejectIfDisabled(globallyDisabled, req, res, next);
}

// Chan API tinh nang tat theo user (dat SAU middleware xac thuc, can req.currentUser)
function userFeatureGuard(req, res, next) {
  if (!req.currentUser) return next();
  return rejectIfDisabled(getDisabledFeatures(req.currentUser), req, res, next);
}

if (globallyDisabled.size) {
  console.log(`[features] dang tat: ${[...globallyDisabled].join(', ')}`);
}

module.exports = { isFeatureEnabled, getFeatureFlags, disabledFeatureGuard, userFeatureGuard };
