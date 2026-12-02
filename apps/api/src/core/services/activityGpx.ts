import type { Activity } from '../entities/activity.js';
import type { ActivityRecording } from '../entities/activityRecording.js';

const decimal = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 20 });

function isGpsSegment(recording: ActivityRecording, indices: number[]): boolean {
  return indices.length >= 2 && indices.every((index) => recording.samples[index].source === 'gps');
}

export function canExportActivityGpx(activity: Activity): boolean {
  const { recording } = activity;
  return activity.activityType === 'run' && Boolean(
    recording?.segments.some(({ sampleIndices }) => isGpsSegment(recording, sampleIndices)),
  );
}

export function activityGpx(activity: Activity): string | null {
  const { recording } = activity;
  if (activity.activityType !== 'run' || !recording) return null;

  const segments = recording.segments
    .filter(({ sampleIndices }) => isGpsSegment(recording, sampleIndices));

  if (segments.length === 0) return null;

  const track = segments.map(({ sampleIndices }) => {
    const points = sampleIndices.map((index) => {
      const { latitude, longitude, altitudeMeters, timestampMs } = recording.samples[index];
      const elevation = altitudeMeters === null ? '' : `<ele>${decimal.format(altitudeMeters)}</ele>`;
      const time = new Date(timestampMs).toISOString();
      return `<trkpt lat="${decimal.format(latitude)}" lon="${decimal.format(longitude)}">${elevation}<time>${time}</time></trkpt>`;
    });
    return `<trkseg>${points.join('')}</trkseg>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Stride Quest" xmlns="http://www.topografix.com/GPX/1/1">
<trk>${track.join('\n')}</trk>
</gpx>`;
}
