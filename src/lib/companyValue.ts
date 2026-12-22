import { cleanCompanyName } from '../types';

export type ValueTier =
  | 'mega'      // >= $500B
  | 'large'     // $50B - $499B
  | 'mid'       // $5B - $49B
  | 'growth'    // $0.5B - $4.9B
  | 'institute' // Premier university / research lab / major govt program
  | 'vc'        // YC / VC-backed startup
  | 'private'   // Unlisted / unknown private company
  | 'generic'   // Generic board name / stealth placeholder
  | 'ngo';      // Small NGO / charity / local foundation

export interface CompanyValueInfo {
  /** Monotonic sort score (higher = higher opportunity value / market cap). */
  score: number;
  /** Approximate market cap / valuation in USD billions, if known. */
  marketCapB: number | null;
  /** Compact badge label for UI (empty for plain unlisted companies to avoid clutter). */
  badge: string;
  /** Detailed tooltip text explaining the ranking. */
  tooltip: string;
  /** Bucketed tier for styling. */
  tier: ValueTier;
  /** Canonical company/org name if matched. */
  matchedName: string | null;
}

interface ValuationEntry {
  name: string;
  capB: number;
  aliases?: string[];
  /** True for private companies whose figure is estimated valuation rather than public market cap. */
  isPrivate?: boolean;
  /** Set when using an unambiguous multi-char substring/word match in role text on generic boards. */
  allowRoleMatch?: boolean;
}

/**
 * Curated approximate market cap / valuation dataset in USD billions.
 * Covers major global public tech, semiconductor, AI labs, finance, consulting,
 * Indian IT/enterprises, and private unicorns so sorting works instantly with zero API latency.
 */
