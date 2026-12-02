import type { Activity } from '../entities/activity.js';

export function activityGpx(activity: Activity): string | null {
  const { recording } = activity;
  if (activity.activityType !== 'run' || !recording) return null;

  const segments = recording.segments
    .map(({ sampleIndices }) => sampleIndices.map((index) => recording.samples[index]))
    .filter((samples) => samples.length >= 2 && samples.every(({ source }) => source === 'gps'));

  if (segments.length === 0) return null;

  const track = segments.map((samples) => {
    const points = samples.map(({ latitude, longitude, altitudeMeters, timestampMs }) => {
      const elevation = altitudeMeters === null ? '' : `<ele>${altitudeMeters}</ele>`;
      const time = new Date(timestampMs).toISOString();
      return `<trkpt lat="${latitude}" lon="${longitude}">${elevation}<time>${time}</time></trkpt>`;
    });
    return `<trkseg>${points.join('')}</trkseg>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Stride Quest" xmlns="http://www.topografix.com/GPX/1/1">
<trk>${track.join('\n')}</trk>
</gpx>`;
}
