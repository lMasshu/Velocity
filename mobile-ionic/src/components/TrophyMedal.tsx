import { trophyArtwork } from "./trophyArtwork";
import "./TrophyMedal.css";

const selectedTrophies = new Set([
  "early-run",
  "first-quest",
  "quest-streak-3",
  "quest-streak-7",
  "quest-streak-14",
  "five-walks",
  "first-raid-hit",
  "evening-walk",
  "walk-10k",
  "walk-7-days",
  "walk-15-days",
  "walk-30-days",
  "bike-fast-15k",
  "bike-fast-20k",
  "bike-fast",
  "bike-climb",
  "trail-climb-150",
  "trail-climb-500",
  "trail-climb-1000",
  "mtb-750k",
  "hike-8k",
  "hike-20k",
  "ski-90m",
  "first-swim",
  "swim-5-days",
  "swim-15-days",
  "swim-30-days",
  "swim-total-100k",
  "four-sports-month",
  "three-sports",
  "five-sports",
  "seven-sports",
  "eight-sports",
  "twelve-weeks",
]);

export function selectedTrophyId(id: string): string | undefined {
  return selectedTrophies.has(id) ? id : undefined;
}

const fallbackArtwork =
  "M17 13h14v8a7 7 0 0 1-14 0Zm0 3h-5v4l5 4m14-8h5v4l-5 4m-7 4v5m-5 0h10";

export default function TrophyMedal({ id }: { id: string }) {
  return (
    <svg
      className="sq-trophy-medal-art"
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="24" cy="24" r="23" strokeWidth="1.5" />
      <path d={trophyArtwork.get(id) ?? fallbackArtwork} strokeWidth="1.7" />
    </svg>
  );
}
