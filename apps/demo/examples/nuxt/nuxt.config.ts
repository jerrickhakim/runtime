// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  // Here, not useHead in the page: with useHead in its setup, the page didn't take Vite's hot updates in the runtime.
  app: { head: { title: 'Nuxt in the browser' } },
  css: ['~/assets/main.css'],
  vite: {
    plugins: [tailwindcss()],
  },
})
