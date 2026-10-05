import apiClient from './client';

export const fetchShorts = async (
  cursor?: number,
  limit: number = 10,
  excludeIds: string[] = [],
  signal?: AbortSignal
) => {
  const params: any = { limit };
  if (cursor !== undefined) params.cursor = cursor;
  // Pass seen video IDs so backend can exclude them (avoids reshowing watched content)
  if (excludeIds.length > 0) params.excludeIds = excludeIds.join(',');
  const { data } = await apiClient.get('/api/shorts', { params, signal });
  return data as { data: any[]; nextCursor: number | null };
};

export const fetchTrendingShorts = async (limit: number = 10) => {
  const { data } = await apiClient.get('/api/shorts/trending', { params: { limit } });
  return data as { data: any[] };
};

/**
 * Reports how long a short was actually on screen.
 *
 * The backend endpoint (shortsController.reportWatchTime) already clamps
 * watchSeconds to a plausible ceiling and enforces a per-video cooldown in
 * Redis — it just had no caller, so shorts progress was only ever reported
 * through the far weaker client telemetry counter. Fire-and-forget: this is
 * analytics/XP, never worth surfacing an error or blocking the feed for.
 */
export const reportShortWatch = async (videoId: string, watchSeconds: number): Promise<void> => {
  if (!videoId || !Number.isFinite(watchSeconds) || watchSeconds < 1) return;
  try {
    await apiClient.post('/api/shorts/watch', {
      videoId,
      watchSeconds: Math.round(watchSeconds),
    });
  } catch {
    // Intentionally silent.
  }
};
