import { useState, type FormEvent } from 'react';
import type { BuyerTypeFilter, SearchRequest } from '../../shared/types';

interface SearchFormProps {
  initialQuery: SearchRequest;
  isSearching: boolean;
  onSubmit: (query: SearchRequest) => void;
}

const BUYER_TYPE_OPTIONS: Array<{ value: BuyerTypeFilter; label: string }> = [
  { value: 'any', label: 'Any buyer type' },
  { value: 'retailer', label: 'Retailers & stores' },
  { value: 'wholesaler_importer', label: 'Wholesalers & importers' },
  { value: 'distributor', label: 'Distributors & dealers' },
  { value: 'related_business', label: 'Related end-use' },
];

export function SearchForm({ initialQuery, isSearching, onSubmit }: SearchFormProps) {
  const [product, setProduct] = useState(initialQuery.product);
  const [country, setCountry] = useState(initialQuery.country);
  const [location, setLocation] = useState(initialQuery.location ?? '');
  const [buyerType, setBuyerType] = useState<BuyerTypeFilter>(initialQuery.buyerType ?? 'any');
  const [relatedTerms, setRelatedTerms] = useState(initialQuery.relatedTerms ?? '');
  const [showRefine, setShowRefine] = useState(Boolean(initialQuery.relatedTerms));
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const p = product.trim();
    const c = country.trim();
    if (p.length < 2) {
      setValidationError('Enter the product you want to export (at least 2 characters).');
      return;
    }
    if (c.length < 2) {
      setValidationError('Enter a destination country (at least 2 characters).');
      return;
    }
    setValidationError(null);
    onSubmit({
      product: p,
      country: c,
      ...(location.trim() ? { location: location.trim() } : {}),
      buyerType,
      ...(relatedTerms.trim() ? { relatedTerms: relatedTerms.trim() } : {}),
    });
  };

  return (
    <section aria-label="Live buyer search">
      <div className="mb-6">
        <h1 className="font-editorial text-[32px] font-medium leading-[1.12] tracking-[-0.02em] text-[#0C1B33] sm:text-[38px]">
          Find overseas buyers
        </h1>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-[#42526B]">
          Query live public storefronts, importers, and related businesses for any export product and market.
        </p>
      </div>

      {/* Single unified hairline-segmented search bar */}
      <form
        onSubmit={handleSubmit}
        className="border border-[#C6CBD4] bg-white"
      >
        <div className="grid grid-cols-1 divide-y divide-[#E2E0D8] lg:grid-cols-[1.4fr_1.1fr_0.9fr_0.9fr_auto] lg:divide-x lg:divide-y-0">
          <div className="px-3.5 py-2.5">
            <label
              htmlFor="search-product"
              className="font-meta block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]"
            >
              Product *
            </label>
            <input
              id="search-product"
              name="product"
              type="text"
              required
              value={product}
              onChange={(e) => setProduct(e.target.value)}
              placeholder="e.g., singing bowls, cotton totes"
              className="mt-0.5 w-full bg-transparent text-[14px] font-medium text-[#0C1B33] placeholder:font-normal placeholder:text-[#9AA5B4] focus:outline-none"
            />
          </div>

          <div className="px-3.5 py-2.5">
            <label
              htmlFor="search-country"
              className="font-meta block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]"
            >
              Country *
            </label>
            <input
              id="search-country"
              name="country"
              type="text"
              required
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              placeholder="United States, Germany"
              className="mt-0.5 w-full bg-transparent text-[14px] font-medium text-[#0C1B33] placeholder:font-normal placeholder:text-[#9AA5B4] focus:outline-none"
            />
          </div>

          <div className="px-3.5 py-2.5">
            <label
              htmlFor="search-location"
              className="font-meta block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]"
            >
              City / region
            </label>
            <input
              id="search-location"
              name="location"
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Houston"
              className="mt-0.5 w-full bg-transparent text-[14px] font-medium text-[#0C1B33] placeholder:font-normal placeholder:text-[#9AA5B4] focus:outline-none"
            />
          </div>

          <div className="px-3.5 py-2.5">
            <label
              htmlFor="search-buyer-type"
              className="font-meta block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]"
            >
              Buyer type
            </label>
            <select
              id="search-buyer-type"
              name="buyerType"
              value={buyerType}
              onChange={(e) => setBuyerType(e.target.value as BuyerTypeFilter)}
              className="mt-0.5 w-full cursor-pointer bg-transparent text-[14px] font-medium text-[#0C1B33] focus:outline-none"
            >
              {BUYER_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={isSearching}
            className="min-h-[48px] cursor-pointer bg-[#1752C8] px-6 text-[14px] font-semibold tracking-[-0.01em] text-white transition-colors hover:bg-[#1241A1] disabled:cursor-not-allowed disabled:bg-[#7A9DE0] lg:min-h-[60px]"
          >
            {isSearching ? 'Searching…' : 'Find buyers'}
          </button>
        </div>

        {showRefine && (
          <div className="border-t border-[#E2E0D8] bg-[#FAF9F6] px-3.5 py-2.5">
            <label
              htmlFor="search-related-terms"
              className="font-meta block text-[10px] font-medium uppercase tracking-[0.1em] text-[#6B788E]"
            >
              Related category terms (optional)
            </label>
            <input
              id="search-related-terms"
              name="relatedTerms"
              type="text"
              value={relatedTerms}
              onChange={(e) => setRelatedTerms(e.target.value)}
              placeholder="Comma-separated, e.g., wellness studio, yoga center, sound bath"
              className="mt-0.5 w-full max-w-xl bg-transparent text-[13px] text-[#0C1B33] placeholder:text-[#9AA5B4] focus:outline-none"
            />
          </div>
        )}
      </form>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowRefine((prev) => !prev)}
          aria-expanded={showRefine}
          className="cursor-pointer text-[12px] font-medium text-[#42526B] transition-colors hover:text-[#0C1B33]"
        >
          {showRefine ? '− Hide related terms' : '+ Refine related terms'}
        </button>
        <span className="font-meta text-[11px] text-[#6B788E]">
          Live lookup on submit · no account required
        </span>
      </div>

      {validationError && (
        <p
          role="alert"
          className="mt-3 border border-[#E2E0D8] border-l-2 border-l-red-700 bg-white px-3.5 py-2 text-[13px] text-red-900"
        >
          {validationError}
        </p>
      )}
    </section>
  );
}
