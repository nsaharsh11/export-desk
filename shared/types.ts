export type MatchKind = 'direct' | 'related';

export type LocationStatus = 'confirmed' | 'uncertain';

export type BuyerTypeFilter =
  | 'any'
  | 'retailer'
  | 'wholesaler_importer'
  | 'distributor'
  | 'related_business';

export type EmailSyntaxStatus = 'valid' | 'invalid';

export type MailDomainStatus =
  | 'mx_found'
  | 'a_record_only'
  | 'no_mail_records'
  | 'lookup_failed'
  | 'not_checked';

export type ContactAvailability = 'snippet_contact' | 'contacts_checked' | 'website_only';

export interface EmailContact {
  email: string;
  sourceUrl: string;
  syntaxStatus: EmailSyntaxStatus;
  syntaxLabel: string;
  domainStatus: MailDomainStatus;
  domainDetail: string;
}

export interface PhoneContact {
  phone: string;
  sourceUrl: string;
}

export interface ManualResearchLink {
  label: string;
  description: string;
  url: string;
}

export interface SearchRequest {
  product: string;
  country: string;
  location?: string;
  buyerType?: BuyerTypeFilter;
  relatedTerms?: string;
  round?: number;
}

export interface TavilyRawResult {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
}

export interface PageAssessment {
  url: string;
  matchKind: MatchKind;
  status: 'supported' | 'needs_review' | 'unavailable';
  quote?: string;
}

export interface Prospect {
  id: string;
  dedupeKey: string;
  companyName: string;
  websiteUrl: string;
  websiteHost: string;
  sourceUrls: string[];
  matchKind: MatchKind;
  buyerTypeLabel: string;
  locationText: string;
  country: string;
  requestedLocation?: string;
  locationStatus: LocationStatus;
  locationNote: string;
  matchReason: string;
  evidenceSnippet: string;
  aiReview?: 'supported' | 'needs_review';
  pageAssessments?: PageAssessment[];
  evidenceRefreshedAt?: string;
  productQuery: string;
  checkedAt: string;
  contactAvailability: ContactAvailability;
  contactToken?: string;
  emails: EmailContact[];
  phones: PhoneContact[];
  contactPageUrl?: string;
  contactsCheckedAt?: string;
  contactDisclaimer?: string;
}

export type SearchSourceMode = 'direct_osm' | 'tavily' | 'tavily_keyless' | 'searxng' | 'serper';

export type SearchResponseStatus =
  | 'ok'
  | 'empty'
  | 'missing_key'
  | 'source_not_configured'
  | 'invalid_key'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'upstream_error'
  | 'invalid_request';

export interface SearchResponse {
  status: SearchResponseStatus;
  sourceMode?: SearchSourceMode;
  sourceLabel?: string;
  checkedAt: string;
  query: SearchRequest;
  directMatches: Prospect[];
  relatedProspects: Prospect[];
  warnings: string[];
  suggestions: string[];
  message?: string;
  retryAfterSec?: number;
  pagesFound?: number;
  canSearchMore?: boolean;
  manualLinks: ManualResearchLink[];
}

export interface ContactCheckRequest {
  contactToken: string;
  websiteUrl: string;
  sourceUrls: string[];
}

export type ContactCheckStatus =
  | 'ok'
  | 'no_public_contacts'
  | 'missing_key'
  | 'unauthorized_target'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'upstream_error'
  | 'invalid_request';

export interface ContactCheckResponse {
  status: ContactCheckStatus;
  checkedAt: string;
  websiteUrl: string;
  emails: EmailContact[];
  phones: PhoneContact[];
  contactPageUrl?: string;
  disclaimer: string;
  message?: string;
  retryAfterSec?: number;
}

export interface SavedBuyer extends Prospect {
  savedAt: string;
  updatedAt: string;
  notes: string;
}

export interface ExporterProfile {
  senderName: string;
  companyName: string;
  cityState: string;
  website: string;
  phone: string;
}

export interface OutreachDraft {
  id: string;
  buyerId: string;
  buyerName: string;
  websiteUrl: string;
  to: string;
  subject: string;
  body: string;
  lastAttachmentName?: string;
  updatedAt: string;
}

export type OutreachOutcome = 'sent' | 'failed' | 'uncertain';

export interface OutreachRecord {
  id: string;
  buyerId: string;
  buyerName: string;
  to: string;
  subject: string;
  attachmentName?: string;
  outcome: OutreachOutcome;
  gmailMessageId?: string;
  statusMessage: string;
  sentAt: string;
}

export interface SearchHistoryEntry {
  id: string;
  query: SearchRequest;
  sourceMode?: SearchSourceMode;
  sourceLabel?: string;
  checkedAt: string;
  status: SearchResponseStatus;
  directCount: number;
  relatedCount: number;
  directMatches: Prospect[];
  relatedProspects: Prospect[];
  warnings: string[];
  suggestions: string[];
  manualLinks: ManualResearchLink[];
}

export interface StorageStatus {
  mode: 'indexeddb' | 'memory_fallback';
  warning?: string;
}
