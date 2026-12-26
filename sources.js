// Public endpoints verified 2026-09-08. See SOURCE-COVERAGE.md for discovery and exclusions.
// Canonical final URLs keep automatic redirects disabled. No user-provided URLs.
// Optional maxBytes raises the 3 MB body limit for one feed. On 2026-12-26 CISA sent 3.01 MB
// (30 full advisories) and MSRC sent 3.50 MB (a 90-day window); both change size every week.
// Optional category:"microsoft" is a source tag; cloud/identity/CVE wording still reclassifies the article.
export const FEEDS = Object.freeze([
  {
    "name": "BleepingComputer",
    "url": "https://www.bleepingcomputer.com/feed/"
  },
  {
    "name": "CSO Online",
    "url": "https://www.csoonline.com/feed/"
  },
  {
    "name": "Help Net Security",
    "url": "https://www.helpnetsecurity.com/feed/"
  },
  {
    "name": "Infosecurity Magazine",
    "url": "https://www.infosecurity-magazine.com/rss/news/"
  },
  {
    "name": "SecurityWeek",
    "url": "https://www.securityweek.com/feed/"
  },
  {
    "name": "Schneier on Security",
    "url": "https://www.schneier.com/feed/atom/"
  },
  {
    "name": "The Hacker News",
    "url": "https://feeds.feedburner.com/TheHackersNews"
  },
  {
    "name": "The Record",
    "url": "https://therecord.media/feed"
  },
  {
    "name": "Krebs on Security",
    "url": "https://krebsonsecurity.com/feed/"
  },
  {
    "name": "CyberScoop",
    "url": "https://cyberscoop.com/feed/"
  },
  {
    "name": "DataBreaches.net",
    "url": "https://databreaches.net/feed/"
  },
  {
    "name": "Dark Reading",
    "url": "https://www.darkreading.com/rss.xml"
  },
  {
    "name": "CISA Advisories",
    "url": "https://www.cisa.gov/cybersecurity-advisories/all.xml",
    "maxBytes": 10_000_000
  },
  {
    "name": "Microsoft Security Blog",
    "url": "https://www.microsoft.com/en-us/security/blog/feed/",
    "category": "microsoft"
  },
  {
    "name": "The Register Security",
    "url": "https://api.theregister.com/api/v1/article?orderBy=published&site_id=2&remapper=rss&query=tag:security"
  },
  {
    "name": "MSRC Security Update Guide",
    "url": "https://api.msrc.microsoft.com/update-guide/rss",
    "maxBytes": 10_000_000,
    "category": "microsoft"
  },
  {
    "name": "Defender for Cloud Blog",
    "url": "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=MicrosoftDefenderCloudBlog",
    "category": "microsoft"
  },
  {
    "name": "Sophos Blog (Naked Security successor)",
    "url": "https://www.sophos.com/en-us/blog/feed"
  },
  {
    "name": "Microsoft Entra Blog",
    "url": "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=microsoft-entra-blog",
    "category": "microsoft"
  },
  {
    "name": "Microsoft Security Community",
    "url": "https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=microsoft-security-blog",
    "category": "microsoft"
  },
  {
    "name": "MS Message Center",
    "url": "https://msmessagecenter.com/feed.xml",
    "category": "microsoft"
  },
  {
    "name": "Unit 42",
    "url": "https://unit42.paloaltonetworks.com/feed/"
  },
  {
    "name": "Palo Alto Networks Blog",
    "url": "https://www.paloaltonetworks.com/blog/feed/"
  },
  {
    "name": "TrustedSec",
    "url": "https://trustedsec.com/feed.rss"
  },
  {
    "name": "Malwarebytes",
    "url": "https://www.malwarebytes.com/blog/feed/index.xml"
  }
].map(Object.freeze));
