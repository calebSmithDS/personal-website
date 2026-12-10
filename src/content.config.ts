import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod'; // On older Astro 5 versions, import `z` from 'astro:content' instead

const books = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/books' }),
  schema: ({ image }) =>
    z.object({
      share: z.boolean().default(false),
      title: z.string(),
      author: z.array(z.string()).default([]),
      genres: z.array(z.string()).default([]),
      tags: z.array(z.string()).default([]),
      status: z.enum(['reading', 'finished', 'dnf']).default('reading'),
      rating: z.number().min(0).max(10).nullable().optional(),
      pages: z.number().nullable().optional(),
      reread: z.boolean().default(false),
      timesRead: z.number().default(0),
      dateStarted: z.coerce.date().nullable().optional(),
      dateFinished: z.coerce.date().nullable().optional(),
      publishedYear: z.number().nullable().optional(),
      cover: image().nullable().optional(),
      summary: z.string().nullable().optional(),
      series: z.string().nullable().optional(),
      seriesNumber: z.number().nullable().optional(),
    }),
});

export const collections = { books };