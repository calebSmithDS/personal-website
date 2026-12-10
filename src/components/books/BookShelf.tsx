import { useMemo, useState } from 'react';

export interface BookCardItem {
  slug: string;
  title: string;
  author: string[];
  genres: string[];
  tags: string[];
  status: 'reading' | 'finished' | 'dnf';
  rating: number | null;
  coverUrl: string | null;
  reread: boolean;
}

interface BookShelfProps {
  books: BookCardItem[];
}

const STATUS_LABELS: Record<BookCardItem['status'], string> = {
  finished: 'Finished',
  reading: 'Reading',
  dnf: 'DNF',
};

export default function BookShelf({ books }: BookShelfProps) {
  const [query, setQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('All');

  const filters = useMemo(() => {
    const genreSet = new Set<string>();
    const statusSet = new Set<string>();

    for (const book of books) {
      book.genres.forEach((g) => genreSet.add(g));
      statusSet.add(STATUS_LABELS[book.status]);
    }

    return ['All', ...Array.from(genreSet).sort(), ...Array.from(statusSet)];
  }, [books]);

  const filteredBooks = useMemo(() => {
    const q = query.trim().toLowerCase();

    return books.filter((book) => {
      const statusLabel = STATUS_LABELS[book.status];
      const matchesFilter =
        activeFilter === 'All' ||
        book.genres.includes(activeFilter) ||
        statusLabel === activeFilter;

      if (!matchesFilter) return false;
      if (!q) return true;

      const haystack = [
        book.title,
        ...book.author,
        ...book.genres,
        ...book.tags,
        statusLabel,
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [books, query, activeFilter]);

  return (
    <section>
      {/* Header */}
      <div className="mb-6 flex items-center gap-2.5 font-mono text-sm tracking-wider">
        <svg
          className="h-4 w-4 text-[var(--books-accent)]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        </svg>
        <span className="text-[var(--books-muted)]">//</span>
        <h1 className="font-semibold text-[var(--books-text)]">BOOKS</h1>
        <span className="font-semibold text-[var(--books-accent)]">
          ({filteredBooks.length})
        </span>
      </div>

      {/* Search Bar */}
      <div className="relative mb-3.5 max-w-xs">
        <svg
          className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--books-muted)]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter books..."
          className="w-full rounded-md border border-[var(--books-border)] bg-[var(--books-surface)] py-1.5 pr-3 pl-8 font-mono text-xs text-[var(--books-text)] placeholder-[var(--books-muted)] outline-none transition focus:border-[var(--books-accent-border)]"
        />
      </div>

      {/* Filter Pills */}
      <div className="mb-8 flex flex-wrap gap-2">
        {filters.map((filter) => {
          const isActive = activeFilter === filter;
          return (
            <button
              key={filter}
              type="button"
              onClick={() => setActiveFilter(filter)}
              className={
                isActive
                  ? 'cursor-pointer rounded-md border border-[var(--books-accent-border)] bg-[var(--books-accent-soft)] px-2.5 py-1 font-mono text-xs font-medium text-[#cbb2ff] transition'
                  : 'cursor-pointer rounded-md border border-[var(--books-border)] bg-[var(--books-surface)] px-2.5 py-1 font-mono text-xs text-neutral-400 transition hover:border-neutral-600 hover:text-neutral-200'
              }
            >
              {filter}
            </button>
          );
        })}
      </div>

      {/* Book Card Grid */}
      {filteredBooks.length === 0 ? (
        <p className="rounded-lg border border-[var(--books-border)] bg-[var(--books-surface)] p-8 text-center font-mono text-sm text-[var(--books-muted)]">
          No books match that filter.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {filteredBooks.map((book) => (
            <a
              key={book.slug}
              href={`/books/${book.slug}`}
              className="group flex flex-col rounded-lg border border-[var(--books-border)] bg-[var(--books-surface)] p-3.5 transition duration-200 hover:-translate-y-0.5 hover:border-[var(--books-accent-border)] hover:bg-[var(--books-surface-hover)]"
            >
              <div className="mb-3.5 overflow-hidden rounded-md border border-[var(--books-border)] bg-[#161616]">
                {book.coverUrl ? (
                  <img
                    src={book.coverUrl}
                    alt={`Cover of ${book.title}`}
                    loading="lazy"
                    className="aspect-[2/3] w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                  />
                ) : (
                  <div className="flex aspect-[2/3] w-full items-center justify-center p-4 text-center font-mono text-xs text-[var(--books-muted)]">
                    {book.title}
                  </div>
                )}
              </div>

              <h2 className="line-clamp-1 text-base font-semibold text-[var(--books-text)] transition group-hover:text-[var(--books-accent)]">
                {book.title}
              </h2>

              {book.author.length > 0 && (
                <p className="mt-0.5 mb-3 line-clamp-1 text-xs text-[var(--books-muted)]">
                  by {book.author.join(', ')}
                </p>
              )}

              <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
                {book.rating !== null && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--books-accent-border)] bg-[var(--books-accent-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[#cbb2ff]">
                    <span aria-hidden="true">★</span>
                    {book.rating} / 10
                  </span>
                )}

                {book.genres[0] && (
                  <span className="rounded-md border border-[var(--books-border)] bg-[#1a1a1a] px-2 py-0.5 font-mono text-[11px] text-neutral-400">
                    #{book.genres[0].toLowerCase().replace(/\s+/g, '-')}
                  </span>
                )}

                <span className="rounded-md border border-[var(--books-border)] bg-[#1a1a1a] px-2 py-0.5 font-mono text-[11px] text-neutral-400">
                  {STATUS_LABELS[book.status]}
                </span>
              </div>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}