/**
 * Salary structure for the Generate Offer Letter page — v4 ("Wages").
 *
 * Transcribed from Salary_Calculator_MW_v4_Wages.xlsx (HRMS_BACKEND root), sheet
 * "Salary Calculator". Cell references below are that sheet's so the two can be
 * diffed line by line. Verified against its own "Test Cases" sheet (19 cases).
 *
 * WHAT CHANGED FROM v3 (Salary_Calculator_MW_v3_Basic50.xlsx)
 *   - WAGES = GROSS + BONUS, and Basic is 50% of WAGES (was 50% of gross).
 *     Solved for Basic that is gross / divisor, the divisor depending on the
 *     bonus type: STAT 2 - p, CTC 2 / (1 + p), NO 2.
 *   - The effective bonus type is decided FIRST, from the STAT-basis basic (or
 *     the MW if higher): <= 21,000 -> STAT, else the type that was picked.
 *   - Bonus band: when the bonus is not STAT, Basic is at least 21,001. Between
 *     gross ~40,250 and 42,002 no Basic meets both rules, so Basic = 21,001 and
 *     there is no bonus.
 *   - Unchanged: MW floor and block, HRA = SA, EPF, ESIC, gratuity, PF EMP.
 *
 *   INPUTS   G4  calculateFrom  'GROSS' | 'INHAND'
 *            G5  gross          monthly, when calculateFrom = GROSS
 *            G6  inHand         monthly, when calculateFrom = INHAND
 *            G7  bonusType      'NO' | 'STAT' | 'CTC'  (user's choice)
 *            G8  bonusPercent   p = 0.083333
 *            G12 minWage        the store's MW, 0 when the store is unknown
 *
 *   G16 DIVISOR (STAT)   = 2 - p
 *   G14 DIVISOR (CHOSEN) = IF(G7=STAT, 2-p, IF(G7=CTC, 2/(1+p), 2))
 *   G15 EFF. BONUS TYPE  = IF(MAX(IF(GROSS, G5/G16, G6/(G16-12%)), G12) <= 21000, STAT, G7)
 *   C7  BASIC (50% WAGES)= IF(G15=STAT, IF(GROSS, G5/G16, G6/(G16-12%)),
 *                             IF(GROSS, G5/G14, MIN(G6/(G14-12%), (G6+3000)/G14)))
 *   C8  BASIC (FINAL)    = MAX(C7, G12, IF(G15=STAT, 0, 21001))
 *   G13 TARGET GROSS     = IF(GROSS, G5, G6 + MIN(C8*12%, 3000))
 *   C9  HRA              = MAX(G13 - C8, 0) / 2
 *   C10 SA               = same as HRA
 *   C11 GROSS            = C8 + C9 + C10
 *   C12 EPF              = MIN(C8 * 13%, 3250)
 *   C13 ESIC             = IF(C11 <= 21000, C11 * 3.25%, 0)
 *   C14 BONUS            = IF(G15=STAT, C8*p, IF(G15=CTC, 2*C8*p/(1+p), 0))
 *   C15 GRATUITY         = C8 * 4.81%
 *   C16 TOTAL BENEFITS   = C12 + C13 + C14 + C15
 *   C17 CTC              = C16 + C11
 *   C19 PF EMP           = MIN(C8 * 12%, 3000)
 *   C20 IN-HAND          = C11 - C19
 *   G17 MW CHECK         = no MW -> "Enter a valid store code"; G13 < MW -> below MW
 *                          (blocked); C7 < MW -> raised to MW; C8 > C7 -> bonus band; else OK
 *
 * Raising Basic to MW can push the resulting gross ABOVE the gross that was typed
 * in (test case 10: 18,000 at a store whose MW is 18,456 gives gross 18,456 with
 * HRA and SA at zero) -- that case is blocked as below the minimum wage.
 */

export const BONUS_TYPES = [
  { value: 'NO', label: 'No Bonus' },
  { value: 'STAT', label: 'Statutory Bonus' },
  { value: 'CTC', label: 'Bonus in CTC' },
]

export const CALCULATE_FROM = [
  { value: 'GROSS', label: 'Gross' },
  { value: 'INHAND', label: 'In-Hand' },
]

/** G8. 8.3333% — one twelfth, the statutory minimum bonus rate. */
export const DEFAULT_BONUS_PERCENT = 0.083333

/** G14. Basic is this share of gross before the minimum-wage floor applies. */
export const BASIC_PCT_OF_GROSS = 0.5

/** ESIC applies at or below this monthly gross (C13). */
export const ESIC_GROSS_LIMIT = 21000

/** At or below this STAT-basis basic the bonus is always statutory (G15). */
export const STAT_BONUS_BASIC_LIMIT = 21000

/** When the bonus is not statutory, Basic is at least this (C8, the "bonus band"). */
export const NON_STAT_MIN_BASIC = 21001

/** EPF is 13% of Basic, never more than this (C12). */
export const EPF_CAP = 3250