const COMPANY_VALUATIONS: ValuationEntry[] = [
  // Mega-cap ($500B+)
  { name: 'NVIDIA', capB: 3400, aliases: ['nvidia corporation', 'nvidia corp', 'nvda'], allowRoleMatch: true },
  { name: 'Apple', capB: 3350, aliases: ['apple inc', 'aapl'], allowRoleMatch: true },
  { name: 'Microsoft', capB: 3150, aliases: ['microsoft corporation', 'microsoft corp', 'msft', 'github'], allowRoleMatch: true },
  { name: 'Amazon', capB: 2250, aliases: ['amazon.com', 'aws', 'amazon web services', 'amzn'], allowRoleMatch: true },
  { name: 'Alphabet (Google)', capB: 2150, aliases: ['google', 'alphabet', 'google deepmind', 'deepmind', 'youtube', 'waymo', 'google cloud', 'googl', 'goog'], allowRoleMatch: true },
  { name: 'Meta', capB: 1550, aliases: ['meta platforms', 'facebook', 'instagram', 'whatsapp', 'oculus', 'meta ai'] },
  { name: 'TSMC', capB: 1000, aliases: ['taiwan semiconductor', 'taiwan semiconductor manufacturing'] },
  { name: 'Broadcom', capB: 980, aliases: ['broadcom inc', 'vmware', 'avgo'], allowRoleMatch: true },
  { name: 'Berkshire Hathaway', capB: 980, aliases: ['berkshire'] },
  { name: 'Tesla', capB: 950, aliases: ['tesla motors', 'tesla inc', 'tsla'], allowRoleMatch: true },
  { name: 'Eli Lilly', capB: 820, aliases: ['lilly'] },
  { name: 'Walmart', capB: 740, aliases: ['walmart global tech', 'walmart labs', 'walmart inc', 'wmt'], allowRoleMatch: true },
  { name: 'JPMorgan Chase', capB: 680, aliases: ['jpmorgan', 'jp morgan', 'j.p. morgan', 'chase', 'jpm'], allowRoleMatch: true },
  { name: 'Visa', capB: 620, aliases: ['visa inc'] },
  { name: 'Mastercard', capB: 490, aliases: ['mastercard inc'] },
  { name: 'Tencent', capB: 530, aliases: ['tencent holdings'] },
  { name: 'Oracle', capB: 510, aliases: ['oracle corporation', 'oracle corp', 'orcl'], allowRoleMatch: true },

  // Large-cap ($50B - $499B)
  { name: 'Netflix', capB: 410, aliases: ['netflix inc', 'nflx'], allowRoleMatch: true },
  { name: 'SpaceX', capB: 350, aliases: ['space exploration technologies', 'starlink'], isPrivate: true, allowRoleMatch: true },
  { name: 'Samsung', capB: 330, aliases: ['samsung electronics', 'samsung research', 'samsung r&d'], allowRoleMatch: true },
  { name: 'Johnson & Johnson', capB: 370, aliases: ['j&j'] },
  { name: 'Procter & Gamble', capB: 390, aliases: ['p&g'] },
  { name: 'Bank of America', capB: 340, aliases: ['bofa', 'merrill lynch'], allowRoleMatch: true },
  { name: 'ASML', capB: 310, aliases: ['asml holding'], allowRoleMatch: true },
  { name: 'OpenAI', capB: 300, aliases: ['open ai'], isPrivate: true, allowRoleMatch: true },
  { name: 'ByteDance', capB: 300, aliases: ['tiktok'], isPrivate: true, allowRoleMatch: true },
  { name: 'Salesforce', capB: 295, aliases: ['salesforce inc', 'slack', 'tableau', 'mulesoft', 'crm'], allowRoleMatch: true },
  { name: 'SAP', capB: 290, aliases: ['sap se', 'sap labs'] },
  { name: 'Alibaba', capB: 260, aliases: ['alibaba group', 'ant group'], allowRoleMatch: true },
  { name: 'Cisco', capB: 245, aliases: ['cisco systems', 'splunk'], allowRoleMatch: true },
  { name: 'Palantir', capB: 235, aliases: ['palantir technologies', 'pltr'], allowRoleMatch: true },
  { name: 'Reliance Industries', capB: 230, aliases: ['reliance', 'jio', 'jio platforms', 'ril'] },
  { name: 'Accenture', capB: 225, aliases: ['accenture plc', 'accenture india'], allowRoleMatch: true },
  { name: 'AMD', capB: 220, aliases: ['advanced micro devices'], allowRoleMatch: true },
  { name: 'IBM', capB: 215, aliases: ['ibm research', 'red hat', 'international business machines'] },
  { name: 'ServiceNow', capB: 210, aliases: ['service now'], allowRoleMatch: true },
  { name: 'GE Aerospace', capB: 210, aliases: ['general electric', 'ge vernova', 'ge healthcare'] },
  { name: 'Adobe', capB: 205, aliases: ['adobe systems', 'adobe inc', 'adbe'], allowRoleMatch: true },
  { name: 'Qualcomm', capB: 195, aliases: ['qualcomm inc', 'qcom'], allowRoleMatch: true },
  { name: 'Intuit', capB: 185, aliases: ['intuit inc', 'mailchimp', 'credit karma'], allowRoleMatch: true },
  { name: 'Morgan Stanley', capB: 195, aliases: ['morgan stanley india'], allowRoleMatch: true },
  { name: 'Goldman Sachs', capB: 180, aliases: ['goldman'], allowRoleMatch: true },
  { name: 'Siemens', capB: 180, aliases: ['siemens ag', 'siemens healthineers', 'siemens energy'], allowRoleMatch: true },
  { name: 'HDFC Bank', capB: 175, aliases: ['hdfc'] },
  { name: 'Texas Instruments', capB: 175, aliases: ['ti'] },
  { name: 'HSBC', capB: 170, aliases: ['hsbc holdings'] },
  { name: 'TCS', capB: 168, aliases: ['tata consultancy services', 'tata consultancy'] },
  { name: 'Booking Holdings', capB: 165, aliases: ['booking.com', 'priceline', 'agoda', 'kayak'] },
  { name: 'Uber', capB: 162, aliases: ['uber technologies', 'uber eats'], allowRoleMatch: true },
  { name: 'BlackRock', capB: 158, aliases: ['blackrock inc', 'aladdin'], allowRoleMatch: true },
  { name: 'Applied Materials', capB: 155, aliases: ['amat'], allowRoleMatch: true },
  { name: 'Arm', capB: 152, aliases: ['arm holdings', 'arm ltd'] },
  { name: 'American Express', capB: 190, aliases: ['amex'] },
  { name: 'Schneider Electric', capB: 150, aliases: ['schneider'] },
  { name: 'Honeywell', capB: 145, aliases: ['honeywell international', 'honeywell aerospace'], allowRoleMatch: true },
  { name: 'Shopify', capB: 140, aliases: ['shopify inc'], allowRoleMatch: true },
  { name: 'Arista Networks', capB: 138, aliases: ['arista'], allowRoleMatch: true },
  { name: 'Citigroup', capB: 135, aliases: ['citi', 'citibank'] },
  { name: 'Boeing', capB: 130, aliases: ['boeing company'], allowRoleMatch: true },
  { name: 'Sony', capB: 128, aliases: ['sony interactive', 'playstation', 'sony research'], allowRoleMatch: true },
  { name: 'Lockheed Martin', capB: 125, aliases: ['lockheed'], allowRoleMatch: true },
  { name: 'Palo Alto Networks', capB: 122, aliases: ['panw'], allowRoleMatch: true },
  { name: 'Spotify', capB: 118, aliases: ['spotify technology'], allowRoleMatch: true },
  { name: 'ICICI Bank', capB: 115, aliases: ['icici'] },
  { name: 'Bharti Airtel', capB: 118, aliases: ['airtel'] },
  { name: 'Automatic Data Processing', capB: 115, aliases: ['adp'] },
  { name: 'Micron Technology', capB: 112, aliases: ['micron'], allowRoleMatch: true },
  { name: 'Lam Research', capB: 108, aliases: ['lam research corp'], allowRoleMatch: true },
  { name: 'Intel', capB: 105, aliases: ['intel corporation', 'intel corp', 'mobileye'], allowRoleMatch: true },
  { name: 'Airbus', capB: 112, aliases: ['airbus defence'], allowRoleMatch: true },
  { name: 'Dell Technologies', capB: 102, aliases: ['dell', 'dell inc'] },
  { name: 'Analog Devices', capB: 108, aliases: ['adi'] },
  { name: 'KLA', capB: 98, aliases: ['kla corporation', 'kla-tencor', 'kla corp'] },
  { name: 'CrowdStrike', capB: 96, aliases: ['crowdstrike holdings'], allowRoleMatch: true },
  { name: 'Stripe', capB: 92, aliases: ['stripe inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'PayPal', capB: 88, aliases: ['paypal holdings', 'venmo', 'braintree'], allowRoleMatch: true },
  { name: 'MercadoLibre', capB: 95, aliases: ['mercadopago'] },
  { name: 'Airbnb', capB: 86, aliases: ['airbnb inc'], allowRoleMatch: true },
  { name: 'Infosys', capB: 85, aliases: ['infosys limited', 'infosys ltd'], allowRoleMatch: true },
  { name: 'DoorDash', capB: 82, aliases: ['doordash inc'], allowRoleMatch: true },
  { name: 'State Bank of India', capB: 82, aliases: ['sbi'] },
  { name: 'UBS', capB: 100, aliases: ['ubs group', 'credit suisse'] },
  { name: 'Bosch', capB: 75, aliases: ['robert bosch', 'bosch global software'], isPrivate: true, allowRoleMatch: true },
  { name: 'Deutsche Bank', capB: 68, aliases: ['deutsche bank ag'] },
  { name: 'Workday', capB: 70, aliases: ['workday inc'], allowRoleMatch: true },
  { name: 'Capital One', capB: 72, aliases: ['capital one financial'], allowRoleMatch: true },
  { name: 'Cadence Design Systems', capB: 78, aliases: ['cadence'], allowRoleMatch: true },
  { name: 'Synopsys', capB: 76, aliases: ['synopsys inc'], allowRoleMatch: true },
  { name: 'Nintendo', capB: 74, aliases: ['nintendo co'], allowRoleMatch: true },
  { name: 'Marvell Technology', capB: 76, aliases: ['marvell'], allowRoleMatch: true },
  { name: 'Fortinet', capB: 74, aliases: ['fortinet inc'], allowRoleMatch: true },
  { name: 'Anthropic', capB: 62, aliases: ['anthropic pbc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Databricks', capB: 62, aliases: ['databricks inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Atlassian', capB: 60, aliases: ['atlassian corp', 'jira', 'trello', 'loom'], allowRoleMatch: true },
  { name: 'Coinbase', capB: 65, aliases: ['coinbase global'], allowRoleMatch: true },
  { name: 'Block', capB: 54, aliases: ['square', 'cash app', 'afterpay'] },
  { name: 'Snowflake', capB: 56, aliases: ['snowflake inc'], allowRoleMatch: true },
  { name: 'Autodesk', capB: 60, aliases: ['autodesk inc'], allowRoleMatch: true },
  { name: 'HCLTech', capB: 56, aliases: ['hcl technologies', 'hcl tech', 'hcl'] },
  { name: 'Larsen & Toubro', capB: 58, aliases: ['l&t', 'l&t technology services', 'ltimindtree'] },
  { name: 'Barclays', capB: 56, aliases: ['barclays bank'] },
  { name: 'Deloitte', capB: 67, aliases: ['deloitte consulting', 'deloitte usi', 'deloitte india'], isPrivate: true },
  { name: 'PwC', capB: 55, aliases: ['pricewaterhousecoopers'], isPrivate: true },
  { name: 'EY', capB: 51, aliases: ['ernst & young', 'ernst and young'], isPrivate: true },
  { name: 'xAI', capB: 50, aliases: ['x.ai'], isPrivate: true },
  { name: 'NXP Semiconductors', capB: 55, aliases: ['nxp'], allowRoleMatch: true },
  { name: 'Roper Technologies', capB: 60 },
  { name: 'Motorola Solutions', capB: 75, aliases: ['motorola'] },

  // Mid/Large-cap & Major Unicorns ($5B - $49B)
  { name: 'Cummins', capB: 48, aliases: ['cummins inc', 'cummins india'], allowRoleMatch: true },
  { name: 'Datadog', capB: 47, aliases: ['datadog inc'], allowRoleMatch: true },
  { name: 'Robinhood', capB: 45, aliases: ['robinhood markets'], allowRoleMatch: true },
  { name: 'Cloudflare', capB: 44, aliases: ['cloudflare inc'], allowRoleMatch: true },
  { name: 'Roblox', capB: 42, aliases: ['roblox corp'], allowRoleMatch: true },
  { name: 'Electronic Arts', capB: 40, aliases: ['ea games', 'ea sports'] },
  { name: 'Cognizant', capB: 40, aliases: ['cognizant technology solutions', 'cts'], allowRoleMatch: true },
  { name: 'S&P Global', capB: 155, aliases: ['spglobal'] },
  { name: 'Moody\'s', capB: 85, aliases: ['moodys'] },
  { name: 'Bloomberg', capB: 60, aliases: ['bloomberg lp'], isPrivate: true, allowRoleMatch: true },
  { name: 'Revolut', capB: 45, aliases: ['revolut ltd'], isPrivate: true, allowRoleMatch: true },
  { name: 'Canva', capB: 32, aliases: ['canva pty'], isPrivate: true, allowRoleMatch: true },
  { name: 'Wipro', capB: 34, aliases: ['wipro limited', 'wipro ltd'], allowRoleMatch: true },
  { name: 'Capgemini', capB: 31, aliases: ['capgemini engineering', 'capgemini india'], allowRoleMatch: true },
  { name: 'KPMG', capB: 38, aliases: ['kpmg india', 'kpmg global'], isPrivate: true },
  { name: 'Flipkart', capB: 36, aliases: ['flipkart internet'], isPrivate: true, allowRoleMatch: true },
  { name: 'HubSpot', capB: 35, aliases: ['hubspot inc'], allowRoleMatch: true },
  { name: 'Reddit', capB: 30, aliases: ['reddit inc'], allowRoleMatch: true },
  { name: 'Take-Two Interactive', capB: 34, aliases: ['rockstar games', '2k games'] },
  { name: 'Western Digital', capB: 28, aliases: ['wdc', 'sandisk'] },
  { name: 'Hewlett Packard Enterprise', capB: 29, aliases: ['hpe', 'hp enterprise', 'aruba networks'] },
  { name: 'HP', capB: 33, aliases: ['hp inc', 'hewlett packard'] },
  { name: 'Seagate', capB: 24, aliases: ['seagate technology'] },
  { name: 'Zomato / Eternal', capB: 26, aliases: ['zomato', 'eternal', 'blinkit'], allowRoleMatch: true },
  { name: 'Zoom', capB: 25, aliases: ['zoom video communications'], allowRoleMatch: true },
  { name: 'Pinterest', capB: 24, aliases: ['pinterest inc'], allowRoleMatch: true },
  { name: 'Nokia', capB: 24, aliases: ['nokia bell labs', 'bell labs'], allowRoleMatch: true },
  { name: 'Ericsson', capB: 28, aliases: ['ericsson ab'], allowRoleMatch: true },
  { name: 'Broadridge', capB: 27 },
  { name: 'Epic Games', capB: 23, aliases: ['unreal engine'], isPrivate: true, allowRoleMatch: true },
  { name: 'MongoDB', capB: 22, aliases: ['mongodb inc'], allowRoleMatch: true },
  { name: 'CoreWeave', capB: 23, aliases: ['coreweave inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Snap', capB: 20, aliases: ['snap inc', 'snapchat'] },
  { name: 'Twilio', capB: 20, aliases: ['twilio inc'], allowRoleMatch: true },
  { name: 'DocuSign', capB: 19, aliases: ['docusign inc'], allowRoleMatch: true },
  { name: 'Okta', capB: 18, aliases: ['okta inc'], allowRoleMatch: true },
  { name: 'NetApp', capB: 24, aliases: ['netapp inc'], allowRoleMatch: true },
  { name: 'Tech Mahindra', capB: 19, aliases: ['techmahindra'] },
  { name: 'Expedia', capB: 24, aliases: ['expedia group', 'vrbo'] },
  { name: 'Akamai', capB: 15, aliases: ['akamai technologies'], allowRoleMatch: true },
  { name: 'Duolingo', capB: 15, aliases: ['duolingo inc'], allowRoleMatch: true },
  { name: 'Swiggy', capB: 14, aliases: ['swiggy ltd'], allowRoleMatch: true },
  { name: 'Scale AI', capB: 14, aliases: ['scale.ai'], isPrivate: true, allowRoleMatch: true },
  { name: 'GitLab', capB: 13, aliases: ['gitlab inc'], allowRoleMatch: true },
  { name: 'Figma', capB: 13, aliases: ['figma inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Rippling', capB: 13, aliases: ['rippling inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'PhonePe', capB: 12, aliases: ['phonepe pvt'], isPrivate: true, allowRoleMatch: true },
  { name: 'Zoho', capB: 12, aliases: ['zoho corp', 'zoho corporation'], isPrivate: true, allowRoleMatch: true },
  { name: 'Notion', capB: 10, aliases: ['notion labs'], isPrivate: true, allowRoleMatch: true },
  { name: 'Nomura', capB: 19, aliases: ['nomura holdings'] },
  { name: 'EPAM Systems', capB: 14, aliases: ['epam'] },
  { name: 'GlobalFoundries', capB: 22, aliases: ['gf'] },
  { name: 'STMicroelectronics', capB: 25, aliases: ['stmicro'] },
  { name: 'Infineon', capB: 44, aliases: ['infineon technologies'] },
  { name: 'Valve', capB: 10, aliases: ['valve corporation', 'steam'], isPrivate: true },
  { name: 'Discord', capB: 10, aliases: ['discord inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'McKinsey & Company', capB: 16, aliases: ['mckinsey'], isPrivate: true, allowRoleMatch: true },
  { name: 'BCG', capB: 13, aliases: ['boston consulting group', 'bcg x'], isPrivate: true },
  { name: 'Bain & Company', capB: 9, aliases: ['bain', 'bain capability network'], isPrivate: true },
  { name: 'Elastic', capB: 11, aliases: ['elasticsearch'], allowRoleMatch: true },
  { name: 'Confluent', capB: 10, aliases: ['confluent inc'], allowRoleMatch: true },
  { name: 'Perplexity AI', capB: 9, aliases: ['perplexity'], isPrivate: true, allowRoleMatch: true },
  { name: 'Ramp', capB: 8, aliases: ['ramp financial'], isPrivate: true },
  { name: 'Razorpay', capB: 7.5, aliases: ['razorpay software'], isPrivate: true, allowRoleMatch: true },
  { name: 'Meesho', capB: 5, aliases: ['meesho inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Genpact', capB: 8.5, aliases: ['genpact india', 'genpact headstrong'], allowRoleMatch: true },
  { name: 'Wayfair', capB: 6 },
  { name: 'Lyft', capB: 6, aliases: ['lyft inc'], allowRoleMatch: true },
  { name: 'Unity', capB: 9, aliases: ['unity technologies'], allowRoleMatch: true },
  { name: 'Mistral AI', capB: 6, aliases: ['mistral'], isPrivate: true, allowRoleMatch: true },
  { name: 'Character.AI', capB: 5, aliases: ['character ai'], isPrivate: true },
  { name: 'Dropbox', capB: 9, aliases: ['dropbox inc'], allowRoleMatch: true },
  { name: 'Box', capB: 5, aliases: ['box inc'] },
  { name: 'Paytm', capB: 6.5, aliases: ['one97 communications', 'one97'] },
  { name: 'Nykaa', capB: 6.5, aliases: ['fsn e-commerce'] },
  { name: 'PolicyBazaar', capB: 9, aliases: ['pb fintech'] },
  { name: 'Cred', capB: 6.4, aliases: ['dreamplug technologies'], isPrivate: true },
  { name: 'Zerodha', capB: 5, aliases: ['zerodha broking'], isPrivate: true, allowRoleMatch: true },
  { name: 'Freshworks', capB: 5, aliases: ['freshworks inc'], allowRoleMatch: true },
  { name: 'Boston Dynamics', capB: 5, aliases: ['hyundai robotics'], isPrivate: true, allowRoleMatch: true },
  { name: 'Postman', capB: 5.6, aliases: ['postman inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Hugging Face', capB: 4.5, aliases: ['huggingface'], isPrivate: true, allowRoleMatch: true },
  { name: 'BrowserStack', capB: 4, aliases: ['browserstack software'], isPrivate: true, allowRoleMatch: true },
  { name: 'Vercel', capB: 3.3, aliases: ['vercel inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Supabase', capB: 2, aliases: ['supabase inc'], isPrivate: true, allowRoleMatch: true },
  { name: 'Groww', capB: 3, aliases: ['nextbillion technology'], isPrivate: true, allowRoleMatch: true },
  { name: 'Dream11', capB: 8, aliases: ['dream sports'], isPrivate: true },
  { name: 'Zepto', capB: 5, aliases: ['kiranakart'], isPrivate: true, allowRoleMatch: true },
  { name: 'Ola', capB: 4.5, aliases: ['ola electric', 'krutrim', 'ani technologies'] },
  { name: 'Cohere', capB: 5.5, aliases: ['cohere ai'], isPrivate: true, allowRoleMatch: true },
  { name: 'Together AI', capB: 3.3, aliases: ['together.ai'], isPrivate: true, allowRoleMatch: true },
  { name: 'Cursor / Anysphere', capB: 9, aliases: ['anysphere', 'cursor'], isPrivate: true },
  { name: 'ElevenLabs', capB: 3.3, aliases: ['eleven labs'], isPrivate: true, allowRoleMatch: true },
  { name: 'Weights & Biases', capB: 1.7, aliases: ['wandb'], isPrivate: true },
  { name: 'Linear', capB: 1.2, aliases: ['linear orbit'], isPrivate: true },
  { name: 'InMobi', capB: 2.5, aliases: ['glance'], isPrivate: true },
  { name: 'MakeMyTrip', capB: 11, aliases: ['makemytrip india', 'mmt', 'goibibo'] },
  { name: 'DXC Technology', capB: 4, aliases: ['dxc'] },
  { name: 'Thoughtworks', capB: 1.2, aliases: ['thoughtworks technologies'] },
  { name: 'Coursera', capB: 1.4, aliases: ['coursera inc'], allowRoleMatch: true },
  { name: 'Udemy', capB: 1.3, aliases: ['udemy inc'] },
  { name: 'Upwork', capB: 2 },
  { name: 'Fiverr', capB: 1.2 },
  { name: 'Chegg', capB: 0.5 },
];

// De-duplicate entries by canonical lowercase name (keeps highest capB if duplicated above)
const EXACT_COMPANY_MAP = new Map<string, ValuationEntry>();
const ROLE_MATCH_ENTRIES: Array<{ entry: ValuationEntry; regex: RegExp }> = [];

function normalizeLookupKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[®™©]/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9&+.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripCorporateSuffixes(key: string): string {
  return key
    .replace(
      /\b(private limited|pvt\.?\s*ltd\.?|limited|ltd\.?|incorporated|inc\.?|corporation|corp\.?|company|co\.?|llc|llp|plc|gmbh|ag|sa|se|nv|bv|pty\.?\s*ltd\.?|india|global|technologies|technology|software|solutions|labs|group|holdings|systems|platforms|services|international)\b/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

for (const entry of COMPANY_VALUATIONS) {
  const keys = [entry.name, ...(entry.aliases || [])];
  for (const k of keys) {
    const norm = normalizeLookupKey(k);
    if (!norm) continue;
    const prev = EXACT_COMPANY_MAP.get(norm);
    if (!prev || entry.capB > prev.capB) {
      EXACT_COMPANY_MAP.set(norm, entry);
    }
    const stripped = stripCorporateSuffixes(norm);
    if (stripped && stripped.length >= 2) {
      const prevS = EXACT_COMPANY_MAP.get(stripped);
      if (!prevS || entry.capB > prevS.capB) {
        EXACT_COMPANY_MAP.set(stripped, entry);
      }
    }
  }
  if (entry.allowRoleMatch) {
    const escapedTerms = [entry.name, ...(entry.aliases || [])]
      .map((t) => normalizeLookupKey(t))
      .filter((t) => t.length >= 4 && !/^(meta|visa|uber|snap|ramp|zoom|box|citi|bain|dell|sony|ebay|epic|cred|line|wise)$/.test(t))
      .sort((a, b) => b.length - a.length)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (escapedTerms.length > 0) {
      ROLE_MATCH_ENTRIES.push({
        entry,
        regex: new RegExp(`\\b(${escapedTerms.join('|')})\\b`, 'i'),
      });
    }
  }
}

// Sort role-match entries highest market cap first so e.g. "Google Cloud" beats smaller matches
ROLE_MATCH_ENTRIES.sort((a, b) => b.entry.capB - a.entry.capB);

const GENERIC_BOARD_RE =
  /^(unknown|n\/a|none|cutshort|wellfound|angellist|linkedin|indeed|naukri|internshala|web rss|devpost|devfolio|unstop|mlh|prosple|prosple india|prosple indonesia|myinternships\.in|yc work at a startup|y combinator's work at a startup|work at a startup|stealth startup|stealth|confidential|multiple|various|remote|hiring)$/i;

const TOP_GLOBAL_INSTITUTE_RE =
  /\b(mit|massachusetts institute of technology|stanford|harvard|berkeley|uc berkeley|cmu|carnegie mellon|oxford|cambridge|eth zurich|epfl|caltech|princeton|columbia university|cornell|yale|university of toronto|waterloo|imperial college|nus|national university of singapore|ntu|nanyang technological|max planck|cern|nasa|sciences po|inria|alan turing institute|brookhaven|argonne|fermilab)\b/i;

const PREMIER_NATIONAL_INSTITUTE_RE =
  /\b(iisc|indian institute of science|iit\b|indian institute of technology|iiit\b|indian institute of information technology|nit\b|national institute of technology|bits pilani|isro|drdo|tifr|isi kolkata|csir|barc|aiims|iim\b|meity|ministry of electronics|digital india|prime minister internship|pm internship|aicte|google summer of code|gsoc|linux foundation|cncf|apache software foundation|mozilla|wikimedia|gates foundation)\b/i;

const YC_VC_RE =
  /\b(y combinator|yc\s*[wfs]\d{2}|yc\b|work at a startup|a16z|sequoia|series [b-f]|backed by|techstars|accel|lightspeed|antler|peak xv)\b/i;

const SMALL_NGO_RE =
  /\b(foundation|charitable|charity|trust|pathshala|seva|ngo|social welfare|youth empowerment|helping hands|animal rescue|animal welfare|behind tails|women first|queens of change|nayepankh|inamigos|pledge india|basti ki)\b/i;

export function formatMarketCap(capB: number): string {
  if (capB >= 1000) {
    const t = capB / 1000;
    return `~$${t >= 10 ? t.toFixed(0) : t.toFixed(1)}T`;
  }
  if (capB >= 10) {
    return `~$${Math.round(capB)}B`;
  }
  if (capB >= 1) {
    return `~$${capB.toFixed(1).replace(/\.0$/, '')}B`;
  }
  return `~$${Math.round(capB * 1000)}M`;
}

function tierFromCap(capB: number): ValueTier {
  if (capB >= 500) return 'mega';
  if (capB >= 50) return 'large';
  if (capB >= 5) return 'mid';
  return 'growth';
}

function buildEntryResult(entry: ValuationEntry): CompanyValueInfo {
  const badge = formatMarketCap(entry.capB);
  const label = entry.isPrivate ? 'Est. valuation' : 'Est. market cap';
  return {
    score: 100_000 + entry.capB,
    marketCapB: entry.capB,
    badge,
    tooltip: `${entry.name} · ${label} ${badge}`,
    tier: tierFromCap(entry.capB),
    matchedName: entry.name,
  };
}

function lookupExactCompany(raw: string): ValuationEntry | null {
  const norm = normalizeLookupKey(raw);
  if (!norm || GENERIC_BOARD_RE.test(norm)) return null;

  const exact = EXACT_COMPANY_MAP.get(norm);
  if (exact) return exact;

  const stripped = stripCorporateSuffixes(norm);
  if (stripped && stripped.length >= 2) {
    const byStripped = EXACT_COMPANY_MAP.get(stripped);
    if (byStripped) return byStripped;
  }

  // Handle patterns like "Google India - Cloud" or "Amazon | SDE Team"
  const splitParts = raw.split(/\s*(?:\||—|–| - |\/|:)\s*/).map((p) => p.trim()).filter(Boolean);
  if (splitParts.length > 1) {
    for (const part of splitParts) {
      const pNorm = normalizeLookupKey(part);
      const hit = EXACT_COMPANY_MAP.get(pNorm) || EXACT_COMPANY_MAP.get(stripCorporateSuffixes(pNorm));
      if (hit) return hit;
    }
  }

  return null;
}

export function getCompanyValueInfo(row: {
  company?: string;
  source?: string;
  role?: string;
  summary?: string;
  reason?: string;
}): CompanyValueInfo {
  const cleanedCompany = cleanCompanyName(row.company || '');
  const companyNorm = normalizeLookupKey(cleanedCompany);
  const isGenericBoard = !companyNorm || GENERIC_BOARD_RE.test(companyNorm);

  // 1. Direct exact company lookup (highest accuracy)
  const direct = lookupExactCompany(cleanedCompany);
  if (direct) return buildEntryResult(direct);

  // 2. Top Global / Premier National research institutes & govt programs (check company first)
  const companyHay = `${cleanedCompany}`;
  if (TOP_GLOBAL_INSTITUTE_RE.test(companyHay)) {
    return {
      score: 100_025,
      marketCapB: null,
      badge: 'Top Inst.',
      tooltip: `${cleanedCompany} · Top global university / research lab`,
      tier: 'institute',
      matchedName: cleanedCompany,
    };
  }
  if (PREMIER_NATIONAL_INSTITUTE_RE.test(companyHay)) {
    return {
      score: 100_008,
      marketCapB: null,
      badge: 'Premier',
      tooltip: `${cleanedCompany} · Premier institute / government program`,
      tier: 'institute',
      matchedName: cleanedCompany,
    };
  }

  // 3. When company is a generic board / aggregator / hackathon platform, check role & summary for big sponsors/employers
  const roleHay = `${row.role || ''} ${row.summary || ''}`.trim();
  if (isGenericBoard && roleHay) {
    for (const { entry, regex } of ROLE_MATCH_ENTRIES) {
      if (regex.test(roleHay)) {
        return buildEntryResult(entry);
      }
    }
    if (TOP_GLOBAL_INSTITUTE_RE.test(roleHay)) {
      return {
        score: 100_025,
        marketCapB: null,
        badge: 'Top Inst.',
        tooltip: 'Associated with a top global university / research lab',
        tier: 'institute',
        matchedName: null,
      };
    }
    if (PREMIER_NATIONAL_INSTITUTE_RE.test(roleHay)) {
      return {
        score: 100_008,
        marketCapB: null,
        badge: 'Premier',
        tooltip: 'Associated with a premier institute / government program',
        tier: 'institute',
        matchedName: null,
      };
    }
  }

  // 4. YC / VC-backed startup signal
  const fullHay = `${cleanedCompany} ${row.source || ''} ${row.reason || ''} ${row.summary || ''}`;
  if (YC_VC_RE.test(fullHay)) {
    return {
      score: 50_000,
      marketCapB: null,
      badge: 'VC / YC',
      tooltip: 'Venture-backed / Y Combinator startup',
      tier: 'vc',
      matchedName: null,
    };
  }

  // 5. Small NGO / charity / local foundation (pushed below private tech companies)
  if (SMALL_NGO_RE.test(cleanedCompany) && !PREMIER_NATIONAL_INSTITUTE_RE.test(cleanedCompany)) {
    return {
      score: 1_000,
      marketCapB: null,
      badge: '',
      tooltip: 'NGO / foundation (no market cap)',
      tier: 'ngo',
      matchedName: null,
    };
  }

  // 6. Generic board or stealth placeholder with no recognized company
  if (isGenericBoard) {
    return {
      score: 10_000,
      marketCapB: null,
      badge: '',
      tooltip: 'Company not listed (generic board / stealth)',
      tier: 'generic',
      matchedName: null,
    };
  }

  // 7. Standard unlisted private / small company
  return {
    score: 20_000,
    marketCapB: null,
    badge: '',
    tooltip: 'Unlisted company (market cap unavailable)',
    tier: 'private',
    matchedName: null,
  };
}

export function getValueBadgeClass(tier: ValueTier): string {
  switch (tier) {
    case 'mega':
      return 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]';
    case 'large':
      return 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]';
    case 'mid':
      return 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E]';
    case 'growth':
      return 'bg-[#F8FAFC] border-[#CBD5E1] text-[#334155]';
    case 'institute':
      return 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]';
    case 'vc':
      return 'bg-[#F5F3FF] border-[#DDD6FE] text-[#6D28D9]';
    default:
      return '';
  }
}
