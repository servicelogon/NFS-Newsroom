// Shared sector contract for the API, ingest classifier, and newsroom filters.
export const SECTORS = [
  { id: 'all', name: 'All sectors', description: 'Coverage across every sector.' },
  { id: 'healthcare', name: 'Healthcare', description: 'Hospitals, health systems, pharma, medical devices, and patient data.' },
  { id: 'finance', name: 'Finance', description: 'Banks, payment processors, fintech, brokerages, and financial services.' },
  { id: 'government', name: 'Government', description: 'Federal, state, and local agencies, defense, elections, and public-sector directives.' },
  { id: 'critical-infra', name: 'Critical infra', description: 'Energy, utilities, telecom, transportation, manufacturing, and OT/ICS systems.' },
  { id: 'private', name: 'Private sector', description: 'Commercial enterprises, retail, hospitality, legal, media, and corporate targets.' },
  { id: 'cross-sector', name: 'Cross-sector', description: 'Broad platform updates, horizontal CVEs, research, and multi-industry campaigns.' },
];

export const SECTOR_BY_ID = new Map(SECTORS.map(sector => [sector.id, sector]));
export const SPECIFIC_SECTOR_IDS = new Set(
  SECTORS.filter(sector => sector.id !== 'all' && sector.id !== 'cross-sector').map(sector => sector.id),
);

export function articleSectors(story) {
  const list = Array.isArray(story?.sectors)
    ? story.sectors.filter(id => id !== 'all' && SECTOR_BY_ID.has(id))
    : [];
  return list.length ? [...new Set(list)] : ['cross-sector'];
}

export function matchesSector(story, sector = 'all') {
  if (!sector || sector === 'all') return true;
  return articleSectors(story).includes(sector);
}

export function primarySpecificSector(story) {
  for (const id of articleSectors(story)) {
    if (SPECIFIC_SECTOR_IDS.has(id)) return SECTOR_BY_ID.get(id);
  }
  return null;
}
