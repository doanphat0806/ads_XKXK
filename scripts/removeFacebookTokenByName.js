'use strict';

// Go token Facebook cua mot nick (theo ten tra ve tu Graph /me) khoi he thong:
// token he thong (FacebookToken), Config.fbToken, User.fbToken, VIA (FbProfile), Account.fbToken.
// Token da logout/het han (Graph bao loi) cung duoc liet ke de tien don.
//
// Cach dung:
//   node scripts/removeFacebookTokenByName.js "phat2 phat"            # chi xem truoc (dry-run)
//   node scripts/removeFacebookTokenByName.js "phat2 phat" --invalid  # xem ca token loi/da logout
//   node scripts/removeFacebookTokenByName.js "phat2 phat" --apply    # xoa that

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const { FACEBOOK_GRAPH_API_VERSION } = require('../config/appConstants');

const args = process.argv.slice(2);
const targetName = String(args.find(a => !a.startsWith('--')) || '').trim().toLowerCase();
const APPLY = args.includes('--apply');
const INCLUDE_INVALID = args.includes('--invalid');

if (!targetName) {
  console.error('Thieu ten nick Facebook. Vi du: node scripts/removeFacebookTokenByName.js "phat2 phat"');
  process.exit(1);
}

const graphVersion = FACEBOOK_GRAPH_API_VERSION || 'v24.0';
const meCache = new Map();

async function lookupMe(token) {
  if (meCache.has(token)) return meCache.get(token);
  let result;
  try {
    const res = await axios.get(`https://graph.facebook.com/${graphVersion}/me`, {
      params: { access_token: token, fields: 'id,name' },
      timeout: 20000
    });
    result = { ok: true, id: res.data?.id || '', name: res.data?.name || '' };
  } catch (error) {
    result = { ok: false, error: error.response?.data?.error?.message || error.message };
  }
  meCache.set(token, result);
  return result;
}

function mask(token) {
  return token.length > 12 ? `${token.slice(0, 6)}...${token.slice(-4)}` : '***';
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;

  // [collection, filter co token, ten field token, cac field reset kem theo, nhan hien thi]
  const sources = [
    ['facebooktokens', {}, 'token', null, d => `FacebookToken(${d.key})`],
    ['configs', { fbToken: { $nin: ['', null] } }, 'fbToken',
      { fbTokenExpiresAt: null, fbTokenLastRefreshTime: null, fbTokenLastDebugTime: null, fbTokenLastRefreshError: '' },
      d => `Config(${d.ownerUserId || d._id})`],
    ['users', { fbToken: { $nin: ['', null] } }, 'fbToken',
      { fbTokenExpiresAt: null, fbTokenLastRefreshTime: null, fbTokenLastDebugTime: null, fbTokenLastRefreshError: '' },
      d => `User(${d.username})`],
    ['fbprofiles', {}, 'token', null, d => `VIA(${d.name})`],
    ['accounts', { fbToken: { $nin: ['', null] } }, 'fbToken', {}, d => `Account(${d.name} - ${d.provider})`]
  ];

  const matches = [];
  for (const [collection, filter, field, resetFields, label] of sources) {
    const docs = await db.collection(collection).find(filter).toArray();
    for (const doc of docs) {
      const token = String(doc[field] || '').trim();
      if (!token) continue;
      const me = await lookupMe(token);
      const nameMatch = me.ok && me.name.trim().toLowerCase() === targetName;
      const invalid = !me.ok;
      if (!nameMatch && !(INCLUDE_INVALID && invalid)) continue;
      matches.push({ collection, field, resetFields, doc });
      console.log(`${label(doc)} token=${mask(token)} -> ${me.ok ? `${me.name} (${me.id})` : `LOI: ${me.error}`}`);
    }
  }

  console.log(`\nTong: ${matches.length} ban ghi.`);
  if (!APPLY) {
    console.log('Dry-run: chua xoa gi. Them --apply de xoa that.');
    return;
  }

  for (const { collection, field, resetFields, doc } of matches) {
    const col = db.collection(collection);
    if (resetFields === null) {
      // Token he thong va VIA: xoa ca ban ghi (field token la required)
      await col.deleteOne({ _id: doc._id });
      if (collection === 'fbprofiles') {
        // Tai khoan QC dang gan VIA nay thi bo lien ket
        await db.collection('accounts').updateMany({ fbProfileId: doc._id }, { $set: { fbProfileId: null } });
      }
    } else {
      await col.updateOne({ _id: doc._id }, { $set: { [field]: '', ...resetFields, updatedAt: new Date() } });
    }
  }
  console.log('Da xoa xong. Restart server (pm2 restart server) de xoa cache config/token trong bo nho.');
}

main()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
