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
  "ten-activities",
  "twenty-five-activities",
  "fifty-activities",
  "quests-10",
  "quests-25",
  "quests-50",
  "quest-hard-5",
  "quest-hard-10",
  "quest-hard-25",
  "walk-25k",
  "walk-150k",
  "walk-300k",
  "walk-500k",
  "bike-15k",
  "bike-50k",
  "bike-100k",
  "bike-total-75k",
  "bike-500k",
  "bike-2500k",
  "trail-climb-1500",
  "trail-8k-climb",
  "trail-12k-climb",
  "trail-15k-climb",
  "trail-total-climb-750",
  "trail-total-climb-2000",
  "trail-climb-5000",
  "trail-10k",
  "trail-20k",
  "trail-30k",
  "trail-climb-25000",
  "mtb-15k-climb",
  "mtb-20k-climb",
  "mtb-25k-climb",
  "mtb-total-50k",
  "mtb-300k",
  "mtb-1500k",
  "mtb-1h",
  "mtb-2h",
  "mtb-4h",
  "mtb-climb-1000",
  "mtb-climb-5000",
  "mtb-climb",
  "hike-total-25k",
  "hike-100k",
  "hike-500k",
  "ski-5k",
  "ski-15k",
  "ski-30k",
  "ski-total-25k",
  "ski-total-100k",
  "ski-200k",
  "swim-400m",
  "swim-1000m",
  "swim-2000m",
  "swim-3000m",
  "swim-total-5k",
  "swim-total-20k",
  "swim-total-50k",
  "swim-20min",
  "swim-45min",
  "swim-90min",
  "two-sports",
  "two-weeks",
  "four-weeks",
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
      {/* La clé rejoue l'animation quand le palier change.
          Sans elle, le nouveau tracé remplacerait l'ancien d'un coup. */}
      <path
        key={id}
        d={trophyArtwork.get(id) ?? fallbackArtwork}
        strokeWidth="1.7"
      />
    </svg>
  );
}
