// Deterministic weighted phrase classifier for industry sectors.
// Uses only existing RSS fields (title, summary, rssCategories); publisher names never auto-assign a vertical.

const TITLE_WEIGHT = 1;
const RSS_WEIGHT = 0.6;
const SUMMARY_WEIGHT = 0.35;
const SECTOR_THRESHOLD = 0.55;
const PAIR_RATIO = 0.65;
const MAX_SECTORS = 2;

const SPECIFIC_SECTORS = ['healthcare', 'finance', 'government', 'critical-infra', 'private'];
const REGULATED_SECTORS = new Set(['healthcare', 'finance', 'government', 'critical-infra']);

function escapeRe(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePhrase(phrase) {
  const escaped = escapeRe(phrase).replace(/\\ /g, '\\s+');
  const bounded = /^[a-z0-9]+(?:[/-][a-z0-9]+)?$/i.test(phrase);
  return new RegExp(bounded ? `\\b${escaped}\\b` : escaped, 'i');
}

function phrases(entries) {
  return entries.map(entry => {
    const [phrase, weight = 1] = Array.isArray(entry) ? entry : [entry, 1];
    return { phrase, weight, re: compilePhrase(phrase) };
  });
}

// Multi-word and domain-specific phrases avoid unigram traps like "memory bank" or "security clinic".
const SECTOR_PHRASES = {
  healthcare: phrases([
    ['healthcare provider', 1.35],
    ['healthcare providers', 1.35],
    ['healthcare organization', 1.3],
    ['healthcare system', 1.3],
    ['health system', 1.3],
    ['hospital network', 1.35],
    ['regional hospital', 1.35],
    ['medical center', 1.25],
    ['patient records', 1.3],
    ['patient data', 1.25],
    ['protected health information', 1.3],
    ['medical device', 1.25],
    ['medical devices', 1.25],
    ['health insurer', 1.3],
    ['health plan', 1.15],
    ['dental clinic', 1.25],
    ['cancer center', 1.25],
    ['pharmaceutical', 1.15],
    ['healthcare', 1.2],
    ['health care', 1.15],
    ['hospital', 1.15],
    ['hospitals', 1.15],
    ['hipaa', 1.3],
    ['pharma', 1.1],
    ['biotech', 1.05],
    ['ehr', 1.05],
    ['nhs', 1.1],
  ]),
  finance: phrases([
    ['financial institution', 1.35],
    ['financial institutions', 1.35],
    ['financial services', 1.3],
    ['payment processor', 1.35],
    ['payment gateway', 1.25],
    ['credit union', 1.35],
    ['regional bank', 1.35],
    ['commercial bank', 1.3],
    ['investment bank', 1.3],
    ['central bank', 1.3],
    ['crypto exchange', 1.3],
    ['cryptocurrency exchange', 1.3],
    ['banking trojan', 1.15],
    ['online banking', 1.25],
    ['mobile banking', 1.25],
    ['wire transfer', 1.15],
    ['credit card', 1.05],
    ['payment card', 1.15],
    ['pci-dss', 1.3],
    ['pci dss', 1.3],
    ['wall street', 1.15],
    ['hedge fund', 1.2],
    ['insurance company', 1.15],
    ['banks', 1.1],
    ['banking', 1.15],
    ['fintech', 1.25],
    ['brokerage', 1.2],
    ['finra', 1.25],
    ['swift', 1.05],
    ['insurer', 1.05],
  ]),
  government: phrases([
    ['federal agency', 1.35],
    ['federal agencies', 1.35],
    ['federal civilian', 1.3],
    ['state government', 1.35],
    ['local government', 1.35],
    ['city government', 1.35],
    ['county government', 1.35],
    ['public sector', 1.3],
    ['binding operational directive', 1.35],
    ['defense department', 1.3],
    ['department of defense', 1.3],
    ['defense industrial base', 1.3],
    ['defense contractor', 1.25],
    ['election system', 1.3],
    ['election systems', 1.3],
    ['police department', 1.25],
    ['law enforcement', 1.15],
    ['court system', 1.2],
    ['u.s. government', 1.3],
    ['us government', 1.3],
    ['uk government', 1.3],
    ['government agency', 1.3],
    ['government agencies', 1.3],
    ['government cloud', 1.25],
    ['gcc high', 1.3],
    ['white house', 1.2],
    ['municipality', 1.25],
    ['municipalities', 1.25],
    ['municipal', 1.15],
    ['pentagon', 1.25],
    ['military', 1.15],
    ['ministry', 1.15],
    ['parliament', 1.2],
    ['fedramp', 1.25],
    ['fceb', 1.3],
    ['dod', 1.15],
    ['sec', 1.15],
  ]),
  'critical-infra': phrases([
    ['critical infrastructure', 1.4],
    ['industrial control', 1.35],
    ['operational technology', 1.3],
    ['power grid', 1.35],
    ['electric utility', 1.35],
    ['electric grid', 1.35],
    ['water utility', 1.35],
    ['water utilities', 1.35],
    ['water treatment', 1.3],
    ['wastewater', 1.25],
    ['oil and gas', 1.3],
    ['energy sector', 1.3],
    ['energy company', 1.2],
    ['nuclear plant', 1.3],
    ['pipeline operator', 1.3],
    ['telecom carrier', 1.3],
    ['mobile carrier', 1.25],
    ['wireless carrier', 1.25],
    ['telecommunications', 1.25],
    ['port authority', 1.25],
    ['shipping port', 1.25],
    ['manufacturing plant', 1.25],
    ['railroad', 1.2],
    ['railway', 1.2],
    ['aviation', 1.2],
    ['airline', 1.2],
    ['airlines', 1.2],
    ['airport', 1.15],
    ['maritime', 1.2],
    ['substation', 1.25],
    ['scada', 1.35],
    ['ics', 1.15],
    ['telecom', 1.2],
    ['pipeline', 1.05],
  ]),
  private: phrases([
    ['private sector', 1.35],
    ['retail chain', 1.35],
    ['retail store', 1.25],
    ['retailer', 1.2],
    ['retailers', 1.2],
    ['hotel chain', 1.3],
    ['restaurant chain', 1.3],
    ['hospitality', 1.2],
    ['law firm', 1.35],
    ['law firms', 1.35],
    ['accounting firm', 1.3],
    ['media company', 1.25],
    ['entertainment company', 1.25],
    ['logistics company', 1.25],
    ['commercial enterprise', 1.25],
    ['corporate network', 1.15],
    ['fortune 500', 1.2],
    ['e-commerce', 1.15],
    ['ecommerce', 1.15],
    ['automaker', 1.25],
    ['automotive', 1.15],
    ['small business', 1.15],
    ['smb', 1.1],
  ]),
};

const PUBLIC_PRIVATE_RE = /\b(public[- ]private|government and private sector|private and public sector)\b/i;
const HEALTH_INSURER_RE = /\b(health insurer|health plan|medical insurance)\b/i;

function fieldText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function scoreField(text, sector) {
  if (!text) return 0;
  let score = 0;
  for (const { re, weight } of SECTOR_PHRASES[sector]) {
    if (re.test(text)) score += weight;
  }
  return score;
}

function normalizeScore(raw) {
  return Number(Math.min(1, Math.max(0, raw / 2.2)).toFixed(4));
}

export function classifySector({ title = '', summary = '', rssCategories = [] } = {}) {
  const titleText = fieldText(title);
  const summaryText = fieldText(summary);
  const rssText = fieldText(Array.isArray(rssCategories) ? rssCategories.join(' ') : rssCategories);
  const haystack = `${titleText} ${summaryText} ${rssText}`;

  const scores = Object.fromEntries(SPECIFIC_SECTORS.map(sector => [sector, 0]));
  for (const sector of SPECIFIC_SECTORS) {
    scores[sector] =
      scoreField(titleText, sector) * TITLE_WEIGHT
      + scoreField(rssText, sector) * RSS_WEIGHT
      + scoreField(summaryText, sector) * SUMMARY_WEIGHT;
  }

  // Health insurers belong in healthcare rather than double-scoring finance on "insurer".
  if (HEALTH_INSURER_RE.test(haystack) && scores.healthcare >= SECTOR_THRESHOLD) {
    scores.finance *= 0.4;
  }

  const qualifying = SPECIFIC_SECTORS
    .map(sector => [sector, scores[sector]])
    .filter(([, score]) => score >= SECTOR_THRESHOLD)
    .sort((a, b) => b[1] - a[1] || SPECIFIC_SECTORS.indexOf(a[0]) - SPECIFIC_SECTORS.indexOf(b[0]));

  if (!qualifying.length) {
    return { sectors: ['cross-sector'], sectorScore: 0 };
  }

  const hasRegulated = qualifying.some(([sector]) => REGULATED_SECTORS.has(sector));
  const allowPublicPrivate = PUBLIC_PRIVATE_RE.test(haystack);
  const filtered = hasRegulated && !allowPublicPrivate
    ? qualifying.filter(([sector]) => sector !== 'private')
    : qualifying;

  if (filtered.length > MAX_SECTORS) {
    return { sectors: ['cross-sector'], sectorScore: 0 };
  }

  const [winner, winnerRaw] = filtered[0];
  const selected = [winner];
  if (filtered.length === 2) {
    const [runnerUp, runnerUpRaw] = filtered[1];
    if (runnerUpRaw >= Math.min(winnerRaw * PAIR_RATIO, 1.15)) selected.push(runnerUp);
  }

  return { sectors: selected, sectorScore: normalizeScore(winnerRaw) };
}

export const SECTOR_CLASSIFIER_CONSTANTS = {
  SECTOR_THRESHOLD,
  PAIR_RATIO,
  MAX_SECTORS,
};
