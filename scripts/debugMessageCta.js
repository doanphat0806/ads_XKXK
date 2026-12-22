'use strict';

// Chan doan loi tao ad "Gui tin nhan" (subcode 1487891) cho camp Facebook luot mua qua tin nhan.
// Tim campaign/adset theo ma (vd OT2110436), tao cac creative thu nghiem roi goi tao ad voi
// execution_options=validate_only (FB chi kiem tra, KHONG tao ad, khong tieu tien).
// Dung: node scripts/debugMessageCta.js <ma> [adIdMau]

require('dotenv').config();
const mongoose = require('mongoose');
const Account = require('../models/Account');
const User = require('../models/User');
const FacebookPost = require('../models/FacebookPost');
const { getAppConfig } = require('../services/configService');
const { fbGet, fbPost } = require('../utils/fbApi');

const NO_RETRY = { retries: 0, rateLimitRetries: 0 };

const WELCOME = JSON.stringify({
  type: 'VISUAL_EDITOR',
  version: 2,
  landing_screen_type: 'welcome_message',
  media_type: 'text',
  text_format: {
    customer_action_type: 'ice_breakers',
    message: {
      ice_breakers: [{ title: 'San pham con hang khong a?', response: null }],
      quick_replies: [],
      text: 'Chao {{user_first_name}}!'
    }
  },
  user_edit: false,
  surface: 'visual_editor_new'
});

function fbErr(error) {
  const e = error.fbData?.error || {};
  return `code=${e.code} sub=${e.error_subcode} ${e.error_user_msg || e.message || error.message}` +
    (e.error_data ? ` data=${JSON.stringify(e.error_data)}` : '');
}

async function findCampaign(code) {
  const config = await getAppConfig();
  const accounts = await Account.find({ provider: { $ne: 'shopee' }, adAccountId: { $nin: [null, ''] } }).lean();
  for (const account of accounts) {
    const owner = account.ownerUserId ? await User.findById(account.ownerUserId).select('fbToken').lean() : null;
    const token = account.fbToken || owner?.fbToken || config?.fbToken;
    if (!token) continue;
    const acctId = String(account.adAccountId).startsWith('act_') ? account.adAccountId : `act_${account.adAccountId}`;
    try {
      const res = await fbGet(token, `${acctId}/campaigns`, {
        fields: 'id,name,objective,created_time,adsets{id,name,destination_type,optimization_goal,promoted_object},ads{id}',
        filtering: JSON.stringify([{ field: 'name', operator: 'CONTAIN', value: code }]),
        limit: 10
      }, NO_RETRY);
      const list = (res.data || []).sort((a, b) => String(b.created_time).localeCompare(String(a.created_time)));
      if (list.length) return { account, token, acctId, campaign: list[0] };
    } catch (error) {
      // bo qua tai khoan khong doc duoc
    }
  }
  return null;
}

async function main() {
  const code = String(process.argv[2] || '').trim();
  const sampleAdId = String(process.argv[3] || '').trim();
  if (!code) {
    console.log('Dung: node scripts/debugMessageCta.js <ma> [adIdMau]');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/fb_ads_manager');

  const found = await findCampaign(code);
  if (!found) throw new Error(`Khong tim thay campaign co ten chua ${code}`);
  const { account, token, acctId, campaign } = found;
  const adSet = campaign.adsets?.data?.[0];
  console.log(`Tai khoan: ${account.name} (${acctId})`);
  console.log(`Campaign: ${campaign.name} ${campaign.id} ${campaign.objective}, ads: ${campaign.ads?.data?.length || 0}`);
  console.log(`Adset: ${JSON.stringify(adSet)}`);
  if (!adSet) throw new Error('Campaign khong co adset');

  const post = await FacebookPost.findOne({ message: { $regex: code, $options: 'i' }, pageId: String(adSet.promoted_object?.page_id || '') }).sort({ createdTime: -1, fetchedAt: -1 }).lean();
  if (!post) throw new Error(`Khong tim thay bai viet chua ${code}`);
  const objectStoryId = String(post.postId).includes('_') ? post.postId : `${post.pageId}_${post.postId}`;
  console.log(`Bai viet: ${objectStoryId} page=${post.pageId} ${post.pageName || ''}`);

  try {
    const info = await fbGet(token, objectStoryId, {
      fields: 'id,status_type,is_eligible_for_promotion,call_to_action,attachments{type,media_type,target,url},properties'
    }, NO_RETRY);
    console.log(`Thong tin bai viet: ${JSON.stringify(info)}`);
  } catch (error) {
    console.log(`Khong doc duoc bai viet: ${fbErr(error)}`);
  }

  const base = {
    object_story_id: objectStoryId,
    contextual_multi_ads: { enroll_status: 'OPT_OUT' }
  };
  const variants = [
    ['A khong nut', {}],
    ['B MESSAGE_PAGE', { call_to_action_type: 'MESSAGE_PAGE' }],
    ['C MESSAGE_PAGE + welcome', { call_to_action_type: 'MESSAGE_PAGE', page_welcome_message: WELCOME }],
    ['D MESSAGE_PAGE + welcome + dof', {
      call_to_action_type: 'MESSAGE_PAGE',
      page_welcome_message: WELCOME,
      degrees_of_freedom_spec: {
        creative_features_spec: {
          standard_enhancements: { enroll_status: 'OPT_OUT' }
        }
      }
    }]
  ];

  const validateAd = async (label, creativeId) => {
    try {
      await fbPost(token, `${acctId}/ads`, {
        name: `debug ${label}`,
        adset_id: adSet.id,
        creative: { creative_id: creativeId },
        status: 'PAUSED',
        execution_options: ['validate_only']
      }, NO_RETRY);
      console.log(`  [${label}] tao ad: OK`);
    } catch (error) {
      console.log(`  [${label}] tao ad: LOI ${fbErr(error)}`);
    }
  };

  for (const [label, extra] of variants) {
    let creative;
    try {
      creative = await fbPost(token, `${acctId}/adcreatives`, { name: `debug ${code} ${label}`, ...base, ...extra }, NO_RETRY);
      console.log(`[${label}] creative: ${creative.id}`);
    } catch (error) {
      console.log(`[${label}] creative: LOI ${fbErr(error)}`);
      continue;
    }
    await validateAd(label, creative.id);
  }

  if (sampleAdId) {
    try {
      const sample = await fbGet(token, sampleAdId, { fields: 'creative{id}' }, NO_RETRY);
      console.log(`[Mau Ads Manager] creative: ${sample.creative.id}`);
      await validateAd('Mau Ads Manager', sample.creative.id);
    } catch (error) {
      console.log(`[Mau Ads Manager] LOI ${fbErr(error)}`);
    }
  }

  await mongoose.disconnect();
}

main().catch(async error => {
  console.error(error.fbData ? fbErr(error) : error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
