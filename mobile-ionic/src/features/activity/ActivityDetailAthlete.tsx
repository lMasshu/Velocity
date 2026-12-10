import { IonIcon } from "@ionic/react";
import { chevronForward } from "ionicons/icons";
import { Link } from "react-router-dom";
import PlayerAvatar from "../../components/PlayerAvatar";
import type { PublicPlayerDto } from "../../services/apiClient";
import "./ActivityDetailAthlete.css";

/** Auteur d'une sortie d'ami, en tête du détail : toute la ligne mène à son profil. */
export default function ActivityDetailAthlete({
  player,
}: {
  player: PublicPlayerDto;
}) {
  return (
    <Link
      className="sq-activity-detail-athlete"
      to={`/amis/${encodeURIComponent(player.id)}`}
      aria-label={`Voir le profil de ${player.username}, niveau ${player.level}`}
    >
      <PlayerAvatar
        username={player.username}
        avatarUrl={player.avatarUrl}
        frame={player.equippedFrame}
        className="sq-activity-detail-athlete-avatar"
      />
      <span className="sq-activity-detail-athlete-identity">
        <span className="sq-activity-detail-athlete-name">
          {player.username}
        </span>
        <span className="sq-activity-detail-athlete-level">
          Niveau {player.level}
        </span>
      </span>
      <IonIcon
        icon={chevronForward}
        className="sq-activity-detail-athlete-chevron"
        aria-hidden="true"
      />
    </Link>
  );
}
