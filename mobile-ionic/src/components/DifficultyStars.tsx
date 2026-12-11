import "./DifficultyStars.css";

export type DifficultyLevel = "easy" | "medium" | "hard";

const STARS: Record<DifficultyLevel, string> = {
  easy: "★☆☆",
  medium: "★★☆",
  hard: "★★★",
};

/** Une à trois étoiles, partagées par les défis du jour et les parcours ; `label` nomme le niveau. */
export default function DifficultyStars({
  difficulty,
  label,
}: {
  difficulty: DifficultyLevel;
  label?: string;
}) {
  return (
    <span
      className={`sq-quest-badge sq-quest-badge--${difficulty}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <span aria-hidden="true">{STARS[difficulty]}</span>
    </span>
  );
}
