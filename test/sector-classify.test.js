import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySector, SECTOR_CLASSIFIER_CONSTANTS } from '../sector-classifier.js';
import { SECTORS, SECTOR_BY_ID, articleSectors, matchesSector, primarySpecificSector } from '../assets/news-sectors.js';

const CORPUS = [
  // Healthcare
  { id: 'hospital-ransom', title: 'LockBit ransomware attack disrupts regional hospital network', summary: 'Patient records may have been accessed during the outage.', expected: ['healthcare'] },
  { id: 'hipaa-breach', title: 'Dental clinic group reports HIPAA breach exposing patient data', summary: 'Notification letters were sent to affected individuals.', expected: ['healthcare'] },
  { id: 'medical-devices', title: 'Critical flaw found in connected medical devices at health systems', summary: 'Hospitals advised to segment clinical networks.', expected: ['healthcare'] },
  { id: 'pharma-espionage', title: 'Espionage group targets pharmaceutical and biotech research labs', summary: 'Intellectual property theft detected.', expected: ['healthcare'] },
  { id: 'health-insurer', title: 'Major health insurer discloses data breach affecting members', summary: 'Protected health information was exposed.', expected: ['healthcare'] },
  { id: 'cancer-center', title: 'Cancer center restores systems after cyberattack', summary: 'EHR access returned for clinicians.', expected: ['healthcare'] },

  // Finance
  { id: 'credit-union', title: 'Credit union warns customers after online banking intrusion', summary: 'Fraudulent wire transfer attempts were blocked.', expected: ['finance'] },
  { id: 'payment-proc', title: 'Payment processor breach exposes payment card data', summary: 'PCI-DSS investigators were brought in.', expected: ['finance'] },
  { id: 'crypto-exchange', title: 'Cryptocurrency exchange halts withdrawals after hot wallet theft', summary: 'Fintech security teams trace stolen funds.', expected: ['finance'] },
  { id: 'banking-trojan', title: 'New banking trojan targets mobile banking apps across Europe', summary: 'Financial institutions alerted to overlay attacks.', expected: ['finance'] },
  { id: 'brokerage-ato', title: 'Brokerage firm mitigates credential stuffing on Wall Street accounts', summary: 'Hedge fund portals added hardware MFA.', expected: ['finance'] },
  { id: 'insurer-breach', title: 'National insurance company investigates ransomware incident', summary: 'Insurer confirmed policy files were encrypted.', expected: ['finance'] },

  // Government
  { id: 'fceb-bod', title: 'CISA issues binding operational directive for federal agencies', summary: 'FCEB networks must remediate edge devices within 14 days.', expected: ['government'] },
  { id: 'city-gov', title: 'City government takes municipal portals offline after cyber incident', summary: 'County government offices remain operational.', expected: ['government'] },
  { id: 'defense-dib', title: 'Nation-state actors target defense industrial base contractors', summary: 'Department of Defense urged stronger zero trust controls.', expected: ['government'] },
  { id: 'election-sec', title: 'State government hardens election systems ahead of primaries', summary: 'Public sector IT teams completed tabletop drills.', expected: ['government'] },
  { id: 'gcc-high', title: 'Microsoft Entra ID expands passkey baselines for GCC High', summary: 'FedRAMP government cloud tenants receive new controls.', expected: ['government'] },
  { id: 'police-dept', title: 'Police department recovers from ransomware attack on records system', summary: 'Law enforcement agencies shared indicators.', expected: ['government'] },

  // Critical infrastructure
  { id: 'water-scada', title: 'CISA ICS advisory flags critical SCADA flaw in water utilities', summary: 'Water treatment facilities should isolate OT controllers.', expected: ['critical-infra'] },
  { id: 'power-grid', title: 'Threat group probes electric utility substations and power grid', summary: 'Energy sector operators reviewed operational technology defenses.', expected: ['critical-infra'] },
  { id: 'oil-pipeline', title: 'Pipeline operator isolates industrial control systems after intrusion', summary: 'Oil and gas deliveries continued without disruption.', expected: ['critical-infra'] },
  { id: 'telecom-carrier', title: 'Mobile carrier investigates intrusion into telecommunications core', summary: 'Wireless carrier rotated network credentials.', expected: ['critical-infra'] },
  { id: 'aviation-airport', title: 'Major airline and airport ground systems disrupted by cyberattack', summary: 'Aviation operations resumed after manual fallback.', expected: ['critical-infra'] },
  { id: 'maritime-port', title: 'Port authority restores maritime shipping port scheduling systems', summary: 'Railroad freight transfers resumed.', expected: ['critical-infra'] },

  // Private sector
  { id: 'retail-chain', title: 'National retail chain discloses customer data theft after intrusion', summary: 'E-commerce checkout pages were not affected.', expected: ['private'] },
  { id: 'law-firm', title: 'International law firm faces extortion after client files leaked', summary: 'Corporate network access was revoked.', expected: ['private'] },
  { id: 'hotel-chain', title: 'Global hotel chain investigates hospitality booking system breach', summary: 'Restaurant chain franchisees were unaffected.', expected: ['private'] },
  { id: 'automaker', title: 'Major automaker halts assembly lines after cyber incident', summary: 'Automotive suppliers paused EDI feeds.', expected: ['private'] },
  { id: 'logistics-smb', title: 'Logistics company and accounting firm warn SMB clients of phishing', summary: 'Private sector defenders shared IOCs.', expected: ['private'] },

  // Cross-sector (horizontal tech, generic CVEs, publisher neutrality, 3+ collapse)
  { id: 'chrome-0day', title: 'Chrome zero-day under active exploitation receives emergency patch', summary: 'Google urged all browser users to update immediately.', expected: ['cross-sector'] },
  { id: 'cisa-generic-kev', title: 'CISA adds Ivanti VPN vulnerability to KEV catalog', summary: 'Organizations should apply vendor patches promptly.', expected: ['cross-sector'] },
  { id: 'ms-message-center', title: 'MC123456 — Admin center conditional access reporting update', summary: 'Message Center preview of a tenant setting change.', expected: ['cross-sector'] },
  { id: 'k8s-posture', title: 'Kubernetes admission controller bypass in multi-tenant AWS clusters', summary: 'Cloud posture teams should review RBAC bindings.', expected: ['cross-sector'] },
  { id: 'lockbit-builder', title: 'LockBit 4.0 malware builder leaked on underground forums', summary: 'Researchers analyzed the trojan and encryption routines.', expected: ['cross-sector'] },
  { id: 'multi-3-collapse', title: 'Ransomware report tracks surge across hospitals, banks, and municipal agencies', summary: 'Healthcare, financial institutions, and local government saw record extortion.', expected: ['cross-sector'] },

  // Multi-sector pairs (2 verticals within pair ratio)
  { id: 'sec-fines-bank', title: 'SEC fines regional bank after payment processor breach', summary: 'Financial institution failed to disclose the incident.', expected: ['finance', 'government'] },
  { id: 'public-private', title: 'White House launches public-private cyber defense initiative for private sector', summary: 'Federal agencies and commercial enterprises will share telemetry.', expected: ['private', 'government'] },

  // Private subordination (regulated vertical drops private)
  { id: 'private-hospital-sub', title: 'Regional hospital network and private sector vendors respond to breach', summary: 'Patient records at the healthcare provider were impacted.', expected: ['healthcare'] },

  // False-positive unigram traps
  { id: 'trap-memory-bank', title: 'Rowhammer flaw flips bits in DDR5 memory bank', summary: 'Hardware researchers published a proof of concept.', expected: ['cross-sector'] },
  { id: 'trap-security-clinic', title: 'Open-source security clinic publishes state of cloud security report', summary: 'Annual survey of engineering teams.', expected: ['cross-sector'] },
];

