import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import docsRouter from './docs.route.js';
import { PAGES } from './pages/index.js';
import { fullPath } from './kit.js';

const app = new Hono();
app.route('/docs', docsRouter);

const urlOf = (path: string) => (path ? `/docs/${path}` : '/docs');

describe('docs', () => {
  it('has unique page paths', () => {
    const paths = PAGES.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('has unique endpoint ids per page and unique method+path overall', () => {
    const seen = new Set<string>();
    for (const page of PAGES) {
      const ids = new Set<string>();
      for (const item of page.items) {
        const id = item.kind === 'endpoint' ? item.ep.id : item.kind === 'section' ? item.id : null;
        if (!id) continue;
        expect(ids.has(id), `${page.path}: duplicate id ${id}`).toBe(false);
        ids.add(id);
        if (item.kind === 'endpoint') {
          const key = `${item.ep.method} ${fullPath(item.ep)}`;
          expect(seen.has(key), `duplicate endpoint ${key}`).toBe(false);
          seen.add(key);
        }
      }
    }
  });

  it('renders every page with 200 and resolves internal links and anchors', async () => {
    const html = new Map<string, string>();
    for (const page of PAGES) {
      const res = await app.request(urlOf(page.path));
      expect(res.status, page.path).toBe(200);
      html.set(urlOf(page.path), await res.text());
    }

    // Not a PAGES entry, but pages link to it.
    const preview = await app.request('/docs/email-preview');
    expect(preview.status).toBe(200);
    html.set('/docs/email-preview', await preview.text());

    for (const [url, body] of html) {
      const ids = [...body.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size, `${url}: duplicate element ids`).toBe(ids.length);

      for (const m of body.matchAll(/href="(\/docs(?:\/[^"#]*)?)(#[^"]*)?"/g)) {
        const target = html.get(m[1]);
        expect(target, `${url}: broken link ${m[1]}`).toBeDefined();
        if (m[2]) expect(target!.includes(` id="${m[2].slice(1)}"`), `${url}: broken anchor ${m[1]}${m[2]}`).toBe(true);
      }
    }
  });

  it('redirects trailing slashes', async () => {
    const res = await app.request('/docs/admin/users/');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/docs/admin/users');
  });

  it('redirects old URLs to their new home', async () => {
    for (const [from, to] of [
      ['/docs/v2', '/docs'],
      ['/docs/v2/', '/docs'],
      ['/docs/v2/admin/users', '/docs/admin/users'],
      ['/docs/payments', '/docs/payments/razorpay'],
    ]) {
      const res = await app.request(from);
      expect(res.status, from).toBe(301);
      expect(res.headers.get('location'), from).toBe(to);
    }
  });
});
