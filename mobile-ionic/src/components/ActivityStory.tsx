import { useId, useMemo } from "react";
import type { OutingFacts } from "../services/activityDetailModel";
import { storyLines } from "../services/activityStory";
import "./ActivityStory.css";

/** « La sortie en chiffres » : un grand chiffre et sa phrase, à la manière d'un bilan. */
export default function ActivityStory({ facts }: { facts: OutingFacts }) {
  const titleId = useId();
  const lines = useMemo(() => storyLines(facts), [facts]);
  if (lines.length === 0) return null;

  return (
    <section
      className="sq-card sq-detail-section sq-activity-story"
      aria-labelledby={titleId}
    >
      <h2 id={titleId}>La sortie en chiffres</h2>
      <ul className="sq-activity-story-list">
        {lines.map((line) => (
          <li key={line.id} className="sq-activity-story-line">
            <span className="sq-activity-story-value">{line.value}</span>{" "}
            <span className="sq-activity-story-text">{line.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
