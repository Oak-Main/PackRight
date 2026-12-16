/** Domestic checked fees only. Compare origin-local calendar dates without time zone conversion.
 * https://www.jetblue.com/legal/fees#checked-bags • checked 2026-12-15.
 * A later timetable needs explicit review. Never extrapolate these ranges into another year.
 */
export interface TripPricing {
  bookingDate?: string
  departureDate?: string
  routeScope?: 'us-domestic' | 'other'
  bagPayment?: 'advance' | 'check-in'
}

export const feeTable = 'https://www.jetblue.com/legal/fees#checked-bags'
export const seasonalSource = {
  id: 'b6-checked-2026-12', source_title: 'JetBlue • checked bags and peak dates',
  source_url: feeTable, verified_at: '2026-12-15', retrieved_at: '2026-12-15',
  status: 'verified' as const,
  scope: 'U.S. domestic Main Base and Main. Booked from November 3, 2026. Payment window and departure date determine the fee.',
}
const windows = [
  ['2026-12-01','2027-01-18'], ['2027-02-11','2027-02-22'],
  ['2027-03-18','2027-04-26'], ['2027-05-20','2027-09-08'],
  ['2027-10-09','2027-10-13'], ['2027-11-04','2027-11-10'], ['2027-11-18','2027-12-31'],
] as const

export function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value
}

type Schedule = { available: false; note: string } | {
  available: true; note: string; peak: boolean; first: number; second: number
}

export function jetBlueSchedule(trip: TripPricing, fare: string): Schedule {
  const { bookingDate, departureDate, routeScope, bagPayment } = trip
  const unavailable = (note: string): Schedule => ({ available: false, note })
  if (fare !== 'b6-blue' && fare !== 'b6-bluebasic') return unavailable('Check this fare with JetBlue.')
  if (routeScope === 'other') return unavailable('For international flights, check your route with JetBlue.')
  if (bookingDate && bookingDate < '2026-11-03') return unavailable('For bookings before November 3, 2026, check JetBlue Manage Trips.')
  if (!calendarDate(bookingDate) || !calendarDate(departureDate) || routeScope !== 'us-domestic' || !bagPayment) {
    return unavailable('Choose the route, both dates and when you will pay to price checked bags.')
  }
  if (bookingDate > departureDate) return unavailable('The booking date must be on or before departure.')
  if (departureDate < '2026-12-01' || departureDate > '2027-12-31') return unavailable('Check JetBlue for trips outside the published calendar.')
  if (bagPayment === 'advance' && bookingDate === departureDate) return unavailable('Same-day bookings use the within-24-hours price. Check your payment window.')
  const peak = windows.some(([start,end]) => start <= departureDate && departureDate <= end)
  const advance = bagPayment === 'advance'
  return {
    available: true, peak,
    first: advance ? (peak ? 55 : 50) : (peak ? 70 : 60),
    second: advance ? (peak ? 75 : 70) : (peak ? 85 : 75),
    note: (peak ? 'Peak' : 'Off-peak') + (advance ? ' · more than 24 hours ahead' : ' · within 24 hours'),
  }
}
