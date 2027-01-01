import { describe, it, expect } from 'vitest';
import {
  buildDirectQuery,
  buildRelatedQuery,
  classifyTavilyResults,
} from '../shared/matching';

describe('matching and classification', () => {
  it('classifies a singing bowl retailer in Houston as direct with confirmed location', () => {
    const result = classifyTavilyResults({
      directRaw: [
        {
          title: 'Lotus Imports — Singing Bowls Shop | Houston, TX',
          url: 'https://lotusimports-houston.example/shop/singing-bowls',
          content:
            'We are a Houston, TX retailer and wholesale distributor stocking handmade brass Tibetan singing bowls for sale with showroom pickup.',
        },
      ],
      relatedRaw: [],
      product: 'singing bowls',
      country: 'United States',
      location: 'Houston',
      checkedAt: '2027-01-01T00:00:00.000Z',
    });

    expect(result.directMatches).toHaveLength(1);
    expect(result.relatedProspects).toHaveLength(0);
    expect(result.directMatches[0].matchKind).toBe('direct');
    expect(result.directMatches[0].locationStatus).toBe('confirmed');
    expect(result.directMatches[0].matchReason).toMatch(/explicit|retail|wholesale|listing/i);
    expect(result.directMatches[0].sourceUrls).toContain(
      'https://lotusimports-houston.example/shop/singing-bowls',
    );
  });

  it('never classifies sound therapy service alone as a direct match for singing bowls', () => {
    const result = classifyTavilyResults({
      directRaw: [
        {
          title: 'Serene Sound Wellness Studio — Houston',
          url: 'https://serenesoundhouston.example/sound-therapy',
          content:
            'Book relaxing sound therapy and sound bath sessions in Houston, TX using crystal and Himalayan singing bowls for meditation classes.',
        },
      ],
      relatedRaw: [],
      product: 'singing bowls',
      country: 'United States',
      location: 'Houston',
      checkedAt: '2027-01-01T00:00:00.000Z',
    });

    expect(result.directMatches).toHaveLength(0);
    expect(result.relatedProspects).toHaveLength(1);
    expect(result.relatedProspects[0].matchKind).toBe('related');
    expect(result.relatedProspects[0].matchReason).toMatch(/related|service|activity|no explicit/i);
  });

  it('omits encyclopedias, social media, and generic articles without business signals', () => {
    const result = classifyTavilyResults({
      directRaw: [
        {
          title: 'Standing bell - Wikipedia',
          url: 'https://en.wikipedia.org/wiki/Standing_bell',
          content: 'A standing bell or singing bowl is a type of bell originating in Asia.',
        },
        {
          title: 'History of Singing Bowls — Cultural Journal',
          url: 'https://culturalhistory.example/articles/history-of-singing-bowls',
          content:
            'Researchers explain how singing bowls evolved across centuries in monasteries and folk traditions.',
        },
      ],
      relatedRaw: [
        {
          title: 'Houston Singing Bowl Group on Reddit',
          url: 'https://www.reddit.com/r/houston/comments/12345',
          content: 'Where can I learn about singing bowls in Houston?',
        },
      ],
      product: 'singing bowls',
      country: 'United States',
      location: 'Houston',
      checkedAt: '2027-01-01T00:00:00.000Z',
    });

    expect(result.directMatches).toHaveLength(0);
    expect(result.relatedProspects).toHaveLength(0);
  });

  it('flags uncertain location when target city is not evidenced on the source page', () => {
    const result = classifyTavilyResults({
      directRaw: [
        {
          title: 'Alpine Bells Wholesale Store',
          url: 'https://alpinebells.example/wholesale',
          content:
            'Wholesale importer and online store offering Tibetan singing bowls for sale across Colorado. Showroom in Denver, CO.',
        },
      ],
      relatedRaw: [],
      product: 'singing bowls',
      country: 'United States',
      location: 'Houston',
      checkedAt: '2027-01-01T00:00:00.000Z',
    });

    expect(result.directMatches).toHaveLength(1);
    expect(result.directMatches[0].locationStatus).toBe('uncertain');
    expect(result.directMatches[0].locationNote).toMatch(/houston/i);
  });

  it('works generically for another product and country (cotton tote bags in Germany)', () => {
    const directQ = buildDirectQuery({
      product: 'cotton tote bags',
      country: 'Germany',
      location: 'Berlin',
    });
    const relatedQ = buildRelatedQuery({
      product: 'cotton tote bags',
      country: 'Germany',
      location: 'Berlin',
      relatedTerms: 'bookshops, organic grocers',
    });

    expect(directQ.toLowerCase()).toContain('cotton tote bags');
    expect(directQ.toLowerCase()).toContain('berlin');
    expect(relatedQ.toLowerCase()).toContain('bookshops');

    const result = classifyTavilyResults({
      directRaw: [
        {
          title: 'Nordic Pack GmbH — Großhandel Baumwolltaschen Berlin',
          url: 'https://nordicpack.de/products/cotton-tote-bags',
          content:
            'Wholesale distributor and importer in Berlin, Germany supplying printed cotton tote bags for retail stores. Order catalog online.',
        },
      ],
      relatedRaw: [
        {
          title: 'Kiez Eco Bookshop — Berlin',
          url: 'https://kiezbookshop.de/about',
          content:
            'Independent eco bookshop and café in Berlin hosting literary workshops and sustainable events.',
        },
      ],
      product: 'cotton tote bags',
      country: 'Germany',
      location: 'Berlin',
      relatedTerms: 'bookshops, organic grocers',
      checkedAt: '2027-01-01T00:00:00.000Z',
    });

    expect(result.directMatches).toHaveLength(1);
    expect(result.directMatches[0].websiteHost).toBe('nordicpack.de');
    expect(result.directMatches[0].locationStatus).toBe('confirmed');
    expect(result.relatedProspects).toHaveLength(1);
    expect(result.relatedProspects[0].websiteHost).toBe('kiezbookshop.de');
  });

  it('does not invent numeric scores or contact emails', () => {
    const result = classifyTavilyResults({
      directRaw: [
        {
          title: 'Bayou Craft Supply — Singing Bowls',
          url: 'https://bayoucraft.example/store',
          content: 'Retail store in Houston, TX carrying singing bowls and incense.',
          score: 0.99,
        },
      ],
      relatedRaw: [],
      product: 'singing bowls',
      country: 'United States',
      location: 'Houston',
      checkedAt: '2027-01-01T00:00:00.000Z',
    });

    const prospect = result.directMatches[0];
    expect(prospect).not.toHaveProperty('score');
    expect(prospect.emails).toEqual([]);
    expect(prospect.contactAvailability).toBe('website_only');
  });
});