/** Employee PF is 12% of Basic, never more than this (C19). */
export const PF_EMPLOYEE_CAP = 3000

/**
 * PF caps per rule. NEW is the sheet's (C12 / C19). OLD is the previous rule, PF on a
 * ₹15,000 wage ceiling: employee ₹1,800 (12%), employer ₹1,950 (13%). Default NEW.
 */
export const PF_RULES = {
  NEW: {
    label: 'Current rule (Employee ₹3,000 / Employer ₹3,250)',
    employeeCap: PF_EMPLOYEE_CAP,
    employerCap: EPF_CAP,
  },
  OLD: {
    label: 'Previous rule (Employee ₹1,800 / Employer ₹1,950)',
    employeeCap: 1800,
    employerCap: 1950,
  },
}

const num = (v) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^0-9.-]/g, ''))
  return Number.isFinite(n) ? n : 0
}

const r0 = (n) => Math.round(Number.isFinite(n) ? n : 0)

/**
 * @param {object} input
 * @param {'GROSS'|'INHAND'} input.calculateFrom
 * @param {number} input.gross        monthly, when calculateFrom = GROSS
 * @param {number} input.inHand       monthly, when calculateFrom = INHAND
 * @param {'NO'|'STAT'|'CTC'} input.bonusType
 * @param {number} input.bonusPercent as a fraction, e.g. 0.083333
 * @param {number} input.minWage      the store's minimum wage; 0 = store unknown
 * @param {'NEW'|'OLD'} input.pfRule  PF caps, see PF_RULES
 */
