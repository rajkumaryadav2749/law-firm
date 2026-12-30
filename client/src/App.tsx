import { clientEnv } from '@/config/env';

export function App() {
  return (
    <main className="min-h-screen bg-canvas flex items-center justify-center p-6">
      <section className="w-full max-w-lg rounded-lg border border-border bg-surface p-8">
        {clientEnv.VITE_SHOW_PROTOTYPE_BANNER ? (
          <span className="inline-block rounded-full bg-accent px-3 py-1 text-xs font-semibold tracking-wide text-brand-primary">
            SCAFFOLDING · NON-PRODUCTION
          </span>
        ) : null}
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-brand-primary">
          {clientEnv.VITE_APP_NAME}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-readable">
          Frontend workspace initialized with React 19, TypeScript, Vite, and Tailwind CSS using the
          locked System UI Color Palette tokens. Application shells, routing, and API integration
          begin in upcoming phases.
        </p>
      </section>
    </main>
  );
}

export default App;
