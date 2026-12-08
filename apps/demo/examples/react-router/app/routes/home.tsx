import { useState } from "react";
import type { Route } from "./+types/home";
import { card } from "../styles";
import { RuntimeMark, Stream, Todos, TryTheApi } from "../todos";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "React Router in the browser" },
    { name: "description", content: "React Router in framework mode, running in your browser." },
  ];
}

const button = "rounded-lg border border-zinc-200 px-3.5 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-800";

export default function Home() {
  const [count, setCount] = useState(0);
  return (
    <main className="mx-auto grid max-w-[38rem] grid-cols-1 gap-4 px-5 pt-12 pb-16">
      <header className="pb-2 text-center">
        <div className="inline-flex items-center gap-3.5">
          <svg viewBox="0 0 94 61" role="img" aria-label="React Router" className="w-14 text-zinc-900 dark:text-zinc-100">
            <path fill="#F44250" d="M72.7315 20.9357C70.0548 20.0941 68.6725 20.3778 65.8649 20.071C61.5246 19.5976 59.7954 17.9013 59.0619 13.5356C58.6514 11.0985 59.1361 7.53022 58.0881 5.32106C56.0839 1.10875 51.3943 -0.780439 46.6828 0.297843C42.7049 1.20956 39.3951 5.18518 39.2117 9.266C39.0021 13.9254 41.657 17.901 46.2156 19.273C48.3814 19.9261 50.6825 20.2548 52.9444 20.4214C57.0925 20.7238 57.4113 23.0297 58.5335 24.9277C59.2409 26.1243 59.9264 27.3034 59.9264 30.8714C59.9264 34.4394 59.2365 35.6185 58.5335 36.8151C57.4113 38.7087 56.0271 39.9491 51.879 40.2559C49.6171 40.4225 47.3116 40.7513 45.1502 41.4044C40.5916 42.7807 37.9367 46.7519 38.1463 51.4113C38.3297 55.4921 41.6395 59.4678 45.6174 60.3795C50.3289 61.4621 55.0185 59.5686 57.0227 55.3563C58.075 53.1471 58.6514 50.6443 59.0619 48.2072C59.7998 43.8414 61.5289 42.1451 65.8649 41.6717C68.6725 41.3649 71.5783 41.6717 74.2093 40.177C76.9895 38.1456 79.4734 35.0968 79.4734 30.8714C79.4734 26.6459 76.7967 22.2156 72.7315 20.9357Z" />
            <path fill="currentColor" d="M28.1997 40.7739C22.7285 40.7739 18.2656 36.3027 18.2656 30.8213C18.2656 25.3399 22.7285 20.8687 28.1997 20.8687C33.6709 20.8687 38.1338 25.3399 38.1338 30.8213C38.1338 36.2983 33.6665 40.7739 28.1997 40.7739Z" />
            <path fill="currentColor" d="M9.899 61C4.43661 60.9868 -0.0130938 56.498 2.89511e-05 51.0122C0.0132099 45.5353 4.4936 41.0773 9.96914 41.0948C15.4359 41.108 19.8856 45.5968 19.8681 51.0825C19.8549 56.5551 15.3745 61.0131 9.899 61Z" />
            <path fill="currentColor" d="M83.7137 60.9998C78.2339 61.0304 73.7361 56.5901 73.7052 51.122C73.6747 45.632 78.1068 41.1258 83.5646 41.0949C89.0444 41.0643 93.5423 45.5046 93.5731 50.9727C93.6036 56.4583 89.1716 60.9689 83.7137 60.9998Z" />
          </svg>
          <span className="text-2xl font-light text-zinc-500" aria-hidden="true">+</span>
          <RuntimeMark />
        </div>
        <h1 className="mt-4 mb-1.5 text-3xl font-bold tracking-tight">React Router in the browser</h1>
        <p className="mx-auto max-w-md text-zinc-500 dark:text-zinc-400">
          Framework mode: rendered on the server, then hydrated, by real Vite on the Node runtime in this tab.
        </p>
      </header>

      <section className={card} aria-labelledby="counter-title">
        <h2 id="counter-title" className="mb-3 font-semibold">Counter</h2>
        <div className="flex items-center gap-2">
          <button type="button" className="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:bg-accent/85" onClick={() => setCount((count) => count + 1)}>
            Count {count}
          </button>
          <button type="button" className={button} disabled={count === 0} onClick={() => setCount(0)}>Reset</button>
        </div>
      </section>

      <Todos />
      <TryTheApi />
      <Stream />

      <section className={card} aria-labelledby="about-title">
        <h2 id="about-title" className="mb-3 font-semibold">About</h2>
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] [overflow-wrap:anywhere] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-zinc-500 dark:text-zinc-400">Framework</dt><dd>React Router 8 in framework mode, with Tailwind CSS</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Runs on</dt><dd>Vite 7 on the Node runtime, in this tab</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Server</dt><dd><code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">app/routes/api.*.ts</code>: resource routes, a loader and an action each</dd>
          <dt className="text-zinc-500 dark:text-zinc-400">Edit</dt><dd><code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[0.9em] dark:bg-zinc-800">app/routes/home.tsx</code>: Vite updates the page as you save</dd>
        </dl>
      </section>
    </main>
  );
}