export function calculateOfferSalary({
  calculateFrom = 'GROSS',
  gross = 0,
  inHand = 0,
  bonusType = 'NO',
  bonusPercent = DEFAULT_BONUS_PERCENT,
  minWage = 0,
  pfRule = 'NEW',
} = {}) {
  const rule = PF_RULES[pfRule] ? pfRule : 'NEW'
  const { employeeCap, employerCap } = PF_RULES[rule]
  const p = num(bonusPercent)
  const mw = num(minWage)
  const from = calculateFrom === 'INHAND' ? 'INHAND' : 'GROSS'
  const chosenBonusType = ['NO', 'STAT', 'CTC'].includes(bonusType) ? bonusType : 'NO'

  const grossIn = num(gross)
  const inHandIn = num(inHand)
  const entered = from === 'GROSS' ? grossIn : inHandIn

  // G16 / G14 — Basic = 50% of (gross + bonus), solved for Basic.
  const divStat = 2 - p
  const divChosen = chosenBonusType === 'STAT' ? 2 - p : chosenBonusType === 'CTC' ? 2 / (1 + p) : 2
  const safeDiv = (a, d) => (d > 0 ? a / d : 0)

  // G15 — decided before Basic, from the STAT-basis basic (or the MW if higher).
  const statBasis = from === 'GROSS' ? safeDiv(grossIn, divStat) : safeDiv(inHandIn, divStat - 0.12)
  const effectiveBonusType =
    entered > 0 && Math.max(statBasis, mw) <= STAT_BONUS_BASIC_LIMIT ? 'STAT' : chosenBonusType

  // C7 — 50% of wages, before the minimum-wage floor
  let basicRule
  if (rule === 'OLD') {
    // Previous structure: Basic is a plain 50% of GROSS whatever the bonus (gross 73,800 ->
    // Basic 36,900, as V41797's earlier letter), so gratuity is 4.81% of that Basic.
    // In-hand: gross = in-hand + employee PF (6% of gross, at most the cap).
    const oldGross =
      from === 'GROSS' ? grossIn : Math.min(safeDiv(inHandIn, 0.94), inHandIn + employeeCap)
    basicRule = oldGross / 2
  } else if (effectiveBonusType === 'STAT') {
    basicRule = statBasis
  } else if (from === 'GROSS') {
    basicRule = safeDiv(grossIn, divChosen)
  } else {
    basicRule = Math.min(
      safeDiv(inHandIn, divChosen - 0.12),
      safeDiv(inHandIn + employeeCap, divChosen),
    )
  }

  // C8 — raised to the store MW, and to 21,001 when the bonus is not statutory.
  // Only when something was entered: an empty form must not produce a salary out
  // of the floors alone.
  const basic =
    entered > 0
      ? Math.max(basicRule, mw, effectiveBonusType === 'STAT' || rule === 'OLD' ? 0 : NON_STAT_MIN_BASIC)
      : 0

  const pfEmployee = Math.min(basic * 0.12, employeeCap)

  // G13 — the gross we are aiming at. In in-hand mode it is the in-hand plus
  // the employee PF that will be deducted from it.
  const targetGross = from === 'GROSS' ? grossIn : inHandIn + pfEmployee

  const hra = Math.max(targetGross - basic, 0) / 2
  const specialAllowance = hra
  const grossMonthly = basic + hra + specialAllowance

  const epf = Math.min(basic * 0.13, employerCap)
  const esic = grossMonthly <= ESIC_GROSS_LIMIT ? grossMonthly * 0.0325 : 0

  let bonus = 0
  // Previous structure: bonus is one month's gross a year (gross / 12), as the older offer
  // letter screens did -- gross 73,800 -> 6,150 (V41797).
  if (rule === 'OLD') bonus = effectiveBonusType === 'NO' ? 0 : grossMonthly / 12
  else if (effectiveBonusType === 'STAT') bonus = basic * p
  else if (effectiveBonusType === 'CTC') bonus = (2 * basic * p) / (1 + p)

  const gratuity = basic * 0.0481
  const totalBenefits = epf + esic + bonus + gratuity
  const ctc = grossMonthly + totalBenefits
  const inHandMonthly = grossMonthly - pfEmployee

  const monthly = {
    basic,
    hra,
    specialAllowance,
    gross: grossMonthly,
    epf,
    esic,
    bonus,
    gratuity,
    totalBenefits,
    ctc,
    pfEmployee,
    inHand: inHandMonthly,
  }

  // Round for display, with SA absorbing the rounding so the printed parts always
  // add up to the printed gross; rounding each independently leaves them a rupee
  // out whenever basic is not whole. Unrounded figures stay on `raw`.
  const round = (obj) => {
    const out = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, r0(v)]))
    out.specialAllowance = out.gross - out.basic - out.hra
    out.totalBenefits = out.epf + out.esic + out.bonus + out.gratuity
    out.ctc = out.gross + out.totalBenefits
    out.inHand = out.gross - out.pfEmployee
    return out
  }

  // P.A is the printed P.M times 12, so the two columns always agree (gratuity 1,775 -> 21,300,
  // not 21,299 from the unrounded 1,774.89).
  const monthlyRounded = round(monthly)
  const yearly = Object.fromEntries(Object.entries(monthlyRounded).map(([k, v]) => [k, v * 12]))

  // The sheet's MW CHECK (G17).
  let mwStatus = 'OK'
  let mwMessage = 'OK - Basic above MW'
  if (mw <= 0) {
    mwStatus = 'NO_STORE'
    mwMessage = 'Enter a valid store code'
  } else if (entered > 0 && targetGross < mw) {
    mwStatus = 'BELOW_MW'
    mwMessage = 'GROSS BELOW MIN WAGE - not allowed'
  } else if (entered > 0 && basicRule < mw) {
    mwStatus = 'RAISED_TO_MW'
    mwMessage = 'Basic raised to MW'
  } else if (entered > 0 && basic > basicRule + 0.005) {
    mwStatus = 'BONUS_BAND'
    mwMessage = 'Basic set to 21,001 (bonus band)'
  }

  return {
    monthly: monthlyRounded,
    yearly,
    raw: { monthly, yearly },
    meta: {
      minWage: mw,
      basicBeforeFloor: r0(basicRule),
      basicRaisedToMW: entered > 0 && basicRule < mw && mw > 0,
      targetGross: r0(targetGross),
      enteredAmount: entered,
      calculateFrom: from,
      chosenBonusType,
      effectiveBonusType,
      bonusForcedToStat: effectiveBonusType !== chosenBonusType,
      bonusPercent: p,
      // v4: Basic as a share of WAGES (gross + bonus) -- the sheet's "Basic % of wages"
      wages: grossMonthly + bonus,
      basicShare: grossMonthly + bonus > 0 ? basic / (grossMonthly + bonus) : 0,
      basicSetToBonusBand: mwStatus === 'BONUS_BAND',
      esicApplicable: grossMonthly > 0 && grossMonthly <= ESIC_GROSS_LIMIT,
      pfRule: rule,
      epfCap: employerCap,
      pfEmployeeCap: employeeCap,
      epfCapped: basic * 0.13 > employerCap,
      pfEmployeeCapped: basic * 0.12 > employeeCap,
      mwStatus,
      mwMessage,
      // The offer cannot be issued in this state.
      blocked: mwStatus === 'BELOW_MW',
    },
  }
}

/** Rows for the breakup table — the shape the offer-letter template renders. */
export function buildBreakupRows(result) {
  if (!result) return []
  const { monthly, yearly } = result
  const rows = [
    ['Basic Pay', 'basic'],
    ['House Rent Allowances', 'hra'],
    ['Special Allowances', 'specialAllowance'],
    ['Gross Salary', 'gross'],
    ['EPF', 'epf'],
    ['ESIC', 'esic'],
    ['BONUS/Ex-Gratia', 'bonus'],
    ['Gratuity', 'gratuity'],
    ['Gross Benefits', 'totalBenefits'],
    ['CTC', 'ctc'],
  ]
  return rows.map(([particulars, key], i) => ({
    key: String(i + 1),
    particulars,
    amountPM: monthly[key],
    amountPA: yearly[key],
  }))
}
