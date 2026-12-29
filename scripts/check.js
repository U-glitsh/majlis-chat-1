const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const express = require('express');

const ROOT = path.join(__dirname, '..');

function walkJs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'vendor') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function requestJson(baseUrl, urlPath, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${baseUrl}${urlPath}`, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    }, (res) => {
      let body = '';
      res.on('data', chunk => (body += chunk));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body, json });
      });
    });
    req.on('error', reject);
    if (options.body) req.write(JSON.stringify(options.body));
    req.end();
  });
}

async function main() {
  console.log('1) Checking JS syntax across backend & frontend...');
  const files = [
    ...walkJs(path.join(ROOT, 'api')),
    ...walkJs(path.join(ROOT, 'lib')),
    ...walkJs(path.join(ROOT, 'scripts')),
    ...walkJs(path.join(ROOT, 'public', 'js'))
  ];
  for (const f of files) {
    execFileSync(process.execPath, ['--check', f], { stdio: 'inherit' });
  }
  console.log(`   OK: ${files.length} JS files passed syntax check.`);

  console.log('2) Verifying auth, scrypt hashing, token tamper protection & channel derivation...');
  const auth = require('../lib/auth');
  const h = auth.hashPassword('StrongPass!123');
  assert.equal(auth.verifyPassword('StrongPass!123', h), true);
  assert.equal(auth.verifyPassword('WrongPass', h), false);

  const tok = auth.signToken({ uid: 42, role: 'owner' });
  const verified = auth.verifyToken(tok);
  assert.equal(verified.uid, 42);
  assert.equal(verified.role, 'owner');
  assert.equal(auth.verifyToken(tok.slice(0, -2) + 'xx'), null);

  assert.notEqual(auth.getUserChannel(1), auth.getUserChannel(2));
  assert.equal(auth.getDmChannel(7), auth.getDmChannel(7));
  assert.notEqual(auth.getDmChannel(7), auth.getDmChannel(8));
  console.log('   OK: Auth crypto & channel derivation verified.');

  console.log('3) Verifying supabase/schema.sql & supabase/seed.sql integrity...');
  const schemaSql = fs.readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8');
  const seedSql = fs.readFileSync(path.join(ROOT, 'supabase', 'seed.sql'), 'utf8');

  const expectedTables = [
    'store_items', 'users', 'rooms', 'dm_threads', 'messages',
    'message_reactions', 'user_inventory', 'transactions',
    'site_settings', 'reports', 'audit_logs',
    'coin_packages', 'coin_purchase_requests', 'friend_requests', 'user_devices', 'banned_devices'
  ];
  for (const tbl of expectedTables) {
    assert.ok(schemaSql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `Missing table ${tbl}`);
    assert.ok(schemaSql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`), `Missing RLS for ${tbl}`);
  }
  const expectedRpcs = [
    'adjust_coins', 'register_user_atomic', 'claim_daily_bonus', 'transfer_coins',
    'purchase_store_item', 'send_gift', 'send_message_atomic', 'toggle_reaction_atomic',
    'review_coin_purchase_request'
  ];
  for (const rpc of expectedRpcs) {
    assert.ok(schemaSql.includes(`FUNCTION public.${rpc}`), `Missing RPC ${rpc}`);
    assert.ok(schemaSql.includes(`REVOKE EXECUTE ON FUNCTION public.${rpc}`), `Missing REVOKE on ${rpc}`);
    assert.ok(schemaSql.includes(`GRANT EXECUTE ON FUNCTION public.${rpc}`), `Missing GRANT on ${rpc}`);
  }

  // Verify seed defaults for Egyptian wallets and coin packages
  assert.ok(seedSql.includes("'01033757279'"), 'Missing Vodafone Cash number in seed.sql');
  assert.ok(seedSql.includes("'01210307569'"), 'Missing Orange Cash number in seed.sql');
  assert.ok(seedSql.includes('INSERT INTO public.coin_packages'), 'Missing coin_packages seed rows');

  // Verify migration SQL exists and matches core objects
  const migSql = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261224_coin_purchases.sql'), 'utf8');
  assert.ok(migSql.includes('CREATE TABLE IF NOT EXISTS public.coin_purchase_requests'));
  assert.ok(migSql.includes('FUNCTION public.review_coin_purchase_request'));

  const friendsMigSql = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261225_friends.sql'), 'utf8');
  assert.ok(friendsMigSql.includes('CREATE TABLE IF NOT EXISTS public.friend_requests'));
  assert.ok(friendsMigSql.includes('idx_friend_req_active_pair'));
  assert.ok(friendsMigSql.includes('ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;'));

  const devMigSql = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261225_user_devices.sql'), 'utf8');
  assert.ok(devMigSql.includes('CREATE TABLE IF NOT EXISTS public.user_devices'));
  assert.ok(devMigSql.includes('ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;'));

  const banMigSql = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '20261225_banned_devices.sql'), 'utf8');
  assert.ok(banMigSql.includes('CREATE TABLE IF NOT EXISTS public.banned_devices'));
  assert.ok(banMigSql.includes('ALTER TABLE public.banned_devices ENABLE ROW LEVEL SECURITY;'));
  assert.ok(banMigSql.includes('fingerprint_hash'));

  // Verify admin password hash in seed.sql matches verifyPassword('admin123')
  const adminMatch = seedSql.match(/'admin',\s*'[^']+',\s*'[^']+',\s*'([^']+)'/);
  assert.ok(adminMatch, 'Could not find admin hash in seed.sql');
  assert.equal(auth.verifyPassword('admin123', adminMatch[1]), true, 'Admin seed hash mismatch');
  console.log('   OK: 16 tables, 16 RLS rules, 9 locked RPCs, wallet seed data, migrations, and hashes verified.');

  // Verify device fingerprint helpers
  const devices = require('../lib/devices');
  assert.equal(devices.sanitizeFingerprintHash('fp_0123456789abcdef0123456789abcdef'), 'fp_0123456789abcdef0123456789abcdef');
  assert.equal(devices.sanitizeFingerprintHash('invalid-fp'), '');
  assert.equal(devices.sanitizeFingerprintHash('fp_short'), '');
  const mockDevInfo = devices.getDeviceInfo({
    headers: {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0',
      'x-device-id': 'abc1234567890xyz',
      'x-device-fp': 'fp_abcdef0123456789abcdef0123456789',
      cookie: 'majlis_did=did_cookie987654321'
    }
  });
  assert.equal(mockDevInfo.deviceKey, 'did_abc1234567890xyz');
  assert.equal(mockDevInfo.cookieDeviceKey, 'did_cookie987654321');
  assert.equal(mockDevInfo.fingerprintHash, 'fp_abcdef0123456789abcdef0123456789');

  console.log('3b) Verifying Egyptian phone & screenshot validation helpers...');
  const payments = require('../lib/payments');
  assert.equal(payments.validateEgyptianPhone('01033757279').valid, true);
  assert.equal(payments.validateEgyptianPhone('01210307569').valid, true);
  assert.equal(payments.validateEgyptianPhone('01112345678').valid, true);
  assert.equal(payments.validateEgyptianPhone('01512345678').valid, true);
  assert.equal(payments.validateEgyptianPhone('٠١٠٣٣٧٥٧٢٧٩').phone, '01033757279');
  assert.equal(payments.validateEgyptianPhone('+20 10-3375-7279').phone, '01033757279');
  assert.equal(payments.validateEgyptianPhone('00201210307569').phone, '01210307569');
  assert.equal(payments.validateEgyptianPhone('').valid, false);
  assert.equal(payments.validateEgyptianPhone('+966501234567').valid, false);
  assert.equal(payments.validateEgyptianPhone('+14155552671').valid, false);
  assert.equal(payments.validateEgyptianPhone('01312345678').valid, false);
  assert.equal(payments.validateEgyptianPhone('010123456').valid, false);
  assert.equal(payments.validateEgyptianPhone('010123456789').valid, false);
  assert.equal(payments.validateEgyptianPhone('010abc56789').valid, false);

  // Screenshot validation checks
  assert.equal(payments.validateScreenshotDataUrl('').valid, false);
  assert.equal(payments.validateScreenshotDataUrl('https://example.com/a.png').valid, false);
  assert.equal(payments.validateScreenshotDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').valid, false);
  const fakePngBuf = Buffer.alloc(128, 0x41);
  assert.equal(payments.validateScreenshotDataUrl(`data:image/png;base64,${fakePngBuf.toString('base64')}`).valid, false);
  const validPngBuf = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(120, 0x00)
  ]);
  const pngCheck = payments.validateScreenshotDataUrl(`data:image/png;base64,${validPngBuf.toString('base64')}`);
  assert.equal(pngCheck.valid, true);
  assert.equal(pngCheck.mime, 'image/png');
  const validJpgBuf = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.alloc(120, 0x00)
  ]);
  const jpgCheck = payments.validateScreenshotDataUrl(`data:image/jpeg;base64,${validJpgBuf.toString('base64')}`);
  assert.equal(jpgCheck.valid, true);
  assert.equal(jpgCheck.mime, 'image/jpeg');
  console.log('   OK: Egyptian phone normalization & screenshot magic-byte validation verified.');

  console.log('4) Running HTTP smoke tests against Vercel Express app (unconfigured env)...');
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.ENABLE_DEMO_LOGIN;

  const serverlessApp = require('../api/index.js');
  const testHost = express();
  testHost.use(serverlessApp);
  testHost.use(express.static(path.join(ROOT, 'public')));

  const server = await new Promise(resolve => {
    const s = testHost.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await requestJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.platform, 'vercel-supabase');
    assert.equal(health.json.configured, false);

    const cfg = await requestJson(baseUrl, '/api/auth/config');
    assert.equal(cfg.status, 200);
    assert.equal(cfg.json.configured, false);
    assert.equal(cfg.json.demo_login_enabled, false);
    assert.equal(cfg.json.settings.vodafone_cash_number, '01033757279');
    assert.equal(cfg.json.settings.orange_cash_number, '01210307569');
    assert.equal(cfg.json.settings.coin_purchase_enabled, true);

    const me = await requestJson(baseUrl, '/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.json.user, null);

    const roomsUnauth = await requestJson(baseUrl, '/api/rooms');
    assert.equal(roomsUnauth.status, 401);

    const adminUnauth = await requestJson(baseUrl, '/api/admin/overview');
    assert.equal(adminUnauth.status, 401);

    const coinPkgUnauth = await requestJson(baseUrl, '/api/store/coin-packages');
    assert.equal(coinPkgUnauth.status, 401);

    const coinBuyUnauth = await requestJson(baseUrl, '/api/store/coin-purchase', {
      method: 'POST',
      body: {}
    });
    assert.equal(coinBuyUnauth.status, 401);

    const coinShotUnauth = await requestJson(baseUrl, '/api/store/coin-requests/1/screenshot');
    assert.equal(coinShotUnauth.status, 401);

    const adminCoinReqsUnauth = await requestJson(baseUrl, '/api/admin/coin-requests');
    assert.equal(adminCoinReqsUnauth.status, 401);

    const adminCoinReviewUnauth = await requestJson(baseUrl, '/api/admin/coin-requests/1/review', {
      method: 'POST',
      body: { action: 'approve' }
    });
    assert.equal(adminCoinReviewUnauth.status, 401);

    const adminDevicesUnauth = await requestJson(baseUrl, '/api/admin/devices');
    assert.equal(adminDevicesUnauth.status, 401);

    const adminDevicePatchUnauth = await requestJson(baseUrl, '/api/admin/devices/1', {
      method: 'PATCH',
      body: { is_trusted: true }
    });
    assert.equal(adminDevicePatchUnauth.status, 401);

    const adminDeviceRevokeUnauth = await requestJson(baseUrl, '/api/admin/devices/1/revoke', {
      method: 'POST'
    });
    assert.equal(adminDeviceRevokeUnauth.status, 401);

    const adminDeviceUnbanUnauth = await requestJson(baseUrl, '/api/admin/devices/1/unban', {
      method: 'POST'
    });
    assert.equal(adminDeviceUnbanUnauth.status, 401);

    const adminBannedDeleteUnauth = await requestJson(baseUrl, '/api/admin/banned-devices/1', {
      method: 'DELETE'
    });
    assert.equal(adminBannedDeleteUnauth.status, 401);

    const friendsUnauth = await requestJson(baseUrl, '/api/friends');
    assert.equal(friendsUnauth.status, 401);

    const friendsSummaryUnauth = await requestJson(baseUrl, '/api/friends/summary');
    assert.equal(friendsSummaryUnauth.status, 401);

    const friendsSuggestUnauth = await requestJson(baseUrl, '/api/friends/suggestions');
    assert.equal(friendsSuggestUnauth.status, 401);

    const friendsStatusUnauth = await requestJson(baseUrl, '/api/friends/status/2');
    assert.equal(friendsStatusUnauth.status, 401);

    const friendsReqUnauth = await requestJson(baseUrl, '/api/friends/request', {
      method: 'POST',
      body: { user_id: 2 }
    });
    assert.equal(friendsReqUnauth.status, 401);

    const friendsRespondUnauth = await requestJson(baseUrl, '/api/friends/requests/1/respond', {
      method: 'POST',
      body: { action: 'accept' }
    });
    assert.equal(friendsRespondUnauth.status, 401);

    const friendsCancelUnauth = await requestJson(baseUrl, '/api/friends/requests/1', {
      method: 'DELETE'
    });
    assert.equal(friendsCancelUnauth.status, 401);

    const friendsRemoveUnauth = await requestJson(baseUrl, '/api/friends/2', {
      method: 'DELETE'
    });
    assert.equal(friendsRemoveUnauth.status, 401);

    const demoBlocked = await requestJson(baseUrl, '/api/auth/demo-login', {
      method: 'POST',
      body: { username: 'admin' }
    });
    assert.equal(demoBlocked.status, 403);

    const notFound = await requestJson(baseUrl, '/api/unknown-endpoint');
    assert.equal(notFound.status, 404);

    const html = await requestJson(baseUrl, '/');
    assert.equal(html.status, 200);
    assert.ok(html.body.includes('/vendor/supabase.js'));
    assert.ok(!html.body.includes('/socket.io/socket.io.js'));

    const vendorJs = await requestJson(baseUrl, '/vendor/supabase.js');
    assert.equal(vendorJs.status, 200);
    assert.ok(vendorJs.body.length > 50000);

    console.log('   OK: All 27 HTTP smoke tests passed.');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }

  console.log('\nALL CHECKS PASSED!');
}

main().catch(err => {
  console.error('CHECK FAILED:', err);
  process.exit(1);
});
