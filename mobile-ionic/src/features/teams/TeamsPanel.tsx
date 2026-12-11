import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { apiClient } from "../../services/apiClient";
import type { MyTeamDto } from "../../services/teamsDto";
import MyTeamView from "./MyTeamView";
import ReceivedTeamInvitations from "./ReceivedTeamInvitations";
import TeamCreateForm from "./TeamCreateForm";
import TeamRanking from "./TeamRanking";
import { useTeamResource } from "./useTeamResource";
import "./Teams.css";

export interface TeamsPanelProps {
  /**
   * Page Amis affichée. Le panneau n'est monté que si l'onglet Équipes est sélectionné :
   * rien n'est chargé tant que les deux conditions ne sont pas réunies.
   */
  active: boolean;
}

/**
 * Onglet Équipes de la page Amis : Mon équipe pour un membre ; sinon les invitations reçues
 * et la création d'une équipe. La donnée affichée reste en place pendant un rechargement
 * (retour d'un profil, action d'un autre membre).
 */
export default function TeamsPanel({ active }: TeamsPanelProps) {
  const loadTeam = useCallback(
    (signal: AbortSignal) => apiClient.getMyTeam(signal),
    [],
  );
  const { resource, reload, setData } = useTeamResource(loadTeam, active);
  const [notice, setNotice] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Après un changement de vue (création, adhésion, départ) ou d'équipe, le bouton utilisé a
  // disparu : le focus passe au message qui annonce le changement, dès son affichage.
  useLayoutEffect(() => {
    if (focusRequest > 0) noticeRef.current?.focus();
  }, [focusRequest]);

  const announce = useCallback((message: string) => {
    setNotice(message);
    setFocusRequest((count) => count + 1);
  }, []);

  /** Équipe renvoyée par une action (ou `null` après un départ), annoncée par `message`. */
  const showTeam = useCallback(
    (team: MyTeamDto | null, message: string) => {
      setData(team);
      announce(message);
    },
    [setData, announce],
  );

  /** L'équipe a changé hors de cet écran, ou par une action sans réponse : on la relit. */
  const refreshTeam = useCallback(
    (message?: string) => {
      reload();
      if (message) announce(message);
    },
    [reload, announce],
  );

  /** Réessai : son bouton disparaît avec l'erreur, le focus reste dans l'onglet. */
  const retry = () => {
    reload();
    panelRef.current?.focus();
  };

  const team = resource.status === "ready" ? resource.data : undefined;

  return (
    <div ref={panelRef} className="sq-teams-panel" tabIndex={-1}>
      {notice && (
        <p ref={noticeRef} className="sq-teams-notice" tabIndex={-1}>
          {notice}
        </p>
      )}

      {resource.status === "loading" && (
        <div className="sq-team-card sq-team-loading" role="status">
          <p className="sq-team-status">Chargement de ton équipe…</p>
        </div>
      )}

      {resource.status === "failed" && (
        <div className="sq-team-error" role="alert">
          <p>Impossible de charger ton équipe.</p>
          <button
            type="button"
            className="sq-button-secondary sq-team-button"
            onClick={retry}
          >
            Réessayer
          </button>
        </div>
      )}

      {resource.status === "ready" && resource.error !== null && (
        <div className="sq-team-error" role="alert">
          <p>Impossible d’actualiser ton équipe.</p>
          <button
            type="button"
            className="sq-button-secondary sq-team-button"
            onClick={retry}
          >
            Réessayer
          </button>
        </div>
      )}

      {team === null && (
        <>
          <ReceivedTeamInvitations
            active={active}
            onJoined={(joined) =>
              showTeam(joined, `Tu as rejoint l’équipe ${joined.name}.`)
            }
            onAlreadyInTeam={refreshTeam}
          />
          <TeamCreateForm
            onCreated={(created) =>
              showTeam(
                created,
                `Tu as créé l’équipe ${created.name} : tu en es le capitaine.`,
              )
            }
            onAlreadyInTeam={refreshTeam}
          />
          <TeamRanking active={active} myTeamId={null} />
        </>
      )}

      {team && (
        <MyTeamView
          key={team.id}
          team={team}
          active={active}
          onTeamUpdated={(changes) =>
            setData((current) =>
              current?.id === team.id ? { ...current, ...changes } : current,
            )
          }
          onTeamChanged={refreshTeam}
          onLeft={() => showTeam(null, `Tu as quitté l’équipe ${team.name}.`)}
        />
      )}
    </div>
  );
}
