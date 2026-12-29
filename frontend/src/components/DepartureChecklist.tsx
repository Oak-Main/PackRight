import { useState } from 'react'

const recall = 'https://www.cpsc.gov/Recalls/2027/Alliance-Sports-Group-Recalls-HALO-Power-Banks-Due-to-Risk-of-Serious-Injury-or-Death-from-Fire-or-Burn-Hazards'
const handWarmerRecall = 'https://www.cpsc.gov/Recalls/2027/CLAM-Outdoors-Recalls-Rechargeable-Hand-Warmers-Due-to-Risk-of-Serious-Injury-or-Death-from-Fire-and-Burn-Hazards'
const models = ['HAL-PBK-0060', 'HAL-PBK-0061', 'HAL-PBK-0062', 'HAL-PBK-0063', 'HAL-PBK-0064', 'HAL-PBK-0085', 'HAL-PBK-0086', 'HAL-PBK-0087']
const link = 'text-accent-secondary underline underline-offset-4'
const items = [
  ['Check your travel documents', <>
    <p>Start with the <a className={link} href="https://travel.state.gov/en/passports/apply/adults.html">in-person passport process</a>. A limited U.S. online DS-11 pilot offers routine processing only for eligible adults in the U.S. or its territories.</p>
    <p>It covers some former holders of a fully valid passport who cannot renew with DS-82 and some first-time applicants with a Certificate of Naturalization. Review the <a className={link} href="https://travel.state.gov/en/newsroom/passports/2026/state-department-launches-pilot-to-expand-online-u-s--passport-a.html">State Department criteria</a>, then ask for “Get a passport” at <a className={link} href="https://america.gov/">America.gov</a>.</p>
    <p>For eligible visa-exempt travelers to South Korea, the temporary K-ETA exemption continues through December 31, 2027 (Korea time), including U.S. passport holders. Check your nationality and travel purpose against the <a className={link} href="https://www.k-eta.go.kr/portal/board/viewboarddetail.do?bbsSn=332884&amp;locale=EN&amp;tmpltNm=notice">Korean immigration notice</a> and <a className={link} href="https://www.mofa.go.kr/us-hagatna-en/brd/m_5521/view.do?seq=761718">Korean consular confirmation</a>. The exemption is not a visa or entry guarantee. Eligible travelers can still pay for optional K-ETA approval to avoid a separate arrival card; otherwise check the applicable arrival-card requirements.</p>
  </>],
  ['Review U.S. entry and boarding rules', <>
    <p>The <a className={link} href="https://www.cdc.gov/port-health/legal-authorities/evdorder.html">December 10 CDC entry order</a> covered certain foreign nationals present in the Democratic Republic of the Congo (DRC), Uganda or South Sudan in the prior 21 days. Its stated duration was 30 days. Check the order for exceptions and updates.</p>
    <p>Everyone boarding a flight to the U.S. from another country, including U.S. citizens, must also sign an <a className={link} href="https://www.cdc.gov/port-health/legal-authorities/attestation-order.html">air boarding attestation</a> unless CDC has exempted them. It states that you have not been in the DRC in the previous 21 days, and airport connections there count. Your airline collects it before boarding.</p>
    <p>The <a className={link} href="https://www.govinfo.gov/content/pkg/FR-2026-12-22/html/2026-26019.htm">current order</a> runs through March 18, 2027 at 11:59 p.m. Eastern. CDC can change or end it sooner, so check before flying.</p>
  </>],
  ['Check your operating airline’s power-bank rules', <>
    <p>For Singapore Airlines and Scoot flights from January 1, 2027, the <a className={link} href="https://www.singaporeair.com/ko_KR/kr/corporate/newsroom/newsalert-listing/advisory-on-the-carriage-of-power-banks-on-board-sia-flights-/">December 28 airline advisory</a> limits passengers to two power banks of no more than 100 Wh each. Keep them in cabin baggage only, accessible in the seat-back pocket or under the seat rather than overhead. Do not recharge them or use them to charge devices during the flight. Banks above 100 Wh are not permitted, even with prior approval.</p>
    <p>This is an operating-carrier rule, not a change to PackRight’s U.S. domestic baggage-fee estimate. Other carriers may differ; check the <a className={link} href="https://www.faa.gov/hazmat/packsafe/airline-passengers-and-batteries">FAA battery guidance</a> for U.S. travel and each operating carrier’s rules before packing.</p>
  </>],
  ['Check your power bank and hand warmer models', <>
    <p>Read the label on your HALO Lipstick Power Bank. CPSC recall 27-131 covers these models due to a risk of overheating and fire.</p>
    <ul className="grid grid-cols-2 sm:grid-cols-4 gap-1 text-xs font-mono">{models.map(m => <li key={m}>{m}</li>)}</ul>
    <p>If the model matches, stop using it immediately. Follow <a className={link} href={recall}>CPSC’s free replacement and disposal instructions</a>.</p>
    <p>CLAM Rechargeable Hand Warmers, model OC-H01, are also recalled due to a risk of overheating and fire (CPSC recall 27-153). The model number is on the underside. Stop using them and follow the <a className={link} href={handWarmerRecall}>refund or store credit instructions</a>. This recall covers that model only.</p>
    <p>Check other products with <a className={link} href="https://www.cpsc.gov/Recalls">CPSC</a>.</p>
  </>],
] as const

export default function DepartureChecklist() {
  const [done, setDone] = useState<boolean[]>(() => items.map(() => false))
  return (
    <div className="glass-panel p-5 sm:p-6 scroll-mt-32" id="departure-checklist" role="region" aria-labelledby="departure-title">
      <div className="flex flex-wrap gap-2 justify-between items-center">
        <h2 className="text-xl font-bold text-white" id="departure-title">Before you fly</h2>
        <span className="text-sm text-sky-200" role="status">{done.filter(Boolean).length} of {items.length} reviewed</span>
      </div>
      <p className="text-xs text-text-muted mt-2 mb-3">Last updated: 2026-12-29. Recheck official guidance before departure. Checkmarks clear on reload.</p>
      {items.map(([title, body], i) => (
        <div key={title} className="flex items-start gap-2 border-t border-white/10">
          <label className="flex justify-center items-center min-w-11 min-h-12 cursor-pointer">
            <input type="checkbox" className="w-5 h-5 accent-sky-400" checked={done[i]} aria-label={'Reviewed: ' + title}
              onChange={() => setDone(prev => prev.map((v, k) => k === i ? !v : v))} />
          </label>
          <details className="flex-1 min-w-0">
            <summary className="py-3 cursor-pointer font-medium text-white">{title}</summary>
            <div className="space-y-3 text-sm leading-relaxed text-text-muted pb-4">{body}</div>
          </details>
        </div>
      ))}
    </div>
  )
}
