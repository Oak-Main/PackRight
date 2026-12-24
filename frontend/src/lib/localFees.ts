/**
 * Deterministic client-side / SSR baggage fee engine mirroring api/src/fees.ts.
 *
 * Keeps initial SSR HTML and first hydration 100% functional on PackRight's
 * bundled, source-verified dataset (data/reference-data.json) with zero
 * network fetch failures or error banners on initial load.
 */

import { jetBlueSchedule, seasonalSource, type TripPricing } from '../../../shared/jetblue.ts'
import type {
  BagInput,
  BagLine,
  CalculationPayload,
  CalculationResult,
  DataQuality,
  Dimensions,
  FeeComponent,
  FeeStatus,
  PassengerLine,
  ReferenceBundle,
} from './api'
import {
  DATASET_VERSION,
  RETRIEVAL_MAX_AGE_DAYS,
  REVIEW_INTERVAL_DAYS,
  fareFamilies as staticFares,
} from './data'
import type { Airline, Benefit, FareFamily, RecordStatus } from './data'

export const LOCAL_ENGINE_VERSION = `builtin-${DATASET_VERSION}`

export const LOCAL_DISCLAIMER =
  'Airline size, weight, and fee rules can change without notice. PackRight provides ' +
  'an estimate using the sources shown here. Please confirm your allowance ' +
  'and final price with the airline before travel.'

const EPSILON = 1e-9

export function getDefaultFareId(airlineId: string, availableFares: FareFamily[]): string {
  const filtered = availableFares.filter((f) => f.airline_id === airlineId)
  if (filtered.length === 0) return ''
  const preferred = staticFares.find((f) => filtered.some((a) => a.id === f.id))
  return preferred?.id ?? filtered[0].id
}

export function fitsWithin(bag: Dimensions | null, limit: Dimensions | null): boolean | null {
  if (!bag || !limit) return null
  const desc = (d: Dimensions) => [d.length, d.width, d.height].sort((a, b) => b - a)
  const b = desc(bag)
  const l = desc(limit)
  if (b.some((n) => !Number.isFinite(n)) || l.some((n) => !Number.isFinite(n))) return null
  return b.every((value, i) => value <= l[i] + EPSILON)
}

function pickBand<T extends { amount: number }>(
  bands: ReadonlyArray<T> | null | undefined,
  value: number,
  boundOf: (band: T) => number,
  minimumOf: (band: T) => number | undefined,
): T | null {
  if (!bands || bands.length === 0) return null
  const ordered = [...bands].sort((a, b) => boundOf(a) - boundOf(b))
  for (const band of ordered) {
    if (value >= (minimumOf(band) ?? 0) - EPSILON && value <= boundOf(band) + EPSILON) return band
  }
  return null
}

function airlineDims(a: Airline, kind: 'personal_item' | 'carry_on'): Dimensions | null {
  const l = kind === 'personal_item' ? a.personal_item_length : a.carry_on_length
  const w = kind === 'personal_item' ? a.personal_item_width : a.carry_on_width
  const h = kind === 'personal_item' ? a.personal_item_height : a.carry_on_height
  if (l == null || w == null || h == null) return null
  return { length: l, width: w, height: h }
}

function totalComponents(components: FeeComponent[]): number | null {
  if (components.length === 0) return 0
  if (components.some((c) => c.amount === null)) return null
  return components.reduce((sum, c) => sum + (c.amount ?? 0), 0)
}

function basisOf(components: FeeComponent[]): BagLine['basis'] {
  if (components.some((c) => c.basis === 'unknown')) return 'unknown'
  if (components.some((c) => c.basis === 'traveler')) return 'traveler'
  return 'sourced'
}

