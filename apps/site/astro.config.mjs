// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

const site = (process.env.SITE_URL || 'https://urbanhealth.in').replace(/\/$/, '');

export default defineConfig({
  site,
  output: 'static',
  trailingSlash: 'ignore',
  build: { format: 'directory', inlineStylesheets: 'auto' },
  compressHTML: true,
  redirects: { '/for-hospitals': '/partners/', '/partner': '/partners/', '/faq': '/help/', '/refunds': '/refund-policy/' },
  integrations: [
    sitemap({
      filter: (page) => !/\/404\/?$/.test(page) && !/\/(for-hospitals|partner|faq|refunds)\/?$/.test(page),
      changefreq: 'weekly',
    }),
  ],
});
