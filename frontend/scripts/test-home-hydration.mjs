#!/usr/bin/env node
/**
 * Verifies that prerendered initial HTML for `/` and `/airlines` hydrates cleanly
 * from PackRight's built-in dataset with zero fetch-failure error banners,
 * preserves all required disclaimers/provenance, and exposes valid WebMCP + CITABLE DOM.
 */
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const distDir = resolve(here, '..', 'dist')
const dataPath = resolve(here, '..', '..', 'data', 'reference-data.json')

const [homeHtml, airlinesHtml, rawData] = await Promise.all([
  readFile(join(distDir, 'index.html'), 'utf8'),
  readFile(join(distDir, 'airlines', 'index.html'), 'utf8'),
  readFile(dataPath, 'utf8'),
])

const dataset = JSON.parse(rawData)
const version = dataset.meta.version

// 1. fnd_ll_01 regression: initial render must NEVER display fetch-failure error banners.
for (const forbidden of [
  'We could not update your estimate',
  'We could not refresh airline rules',
  'We could not work out your estimate',
  'Showing PackRight’s built-in copy',
  'Showing PackRight&rsquo;s built-in copy',
  'toolautosubmit',
]) {
  assert.equal(
    homeHtml.includes(forbidden),
    false,
    `Initial / HTML must not contain forbidden text: ${forbidden}`,
  )
}

// 2. Clean built-in hydration & immediate itemized estimate.
assert.match(homeHtml, new RegExp(`Built-in PackRight dataset v${version.replaceAll('.', '\\.')}`))
assert.match(homeHtml, /Baggage Fee Estimate/)
assert.match(homeHtml, /Last updated:\s*2026-12-24/)
assert.match(homeHtml, /id="departure-checklist"/)
assert.match(homeHtml, /HAL-PBK-0087/)
assert.match(homeHtml, /attestation-order\.html/)
assert.match(homeHtml, /March 18, 2027/)
assert.match(homeHtml, /OC-H01/)
assert.match(homeHtml, /Last updated: 2026-12-29\. Recheck official guidance/)
assert.match(homeHtml, /Singapore Airlines and Scoot flights from January 1, 2027/)
assert.match(homeHtml, /two power banks of no more than 100 Wh each/)
assert.match(homeHtml, /Banks above 100 Wh are not permitted, even with prior approval/)
assert.match(homeHtml, /temporary K-ETA exemption continues through December 31, 2027/)
assert.match(homeHtml, /separate arrival card/)
assert.match(homeHtml, /k-eta\.go\.kr/)
assert.match(homeHtml, /airline-passengers-and-batteries/)
assert.equal(homeHtml.includes('December 18, 2026'), false, 'the expired attestation end date is back')
assert.match(homeHtml, /PackRight \(www\.luggageliason\.com\)/)

// 3. Hard guardrails preserved on /.
assert.match(homeHtml, /Fee estimates are not a quote/)
assert.match(homeHtml, /screening officers have the final say/)
assert.match(homeHtml, /https:\/\/www\.luggageliason\.com/)
assert.match(homeHtml, /toolname="estimate_airline_baggage_fees_and_carryon_fit"/)

// 4. DOT & Montreal Convention rules + conditional hook present on /.
assert.match(homeHtml, /id="dot-delayed-and-damaged-baggage-rules"/)
assert.match(homeHtml, /14 CFR § 260\.5|14 CFR &sect; 260\.5/)
assert.match(homeHtml, /\$4,700/)
assert.match(homeHtml, /1,519 SDR/)
assert.match(homeHtml, /id="when-to-use-packright"/)

// 4b. Synchronized JSON-LD types on /.
for (const ldType of ['"Organization"', '"WebApplication"', '"Dataset"', '"FAQPage"']) {
  assert.equal(homeHtml.includes(ldType), true, `Missing JSON-LD ${ldType} on /`)
}

// 5. /airlines preserves every carrier, direct policy source URL, and retrieval timestamp.
assert.match(airlinesHtml, /id="packright-airline-baggage-directory"/)
assert.match(airlinesHtml, /Last updated:\s*2026-12-24/)
for (const airline of dataset.airlines) {
  assert.equal(
    airlinesHtml.includes(airline.name),
    true,
    `/airlines missing carrier: ${airline.name}`,
  )
  if (airline.source_url) {
    assert.equal(
      airlinesHtml.includes(airline.source_url),
      true,
      `/airlines missing direct source URL for ${airline.name}: ${airline.source_url}`,
    )
  }
}

// 6. Links to airline pages use the slash address that the sitemap and canonicals use, and /airlines links every one.
for (const file of (await readdir(distDir, { recursive: true })).filter((name) => name.endsWith('.html'))) {
  const html = await readFile(join(distDir, file), 'utf8')
  for (const [, href] of html.matchAll(/href="(\/airlines\/[^"]+)"/g)) {
    assert.match(href, /^\/airlines\/[^/]+\/baggage-fees\/$/, `${file} links to ${href}, which redirects`)
  }
}
for (const { slug } of dataset.airlines) {
  assert.ok(airlinesHtml.includes(`href="/airlines/${slug}/baggage-fees/"`), `/airlines does not link to ${slug}`)
}

// JetBlue's displayed FAQ (including JSON-LD) and worked example must describe both scenarios.
const jetBlueHtml = await readFile(join(distDir, 'airlines', 'jetblue-airways', 'baggage-fees', 'index.html'), 'utf8')
assert.match(jetBlueHtml, /off-peak \$120/)
assert.match(jetBlueHtml, /holiday peak \$140/)
assert.match(jetBlueHtml, /off-peak \$60 first \/ \$75 second/)
assert.match(jetBlueHtml, /\$70 first \/ \$85 second/)
assert.match(jetBlueHtml, /November 3, 2026/)
assert.match(jetBlueHtml, /January 18, 2027/)
assert.match(jetBlueHtml, /https:\/\/www\.jetblue\.com\/legal\/fees#checked-bags/)

// A page may say a figure was never checked only when its record has no check date.
for (const airline of dataset.airlines) {
  const html = await readFile(join(distDir, 'airlines', airline.slug, 'baggage-fees', 'index.html'), 'utf8')
  const checked = airline.status === 'verified' && !!airline.verified_at
  assert.equal(html.includes('has not yet been checked against the airline source'), !checked, `${airline.name}: wrong check wording`)
}
const southwestHtml = await readFile(join(distDir, 'airlines', 'southwest-airlines', 'baggage-fees', 'index.html'), 'utf8')
assert.match(southwestHtml, /Choice Extra: included/)
assert.match(southwestHtml, /Southwest Rapid Rewards credit card/)

console.log(
  `Hydration & AEO smoke tests passed: / hydrates cleanly on dataset v${version} (0 error banners) and /airlines preserves all ${dataset.airlines.length} carriers with source URLs.`,
)
