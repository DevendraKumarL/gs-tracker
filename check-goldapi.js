#!/usr/bin/env node
// check-goldapi.js — Compare GoldAPI spot price vs public metal price data
// Usage: node check-goldapi.js
const fs = require('fs');
const path = require('path');

// Read .env
const envPath = path.join(__dirname, '.env');
const envText = fs.readFileSync(envPath, 'utf8');
const apiKey = (envText.match(/GOLDAPI_KEY=(.+)/) || [])[1]?.trim();

if (!apiKey) { console.error('No GOLDAPI_KEY found in .env'); process.exit(1); }
console.log('API Key:', apiKey.slice(0, 18) + '...\n');

async function get(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}: ${await res.text()}`);
  return res.json();
}

async function main() {
  console.log('Fetching data...\n');

  const [goldApi, silverApi, metals, fx] = await Promise.allSettled([
    get('https://www.goldapi.io/api/XAU/INR', { 'x-access-token': apiKey }),
    get('https://www.goldapi.io/api/XAG/INR', { 'x-access-token': apiKey }),
    get('https://api.metals.live/v1/spot/gold,silver'),
    get('https://api.exchangerate-api.com/v4/latest/USD'),
  ]);

  // ─── GoldAPI results ───────────────────────────────────────────
  if (goldApi.status === 'fulfilled') {
    const g = goldApi.value;
    console.log('=== GOLDAPI — GOLD (XAU/INR) ===');
    console.log(`  price (per troy oz, INR):   ₹${g.price?.toFixed(2)}`);
    console.log(`  price_gram_24k (INR/g):     ₹${g.price_gram_24k?.toFixed(2)}`);
    console.log(`  price_gram_22k (INR/g):     ₹${g.price_gram_22k?.toFixed(2)}`);
    console.log(`  high_price (troy oz, INR):  ₹${g.high_price?.toFixed(2)}`);
    console.log(`  low_price  (troy oz, INR):  ₹${g.low_price?.toFixed(2)}`);
    console.log(`  prev_close (troy oz, INR):  ₹${g.prev_close_price?.toFixed(2)}`);
    console.log(`  change:                     ${g.chp?.toFixed(2)}% (₹${g.ch?.toFixed(2)} per troy oz)\n`);
  } else {
    console.log('GoldAPI gold fetch FAILED:', goldApi.reason?.message, '\n');
  }

  if (silverApi.status === 'fulfilled') {
    const s = silverApi.value;
    const perGram = s.price / 31.1035;
    console.log('=== GOLDAPI — SILVER (XAG/INR) ===');
    console.log(`  price (per troy oz, INR):   ₹${s.price?.toFixed(2)}`);
    console.log(`  price /31.1035 (INR/g):     ₹${perGram.toFixed(2)}`);
    console.log(`  price_gram_24k field:        ₹${s.price_gram_24k?.toFixed(2)}`);
    console.log(`  high_price (troy oz, INR):  ₹${s.high_price?.toFixed(2)}`);
    console.log(`  low_price  (troy oz, INR):  ₹${s.low_price?.toFixed(2)}\n`);
  } else {
    console.log('GoldAPI silver fetch FAILED:', silverApi.reason?.message, '\n');
  }

  // ─── Public spot + FX ─────────────────────────────────────────
  let usdInr = null;
  if (fx.status === 'fulfilled') {
    usdInr = fx.value?.rates?.INR;
    console.log(`=== USD/INR exchange rate: ${usdInr?.toFixed(4)} ===\n`);
  } else {
    console.log('FX fetch failed:', fx.reason?.message);
  }

  let goldUsd = null, silverUsd = null;
  if (metals.status === 'fulfilled') {
    const m = metals.value;
    // metals.live returns array: [{gold: price}, {silver: price}] or similar
    if (Array.isArray(m)) {
      m.forEach(item => {
        if (item.gold  != null) goldUsd   = item.gold;
        if (item.silver != null) silverUsd = item.silver;
      });
    } else {
      goldUsd   = m.gold;
      silverUsd = m.silver;
    }
    console.log('=== metals.live (public, no-auth) ===');
    console.log(`  Gold  (USD/troy oz): $${goldUsd}`);
    console.log(`  Silver(USD/troy oz): $${silverUsd}\n`);
  } else {
    console.log('metals.live fetch failed:', metals.reason?.message, '\n');
  }

  // ─── Comparison ───────────────────────────────────────────────
  if (goldApi.status === 'fulfilled' && goldUsd && usdInr) {
    const g = goldApi.value;
    const rawSpotINR_g = (goldUsd * usdInr) / 31.1035;
    const goldApiSpotINR_g = g.price_gram_24k;

    // India levies: Basic Customs Duty 6%, AIDC 1%, SWS 10% of BCD = 0.6%, GST 3%
    const INDIA_LEVY = 1 + 0.06 + 0.01 + 0.006 + 0.03; // ≈ 1.106
    const INDIA_PREMIUM_15 = 1.15; // common rule-of-thumb

    console.log('=== COMPARISON: Gold 24K per gram (INR) ===');
    console.log(`  metals.live converted spot:         ₹${rawSpotINR_g.toFixed(2)}`);
    console.log(`  GoldAPI spot (price_gram_24k):      ₹${goldApiSpotINR_g.toFixed(2)}`);
    const diffPct = ((goldApiSpotINR_g - rawSpotINR_g) / rawSpotINR_g * 100);
    console.log(`  Diff (GoldAPI vs metals.live):      ${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(2)}%`);
    console.log(`  With India levies (~${((INDIA_LEVY-1)*100).toFixed(1)}%):        ₹${(goldApiSpotINR_g * INDIA_LEVY).toFixed(2)}`);
    console.log(`  With 15% India premium:             ₹${(goldApiSpotINR_g * INDIA_PREMIUM_15).toFixed(2)}`);
    console.log(`  Actual MCX/retail typically runs 12–18% above international spot.`);
    console.log(`  Recommended INDIA_PREMIUM constant: 1.13 – 1.17 depending on market conditions.\n`);
  }

  if (silverApi.status === 'fulfilled' && silverUsd && usdInr) {
    const s = silverApi.value;
    const rawSpotINR_g = (silverUsd * usdInr) / 31.1035;
    const silverApiPerGram = s.price / 31.1035;
    const INDIA_LEVY = 1.106;

    console.log('=== COMPARISON: Silver 999 per gram (INR) ===');
    console.log(`  metals.live converted spot:         ₹${rawSpotINR_g.toFixed(2)}`);
    console.log(`  GoldAPI spot (price/31.1035):       ₹${silverApiPerGram.toFixed(2)}`);
    const diffPct = ((silverApiPerGram - rawSpotINR_g) / rawSpotINR_g * 100);
    console.log(`  Diff:                               ${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(2)}%`);
    console.log(`  With India levies (~10.6%):         ₹${(silverApiPerGram * INDIA_LEVY).toFixed(2)}`);
    console.log(`  With 15% India premium:             ₹${(silverApiPerGram * 1.15).toFixed(2)}\n`);
  }

  // ─── Verdict ──────────────────────────────────────────────────
  console.log('=== SUMMARY ===');
  console.log('GoldAPI returns the INTERNATIONAL SPOT price (USD→INR via current FX rate).');
  console.log('Indian retail gold/silver price is HIGHER because of:');
  console.log('  • Basic Customs Duty (BCD):           6%');
  console.log('  • Agri-Infra Dev Cess (AIDC):         1%');
  console.log('  • Social Welfare Surcharge (SWS):     0.6% (10% of BCD)');
  console.log('  • GST on gold/silver:                 3%');
  console.log('  • Market/demand premium:              1–5%');
  console.log('  → Total effective premium:            ~12–16% above international spot');
  console.log('\nThe app should multiply GoldAPI price_gram_24k by ~1.13–1.15 for India retail prices.');
}

main().catch(err => { console.error('Error:', err.message); process.exit(1); });
