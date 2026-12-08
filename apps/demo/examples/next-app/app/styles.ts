// Class names the server page and the client components share. A plain module, not 'use client': what a client module
// exports reaches a server component as a reference, not its value, and a client module that exports anything but
// components can't be swapped in place by Fast Refresh, so editing it reloads the page.
export const card = 'rounded-2xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900'
