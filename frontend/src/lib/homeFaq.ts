/**
 * Visible FAQ entries for the PackRight home page (`/`).
 *
 * Shared between `src/pages/Home.tsx` and `src/lib/seo.ts` so the visible
 * `<section id="baggage-fee-and-dot-rules-faq">` and `FAQPage` JSON-LD stay
 * strictly synchronized.
 */

export interface HomeFaqEntry {
  question: string
  answer: string
}

export const HOME_LAST_UPDATED = '2026-12-24'

export const HOME_FAQS: HomeFaqEntry[] = [
  {
    question: 'When must an airline automatically refund my checked-bag fee under 14 CFR § 260.5?',
    answer:
      'Under 14 CFR § 260.5, airlines must automatically refund checked-bag fees within 7 business days for credit card purchases or 20 calendar days for cash and other payment methods if your bag is delivered more than 12 hours after deplaning on a U.S. domestic flight, more than 15 hours on an international nonstop flight of 12 hours or less, or more than 30 hours on an international flight longer than 12 hours once you file a Mishandled Baggage Report.',
  },
  {
    question: 'What are the U.S. domestic and international baggage liability limits?',
    answer:
      'For U.S. domestic flights, 14 CFR § 254.4 sets a minimum baggage liability limit of $4,700 per passenger (not per bag), covering repair or depreciated value including wheels, handles, and straps. For international itineraries governed by the Montreal Convention Article 22(2), the revised ICAO liability cap is 1,519 SDR per passenger effective December 28, 2024.',
  },
  {
    question: 'How does PackRight check carry-on fit and keep fee estimates accurate?',
    answer:
      'PackRight sorts both your bag dimensions and the airline allowance from longest to shortest side so bags are checked in any orientation, hydrates immediately from its built-in sourced dataset (v1.3.0) with direct airline source links and UTC retrieval dates, and marks unavailable or dynamic charges as Not priced rather than guessing. Fee estimates are not a quote; confirm final allowances on your airline Manage Booking page and check TSA.gov before flying.',
  },
]
