// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { handleSearchRequest, resetSearchGuardsForTests } from '../functions/api/search';
import type { MatchKind, SearchResponse } from '../shared/types';
import { ResultList } from '../src/components/ResultList';

const query = { product: 'singing bowls', country: 'United States', location: 'Houston' };

async function fixtureSearch(): Promise<SearchResponse> {
  resetSearchGuardsForTests();
  const products = Array.from({ length: 23 }, (_, index) => {
    const id = String(index + 1).padStart(2, '0');
    return {
      title: `Retailer ${id}`,
      url: `https://retailer-${id}.example/products/singing-bowls`,
      content: 'Our Houston store stocks brass singing bowls for sale.',
    };
  });
  const studios = Array.from({ length: 12 }, (_, index) => {
    const id = String(index + 1).padStart(2, '0');
    return {
      title: `Studio ${id}`,
      url: `https://studio-${id}.example/sessions`,
      content: 'Our Houston studio offers sound bath sessions using singing bowls.',
    };
  });
  const request = new Request('https://app.example/api/search', {
    method: 'POST',
    body: JSON.stringify(query),
  });
  const reviewed = new Set<string>();
  const response = await handleSearchRequest(request, { SEARXNG_URL: 'https://search.example/search' }, async (input) => {
    const endpoint = new URL(String(input));
    expect(endpoint.pathname).toBe('/search');
    expect(endpoint.searchParams.get('format')).toBe('json');
    expect(endpoint.searchParams.get('pageno')).toBe('1');
    const search = endpoint.searchParams.get('q') ?? '';
    if (search.includes('professional services')) {
      return Response.json({ results: [...studios, {
        title: 'Unrelated Cafe',
        url: 'https://cafe.example/breakfast',
        content: 'Our Houston cafe serves breakfast.',
      }] });
    }
    return Response.json({
      results: search.includes('retail product') ? products.slice(0, 20) : products.slice(18),
    });
  }, async (pages) => pages.map((page) => {
    reviewed.add(page.url);
    return { id: page.id, supported: true, quote: page.excerpt };
  }));
  expect(response.status).toBe(200);
  expect(reviewed.size).toBe(35);
  return response.json() as Promise<SearchResponse>;
}

describe('buyer results pagination with fixture sources', () => {
  it('returns every distinct supported buyer in the right category without padding', async () => {
    const results = await fixtureSearch();
    expect(results.directMatches).toHaveLength(23);
    expect(results.relatedProspects).toHaveLength(12);
    const matches = [...results.directMatches, ...results.relatedProspects];
    expect(new Set(matches.map((match) => match.dedupeKey)).size).toBe(35);
    expect(matches.every((match) => match.sourceUrls.length > 0 && match.evidenceSnippet.includes('singing bowls'))).toBe(true);
    expect(matches.every((match) => match.pageAssessments?.[0].status === 'supported')).toBe(true);
    expect(matches.some((match) => match.companyName === 'Unrelated Cafe')).toBe(false);
  });

  it('paginates both lists independently and reaches the partial last page', async () => {
    const response = await fixtureSearch();
    const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousActSetting = global.IS_REACT_ACT_ENVIRONMENT;
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    const root = createRoot(container);
    function render(activeTab: MatchKind) {
      root.render(createElement(ResultList, {
        response,
        activeTab,
        isSearching: false,
        savedKeys: new Set(),
        onTabChange: render,
        onSelectProspect: () => undefined,
        onToggleSave: () => undefined,
      }));
    }
    function clickButton(label: string) {
      const button = Array.from(container.querySelectorAll('button')).find((entry) =>
        entry.textContent?.trim().startsWith(label));
      expect(button).toBeDefined();
      act(() => button?.click());
    }
    function pageRange() {
      return container.querySelector('nav [role="status"]')?.textContent;
    }
    try {
      act(() => render('direct'));
      expect(pageRange()).toBe('Showing 1–10 of 23');
      expect(container.querySelector('[aria-label="AI evidence summary"]')).toBeNull();
      expect(container.textContent).not.toContain('Retailer 11');
      clickButton('Next');
      expect(pageRange()).toBe('Showing 11–20 of 23');
      clickButton('Next');
      expect(pageRange()).toBe('Showing 21–23 of 23');
      expect(container.textContent).toContain('Retailer 23');
      clickButton('Related prospects');
      expect(pageRange()).toBe('Showing 1–10 of 12');
      expect(container.textContent).not.toContain('Retailer 23');
      clickButton('Next');
      expect(pageRange()).toBe('Showing 11–12 of 12');
      clickButton('Direct matches');
      expect(pageRange()).toBe('Showing 21–23 of 23');
      clickButton('Previous');
      expect(pageRange()).toBe('Showing 11–20 of 23');
    } finally {
      act(() => root.unmount());
      global.IS_REACT_ACT_ENVIRONMENT = previousActSetting;
    }
  });
});