test('sector classifier golden corpus matches expected sectors across all verticals and traps', () => {
  assert.ok(CORPUS.length >= 35, 'corpus has at least 35 representative stories');
  for (const story of CORPUS) {
    const result = classifySector(story);
    assert.deepEqual(result.sectors, story.expected, `${story.id}: ${story.title}`);
    assert.ok(result.sectorScore >= 0 && result.sectorScore <= 1, `${story.id} sectorScore bounds`);
    if (result.sectors[0] === 'cross-sector') {
      assert.equal(result.sectorScore, 0, `${story.id} cross-sector score is 0`);
    } else {
      assert.ok(result.sectorScore > 0, `${story.id} specific sector has positive score`);
    }
  }
});

test('sector classifier uses RSS categories when title/summary are sparse', () => {
  const result = classifySector({
    title: 'Weekly breach roundup',
    summary: 'Summary of recent disclosures.',
    rssCategories: ['Healthcare', 'HIPAA'],
  });
  assert.deepEqual(result.sectors, ['healthcare']);
  assert.ok(SECTOR_CLASSIFIER_CONSTANTS.SECTOR_THRESHOLD > 0);
});

test('news-sectors helpers normalize missing/invalid sectors and expose primarySpecificSector', () => {
  assert.equal(SECTORS.length, 7);
  assert.ok(SECTOR_BY_ID.has('critical-infra'));
  assert.deepEqual(articleSectors({}), ['cross-sector']);
  assert.deepEqual(articleSectors({ sectors: ['bad', 'all'] }), ['cross-sector']);
  assert.deepEqual(articleSectors({ sectors: ['healthcare', 'government', 'healthcare'] }), ['healthcare', 'government']);
  assert.equal(matchesSector({ sectors: ['healthcare', 'government'] }, 'government'), true);
  assert.equal(matchesSector({ sectors: ['healthcare'] }, 'finance'), false);
  assert.equal(matchesSector({}, 'cross-sector'), true);
  assert.equal(matchesSector({}, 'all'), true);
  assert.equal(primarySpecificSector({ sectors: ['cross-sector'] }), null);
  assert.equal(primarySpecificSector({ sectors: ['healthcare', 'government'] }).id, 'healthcare');
});
