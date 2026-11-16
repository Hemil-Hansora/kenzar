export default function HomePage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 px-6 py-24">
      <h1 className="text-3xl font-bold tracking-tight">Kenzar</h1>
      <p className="text-neutral-400">
        AI PR Reviewer — repository-aware pull request reviews with precision, evidence, and safe
        publication.
      </p>
      <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 text-sm">
        <p className="text-neutral-300">
          P0 foundation: the dashboard is a skeleton. The Hono API runs on
          <code className="mx-1 rounded bg-neutral-800 px-1">http://localhost:3000</code>
          (health at <code className="rounded bg-neutral-800 px-1">/health</code>).
        </p>
      </div>
    </main>
  );
}
