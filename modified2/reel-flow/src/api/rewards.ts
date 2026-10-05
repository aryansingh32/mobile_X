import apiClient from './client';

export const claimAdReward = async (adType: string, adSessionId: string) => {
  const { data } = await apiClient.post('/api/rewards/ad', { adType, adSessionId });
  return data as { message: string; coinsEarned: number };
};

/**
 * Server-signed SSV `custom_data` for a rewarded ad request. The server, not
 * the client, decides which user and ad type a reward callback is credited to.
 * Resolves to undefined on failure; the ad can still be shown, it just won't
 * be credited (the server rejects unsigned callbacks).
 */
export const getSsvCustomData = async (adType: string, deviceId: string | null): Promise<string | undefined> => {
  try {
    const { data } = await apiClient.post('/api/rewards/ssv-token', { adType, deviceId });
    return typeof data?.customData === 'string' ? data.customData : undefined;
  } catch {
    return undefined;
  }
};
