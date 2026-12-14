import { ExternalLink } from 'lucide-react'
import { Link } from 'react-router-dom'
import { CalculatorCta } from '../components/Page'
import { StatusBadge } from '../components/Provenance'
import { airlines, DATASET_VERSION, LATEST_RETRIEVED_AT } from '../lib/data'
import type { Airline } from '../lib/data'
import { formatDimensions, formatTimestamp, formatWeight } from '../lib/format'
import { HOME_LAST_UPDATED } from '../lib/homeFaq'
import { airlinePagePath } from '../lib/seo'

const US_MAJOR_IDS = new Set(['aa', 'dl', 'ua', 'wn', 'as', 'b6', 'ha'])
const US_LOW_COST_IDS = new Set(['f9', 'g4', 'sy', 'bz', 'av'])

interface CarrierGroup {
  limitsId: string
  sourcesId: string
  label: string
  limitsLead: string
  sourcesLead: string
  limitsCaption: string
  sourcesCaption: string
  carriers: Airline[]
}

function buildCarrierGroups(): CarrierGroup[] {
  const usMajor = airlines.filter((a) => US_MAJOR_IDS.has(a.id))
  const usLowCost = airlines.filter((a) => US_LOW_COST_IDS.has(a.id))
  const international = airlines.filter((a) => !US_MAJOR_IDS.has(a.id) && !US_LOW_COST_IDS.has(a.id))

  return [
    {
      limitsId: 'us-major-carrier-baggage-limits',
      sourcesId: 'us-major-carrier-sources',
      label: 'Major U.S. Full-Service & Hybrid Carriers',
      limitsLead:
        'Major U.S. airlines including American, Delta, United, Southwest, Alaska, JetBlue, and Hawaiian generally allow a 50 lb standard checked bag and a carry-on near 22 x 14 x 9 inches, though personal-item limits and fare-bundle inclusions differ. Each row links directly to the carrier fee breakdown modeled in PackRight.',
      sourcesLead:
        'PackRight verifies each major U.S. carrier allowance directly against the airline’s official baggage policy page and logs the exact UTC retrieval timestamp. Travelers can click any policy URL below to inspect live carrier updates and review badges before checking in at the airport.',
      limitsCaption:
        'Personal item, carry-on, and checked bag size and weight limits for major U.S. carriers',
      sourcesCaption:
        'Direct official policy URLs and UTC retrieval timestamps for major U.S. carriers',
      carriers: usMajor,
    },
    {
      limitsId: 'us-low-cost-carrier-baggage-limits',
      sourcesId: 'us-low-cost-carrier-sources',
      label: 'U.S. Low-Cost & Ultra-Low-Cost Carriers',
      limitsLead:
        'U.S. low-cost and ultra-low-cost carriers including Frontier, Allegiant, Sun Country, Breeze, and Avelo enforce stricter personal-item sizers, lower checked-bag weight ceilings on selected airlines, and unbundled carry-on fees on entry fares. Comparing exact inch limits prevents costly gate-check surcharges at boarding.',
      sourcesLead:
        'Every U.S. low-cost carrier entry in PackRight records the airline’s published baggage page URL, the UTC moment that source was last fetched, and its current review badge so travelers can verify unbundled carry-on and weight rules directly on the carrier website.',
      limitsCaption:
        'Personal item, carry-on, and checked bag size and weight limits for U.S. low-cost carriers',
      sourcesCaption:
        'Direct official policy URLs and UTC retrieval timestamps for U.S. low-cost carriers',
      carriers: usLowCost,
    },
    {
      limitsId: 'international-carrier-baggage-limits',
      sourcesId: 'international-carrier-sources',
      label: 'North American & European International Carriers',
      limitsLead:
        'North American and European international airlines modeled by PackRight—including Air Canada, WestJet, British Airways, Lufthansa, and Aer Lingus—publish distinct cabin dimensions and, on select European carriers, strict carry-on weight ceilings alongside 50 lb standard checked-bag allowances. Review each carrier’s dedicated fee page before booking transatlantic or cross-border flights.',
      sourcesLead:
        'International carrier policies in PackRight record direct links to each airline’s official baggage documentation, UTC retrieval timestamps, and verification badges across Air Canada, WestJet, British Airways, Lufthansa, and Aer Lingus. Checking the primary carrier source page confirms weight ceilings and fare-class rules before connecting across transatlantic or partner-operated segments.',
      limitsCaption:
        'Personal item, carry-on, and checked bag size and weight limits for international carriers',
      sourcesCaption:
        'Direct official policy URLs and UTC retrieval timestamps for international carriers',
      carriers: international,
    },
  ]
}

