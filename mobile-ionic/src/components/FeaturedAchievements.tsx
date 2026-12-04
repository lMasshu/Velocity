import type { FeaturedAchievement } from "../services/apiClient";
import RpgBadgeCard from "./RpgBadgeCard";
import { selectedTrophyId } from "./TrophyMedal";
import "./AchievementsPanel.css";
import "./FeaturedAchievements.css";

export default function FeaturedAchievements({
  trophies,
}: {
  trophies?: FeaturedAchievement[];
}) {
  if (!trophies?.length) return null;

  return (
    <section className="sq-featured-trophies" aria-label="Trophées en vedette">
      <h2 className="sq-section-title">Trophées en vedette</h2>
      <ul className="sq-profile-badges-grid">
        {trophies.map(({ id, tierId, name, rarity, description }) => (
          <li key={id}>
            <RpgBadgeCard
              name={name}
              description={description ?? ""}
              className={`sq-trophy-${rarity ?? "common"}`}
              trophyId={selectedTrophyId(tierId ?? id)}
              icon={null}
              unlocked
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
