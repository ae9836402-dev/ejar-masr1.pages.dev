/** Numbers about the site's own ads that an article may use (see snapshotFacts in articleAI.ts). Its own file so the admin page can import types without pulling server code. */
export interface Facts { total: number; inScope: number; monthly: { min: number; median: number; max: number } | null; byType: { id: string; count: number }[]; areas: { name: string; count: number }[]; govName?: string }
