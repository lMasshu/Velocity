import {
  IonAlert,
  IonButton,
  IonContent,
  IonIcon,
  IonModal,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { pencilOutline } from "ionicons/icons";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, apiClient } from "../../services/apiClient";
import { AvatarImageError, prepareAvatar } from "../../services/avatarImage";
import { teamErrorCode, teamErrorMessage } from "../../services/teamErrors";
import { normalizeTeamName, type MyTeamDto } from "../../services/teamsDto";
import { formatTeamMoment } from "./teamFormat";
import "./TeamProfileEditor.css";

type Field = "name" | "avatar";
const EDITOR_TITLE = "Modifier le profil de l’équipe";

function availability(field: Field, date: string) {
  const label = field === "name" ? "Nom modifiable" : "Photo modifiable";
  return `${label} à partir du ${formatTeamMoment(date)}.`;
}

function laterDate(saved: string | null, reported?: string) {
  if (!saved) return reported ?? null;
  return reported && Date.parse(reported) > Date.parse(saved)
    ? reported
    : saved;
}

export default function TeamProfileEditor({
  team,
  active,
  onTeamUpdated,
  onTeamChanged,
}: {
  team: MyTeamDto;
  active: boolean;
  onTeamUpdated: (team: MyTeamDto) => void;
  onTeamChanged: () => void;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const requestInFlight = useRef(false);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState<string | null>(null);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [pending, setPending] = useState<Field | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean }>();
  const [reported, setReported] = useState<Partial<Record<Field, string>>>({});
  const [, tick] = useState(0);

  const nameAt = laterDate(team.nameEditableAt, reported.name);
  const avatarAt = laterDate(team.avatarEditableAt, reported.avatar);
  const now = Date.now();
  const nameLocked = nameAt !== null && Date.parse(nameAt) > now;
  const avatarLocked = avatarAt !== null && Date.parse(avatarAt) > now;
  const name = normalizeTeamName(draftName ?? team.name);
  const canRename = name && name !== team.name && !nameLocked;

  useEffect(() => {
    if (!active) {
      setEditing(false);
      setConfirmRemoval(false);
    }
  }, [active]);

  useEffect(() => {
    const next = Math.min(
      nameLocked ? Date.parse(nameAt) : Infinity,
      avatarLocked ? Date.parse(avatarAt) : Infinity,
    );
    if (!editing || !Number.isFinite(next)) return;
    const timer = window.setTimeout(
      () => tick((value) => value + 1),
      Math.min(2_147_483_647, Math.max(0, next - Date.now())),
    );
    return () => window.clearTimeout(timer);
  }, [editing, nameAt, avatarAt, nameLocked, avatarLocked, now]);

  async function save(
    field: Field,
    action: () => Promise<MyTeamDto>,
    done: string,
  ) {
    if (
      requestInFlight.current ||
      (field === "name" ? nameLocked : avatarLocked)
    )
      return;

    requestInFlight.current = true;
    setPending(field);
    setFeedback(undefined);
    try {
      const updated = await action();
      if (field === "name") setDraftName(null);
      onTeamUpdated(updated);
      setFeedback({ text: done, error: false });
    } catch (error) {
      const cooldown =
        error instanceof ApiError ? error.teamProfileCooldown : undefined;
      const code = teamErrorCode(error);
      if (cooldown) {
        setReported((previous) => ({
          ...previous,
          [cooldown.field]: cooldown.availableAt,
        }));
      }
      if (
        (error instanceof ApiError && error.code === "TEAM_PROFILE_COOLDOWN") ||
        code === "NOT_CAPTAIN" ||
        code === "NO_TEAM"
      ) {
        onTeamChanged();
      }
      setFeedback({
        text: cooldown
          ? availability(cooldown.field, cooldown.availableAt)
          : error instanceof AvatarImageError ||
              (error instanceof ApiError &&
                error.status < 500 &&
                error.status !== 429)
            ? error.message
            : teamErrorMessage(
                error,
                "Impossible d’enregistrer la modification. Réessaie.",
              ),
        error: true,
      });
    } finally {
      requestInFlight.current = false;
      setPending(null);
    }
  }

  return (
    <>
      <button
        type="button"
        className="sq-profile-edit-button"
        aria-label={EDITOR_TITLE}
        aria-haspopup="dialog"
        onClick={() => setEditing(true)}
      >
        <IonIcon icon={pencilOutline} aria-hidden="true" />
      </button>
      <IonModal
        isOpen={active && editing}
        aria-label={EDITOR_TITLE}
        onDidDismiss={() => setEditing(false)}
      >
        <IonToolbar>
          <IonTitle>Modifier l’équipe</IonTitle>
          <IonButton slot="end" fill="clear" onClick={() => setEditing(false)}>
            Fermer
          </IonButton>
        </IonToolbar>
        <IonContent className="ion-padding">
          <div className="sq-team-profile-fields">
            <form
              className="sq-team-field"
              onSubmit={(event) => {
                event.preventDefault();
                if (canRename) {
                  void save(
                    "name",
                    () => apiClient.renameMyTeam(name),
                    "Nom de l’équipe mis à jour.",
                  );
                }
              }}
            >
              <label className="sq-team-field-label" htmlFor={`${id}-name`}>
                Nom de l’équipe
              </label>
              <input
                id={`${id}-name`}
                className="sq-team-input"
                value={draftName ?? team.name}
                onChange={(event) => setDraftName(event.target.value)}
                disabled={nameLocked}
                readOnly={pending === "name"}
                aria-describedby={`${id}-name-hint`}
              />
              <p id={`${id}-name-hint`} className="sq-team-hint">
                {nameLocked
                  ? availability("name", nameAt)
                  : "3 à 40 caractères."}
              </p>
              <button
                type="submit"
                className="sq-button-primary sq-team-button"
                disabled={!canRename || pending !== null}
              >
                Enregistrer le nom
              </button>
            </form>

            <div className="sq-team-field">
              <span className="sq-team-field-label">Photo de l’équipe</span>
              {avatarLocked && (
                <p className="sq-team-hint">
                  {availability("avatar", avatarAt)}
                </p>
              )}
              <div className="sq-team-actions">
                <button
                  type="button"
                  className="sq-button-secondary sq-team-button"
                  disabled={avatarLocked || pending !== null}
                  onClick={() => fileInput.current?.click()}
                >
                  {team.avatarUrl ? "Changer la photo" : "Ajouter une photo"}
                </button>
                {team.avatarUrl && (
                  <button
                    type="button"
                    className="sq-button-secondary sq-team-button is-danger"
                    disabled={avatarLocked || pending !== null}
                    onClick={() => setConfirmRemoval(true)}
                  >
                    Retirer la photo
                  </button>
                )}
              </div>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                aria-label="Choisir une photo d’équipe"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) {
                    void save(
                      "avatar",
                      async () =>
                        apiClient.uploadTeamAvatar(await prepareAvatar(file)),
                      "Photo de l’équipe mise à jour.",
                    );
                  }
                }}
              />
            </div>
            {pending && <p role="status">Enregistrement…</p>}
            {feedback && (
              <p
                className={feedback.error ? "sq-team-error" : "sq-team-status"}
                role={feedback.error ? "alert" : "status"}
              >
                {feedback.text}
              </p>
            )}
          </div>
        </IonContent>
      </IonModal>
      <IonAlert
        isOpen={active && confirmRemoval}
        header="Retirer la photo de l’équipe ?"
        message="L’initiale de l’équipe s’affichera. Tu pourras ajouter une autre photo dans sept jours."
        buttons={[
          { text: "Annuler", role: "cancel" },
          { text: "Retirer", role: "confirm" },
        ]}
        onDidDismiss={(event) => {
          setConfirmRemoval(false);
          if (event.detail.role === "confirm") {
            void save(
              "avatar",
              () => apiClient.deleteTeamAvatar(),
              "Photo de l’équipe retirée.",
            );
          }
        }}
      />
    </>
  );
}