function resolveBenefitCoverage(
  passengers: CalculationPayload['passengers'],
  benefits: Benefit[],
): Map<number, Benefit[]> {
  const coverage = new Map<number, Benefit[]>()
  passengers.forEach((_, index) => coverage.set(index, []))

  const byId = new Map(benefits.map((b) => [b.id, b]))
  const seen = new Set<string>()

  passengers.forEach((holder, holderIndex) => {
    for (const benefitId of holder.benefitIds ?? []) {
      const seenKey = `${holderIndex}|${benefitId}`
      if (seen.has(seenKey)) continue
      const benefit = byId.get(benefitId)
      if (!benefit) continue
      seen.add(seenKey)

      const covered = [holderIndex]
      const limit = Math.max(0, benefit.companion_limit ?? 0)
      for (let other = 0; other < passengers.length; other++) {
        if (covered.length > limit) break
        if (other === holderIndex) continue
        covered.push(other)
      }
      for (const index of covered) {
        const list = coverage.get(index)
        if (list && !list.includes(benefit)) list.push(benefit)
      }
    }
  })
  return coverage
}

function isStale(verifiedAt: string | null, retrievedAt: string | null, now: Date): boolean {
  if (!verifiedAt) return true
  const then = Date.parse(verifiedAt)
  if (Number.isNaN(then)) return true
  if ((now.getTime() - then) / 86_400_000 > REVIEW_INTERVAL_DAYS) return true
  if (!retrievedAt) return true
  const retrieved = Date.parse(retrievedAt)
  if (Number.isNaN(retrieved)) return true
  return (now.getTime() - retrieved) / 86_400_000 > RETRIEVAL_MAX_AGE_DAYS
}

type BagPrice = {
  components: FeeComponent[]
  status: FeeStatus
  reason: string
  fits?: boolean | null
  warnings: string[]
}

function unknown(label: string, note: string): FeeComponent {
  return { label, amount: null, basis: 'unknown', note }
}

function prepaidComponent(label: string): FeeComponent {
  return {
    label,
    amount: 0,
    basis: 'traveler',
    note: 'You marked the base fee as paid. Only additional charges are estimated.',
  }
}

function priceCabinBag(
  bag: BagInput,
  ordinal: number,
  airline: Airline,
  fare: FareFamily,
  waivesCarryOn: boolean,
): BagPrice {
  const personal = bag.type === 'personal'
  const label = personal ? 'Personal item' : 'Carry-on bag'
  const limit = airlineDims(airline, personal ? 'personal_item' : 'carry_on')
  const fits = fitsWithin(bag.dimensions, limit)
  const weight = personal ? airline.personal_item_weight : airline.carry_on_weight
  const warnings: string[] = []
  if (fits === false) {
    warnings.push(
      `Larger than ${airline.name}'s ${personal ? 'personal-item' : 'carry-on'} allowance (` +
        `${limit!.length} x ${limit!.width} x ${limit!.height} in).`,
    )
  }
  if (weight != null && bag.weight != null && bag.weight > weight) {
    warnings.push(`Over the ${weight} lb weight limit for this ${label.toLowerCase()}.`)
  }
  if (ordinal > 1 || warnings.length) {
    const reason = ordinal > 1 ? 'Extra cabin bag' : 'Over the cabin allowance'
    const note = 'Confirm with the airline whether this bag must be checked and what it will cost.'
    return { components: [unknown(reason, note)], status: 'unpriced', reason, fits, warnings }
  }
  if (fits === null) {
    warnings.push(limit ? 'Enter bag dimensions to check the allowance.' : 'No size limit is recorded for this item.')
  }
  if (!personal && waivesCarryOn) {
    return { components: [], status: 'waived', reason: 'Waived by your selected card benefit', fits, warnings }
  }
  if (personal ? fare.includes_personal_item : fare.includes_carry_on) {
    return { components: [], status: 'included', reason: 'Included with this fare', fits, warnings }
  }
  if (bag.baseFeePrepaid && (fare.carry_on_purchasable || fare.carry_on_fee != null)) {
    return { components: [prepaidComponent(label)], status: 'prepaid', reason: 'Base bag fee already paid', fits, warnings }
  }
  if (!personal && fare.carry_on_fee != null) {
    return {
      components: [{ label, amount: fare.carry_on_fee, basis: 'sourced' }],
      status: 'priced',
      reason: 'Carry-on fee for this fare',
      fits,
      warnings,
    }
  }
  return {
    components: [unknown(label, 'Check your itinerary for permitted add-ons, checked-bag requirements and the price.')],
    status: 'unpriced',
    reason: 'Outside the fare allowance; check your booking',
    fits,
    warnings,
  }
}

