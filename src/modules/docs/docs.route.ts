import { Hono } from 'hono';
import { buildSearchIndex, DOCS_ROOT, renderPage } from './layout.js';
import { PAGES } from './pages/index.js';
import { getEmailPreviewHtml } from './email-preview.view.js';

/**
 * Structured API docs, mounted at /docs. One route per page, all rendered from
 * plain data in ./pages (see ./kit.ts for the content model).
 */
const docsRouter = new Hono();

const searchIndex = buildSearchIndex(PAGES);

for (const page of PAGES) {
  const route = page.path ? `/${page.path}` : '/';
  docsRouter.get(route, (c) => c.html(renderPage(page, PAGES, searchIndex)));
}

docsRouter.get('/email-preview', (c) => c.html(getEmailPreviewHtml()));

// Keep links shared while these docs lived elsewhere working.
docsRouter.get('/v2/*', (c) => c.redirect(c.req.path.replace(/^\/docs\/v2/, DOCS_ROOT).replace(/\/+$/, ''), 301));
docsRouter.get('/payments', (c) => c.redirect(`${DOCS_ROOT}/payments/razorpay`, 301));

// Accept a trailing slash on every page, e.g. /docs/admin/users/
docsRouter.get('/*', (c, next) => {
  const path = c.req.path;
  if (path.length > 1 && path.endsWith('/')) {
    return c.redirect(path.replace(/\/+$/, '') || DOCS_ROOT, 301);
  }
  return next();
});

export default docsRouter;
