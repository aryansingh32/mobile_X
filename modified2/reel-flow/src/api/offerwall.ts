import apiClient from './client';

export interface OfferwallTask {
  id: number;
  title: string;
  description: string;
  imageUrl: string | null;
  rewardCoins: number;
  type: 'INSTALL' | 'SURVEY' | 'VIDEO' | 'SIGNUP' | 'REVIEW' | 'OTHER';
  externalUrl: string | null;
}

export const getOfferwallTasks = async () => {
  const { data } = await apiClient.get('/api/webhooks/offerwall/tasks');
  return data as { data: OfferwallTask[] };
};

/**
 * Submits a task as done. This does NOT credit coins — nothing verifies these
 * completions, so the claim goes into an operator review queue and is paid
 * out only on approval (see backend routes/offerwall.ts). `coinsEarned` is
 * therefore always 0; `pendingCoins` is what's up for review.
 */
export const completeTask = async (taskId: number) => {
  const { data } = await apiClient.post('/api/webhooks/offerwall/complete', { taskId });
  return data as {
    message: string;
    coinsEarned: number;
    pendingCoins?: number;
    status?: 'PENDING' | 'CREDITED' | 'REJECTED';
  };
};

export interface OfferwallCompletion {
  id: number;
  taskTitle: string;
  rewardCoins: number;
  status: 'PENDING' | 'CREDITED' | 'REJECTED';
  completedAt: string;
  reviewedAt: string | null;
}

/**
 * The user's own claims. A claimed task disappears from getOfferwallTasks()
 * immediately, so without this the reward just vanishes from the UI until an
 * operator gets round to reviewing it.
 */
export const getMyOfferwallCompletions = async () => {
  const { data } = await apiClient.get('/api/webhooks/offerwall/completions');
  return data as { data: OfferwallCompletion[]; pendingCoins: number };
};

// Real third-party offerwall network entry point — admin-configured
// (Economy Control → Offerwall Provider) separately from the self-hosted
// task catalog above. Returns enabled:false/url:null until an admin sets a
// wall URL and turns it on.
export const getOfferwallWall = async (deviceId?: string | null) => {
  const { data } = await apiClient.get('/api/webhooks/offerwall/wall', {
    params: deviceId ? { deviceId } : undefined,
  });
  return data as { enabled: boolean; url: string | null };
};
