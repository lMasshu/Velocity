import { useCallback, useEffect, useState } from "react";
import { IonIcon } from "@ionic/react";
import { chevronDown } from "ionicons/icons";
import { apiClient, type PublicPlayerDto } from "../../services/apiClient";
import PlayerAvatar from "../../components/PlayerAvatar";
import "./BlockedPlayersSection.css";

type LoadState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; players: PublicPlayerDto[] };

/**
 * Paramètres : comptes bloqués, repliés derrière un bouton pour ne pas allonger la page.
 * La liste n'est chargée qu'à la première ouverture. Débloquer ne remet pas les joueurs
 * en amis : les deux comptes se revoient, selon leur visibilité habituelle.
 */
export default function BlockedPlayersSection() {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<LoadState>({ state: "idle" });
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);

  const load = useCallback(() => {
    setList({ state: "loading" });
    apiClient.getBlockedPlayers().then(
      (players) => setList({ state: "ready", players }),
      () => setList({ state: "error" }),
    );
  }, []);

  useEffect(() => {
    if (open && list.state === "idle") load();
  }, [open, list.state, load]);

  const unblock = async (player: PublicPlayerDto) => {
    setPendingId(player.id);
    setMessage(null);
    try {
      await apiClient.unblockPlayer(player.id);
      setList((current) =>
        current.state === "ready"
          ? {
              state: "ready",
              players: current.players.filter((p) => p.id !== player.id),
            }
          : current,
      );
      setMessage({ text: `${player.username} est débloqué.`, error: false });
    } catch {
      setMessage({
        text: `Impossible de débloquer ${player.username}. Réessaie.`,
        error: true,
      });
    } finally {
      setPendingId(null);
    }
  };

  return (
    <section
      className="blocked-players-section"
      aria-labelledby="blocked-players-heading"
    >
      <div className="settings-section-heading">
        <h2 id="blocked-players-heading">Comptes bloqués</h2>
        <p>
          Un compte bloqué ne te voit plus et tu ne le vois plus. Le débloquer
          ne vous remet pas en amis.
        </p>
      </div>

      <button
        type="button"
        className="blocked-players-toggle"
        aria-expanded={open}
        aria-controls="blocked-players-panel"
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          {open ? "Masquer les comptes bloqués" : "Voir les comptes bloqués"}
        </span>
        <IonIcon
          icon={chevronDown}
          aria-hidden="true"
          className="blocked-players-toggle-icon"
        />
      </button>

      {open && (
        <div
          id="blocked-players-panel"
          className="blocked-players-panel"
          aria-busy={list.state === "loading"}
        >
          {list.state === "loading" && (
            <p className="blocked-players-status" role="status">
              Chargement des comptes bloqués…
            </p>
          )}
          {list.state === "error" && (
            <div className="blocked-players-status is-error" role="alert">
              <p>Impossible de charger les comptes bloqués.</p>
              <button type="button" onClick={load}>
                Réessayer
              </button>
            </div>
          )}
          {list.state === "ready" && list.players.length === 0 && (
            <p className="blocked-players-status">Tu n'as bloqué personne.</p>
          )}
          {list.state === "ready" && list.players.length > 0 && (
            <ul className="blocked-players-list" aria-label="Comptes bloqués">
              {list.players.map((player) => (
                <li key={player.id} className="blocked-player">
                  <PlayerAvatar
                    username={player.username}
                    avatarUrl={player.avatarUrl}
                    frame={player.equippedFrame}
                    className="blocked-player-avatar"
                  />
                  <span className="blocked-player-name">{player.username}</span>
                  <button
                    type="button"
                    disabled={pendingId !== null}
                    aria-label={`Débloquer ${player.username}`}
                    onClick={() => void unblock(player)}
                  >
                    {pendingId === player.id ? "…" : "Débloquer"}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {message && (
            <p
              className={`blocked-players-status${message.error ? " is-error" : ""}`}
              role={message.error ? "alert" : "status"}
            >
              {message.text}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
