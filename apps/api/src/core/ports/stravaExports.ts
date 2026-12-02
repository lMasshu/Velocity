import type { Activity } from '../entities/activity.js';

export type StravaExportStatus = {
  state: 'not-linked' | 'ready' | 'queued' | 'sending' | 'processing' | 'published' | 'failed' | 'unknown';
  activityId?: string;
};

export interface StravaExports {
  request(activity: Activity): Promise<StravaExportStatus>;
  status(activity: Activity): Promise<StravaExportStatus>;
}