function overweightComponent(airline: Airline, bagWeight: number, bookingDate?: string): FeeComponent {
  const label = 'Overweight checked bag'
  const band = pickBand(airline.overweight_fees, bagWeight, (b) => b.max_weight, (b) => b.min_weight)
  if (!band) {
    return unknown(label, 'No published charge covers this weight in the selected policy. Confirm acceptance and price.')
  }
  const change = band.booking_change
  if (change && !bookingDate) {
    const note =
      `The booking date determines this charge: ${airline.currency} ${change.previous_amount} before ` +
      `${change.effective_date}, or ${airline.currency} ${band.amount} from that date.`
    return unknown(label, note)
  }
  const amount = change && bookingDate && bookingDate < change.effective_date ? change.previous_amount : band.amount
  return {
    label,
    amount,
    basis: 'sourced',
    note:
      `Published weight band up to ${band.max_weight} lb. ` +
      (change ? `Based on booking date ${bookingDate}.` : 'Per bag, one way.'),
  }
}

function priceOneCheckedBag(
  bag: BagInput,
  ordinal: number,
  airline: Airline,
  fare: FareFamily,
  waivesFirst: boolean,
  waivesSecond: boolean,
  trip: TripPricing,
): BagPrice {
  const { bookingDate } = trip
  const warnings: string[] = []
  const linear = bag.dimensions ? bag.dimensions.length + bag.dimensions.width + bag.dimensions.height : null
  if (airline.checked_reject_weight_at != null && bag.weight != null && bag.weight >= airline.checked_reject_weight_at) {
    warnings.push(`Ordinary checked bags must weigh less than ${airline.checked_reject_weight_at} lb.`)
  }
  if (
    airline.checked_max_accepted_linear_dim != null &&
    linear != null &&
    linear > airline.checked_max_accepted_linear_dim + EPSILON
  ) {
    warnings.push(`Ordinary checked bags may measure at most ${airline.checked_max_accepted_linear_dim} linear inches.`)
  }
  if (warnings.length) {
    return { components: [], status: 'not_accepted', reason: 'Outside the airline’s acceptance limit', warnings }
  }

  const label = ordinal === 1 ? 'First checked bag' : ordinal === 2 ? 'Second checked bag' : `Checked bag ${ordinal}`
  const base =
    ordinal === 1 ? fare.first_checked_fee : ordinal === 2 ? fare.second_checked_fee : fare.third_plus_checked_fee
  // Delta's card waiver covers a standard bag only. An overweight or oversize bag
  // pays the ordinary bag fee as well as the excess charge.
  const waiverExcluded = airline.id === 'dl' && (waivesFirst || waivesSecond) && (
    (airline.checked_bag_weight != null && bag.weight != null && bag.weight > airline.checked_bag_weight) ||
    (airline.checked_bag_linear_dim != null && linear != null && linear > airline.checked_bag_linear_dim + EPSILON))
  const waived = !waiverExcluded && ((ordinal === 1 && waivesFirst) || (ordinal === 2 && waivesSecond))
  const included = base === 0
  const components: FeeComponent[] = []
  let status: FeeStatus = 'priced'
  let reason = label
  if (airline.id === 'b6' && trip.routeScope === 'other') {
    reason = 'Confirm checked-bag fee'
    components.push(unknown(label, 'Check your route and benefits with JetBlue.'))
  } else if (waived) {
    status = 'waived'
    reason = `${label} waived by your selected card benefit`
  } else if (included) {
    status = 'included'
    reason = `${label} included with this fare`
    components.push({ label, amount: 0, basis: 'sourced' })
  } else if (bag.baseFeePrepaid) {
    status = 'prepaid'
    reason = 'Base bag fee already paid'
    components.push(prepaidComponent(label))
  } else if (airline.id === 'b6') {
    const rate = jetBlueSchedule(trip, fare.id)
    if (rate.available) {
      const amount = ordinal === 1 ? rate.first : ordinal === 2 ? rate.second : base
      components.push(amount == null ? unknown(label, 'Check this additional bag with JetBlue.') :
        { label, amount, basis: 'sourced', note: rate.note })
    } else {
      reason = 'Confirm checked-bag fee'
      components.push(unknown(label, rate.note))
    }
  } else if (base == null) {
    components.push(unknown(label, 'Check the airline’s price for this bag on your itinerary.'))
  } else {
    components.push({ label, amount: base, basis: 'sourced' })
  }

  const weightLimit = included ? fare.included_checked_weight ?? airline.checked_bag_weight : airline.checked_bag_weight
  const excess: FeeComponent[] = []
  if (weightLimit != null && bag.weight != null && bag.weight > weightLimit) {
    warnings.push(`Over the ${weightLimit} lb allowance for this checked bag.`)
    excess.push(overweightComponent(airline, bag.weight, bookingDate))
  }
  if (airline.checked_bag_linear_dim != null && linear != null && linear > airline.checked_bag_linear_dim + EPSILON) {
    warnings.push(`At ${linear.toFixed(1)} linear inches, this bag exceeds the ${airline.checked_bag_linear_dim} in standard limit.`)
    const band = pickBand(airline.oversize_fees, linear, (b) => b.max_linear_dim, (b) => b.min_linear_dim)
    excess.push(
      band
        ? { label: 'Oversize checked bag', amount: band.amount, basis: 'sourced' }
        : unknown('Oversize checked bag', 'No published charge covers these dimensions. Confirm acceptance and price.'),
    )
  }
  const excessCovered =
    airline.excess_covered_from_bag != null &&
    ordinal >= airline.excess_covered_from_bag &&
    (bag.baseFeePrepaid || (base != null && base > 0)) &&
    excess.length > 0 &&
    excess.every((c) => c.amount != null)
  if (excessCovered) {
    components.push({ label: 'Excess covered by the additional-bag fee', amount: 0, basis: 'sourced' })
  } else if (airline.single_excess_fee && excess.length === 2) {
    const amounts = excess.map((c) => c.amount)
    components.push(
      amounts[0] == null || amounts[1] == null
        ? unknown('Combined excess baggage', 'Confirm the single applicable excess charge with the airline.')
        : {
            label: 'Combined excess baggage',
            amount: Math.max(amounts[0], amounts[1]),
            basis: 'sourced',
            note: 'Only the higher excess fee applies.',
          },
    )
  } else {
    components.push(...excess)
  }
  if (components.some((c) => c.amount === null)) status = 'unpriced'
  else if (excess.length && !excessCovered) status = 'priced'
  if (excess.length && !excessCovered) {
    reason += status === 'unpriced' ? ' · confirm the full price with the airline' : ' · additional excess charges apply'
  }
  return { components, status, reason, warnings }
}