function LimitsTable({ caption, carriers }: { caption: string; carriers: Airline[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-white/10">
      <table className="w-full text-sm min-w-[720px]">
        <caption className="px-4 py-3 text-left text-xs font-medium text-text-muted bg-premium-900/60 border-b border-white/10">
          {caption}
        </caption>
        <thead className="bg-premium-800/80 text-left">
          <tr>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Airline</th>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Personal item</th>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Carry-on</th>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Checked bag weight</th>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Details</th>
          </tr>
        </thead>
        <tbody>
          {carriers.map((airline) => (
            <tr key={airline.id} className="border-t border-white/5 align-top">
              <th scope="row" className="px-4 py-3 font-medium text-white text-left">
                {airline.name}
                <span className="block text-xs font-normal text-text-muted">{airline.iata_code}</span>
              </th>
              <td className="px-4 py-3 text-text-muted">
                {formatDimensions(
                  airline.personal_item_length,
                  airline.personal_item_width,
                  airline.personal_item_height,
                ) ?? 'Not published'}
              </td>
              <td className="px-4 py-3 text-text-muted">
                {formatDimensions(
                  airline.carry_on_length,
                  airline.carry_on_width,
                  airline.carry_on_height,
                ) ?? 'Not published'}
                {airline.carry_on_weight != null ? (
                  <span className="block text-xs">Max {formatWeight(airline.carry_on_weight)}</span>
                ) : null}
              </td>
              <td className="px-4 py-3 text-text-muted">{formatWeight(airline.checked_bag_weight)}</td>
              <td className="px-4 py-3">
                <Link
                  to={airlinePagePath(airline.slug)}
                  className="text-accent-secondary underline underline-offset-2 hover:text-white rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                >
                  {airline.name} fees
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SourcesTable({ caption, carriers }: { caption: string; carriers: Airline[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-white/10">
      <table className="w-full text-sm min-w-[720px]">
        <caption className="px-4 py-3 text-left text-xs font-medium text-text-muted bg-premium-900/60 border-b border-white/10">
          {caption}
        </caption>
        <thead className="bg-premium-800/80 text-left">
          <tr>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Airline</th>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Source page</th>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Retrieved</th>
            <th scope="col" className="px-4 py-3 font-semibold text-white">Status</th>
          </tr>
        </thead>
        <tbody>
          {carriers.map((airline) => (
            <tr key={airline.id} className="border-t border-white/5 align-top">
              <th scope="row" className="px-4 py-3 font-medium text-white text-left">
                {airline.name}
              </th>
              <td className="px-4 py-3 text-text-muted break-all">
                {airline.source_url ? (
                  <a
                    href={airline.source_url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-start gap-1 text-accent-secondary underline underline-offset-2 hover:text-white rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                  >
                    <span className="text-xs">{airline.source_url}</span>
                    <ExternalLink className="w-3 h-3 mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : (
                  'No source recorded.'
                )}
              </td>
              <td className="px-4 py-3 text-text-muted whitespace-nowrap">
                {formatTimestamp(airline.retrieved_at) ?? 'Not recorded'}
              </td>
              <td className="px-4 py-3 text-text-muted">
                <StatusBadge
                  status={airline.status}
                  verifiedAt={airline.verified_at}
                  retrievedAt={airline.retrieved_at}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Airlines() {
  const groups = buildCarrierGroups()
  const latestCheck = formatTimestamp(LATEST_RETRIEVED_AT)

  return (
    <article id="packright-airline-baggage-directory" className="space-y-8">
      <header className="glass-panel p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
          <span className="font-medium uppercase tracking-wide text-accent-secondary">Airlines Directory</span>
          <span>
            {`Last updated: ${HOME_LAST_UPDATED} · Dataset v${DATASET_VERSION}${
              latestCheck ? ` (latest source check ${latestCheck})` : ''
            }`}
          </span>
        </div>

        <h1 className="text-3xl sm:text-4xl font-bold gradient-text pb-1">
          Airline Baggage Fees and Carry-On Limits
        </h1>

        <p className="aeo-bluf text-base text-text-muted leading-relaxed">
          {`PackRight (www.luggageliason.com) indexes personal-item dimensions, carry-on size and weight limits, standard checked-bag weight ceilings, direct airline policy source URLs, and UTC retrieval timestamps across all ${airlines.length} modeled U.S. and international carriers. Every carrier row links directly to its itemized fee page and primary airline baggage policy so travelers can audit allowances before booking or airport check-in.`}
        </p>

        <aside
          aria-label="Key facts"
          className="aeo-key-facts rounded-xl border border-white/10 bg-premium-900/50 p-4"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-accent-secondary mb-2">
            Key directory facts &amp; primary sources
          </p>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs text-text-muted list-disc pl-4">
            <li>
              <strong className="text-white">Major carrier benchmark:</strong> American Airlines
              publishes a 22 x 14 x 9 in carry-on, 18 x 14 x 8 in personal item, and 50 lb checked
              bag standard (
              <a
                href="https://www.aa.com/web/i18n/travel-info/baggage/checked-baggage-policy.html"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent-secondary underline underline-offset-2 hover:text-white"
              >
                AA Checked Bag Policy
              </a>
              ).
            </li>
            <li>
              <strong className="text-white">Ultra-low-cost benchmark:</strong> Frontier Airlines
              sets an 18 x 14 x 8 in personal item limit and 40 lb standard checked-bag weight cap (
              <a
                href="https://www.flyfrontier.com/travel/travel-info/bag-options/"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent-secondary underline underline-offset-2 hover:text-white"
              >
                Frontier Bag Options
              </a>
              ).
            </li>
            <li>
              <strong className="text-white">Federal delayed-bag fee refunds:</strong> 14 CFR &sect;
              260.5 mandates automatic checked-bag fee refunds after &gt;12 hr domestic or &gt;15 /
              &gt;30 hr international delivery delays (
              <a
                href="https://www.ecfr.gov/current/title-14/chapter-II/subchapter-A/part-260/section-260.5"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent-secondary underline underline-offset-2 hover:text-white"
              >
                eCFR 14 CFR &sect; 260.5
              </a>
              ).
            </li>
            <li>
              <strong className="text-white">Domestic &amp; international liability caps:</strong> 14
              CFR &sect; 254.4 establishes a $4,700 per-passenger domestic minimum (
              <a
                href="https://www.ecfr.gov/current/title-14/chapter-II/subchapter-A/part-254/section-254.4"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent-secondary underline underline-offset-2 hover:text-white"
              >
                eCFR 14 CFR &sect; 254.4
              </a>
              ) alongside Montreal Convention Art. 22(2)&rsquo;s 1,519 SDR international cap.
            </li>
          </ul>
        </aside>
      </header>

      {groups.map((group) => (
        <section
          key={group.limitsId}
          id={group.limitsId}
          aria-labelledby={`${group.limitsId}-heading`}
          className="space-y-4"
        >
          <h2 id={`${group.limitsId}-heading`} className="text-xl font-semibold text-white">
            {group.label} &mdash; Size &amp; Weight Limits
          </h2>
          <p className="text-sm text-text-muted max-w-4xl leading-relaxed">{group.limitsLead}</p>
          <LimitsTable caption={group.limitsCaption} carriers={group.carriers} />
        </section>
      ))}

      {groups.map((group) => (
        <section
          key={group.sourcesId}
          id={group.sourcesId}
          aria-labelledby={`${group.sourcesId}-heading`}
          className="space-y-4"
        >
          <h2 id={`${group.sourcesId}-heading`} className="text-xl font-semibold text-white">
            {group.label} &mdash; Direct Policy Sources &amp; Retrieval Timestamps
          </h2>
          <p className="text-sm text-text-muted max-w-4xl leading-relaxed">{group.sourcesLead}</p>
          <SourcesTable caption={group.sourcesCaption} carriers={group.carriers} />
        </section>
      ))}

      <section
        id="how-to-read-baggage-limits"
        aria-labelledby="how-to-read"
        className="glass-panel p-6 space-y-3"
      >
        <h2 id="how-to-read" className="text-xl font-semibold text-white">
          How to Read PackRight Airline Baggage Tables
        </h2>
        <p className="text-sm text-text-muted leading-relaxed">
          All cabin bag dimensions in PackRight are measured in inches including exterior wheels and
          handles, and every fit check sorts both your bag dimensions and the airline allowance from
          longest to shortest side so bags are evaluated in any orientation. Checked-bag weights
          reflect the standard included or base-fee limit in the carrier&rsquo;s published policy,
          while heavier bags trigger carrier-specific overweight bands. Every row carries its own
          review badge and UTC source retrieval timestamp; records marked Review pending or Review
          due have not been re-verified within 30 days—see our{' '}
          <Link to="/methodology" className="text-accent-secondary underline underline-offset-2 hover:text-white">
            methodology
          </Link>{' '}
          for full verification details.
        </p>
      </section>

      <CalculatorCta />
    </article>
  )
}
