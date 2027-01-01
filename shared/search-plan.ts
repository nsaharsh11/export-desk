import type { SearchRequest } from './types';

const roleTerms = {
  retailer: ['retail store', 'stockist', 'product catalogue', 'specialty shop'],
  wholesaler_importer: ['import company', 'wholesale catalogue', 'bulk supplier', 'B2B wholesaler'],
  distributor: ['distributor', 'authorized dealers', 'distribution company', 'trade catalogue'],
  related_business: ['professional services using', 'workshops using', 'commercial venues using', 'industry associations using'],
  any: ['retail product catalogue', 'wholesale import company', 'specialty distributor', 'professional services using'],
};

const expansionTerms = [
  ['specialty businesses', 'trade supplier', 'industry directory', 'professional applications'],
  ['dealer directory', 'trade show exhibitors', 'vendor catalogue', 'commercial uses'],
];

export function planBuyerSearch(query: SearchRequest) {
  const role = query.buyerType ?? 'any';
  const place = [query.location, query.country].filter(Boolean).join(', ');
  const terms = roleTerms[role];
  const expansion = expansionTerms[(query.round ?? 0) - 1];
  return terms.map((intent, index) => {
    const related = role === 'related_business' || (role === 'any' && index === 3);
    return {
      related,
      text: [
        query.product,
        related && query.relatedTerms ? query.relatedTerms : intent,
        expansion?.[index],
        place,
      ].filter(Boolean).join(' '),
    };
  });
}
