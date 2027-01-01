# Export Desk

Research overseas businesses that sell, distribute or use an export product. Review supporting sources, save a shortlist, export CSV and draft outreach. Saved research stays in the visitor’s browser.

## Run both services on Render Free

The root `Dockerfile` builds the dashboard and starts a pinned SearXNG installation inside the same container. The public HTTP server reuses the existing search and contacts handlers. It listens on Render’s `PORT`. The SearXNG endpoint is bound to container loopback and stays internal.

With authorized GitHub access in Render, select this repository and the root Dockerfile for a **Free** web service, or use the Free service declared in `render.yaml`. Use `/healthz` for readiness. Render builds the container on its servers, so your computer can be off while recruiters use the link. [Docker deployment](https://render.com/docs/docker) · [Free-tier limits](https://render.com/docs/free)

The Render configuration uses SearXNG for live search and requires no API keys. It leaves optional AI review, contact verification and Gmail sending unavailable. Existing source excerpts and manual outreach drafts still work. The free service can take about a minute to wake after 15 minutes of inactivity.

## Set up SearXNG

1. Install your own SearXNG instance or arrange access to an instance you control. The dashboard has no default public instance. Follow the [official installation instructions](https://docs.searxng.org/admin/installation-docker.html).
2. In the instance’s `settings.yml`, merge the following into your existing `search` settings, then restart SearXNG.

   ```yaml
   search:
     formats:
       - html
       - json
   ```

3. Set the server-side `SEARXNG_URL` environment variable. For a local instance, add `SEARXNG_URL=http://127.0.0.1:8080` to your local Wrangler variables. For Cloudflare Pages, add the variable under the appropriate environment and use your own reachable HTTPS hostname. A deployed Cloudflare function cannot reach an instance bound to your computer’s loopback address. A base URL or a complete URL ending in `/search` works. Supply the URL without embedded credentials, query parameters or fragments.
4. Leave `SEARCH_PROVIDER` unset or set it to `searxng`. Check your engine configuration and permitted traffic if the instance is returning an empty list or rate limiting. Visit your own instance’s `/search?q=singing+bowls&format=json&pageno=1` to check that it returns JSON. See the [Search API](https://docs.searxng.org/dev/search_api.html) and [search settings](https://docs.searxng.org/admin/settings/settings_search.html).

The endpoint is contacted by the app server. Configure network access between your deployment and the SearXNG host. If the source is unavailable, blocks JSON requests or rate-limits the dashboard, visitors see an explanation. If some searches complete, their results remain available. The dashboard never automatically switches SearXNG searches to a public instance or a different provider.

For a named Cloudflare Tunnel protected by Access, use the final HTTPS search hostname for `SEARXNG_URL` and set `SEARXNG_ACCESS_CLIENT_ID` and `SEARXNG_ACCESS_CLIENT_SECRET` together as server-side bindings. The worker sends them only to the configured search endpoint and declines redirects. Leave both bindings unset for the loopback preview. A deployed dashboard needs the tunnel and its SearXNG host to be running. [Cloudflare Access service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)

## Results and AI review

- SearXNG receives four focused queries per round. Export Desk considers up to 20 returned pages per query, or 80 source pages per round. **Search more buyers** requests upstream pages 2 and 3 and merges repeated companies. Direct matches and related prospects each show 10 businesses per display page. These are processing limits. Actual matches depend on engine coverage, available evidence and duplicates.
- Every matching source page goes to the AI review layer. It receives up to 850 characters of the title and excerpt per page, in batches of eight with up to three batches in flight. It checks the exact product and buyer role or use case. A supported assessment requires an exact supporting quote from that excerpt. Open a business’s details to see the individual assessments and source links. Search excerpts can be incomplete or stale. Review the source page before outreach.
- AI review uses the server’s optional `GROQ_API_KEY` and configurable `GROQ_MODEL` (default `openai/gpt-oss-20b`). Without AI configuration or when a batch fails, its pages are marked assessment unavailable. Source-based candidates remain available as preliminary results.
- Public contact checks use a server-side `CONTACT_TOKEN_SECRET`. Email format and domain checks don’t establish mailbox delivery. Gmail sending remains optional.

## Run locally

```powershell
npm ci
npm run typecheck
npm test
npm run build
npm run pages:dev
```

Open `http://localhost:8788`. Use the Pages development server for search. Tests use fixture responses and can run without SearXNG, AI access or live credentials.

For Cloudflare Pages, set the build command to `npm run build` and the output directory to `dist`. Configure the instance URL and any optional service variables on the server. Share the app URL with reviewers.