export function calculateLocalFees(
  payload: CalculationPayload,
  bundle: ReferenceBundle,
  now: Date = new Date(),
): CalculationResult | null {
  const airline = bundle.airlines.find((a) => a.id === payload.airlineId)
  const fareFamily = bundle.fareFamilies.find(
    (f) => f.id === payload.fareFamilyId && f.airline_id === payload.airlineId,
  )
  if (!airline || !fareFamily) return null

  const benefits = bundle.benefits.filter((b) => b.airline_id === payload.airlineId)
  const coverage = resolveBenefitCoverage(payload.passengers, benefits)

  let totalFee = 0
  let unpricedItemCount = 0
  const passengerBreakdown: PassengerLine[] = []

  for (let paxIndex = 0; paxIndex < payload.passengers.length; paxIndex++) {
    const pax = payload.passengers[paxIndex]
    const paxBenefits = coverage.get(paxIndex) ?? []
    const waivesFirst = paxBenefits.some((b) => !!b.waives_first_checked)
    // A second-bag waiver belongs to the cardholder. Companions get the first bag only.
    const waivesSecond = paxBenefits.some((b) => !!b.waives_second_checked && (pax.benefitIds ?? []).includes(b.id))
    const waivesCarryOn = paxBenefits.some((b) => !!b.waives_carry_on)

    const bags: BagLine[] = []
    const ordinals: Record<string, number> = { personal: 0, carry_on: 0, checked: 0 }
    let paxFee = 0
    let paxHasUnpriced = false

    for (const bag of pax.bags) {
      ordinals[bag.type] += 1
      const ordinal = ordinals[bag.type]
      const outcome =
        bag.type === 'checked'
          ? priceOneCheckedBag(bag, ordinal, airline, fareFamily, waivesFirst, waivesSecond, payload)
          : priceCabinBag(bag, ordinal, airline, fareFamily, waivesCarryOn)
      const rejected = outcome.status === 'not_accepted'
      const fee = rejected ? null : totalComponents(outcome.components)
      const basis = rejected ? 'unknown' : basisOf(outcome.components)
      if (fee === null) {
        paxHasUnpriced = true
        unpricedItemCount += 1
      } else {
        paxFee += fee
      }

      bags.push({
        type: bag.type,
        ordinal,
        weight: bag.weight,
        dimensions: bag.dimensions,
        fee,
        currency: airline.currency || 'USD',
        status: outcome.status,
        basis,
        reason: outcome.reason,
        components: outcome.components,
        fitsAllowance: outcome.fits ?? null,
        warnings: outcome.warnings,
      })
    }

    totalFee += paxFee
    passengerBreakdown.push({
      paxId: pax.id,
      paxFee,
      hasUnpricedItems: paxHasUnpriced,
      appliedBenefitIds: paxBenefits.map((b) => b.id),
      bags,
    })
  }

  const usedBenefits = benefits.filter((b) =>
    passengerBreakdown.some((p) => p.appliedBenefitIds.includes(b.id)),
  )
  const contributing: Array<{
    type: string
    record: {
      id: string
      scope: string | null
      status: RecordStatus
      verified_at: string | null
      retrieved_at: string | null
      source_title: string | null
      source_url: string | null
    }
  }> = [
    { type: 'airline', record: airline },
    { type: 'fare_family', record: fareFamily },
    ...(airline.id === 'b6' ? [{ type: 'checked_fee', record: seasonalSource }] : []),
    ...usedBenefits.map((b) => ({ type: 'benefit', record: b })),
  ]

  const pendingRecords = contributing
    .filter((c) => c.record.status !== 'verified' || isStale(c.record.verified_at, c.record.retrieved_at, now))
    .map((c) => ({
      type: c.type,
      id: c.record.id,
      status: c.record.status,
      verified_at: c.record.verified_at,
    }))

  const recordDates = contributing.map((c) => c.record.verified_at)
  const verifiedDates = recordDates.every((d) => !!d && !Number.isNaN(Date.parse(d)))
    ? (recordDates as string[]).slice().sort()
    : []

  const dataQuality: DataQuality = {
    reviewPending: pendingRecords.length > 0,
    reviewIntervalDays: REVIEW_INTERVAL_DAYS,
    lastVerifiedAt: verifiedDates.length ? verifiedDates[0] : null,
    pendingRecords,
    sources: contributing.map((c) => ({
      type: c.type,
      id: c.record.id,
      title: c.record.source_title,
      url: c.record.source_url,
      scope: c.record.scope,
      retrieved_at: c.record.retrieved_at,
      verified_at: c.record.verified_at,
      status: c.record.status,
    })),
  }

  return {
    apiVersion: LOCAL_ENGINE_VERSION,
    currency: airline.currency || 'USD',
    totalFee: Math.round(totalFee * 100) / 100,
    hasUnpricedItems: unpricedItemCount > 0,
    unpricedItemCount,
    usesAssumptions: false,
    passengerBreakdown,
    assumptionsApplied: [],
    dataQuality,
    disclaimer: LOCAL_DISCLAIMER,
    calculatedAt: now.toISOString(),
  }
}
