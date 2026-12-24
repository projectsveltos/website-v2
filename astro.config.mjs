import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwind from "@astrojs/tailwind";
import netlify from "@astrojs/netlify";
import sitemap from "@astrojs/sitemap";

// https://astro.build/config
export default defineConfig({
  site: 'https://projectsveltos.io',
  output: 'static',
  adapter: netlify({ imageCDN: false }),
  integrations: [
    tailwind(),
    sitemap({
      // /blog/1/ repeats /blog/ and its canonical points there
      filter: (page) => page !== 'https://projectsveltos.io/blog/1/'
    }),
    react({
      include: ['**/react/**'],
      experimentalReactChildren: true
    })
  ]
});