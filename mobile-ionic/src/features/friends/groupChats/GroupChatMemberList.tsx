import { IonIcon } from "@ionic/react";
import { chevronForwardOutline, peopleOutline } from "ionicons/icons";
import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import {
  GROUP_CHAT_MAX_MEMBERS,
  type GroupChatMemberDto,
} from "../../../services/groupChatsDto";
import { cheminProfilMembreGroupe } from "../../../services/messageNavigation";
import { practicedSportDisplay } from "../../../services/practicedSports";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import FriendsSectionHeading from "../../../components/FriendsSectionHeading";
import PlayerAvatar from "../../../components/PlayerAvatar";
import { formatMemberCount, formatTeamLevel } from "../../teams/teamFormat";
import "./GroupChatDetails.css";

/** Sous le pseudo : son niveau, précédé du sport pratiqué quand le joueur l'a renseigné. */
function MemberMeta({ player }: { player: TeamPlayerDto }) {
  const level = formatTeamLevel(player.level);
  const sport = practicedSportDisplay(player.practicedSport);
  if (!sport) return <>{level}</>;

  return (
    <>
      <IonIcon icon={sport.icon} aria-hidden="true" />
      <span className="sq-visually-hidden">Sport pratiqué : </span>
      {`${sport.label} · ${level}`}
    </>
  );
}

/**
 * Un membre : un lien vers son profil, dont le retour ramène à ces infos ; le joueur
 * connecté, noté « (toi) », n'a pas de lien.
 */
function GroupChatMemberRow({
  member,
  groupId,
  fromHome,
}: {
  member: GroupChatMemberDto;
  groupId: string;
  fromHome: boolean;
}) {
  const metaId = useId();
  const { player, isMe } = member;

  const content = (
    <>
      <PlayerAvatar
        username={player.username}
        avatarUrl={player.avatarUrl}
        className="group-chat-member-avatar"
      />
      <span className="group-chat-member-text">
        <span className="group-chat-member-name">
          <span className="group-chat-member-username">{player.username}</span>
          {isMe && <span className="group-chat-member-me">(toi)</span>}
        </span>
        <span id={metaId} className="group-chat-member-meta">
          <MemberMeta player={player} />
        </span>
      </span>
    </>
  );

  if (isMe) return <div className="group-chat-member">{content}</div>;

  return (
    <Link
      className="group-chat-member"
      to={cheminProfilMembreGroupe(player.id, groupId, fromHome)}
      aria-label={`Voir le profil de ${player.username}`}
      aria-describedby={metaId}
    >
      {content}
      <IonIcon
        icon={chevronForwardOutline}
        className="group-chat-member-chevron"
        aria-hidden="true"
      />
    </Link>
  );
}

export interface GroupChatMemberListProps {
  groupId: string;
  /** Moi en tête, puis les membres que je vois, dans l'ordre de l'API (par pseudo). */
  members: readonly GroupChatMemberDto[];
  /** Messagerie ouverte depuis l'accueil : chaque profil garde « ?boite=accueil ». */
  fromHome: boolean;
  /** Action placée entre le titre et la liste : l'ajout d'amis. */
  children?: ReactNode;
}

/**
 * Membres du groupe que je vois. Le compte et la capacité ne comptent que ces membres : un
 * joueur masqué (blocage, compte sanctionné) n'y apparaît pas, mais occupe sa place.
 */
export default function GroupChatMemberList({
  groupId,
  members,
  fromHome,
  children,
}: GroupChatMemberListProps) {
  const titleId = useId();

  return (
    <section className="group-chat-info-section" aria-labelledby={titleId}>
      <FriendsSectionHeading
        id={titleId}
        icon={peopleOutline}
        title="Membres"
        subtitle={`${formatMemberCount(members.length)} sur ${formatMetricNumber(GROUP_CHAT_MAX_MEMBERS)}`}
      />
      {children}
      <ul className="group-chat-members" aria-labelledby={titleId}>
        {members.map((member) => (
          <li key={member.player.id}>
            <GroupChatMemberRow
              member={member}
              groupId={groupId}
              fromHome={fromHome}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
