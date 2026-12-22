'use strict';

// Xem creative cua 1 ad (chi doc, khong sua gi tren Facebook).
// Dung de so sanh payload Ads Manager tao ra (vd khi chon nut "Gui tin nhan") voi payload API cua app.
// Dung: node scripts/inspectAdCreative.js <adId> [adId2 ...]

require('dotenv').config();
const mongoose = require('mongoose');
const Account = require('../models/Account');
const User = require('../models/User');
const FacebookToken = require('../models/FacebookToken');
const { getAppConfig } = require('../services/configService');
const { fbGet } = require('../utils/fbApi');

const CREATIVE_FIELDS = [
  'id',
  'name',
  'status',
  'object_type',
  'object_story_id',
  'effective_object_story_id',
  'object_story_spec',
  'call_to_action_type',
  'call_to_action',
  'link_url',
  'link_destination_display_url',
  'asset_feed_spec',
  'degrees_of_freedom_spec',
  'contextual_multi_ads',
  'messenger_sponsored_message',
  'page_welcome_message'
].join(',');

async function collectTokens() {
  const tokens = [];
  const push = token => {
    const value = String(token || '').trim();
    if (value && !tokens.includes(value)) tokens.push(value);
  };
  const config = await getAppConfig();
  push(config?.fbToken);
  const tokenState = await FacebookToken.findOne({ key: 'facebook_user' }).lean();
  push(tokenState?.token);
  push(process.env.FB_LONG_LIVED_USER_ACCESS_TOKEN);
  const users = await User.find({ fbToken: { $nin: [null, ''] } }).select('fbToken').lean();
  users.forEach(user => push(user.fbToken));
  const accounts = await Account.find({ fbToken: { $nin: [null, ''] } }).select('fbToken').lean();
  accounts.forEach(account => push(account.fbToken));
  return tokens;
}

async function inspectAd(adId, tokens) {
  let lastError = null;
  for (const token of tokens) {
    try {
      const ad = await fbGet(token, adId, {
        fields: `id,name,status,effective_status,issues_info,adset{id,destination_type,optimization_goal,promoted_object},campaign{id,objective},creative{${CREATIVE_FIELDS}}`
      }, { retries: 1, rateLimitRetries: 1 });
      return ad;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Khong co token nao');
}

async function main() {
  const adIds = process.argv.slice(2).map(id => String(id).trim()).filter(Boolean);
  if (!adIds.length) {
    console.log('Dung: node scripts/inspectAdCreative.js <adId> [adId2 ...]');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/fb_ads_manager');
  const tokens = await collectTokens();
  for (const adId of adIds) {
    try {
      const ad = await inspectAd(adId, tokens);
      console.log(`===== Ad ${adId} =====`);
      console.log(JSON.stringify(ad, null, 2));
    } catch (error) {
      console.log(`===== Ad ${adId}: loi =====`);
      console.log(JSON.stringify(error.fbData || error.message, null, 2));
    }
  }
  await mongoose.disconnect();
}

main().catch(async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
