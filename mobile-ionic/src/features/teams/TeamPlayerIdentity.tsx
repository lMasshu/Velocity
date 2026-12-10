import { IonIcon } from "@ionic/react";
import { lockClosedOutline } from "ionicons/icons";
import { useId, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import type { PublicPlayerDto } from "../../services/apiClient";
import { teamSectionFromSearch } from "../../services/teamsDto";
import PlayerAvatar from "../../components/PlayerAvatar";
import { teammateProfilePath } from "./teamFormat";

export interface TeamPlayerIdentityProps {
  player: PublicPlayerDto;
  /** Le joueur connecté : « (toi) » après son pseudo, jamais de lien vers son profil. */
  isMe?: boolean;
  /** Ligne sous le pseudo : rôle, niveau, date d'une invitation. */
  meta?: ReactNode;
  /** Lien vers le profil, dont le bouton de retour ramène à l'onglet Équipes. */
  linked?: boolean;
}

/**
 * Avatar, pseudo, cadenas d'un compte privé et ligne d'information d'un joueur, dans les
 * listes de l'onglet Équipes. Le lien porte le nom « Voir le profil de … » ; la ligne
 * d'information et le compte privé sont lus en description.
 */
export default function TeamPlayerIdentity({
  player,
  isMe = false,
  meta,
  linked = false,
}: TeamPlayerIdentityProps) {
  const metaId = useId();
  const { search } = useLocation();
  const isPrivate = player.accountVisibility === "private";
  const hasMeta = meta !== undefined || isPrivate;

  const content = (
    <>
      <PlayerAvatar
        username={player.username}
        avatarUrl={player.avatarUrl}
        frame={player.equippedFrame}
        className="sq-team-avatar"
      />
      <span className="sq-team-player-text">
        <span className="sq-team-player-name">
          <span className="sq-team-player-username">{player.username}</span>
          {isMe && <span className="sq-team-me">(toi)</span>}
          {isPrivate && (
            <IonIcon
              icon={lockClosedOutline}
              className="sq-team-lock"
              aria-hidden="true"
            />
          )}
        </span>
        {hasMeta && (
          <span className="sq-team-player-meta" id={metaId}>
            {meta}
            {isPrivate && (
              <span className="sq-visually-hidden">
                {meta === undefined ? "Compte privé" : ", compte privé"}
              </span>
            )}
          </span>
        )}
      </span>
    </>
  );

  if (!linked || isMe) return <div className="sq-team-player">{content}</div>;

  const section = teamSectionFromSearch(search);
  return (
    <Link
      className="sq-team-player"
      to={`${teammateProfilePath(player.id)}${section === "classement" ? "" : `&section=${section}`}`}
      aria-label={`Voir le profil de ${player.username}`}
      aria-describedby={hasMeta ? metaId : undefined}
    >
      {content}
    </Link>
  );
}
