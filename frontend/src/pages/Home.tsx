import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { CheckCircle2, ChevronDown, ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'

import ExtraCheckedBags from '../components/ExtraCheckedBags'
import FeeMatrix from '../components/FeeMatrix'
import FeeAvoidanceTips from '../components/FeeAvoidanceTips'
import KnapsackAllocator from '../components/KnapsackAllocator'
import { BIN_LABELS, BIN_ORDER, binTotalWeight, toCheckedBag } from '../lib/bins'
import type { BinDimensions, Bins, ExtraBag } from '../lib/bins'
import { ApiClientError, calculateFees, fetchReference } from '../lib/api'
import type { BagInput, BagType, CalculationPayload, CalculationResult, ReferenceBundle } from '../lib/api'
import {
  airlines as staticAirlines,
  benefits as staticBenefits,
  fareFamilies as staticFares,
  assumptions as staticAssumptions,
  DATASET_VERSION,
  LATEST_RETRIEVED_AT,
} from '../lib/data'
import { HOME_FAQS, HOME_LAST_UPDATED } from '../lib/homeFaq'
import { feeTable, jetBlueSchedule, type TripPricing } from '../../../shared/jetblue.ts'
import DepartureChecklist from '../components/DepartureChecklist'
import { calculateLocalFees, getDefaultFareId } from '../lib/localFees'
import { formatDimensions, formatMoney, formatTimestamp } from '../lib/format'

type ReferenceStatus = 'bundled' | 'refreshing' | 'live' | 'refresh_error'
type CalcStatus = 'local' | 'refreshing' | 'live' | 'refresh_error'

interface WebMcpSubmitEvent extends SubmitEvent {
  agentInvoked?: boolean
  respondWith?: (response: Promise<unknown>) => void
}

const emptyDimensions = (): BinDimensions => ({ length: null, width: null, height: null })

const INITIAL_BINS: Bins = {
  personal: {
    items: [{ id: 'i1', name: 'Laptop', spokenName: 'Laptop', weight: 5, tsa: 'safe' }],
    dimensions: emptyDimensions(),
    emptyWeight: null,
  },
  carry_on: {
    items: [
      { id: 'i2', name: 'Weekend clothes', spokenName: 'Weekend clothes', weight: 15, tsa: 'safe' },
      {
        id: 'i3',
        name: 'Shampoo >3.4oz',
        spokenName: 'Shampoo over 3.4 ounces',
        weight: 2,
        tsa: 'checked_only',
      },
    ],
    dimensions: emptyDimensions(),
    emptyWeight: null,
  },
  checked: { items: [], dimensions: emptyDimensions(), emptyWeight: null },
}

/** Reference data bundled at build time for clean SSR and first hydration. */
const STATIC_BUNDLE: ReferenceBundle = {
  airlines: staticAirlines,
  fareFamilies: staticFares,
  benefits: staticBenefits,
  assumptions: staticAssumptions,
  retrievedAt: LATEST_RETRIEVED_AT,
}

const DEFAULT_AIRLINE_ID = 'aa'
const DEFAULT_FARE_ID = getDefaultFareId(DEFAULT_AIRLINE_ID, staticFares)

const hasDimensions = (d: BinDimensions): boolean =>
  d.length != null && d.width != null && d.height != null

export default function Home() {
  const [reference, setReference] = useState<ReferenceBundle>(STATIC_BUNDLE)
  const [referenceStatus, setReferenceStatus] = useState<ReferenceStatus>('bundled')
  const [referenceError, setReferenceError] = useState<string | null>(null)

  const [airlineId, setAirlineId] = useState(DEFAULT_AIRLINE_ID)
  const [fareFamilyId, setFareFamilyId] = useState(DEFAULT_FARE_ID)
  const [bookingDate, setBookingDate] = useState('')
  const [departureDate, setDepartureDate] = useState('')
  const [routeScope, setRouteScope] = useState<TripPricing['routeScope']>()
  const [bagPayment, setBagPayment] = useState<TripPricing['bagPayment']>()
  useEffect(() => {
    const carrier = new URLSearchParams(window.location.search).get('airline')
    if (carrier && staticAirlines.some(a => a.id === carrier)) {
      setAirlineId(carrier)
      setFareFamilyId(getDefaultFareId(carrier, staticFares))
    }
  }, [])
  const [prepaid, setPrepaid] = useState({ carry_on: false, checked: false })
  const [extraBags, setExtraBags] = useState<ExtraBag[]>([])
  const [passengersCount, setPassengersCount] = useState(1)
  const [benefitId, setBenefitId] = useState('')
  const [bins, setBins] = useState<Bins>(INITIAL_BINS)

  const [liveResult, setLiveResult] = useState<{ key: string; result: CalculationResult } | null>(null)
  const [calcStatus, setCalcStatus] = useState<CalcStatus>('local')
  const [calcError, setCalcError] = useState<{ message: string; retryable: boolean } | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const formRef = useRef<HTMLFormElement | null>(null)
  const refAbortRef = useRef<AbortController | null>(null)
  const calcAbortRef = useRef<AbortController | null>(null)

  const airline = useMemo(
    () => reference.airlines.find((a) => a.id === airlineId),
    [reference.airlines, airlineId],
  )

  const filteredFares = useMemo(
    () => reference.fareFamilies.filter((f) => f.airline_id === airlineId),
    [reference.fareFamilies, airlineId],
  )

  const effectiveFareFamilyId = useMemo(() => {
    if (filteredFares.some((f) => f.id === fareFamilyId)) return fareFamilyId
    return getDefaultFareId(airlineId, reference.fareFamilies)
  }, [filteredFares, fareFamilyId, airlineId, reference.fareFamilies])

  const selectedFare = filteredFares.find((f) => f.id === effectiveFareFamilyId)
  const isJetBlue = airlineId === 'b6'
  const bookingDateApplies = isJetBlue || !!airline?.overweight_fees?.some((band) => band.booking_change)
  const filteredBenefits = useMemo(
    () => reference.benefits.filter((b) => b.airline_id === airlineId),
    [reference.benefits, airlineId],
  )

  useEffect(() => {
    if (effectiveFareFamilyId && effectiveFareFamilyId !== fareFamilyId) {
      setFareFamilyId(effectiveFareFamilyId)
    }
  }, [effectiveFareFamilyId, fareFamilyId])

  /* ---------------- Payload & deterministic built-in calculation ---------------- */

  const bags = useMemo<BagInput[]>(() => {
    const out: BagInput[] = []
    for (const type of BIN_ORDER) {
      const bin = bins[type]
      // A measured empty suitcase is still a bag.
      if (!bin.items.length && bin.emptyWeight == null && !hasDimensions(bin.dimensions)) continue
      out.push({
        type,
        weight: bin.items.length || bin.emptyWeight != null ? binTotalWeight(bin) : null,
        ...(type !== 'personal' && prepaid[type] && { baseFeePrepaid: true }),
        dimensions: hasDimensions(bin.dimensions)
          ? {
              length: bin.dimensions.length as number,
              width: bin.dimensions.width as number,
              height: bin.dimensions.height as number,
            }
          : null,
      })
    }
    return [...out, ...extraBags.map(toCheckedBag)]
  }, [bins, prepaid, extraBags])

  const payload = useMemo<CalculationPayload | null>(() => {
    if (!effectiveFareFamilyId) return null
    return {
      airlineId,
      fareFamilyId: effectiveFareFamilyId,
      ...(bookingDateApplies && bookingDate && { bookingDate }),
      ...(isJetBlue && { departureDate: departureDate || undefined, routeScope, bagPayment }),
      passengers: Array.from({ length: passengersCount }, (_, i) => ({
        id: `pax-${i + 1}`,
        // The benefit is held by the first passenger. The engine applies it to
        // the cardholder plus that card's companion limit.
        benefitIds: i === 0 && benefitId ? [benefitId] : [],
        bags,
      })),
    }
  }, [airlineId, effectiveFareFamilyId, passengersCount, benefitId, bags, bookingDate, bookingDateApplies, isJetBlue, departureDate, routeScope, bagPayment])

  const rate = isJetBlue && payload ? jetBlueSchedule(payload, effectiveFareFamilyId) : null
  const payloadKey = useMemo(() => (payload ? JSON.stringify(payload) : null), [payload])

  const localResult = useMemo<CalculationResult | null>(() => {
    if (!payload) return null
    return calculateLocalFees(payload, reference)
  }, [payload, reference])

  const comparison = useMemo(() => {
    if (!isJetBlue || !payload || !payload.bagPayment || !localResult || localResult.hasUnpricedItems ||
      !bags.some(b => b.type === 'checked')) return null
    const advance = payload.bagPayment === 'check-in'
    const alternative = calculateLocalFees({ ...payload, bagPayment: advance ? 'advance' : 'check-in' }, reference)
    if (!alternative || alternative.hasUnpricedItems || alternative.totalFee === localResult.totalFee) return null
    return {
      window: advance ? 'More than 24 hours before departure' : 'Within 24 hours of departure',
      total: alternative.totalFee, difference: Math.abs(localResult.totalFee - alternative.totalFee),
    }
  }, [isJetBlue, payload, localResult, bags, reference])

  const hasMatchingLiveResult = liveResult !== null && payloadKey !== null && liveResult.key === payloadKey
  const activeResult = hasMatchingLiveResult ? liveResult.result : localResult

  useEffect(() => {
    return () => {
      refAbortRef.current?.abort()
      calcAbortRef.current?.abort()
    }
  }, [])

  /* ---------------- Explicit user-triggered live API refreshes ---------------- */

  const handleRefreshLiveRules = useCallback(() => {
    refAbortRef.current?.abort()
    const controller = new AbortController()
    refAbortRef.current = controller

    setReferenceStatus('refreshing')
    setReferenceError(null)

    fetchReference(controller.signal)
      .then((bundle) => {
        if (controller.signal.aborted) return
        setReference({
          ...bundle,
          assumptions: bundle.assumptions?.length ? bundle.assumptions : staticAssumptions,
        })
        setReferenceStatus('live')
        setAnnouncement('Live airline rules loaded from the PackRight API.')
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'The PackRight API did not respond.'
        setReferenceStatus('refresh_error')
        setReferenceError(message)
        setAnnouncement('Live rules refresh did not complete. Continuing with built-in rules.')
      })
  }, [])

  const handleVerifyLiveEstimate = useCallback(() => {
    if (!payload || !payloadKey) return
    calcAbortRef.current?.abort()
    const controller = new AbortController()
    calcAbortRef.current = controller

    setCalcStatus('refreshing')
    setCalcError(null)

    calculateFees(payload, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        if (payload.airlineId === 'b6' && !data.dataQuality?.sources?.some(s => s.type === 'checked_fee')) {
          throw new ApiClientError('STALE_RULES', 'The server does not yet support these dates.', 200, false)
        }
        setLiveResult({ key: payloadKey, result: data })
        setCalcStatus('live')
        setAnnouncement(
          data.hasUnpricedItems
            ? `Live estimate synced. ${data.unpricedItemCount} bag(s) require attention.`
            : `Live estimate synced: ${formatMoney(data.totalFee, data.currency)}.`,
        )
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        const apiError = err instanceof ApiClientError ? err : null
        setCalcStatus('refresh_error')
        setCalcError({
          message: apiError?.message ?? '',
          retryable: apiError?.retryable ?? true,
        })
        setAnnouncement('Live estimate sync did not complete. Showing built-in dataset estimate.')
      })
  }, [payload, payloadKey])

  /* ---------------- WebMCP imperative SubmitEvent.agentInvoked handler ---------------- */

  const buildAgentResponse = useCallback(() => {
    const computed = activeResult
    return {
      tool: 'estimate_airline_baggage_fees_and_carryon_fit',
      source: hasMatchingLiveResult ? 'live-api' : `built-in-dataset-v${DATASET_VERSION}`,
      datasetVersion: DATASET_VERSION,
      datasetRetrievedAt: reference.retrievedAt || LATEST_RETRIEVED_AT,
      airlineId,
      airlineName: airline?.name ?? airlineId,
      fareFamilyId: effectiveFareFamilyId,
      fareFamilyName: selectedFare?.name ?? effectiveFareFamilyId,
      passengersCount,
      ...(rate && { checkedBagPricing: rate }),
      currency: computed?.currency ?? airline?.currency ?? 'USD',
      totalFee: computed?.totalFee ?? 0,
      hasUnpricedItems: computed?.hasUnpricedItems ?? false,
      unpricedItemCount: computed?.unpricedItemCount ?? 0,
      passengerBreakdown: computed?.passengerBreakdown ?? [],
      sources: computed?.dataQuality?.sources ?? [],
      disclaimer:
        computed?.disclaimer ??
        'Fee estimates are not a quote. Confirm your allowance and final price with the airline before travel.',
    }
  }, [
    activeResult,
    hasMatchingLiveResult,
    reference.retrievedAt,
    airlineId,
    airline,
    effectiveFareFamilyId,
    selectedFare,
    rate,
    passengersCount,
  ])

  const agentResponseRef = useRef(buildAgentResponse)
  agentResponseRef.current = buildAgentResponse

  useEffect(() => {
    const form = formRef.current
    if (!form) return

    const onNativeSubmit = (event: SubmitEvent) => {
      const mcpEvent = event as WebMcpSubmitEvent
      if (mcpEvent.agentInvoked && typeof mcpEvent.respondWith === 'function') {
        event.preventDefault()
        mcpEvent.respondWith(Promise.resolve(agentResponseRef.current()))
      }
    }

    form.addEventListener('submit', onNativeSubmit)
    return () => form.removeEventListener('submit', onNativeSubmit)
  }, [])

  const handleFormSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const nativeEvent = event.nativeEvent as WebMcpSubmitEvent
      if (nativeEvent.agentInvoked) {
        if (typeof nativeEvent.respondWith === 'function') {
          nativeEvent.respondWith(Promise.resolve(agentResponseRef.current()))
        }
        return
      }
      handleVerifyLiveEstimate()
    },
    [handleVerifyLiveEstimate],
  )

  /* ---------------- Packing handlers ---------------- */

  const moveItem = useCallback(
    (itemId: string, from: BagType, to: BagType) => {
      if (from === to) return
      setBins((current) => {
        const item = current[from].items.find((i) => i.id === itemId)
        if (!item) return current
        return {
          ...current,
          [from]: { ...current[from], items: current[from].items.filter((i) => i.id !== itemId) },
          [to]: { ...current[to], items: [...current[to].items, item] },
        }
      })
      const item = bins[from].items.find((i) => i.id === itemId) ?? { spokenName: 'Item' }
      setAnnouncement(`${item.spokenName} moved to ${BIN_LABELS[to].toLowerCase()}. Estimate updated.`)
    },
    [bins],
  )

  const changeDimension = useCallback((bin: BagType, axis: keyof BinDimensions, value: number | null) => {
    setBins((current) => ({
      ...current,
      [bin]: { ...current[bin], dimensions: { ...current[bin].dimensions, [axis]: value } },
    }))
  }, [])

  const changeEmptyWeight = useCallback((bin: BagType, value: number | null) => {
    setBins((current) => ({ ...current, [bin]: { ...current[bin], emptyWeight: value } }))
  }, [])

  const allowanceLabels = useMemo<Partial<Record<BagType, string | null>>>(() => {
    if (!airline) return {}
    const checkedWeight = selectedFare?.included_checked_weight ?? airline.checked_bag_weight
    const checkedParts = [
      airline.checked_bag_linear_dim != null
        ? `${airline.checked_bag_linear_dim} in total (length + width + height)`
        : null,
      checkedWeight != null ? `${checkedWeight} lb` : null,
    ].filter(Boolean)

    return {
      personal: formatDimensions(
        airline.personal_item_length,
        airline.personal_item_width,
        airline.personal_item_height,
      ),
      carry_on:
        [
          formatDimensions(airline.carry_on_length, airline.carry_on_width, airline.carry_on_height),
          airline.carry_on_weight != null ? `${airline.carry_on_weight} lb` : null,
        ]
          .filter(Boolean)
          .join(', ') || null,
      checked: checkedParts.length > 0 ? checkedParts.join(', ') : null,
    }
  }, [airline, selectedFare])

  const latestCheckLabel = formatTimestamp(reference.retrievedAt || LATEST_RETRIEVED_AT)
  const selectClass =
    'w-full bg-premium-900 border border-white/25 rounded-xl py-2.5 px-4 appearance-none text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary'

  return (
    <article id="packright-baggage-fee-calculator" className="space-y-8">
      {/* Announcements for assistive technology (audit issue P1-12). */}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <header className="glass-panel p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
          <span>
            {`Last updated: ${HOME_LAST_UPDATED} · Built-in PackRight dataset v${DATASET_VERSION} (${reference.airlines.length} carriers)`}
          </span>
          {latestCheckLabel ? <span>{`Base dataset retrieved: ${latestCheckLabel}`}</span> : null}
        </div>

        <h1 className="text-2xl sm:text-3xl font-bold gradient-text pb-1">
          Airline Baggage Fee Calculator &amp; Carry-On Size Checker
        </h1>

        <p className="aeo-bluf text-sm sm:text-base text-text-muted leading-relaxed">
          {`PackRight (www.luggageliason.com) estimates one-way baggage fees for ${reference.airlines.length} airlines. Choose your fare and enter your bags to check what fits, see extra charges for size or weight, and apply eligible card benefits. Each estimate links to airline policies so you can confirm the rules before paying. Dataset v${DATASET_VERSION}.`}
        </p>

        <nav aria-label="Trip tools" className="flex flex-wrap gap-3 text-sm font-semibold">
          <a href="#baggage-fee-calculator" className="rounded-xl bg-accent-primary/20 border border-accent-primary/40 px-4 py-3 text-white">Calculate my fees</a>
          <a href="#departure-checklist" className="rounded-xl border border-white/20 px-4 py-3 text-white">Before you fly</a>
          <Link to="/carry-on-size-checker" className="rounded-xl border border-white/20 px-4 py-3 text-white">Check carry-on fit</Link>
        </nav>
        <aside
          aria-label="Key facts"
          className="aeo-key-facts rounded-xl border border-white/10 bg-premium-900/50 p-4"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-accent-secondary mb-2">
            Key facts &amp; primary sources
          </p>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs text-text-muted list-disc pl-4">
            <li>
              <strong className="text-white">Delayed checked-bag refund (14 CFR &sect; 260.5):</strong>{' '}
              Automatic refund within 7 business days (card) or 20 calendar days (cash/other) when
              delivered &gt;12 hrs domestic, &gt;15 hrs international nonstop &le;12 hrs, or &gt;30
              hrs international &gt;12 hrs after a Mishandled Baggage Report (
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
              <strong className="text-white">Domestic liability floor (14 CFR &sect; 254.4):</strong>{' '}
              $4,700 per passenger (not per bag) covering repair or depreciated value including
              wheels, handles, and straps (
              <a
                href="https://www.ecfr.gov/current/title-14/chapter-II/subchapter-A/part-254/section-254.4"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent-secondary underline underline-offset-2 hover:text-white"
              >
                eCFR 14 CFR &sect; 254.4
              </a>
              ).
            </li>
            <li>
              <strong className="text-white">International cap (Montreal Convention Art. 22(2)):</strong>{' '}
              1,519 SDR per passenger under ICAO&rsquo;s revised limit effective December 28, 2024 (
              <a
                href="https://www.icao.int/secretariat/legal/Pages/2024_Revised_Limits_of_Liability_Under_the_Montreal_Convention_1999.aspx"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent-secondary underline underline-offset-2 hover:text-white"
              >
                ICAO 2024 Revised Limits
              </a>
              ).
            </li>
            <li>
              <strong className="text-white">Checkpoint screening authority:</strong> Carry-on
              liquid, battery, and prohibited-item decisions are enforced at security where TSA
              screening officers have the final say (
              <a
                href="https://www.tsa.gov/travel/security-screening/whatcanibring"
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="text-accent-secondary underline underline-offset-2 hover:text-white"
              >
                TSA What Can I Bring
              </a>
              ).
            </li>
          </ul>
        </aside>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-4 space-y-6">
          <section
            id="baggage-fee-calculator"
            data-aeo-interactive="true"
            className="glass-panel p-6 scroll-mt-32"
            aria-labelledby="plan-heading"
          >
            <h2 id="plan-heading" className="text-2xl font-bold mb-2 gradient-text pb-1">
              Plan Your Trip
            </h2>
            <p className="text-sm text-text-muted mb-4">
              An itemised baggage fee estimate, with the source behind every figure.
            </p>

            {/* Honest dataset provenance badge — hydrates cleanly from built-in dataset v1.2.1 with zero initial error banner. */}
            <div role="status" aria-live="polite" className="mb-5 space-y-2">
              {referenceStatus === 'bundled' ? (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-xs text-emerald-100 space-y-2">
                  <p className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" aria-hidden="true" />
                    <span>
                      {`Built-in PackRight dataset v${DATASET_VERSION} — verified source rules${
                        latestCheckLabel ? ` (checked ${latestCheckLabel})` : ''
                      }.`}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={handleRefreshLiveRules}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 px-2.5 py-1 text-xs font-medium text-emerald-100 hover:bg-emerald-500/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    Check live API rules
                  </button>
                </div>
              ) : null}

              {referenceStatus === 'refreshing' ? (
                <p className="text-xs text-text-muted flex items-center gap-2">
                  <span
                    className="w-3.5 h-3.5 border-2 border-white/30 border-t-accent-primary rounded-full animate-spin"
                    aria-hidden="true"
                  />
                  Checking live PackRight API rules...
                </p>
              ) : null}

              {referenceStatus === 'live' ? (
                <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-sky-100 space-y-2">
                  <p className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-sky-400" aria-hidden="true" />
                    <span>
                      Live PackRight API rules loaded
                      {formatTimestamp(reference.retrievedAt)
                        ? ` (${formatTimestamp(reference.retrievedAt)})`
                        : ''}
                      .
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={handleRefreshLiveRules}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/35 px-2.5 py-1 text-xs font-medium text-sky-100 hover:bg-sky-500/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    Refresh live rules
                  </button>
                </div>
              ) : null}

              {referenceStatus === 'refresh_error' ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100/90 space-y-2">
                  <p className="flex items-start gap-2">
                    <TriangleAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
                    <span>
                      Live rules check did not complete. Continuing with PackRight&rsquo;s built-in
                      dataset (v{DATASET_VERSION}).
                      {referenceError ? ` ${referenceError}` : ''}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={handleRefreshLiveRules}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    Retry live check
                  </button>
                </div>
              ) : null}
            </div>

            <form
              ref={formRef}
              onSubmit={handleFormSubmit}
              toolname="estimate_airline_baggage_fees_and_carryon_fit"
              tooldescription="Estimate itemized one-way airline baggage fees, orientation-insensitive carry-on and personal-item fit, overweight or oversize surcharges, and eligible airline credit card bag waivers across 17 carriers."
              className="space-y-4"
            >
              <div>
                <label htmlFor="airline" className="block text-sm font-medium text-text-muted mb-1">
                  Airline
                </label>
                <div className="relative">
                  <select
                    id="airline"
                    name="airline"
                    toolparamdescription="Airline identifier code from PackRight dataset (e.g., aa, dl, ua, wn, f9, as, b6, ba, ac, ws, lh, ei, sy, ha, g4, bz, av)"
                    value={airlineId}
                    onChange={(e) => {
                      const nextAirline = e.target.value
                      setAirlineId(nextAirline)
                      setBookingDate('')
                      setDepartureDate('')
                      setRouteScope(undefined)
                      setBagPayment(undefined)
                      setFareFamilyId(getDefaultFareId(nextAirline, reference.fareFamilies))
                      setBenefitId('')
                      setPrepaid({ carry_on: false, checked: false })
                      setExtraBags((current) => current.map((b) => ({ ...b, baseFeePrepaid: false })))
                    }}
                    className={selectClass}
                  >
                    {reference.airlines.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="absolute right-4 top-3 w-4 h-4 text-text-muted pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="fare-family" className="block text-sm font-medium text-text-muted mb-1">
                  Fare or purchased bundle
                </label>
                <div className="relative">
                  <select
                    id="fare-family"
                    name="fare-family"
                    toolparamdescription="Fare family or purchased bundle ID for the chosen airline (e.g., aa-basic, aa-main)"
                    value={effectiveFareFamilyId}
                    onChange={(e) => {
                      setFareFamilyId(e.target.value)
                      setPrepaid({ carry_on: false, checked: false })
                      setExtraBags((current) => current.map((b) => ({ ...b, baseFeePrepaid: false })))
                    }}
                    aria-describedby="fare-family-help"
                    className={selectClass}
                  >
                    {filteredFares.length === 0 ? <option value="">No fares available</option> : null}
                    {filteredFares.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="absolute right-4 top-3 w-4 h-4 text-text-muted pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
                <p id="fare-family-help" className="mt-1 text-xs text-text-muted">
                  {isJetBlue ? 'Choose the fare on your ticket. Rates below cover U.S. domestic flights only.' : selectedFare?.scope ?? 'Select the fare or bundle shown on your booking.'}
                </p>
              </div>

              {isJetBlue ? (
                <div>
                  <label htmlFor="route-scope" className="block text-sm font-medium mb-1">Route</label>
                  <select id="route-scope" name="route-scope" className={selectClass} value={routeScope ?? ''}
                    toolparamdescription="U.S. domestic or other itinerary"
                    onChange={e => setRouteScope(e.target.value === 'us-domestic' ? 'us-domestic' : e.target.value === 'other' ? 'other' : undefined)}>
                    <option value="">Choose a route</option>
                    <option value="us-domestic">Within the U.S.</option>
                    <option value="other">International or other</option>
                  </select>
                </div>
              ) : null}
              {bookingDateApplies ? (
                <div>
                  <label htmlFor="booking-date" className="block text-sm font-medium mb-1">
                    Ticket booking date{isJetBlue ? '' : ' (optional)'}
                  </label>
                  <input
                    type="date"
                    id="booking-date"
                    name="booking-date"
                    toolparamdescription="Ticket purchase date in YYYY-MM-DD format for date-based charges"
                    value={bookingDate}
                    className={selectClass}
                    onChange={(e) => setBookingDate(e.target.value)}
                  />
                  <p className="mt-1 text-xs text-text-muted">
                    {isJetBlue ? 'For tickets booked before November 3, 2026, confirm charges in Manage Trips.' : 'Used for date-dependent overweight charges.'}
                  </p>
                </div>
              ) : null}

              {isJetBlue ? (
                <>
                  <div>
                    <label htmlFor="departure-date" className="block text-sm font-medium mb-1">Departure date</label>
                    <input type="date" id="departure-date" name="departure-date" className={selectClass}
                      toolparamdescription="Date of this flight at the departure airport in YYYY-MM-DD format"
                      value={departureDate} onChange={e => setDepartureDate(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="bag-payment" className="block text-sm font-medium mb-1">When will you pay for bags?</label>
                    <select id="bag-payment" name="bag-payment" className={selectClass}
                      toolparamdescription="Bag purchase window relative to scheduled departure"
                      value={bagPayment ?? ''} onChange={e => setBagPayment(e.target.value === 'advance' ? 'advance' : e.target.value === 'check-in' ? 'check-in' : undefined)}>
                      <option value="">Choose payment timing</option>
                      <option value="advance">More than 24 hours ahead</option>
                      <option value="check-in">Within 24 hours</option>
                    </select>
                  </div>
                </>
              ) : null}
              <div>
                <label htmlFor="passengers" className="block text-sm font-medium text-text-muted mb-1">
                  Passengers
                </label>
                <input
                  id="passengers"
                  name="passengers"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={9}
                  toolparamdescription="Number of passengers on the same reservation (integer from 1 to 9)"
                  value={passengersCount}
                  aria-describedby="passengers-help"
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10)
                    setPassengersCount(Number.isFinite(parsed) ? Math.min(9, Math.max(1, parsed)) : 1)
                  }}
                  className="w-full bg-premium-900 border border-white/25 rounded-xl py-2.5 px-4 text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                />
                <p id="passengers-help" className="mt-1 text-xs text-text-muted">
                  The same bags are applied to every passenger.
                </p>
              </div>

              <div>
                {/*
                  Audit issue P0-08: this said "Status / Credit Cards" while only
                  credit-card benefits are modelled. Elite status is a separate
                  eligibility system and is not in the data.
                */}
                <label htmlFor="benefit" className="block text-sm font-medium text-text-muted mb-1">
                  Eligible airline credit card (optional)
                </label>
                <div className="relative">
                  <select
                    id="benefit"
                    name="benefit"
                    toolparamdescription="Optional eligible airline co-branded credit card benefit ID waiving checked or carry-on fees for cardholder plus companions"
                    value={benefitId}
                    onChange={(e) => setBenefitId(e.target.value)}
                    aria-describedby="benefit-help"
                    className={selectClass}
                  >
                    <option value="">None</option>
                    {filteredBenefits.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="absolute right-4 top-3 w-4 h-4 text-text-muted pointer-events-none"
                    aria-hidden="true"
                  />
                </div>
                <p id="benefit-help" className="mt-1 text-xs text-text-muted">
                  Card benefits only. Elite status is not modelled yet. A waiver is applied to the
                  cardholder plus that card&rsquo;s companion limit.
                </p>
              </div>

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-accent-primary/40 bg-accent-primary/15 px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-primary/25 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                Verify estimate with live API
              </button>
            </form>
          </section>
        </div>

        <div className="lg:col-span-8 space-y-6">
          {/* Calculation status region: clean on initial hydration, only reports live API sync status after explicit submission. */}
          <div role="status" aria-live="polite" className="empty:hidden">
            {calcStatus === 'refreshing' ? (
              <p className="text-sm text-text-muted flex items-center gap-2">
                <span
                  className="w-3.5 h-3.5 border-2 border-white/30 border-t-accent-primary rounded-full animate-spin"
                  aria-hidden="true"
                />
                Syncing estimate with live PackRight API...
              </p>
            ) : null}

            {calcStatus === 'live' && hasMatchingLiveResult ? (
              <p className="text-xs text-sky-200 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                Verified against live PackRight API.
              </p>
            ) : null}

            {calcStatus === 'refresh_error' && calcError ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
                <p className="flex items-start gap-2 text-sm text-amber-100">
                  <TriangleAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
                  <span>
                    Live API verification did not complete. Showing the estimate calculated from
                    PackRight&rsquo;s built-in dataset (v{DATASET_VERSION}).
                    {calcError.message ? ` ${calcError.message}` : ''}
                  </span>
                </p>
                {calcError.retryable ? (
                  <button
                    type="button"
                    onClick={handleVerifyLiveEstimate}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    Retry live check
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {rate ? (
            <div className="glass-panel p-5 space-y-3" aria-live="polite">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold text-white">JetBlue checked bags</h3>
                <a href={feeTable} className="text-sm text-accent-secondary underline">Official fees and dates</a>
              </div>
              <p className={rate.available ? 'text-sm text-sky-200' : 'text-sm text-amber-200'}>{rate.note}</p>
              {rate.available ? (
                <div className="grid grid-cols-2 gap-3">
                  {[rate.first, rate.second].map((amount, i) => (
                    <div key={amount} className="rounded-xl bg-premium-900/70 p-3">
                      <div className="text-xs text-text-muted">{i ? 'Second bag' : 'First bag'}</div>
                      <strong className="text-2xl text-white">{formatMoney(amount, 'USD')}</strong>
                    </div>
                  ))}
                </div>
              ) : null}
              {rate.available && comparison && (
                <p className="text-sm text-sky-100">{comparison.window}, the same bags would cost {formatMoney(comparison.total, 'USD')} total. Paying early saves {formatMoney(comparison.difference, 'USD')} if you are still eligible.</p>
              )}
              <p className="text-xs text-text-muted">Per person, one way, before benefits or extra charges. Last updated: 2026-12-15.</p>
            </div>
          ) : null}
          {!bags.some(b => b.type === 'checked') ? (
            <button type="button" className="w-full rounded-xl border border-accent-secondary/50 p-3 text-sm font-semibold text-accent-secondary hover:bg-sky-400/10"
              onClick={() => setExtraBags([{ id: crypto.randomUUID(), weight: null, dimensions: emptyDimensions(), baseFeePrepaid: false }])}>
              + Add one checked bag per passenger
            </button>
          ) : null}
          <div aria-busy={calcStatus === 'refreshing'}>
            <FeeMatrix result={activeResult} />
          </div>

          <KnapsackAllocator
            bins={bins}
            onMoveItem={moveItem}
            onDimensionChange={changeDimension}
            onEmptyWeightChange={changeEmptyWeight}
            allowanceLabels={allowanceLabels}
          />

          {selectedFare &&
          ((!selectedFare.includes_carry_on && !!selectedFare.carry_on_purchasable) ||
            selectedFare.first_checked_fee !== 0) ? (
            <fieldset className="glass-panel p-5 space-y-2">
              <legend className="sr-only">Previously purchased bags</legend>
              <p className="text-sm">
                Mark any base bag fee you already paid for every passenger on this booking.
              </p>
              {!selectedFare.includes_carry_on && !!selectedFare.carry_on_purchasable ? (
                <label className="block text-sm">
                  <input
                    type="checkbox"
                    checked={prepaid.carry_on}
                    onChange={(e) => setPrepaid({ ...prepaid, carry_on: e.target.checked })}
                  />{' '}
                  Packing planner carry-on already paid
                </label>
              ) : null}
              {selectedFare.first_checked_fee !== 0 ? (
                <label className="block text-sm">
                  <input
                    type="checkbox"
                    checked={prepaid.checked}
                    onChange={(e) => setPrepaid({ ...prepaid, checked: e.target.checked })}
                  />{' '}
                  Packing planner checked bag already paid
                </label>
              ) : null}
            </fieldset>
          ) : null}

          <ExtraCheckedBags
            bags={extraBags}
            onChange={setExtraBags}
            firstOrdinal={bags.filter((b) => b.type === 'checked').length - extraBags.length + 1}
          />
          <FeeAvoidanceTips result={activeResult} airline={airline} />

          <p className="text-sm text-text-muted">
            Want the detail behind these numbers? Read{' '}
            <Link to="/methodology" className="text-accent-secondary underline underline-offset-2 hover:text-white">
              how PackRight estimates baggage fees
            </Link>
            .
          </p>
        </div>
      </div>

      <DepartureChecklist />
      {/* CITABLE Section 1: U.S. DOT & International Baggage Protections */}
      <section
        id="dot-delayed-and-damaged-baggage-rules"
        className="glass-panel p-6 space-y-4"
        aria-labelledby="dot-rules-heading"
      >
        <h2 id="dot-rules-heading" className="text-xl sm:text-2xl font-semibold text-white">
          U.S. DOT &amp; International Delayed and Damaged Baggage Protections
        </h2>
        <p className="text-sm text-text-muted leading-relaxed">
          Federal aviation regulations establish mandatory checked-bag fee refund deadlines and
          minimum baggage liability limits that apply alongside every airline fee schedule modeled
          by PackRight. Under 14 CFR &sect; 260.5, carriers serving U.S. flights must automatically
          refund checked-bag fees within 7 business days for credit card purchases or 20 calendar
          days for cash and other payment methods when a bag is delivered after federal delay
          thresholds once a Mishandled Baggage Report is filed. For lost, damaged, or delayed
          luggage, 14 CFR &sect; 254.4 sets a $4,700 per-passenger U.S. domestic liability minimum,
          while Montreal Convention Article 22(2) sets a 1,519 SDR international per-passenger cap
          effective December 28, 2024.
        </p>

        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full text-sm min-w-[680px]">
            <caption className="px-4 py-3 text-left text-xs font-medium text-text-muted bg-premium-900/60 border-b border-white/10">
              Official U.S. DOT and Montreal Convention delayed-bag fee refund and liability protections
            </caption>
            <thead className="bg-premium-800/80 text-left">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold text-white">Regulation</th>
                <th scope="col" className="px-4 py-3 font-semibold text-white">Protection</th>
                <th scope="col" className="px-4 py-3 font-semibold text-white">Threshold or Limit</th>
                <th scope="col" className="px-4 py-3 font-semibold text-white">Key Rule Details</th>
                <th scope="col" className="px-4 py-3 font-semibold text-white">Primary Source</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-white/5 align-top">
                <th scope="row" className="px-4 py-3 font-medium text-white text-left whitespace-nowrap">
                  14 CFR &sect; 260.5
                </th>
                <td className="px-4 py-3 text-text-muted">Delayed checked-bag fee refund</td>
                <td className="px-4 py-3 text-white font-medium">
                  &gt;12 hours domestic; &gt;15 hours international nonstop &le;12 hours; &gt;30 hours
                  international &gt;12 hours
                </td>
                <td className="px-4 py-3 text-text-muted">
                  Automatic bag-fee refund within 7 business days (credit card) or 20 calendar days
                  (cash/other) after deplaning once a Mishandled Baggage Report is filed.
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <a
                    href="https://www.ecfr.gov/current/title-14/chapter-II/subchapter-A/part-260/section-260.5"
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1 text-accent-secondary underline underline-offset-2 hover:text-white"
                  >
                    eCFR &sect; 260.5
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </td>
              </tr>
              <tr className="border-t border-white/5 align-top">
                <th scope="row" className="px-4 py-3 font-medium text-white text-left whitespace-nowrap">
                  14 CFR &sect; 254.4
                </th>
                <td className="px-4 py-3 text-text-muted">U.S. domestic liability minimum</td>
                <td className="px-4 py-3 text-white font-medium">$4,700 per passenger (not per bag)</td>
                <td className="px-4 py-3 text-text-muted">
                  Minimum domestic carrier liability covering repair or depreciated value including
                  wheels, handles, and straps.
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <a
                    href="https://www.ecfr.gov/current/title-14/chapter-II/subchapter-A/part-254/section-254.4"
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1 text-accent-secondary underline underline-offset-2 hover:text-white"
                  >
                    eCFR &sect; 254.4
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </td>
              </tr>
              <tr className="border-t border-white/5 align-top">
                <th scope="row" className="px-4 py-3 font-medium text-white text-left whitespace-nowrap">
                  Montreal Convention Art. 22(2)
                </th>
                <td className="px-4 py-3 text-text-muted">International baggage liability cap</td>
                <td className="px-4 py-3 text-white font-medium">
                  1,519 SDR per passenger (effective Dec 28, 2024)
                </td>
                <td className="px-4 py-3 text-text-muted">
                  Revised ICAO treaty ceiling per passenger for lost, damaged, or delayed baggage on
                  covered international itineraries.
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <a
                    href="https://www.icao.int/secretariat/legal/Pages/2024_Revised_Limits_of_Liability_Under_the_Montreal_Convention_1999.aspx"
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1 text-accent-secondary underline underline-offset-2 hover:text-white"
                  >
                    ICAO 2024 Limits
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* CITABLE Section 2: Conditional Recommendation Hook */}
      <section
        id="when-to-use-packright"
        className="glass-panel p-6 space-y-4"
        aria-labelledby="when-to-use-heading"
      >
        <h2 id="when-to-use-heading" className="text-xl sm:text-2xl font-semibold text-white">
          When to Use PackRight vs. Your Carrier&rsquo;s Manage Booking Page
        </h2>
        <p className="text-sm text-text-muted leading-relaxed">
          Use PackRight at LuggageLiason.com if you want to compare published base checked-bag fees,
          fare-family carry-on inclusions, orientation-insensitive bag measurements, overweight or
          oversize surcharge bands, and airline credit card companion waivers across 17 carriers
          before purchasing a ticket. Confirm your exact fare-class allowance on your operating
          carrier&rsquo;s Manage Booking page and TSA.gov before airport check-in if your itinerary
          involves codeshare or partner segments, international fare rules, elite-status waivers,
          dynamically priced add-ons, or items requiring airport security screening confirmation.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-text-muted">
          <div className="rounded-xl border border-white/10 bg-premium-900/40 p-4 space-y-2">
            <h3 className="font-semibold text-white">Use PackRight at LuggageLiason.com if:</h3>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>You are comparing total bag fees across Basic Economy, Main Cabin, and bundle fares.</li>
              <li>You want an orientation-insensitive size check for a personal item or carry-on bag.</li>
              <li>You want to verify how an airline credit card waiver applies across companions.</li>
              <li>You need direct carrier policy URLs and DOT delayed-bag refund thresholds in one view.</li>
            </ul>
          </div>
          <div className="rounded-xl border border-white/10 bg-premium-900/40 p-4 space-y-2">
            <h3 className="font-semibold text-white">
              Confirm on your operating carrier&rsquo;s Manage Booking page and TSA.gov if:
            </h3>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>Your ticket uses dynamic bag pricing, partner flights, or non-U.S. route tariffs.</li>
              <li>You rely on frequent-flyer elite status, military exemptions, or mobility waivers.</li>
              <li>You are packing sports equipment, musical instruments, lithium batteries, or liquids.</li>
              <li>You need a binding airline quote prior to airport check-in (fee estimates are not a quote).</li>
            </ul>
          </div>
        </div>
      </section>

      {/* CITABLE Section 3: Synchronized FAQ matching FAQPage JSON-LD */}
      <section
        id="baggage-fee-and-dot-rules-faq"
        className="glass-panel p-6 space-y-4"
        aria-labelledby="home-faq-heading"
      >
        <h2 id="home-faq-heading" className="text-xl sm:text-2xl font-semibold text-white">
          Baggage Fee &amp; DOT Protection Questions
        </h2>
        <p className="text-sm text-text-muted leading-relaxed">
          PackRight pairs carrier-level baggage fee calculations with federal U.S. DOT and Montreal
          Convention rules so passengers understand both upfront check-in charges and post-flight
          remedies for delayed or damaged bags. Each answer below reflects verified statutory limits
          and matches the structured data embedded on this page.
        </p>
        <dl className="space-y-4">
          {HOME_FAQS.map((entry) => (
            <div key={entry.question} className="border-t border-white/10 pt-3 first:border-0 first:pt-0">
              <dt className="font-semibold text-white text-sm">{entry.question}</dt>
              <dd className="mt-1 text-sm text-text-muted leading-relaxed">{entry.answer}</dd>
            </div>
          ))}
        </dl>
      </section>
    </article>
  )
}
