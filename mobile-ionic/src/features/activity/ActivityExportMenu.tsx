import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import {
  IonActionSheet,
  IonButton,
  IonIcon,
  type ActionSheetButton,
} from "@ionic/react";
import { ellipsisVertical } from "ionicons/icons";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useToasts } from "../../hooks/useToasts";
import {
  ApiError,
  apiClient,
  type StravaExportStatus,
} from "../../services/apiClient";
import "./ActivityExportMenu.css";

async function saveGpx(blob: Blob): Promise<void> {
  const filename = "course.gpx";
  if (Capacitor.isNativePlatform()) {
    const file = await Filesystem.writeFile({
      path: `course-${crypto.randomUUID()}.gpx`,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      data: await blob.text(),
    });
    await Share.share({ title: "Course GPX", files: [file.uri] });
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ExportState = StravaExportStatus | { state: "ineligible" | "unavailable" };
const isPending = (state?: ExportState["state"]) =>
  state === "queued" || state === "sending" || state === "processing";

const stravaUrl = (id: string) =>
  `https://www.strava.com/activities/${encodeURIComponent(id)}`;

const STATUS_MESSAGES: Partial<Record<ExportState["state"], string>> = {
  ineligible: "Cette sortie n’a pas de tracé GPS exportable.",
  "not-linked": "Aucun compte Strava lié.",
  unavailable: "Envoi vers Strava indisponible.",
  queued: "Envoi vers Strava en cours…",
  sending: "Envoi vers Strava en cours…",
  processing: "Envoi vers Strava en cours…",
  unknown: "Résultat à vérifier dans Strava.",
  failed: "Échec de l’envoi. Vous pouvez réessayer.",
};

/**
 * Menu « ⋮ » de l'en-tête du détail, la même icône que sur le profil d'un joueur :
 * export GPX et envoi vers Strava.
 */
export default function ActivityExportMenu({
  activityId,
}: {
  activityId: string;
}) {
  return <ExportMenu key={activityId} activityId={activityId} />;
}

function ExportMenu({ activityId }: { activityId: string }) {
  const navigate = useNavigate();
  const { showToast } = useToasts();
  const [open, setOpen] = useState(false);
  const [exportStatus, setExportStatus] = useState<ExportState>();
  const [busy, setBusy] = useState<"download" | "send">();
  const state = exportStatus?.state;
  const pending = isPending(state);
  const wasPending = useRef(false);

  // Annonce la fin d'un envoi suivi en arrière-plan, menu fermé.
  useEffect(() => {
    if (pending) {
      wasPending.current = true;
      return;
    }
    if (!wasPending.current || !exportStatus) return;
    wasPending.current = false;
    if (exportStatus.state === "published") {
      const published = exportStatus.activityId;
      showToast({
        message: "Sortie publiée sur Strava.",
        tone: "success",
        action: published
          ? {
              label: "Voir sur Strava",
              run: () => window.open(stravaUrl(published), "_blank"),
            }
          : undefined,
      });
    } else if (exportStatus.state === "failed") {
      showToast({
        message: "Échec de l’envoi vers Strava. Vous pouvez réessayer.",
        tone: "error",
      });
    }
  }, [pending, exportStatus, showToast]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const refresh = async () => {
      try {
        const status = await apiClient.getStravaExport(
          activityId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setExportStatus(status);
        if (isPending(status.state))
          timer = window.setTimeout(() => void refresh(), 2500);
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiError && reason.status === 422) {
          setExportStatus({ state: "ineligible" });
        } else if (pending) {
          timer = window.setTimeout(() => void refresh(), 5000);
        } else {
          setExportStatus({ state: "unavailable" });
        }
      }
    };
    if (pending) timer = window.setTimeout(() => void refresh(), 2500);
    else void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [activityId, pending]);

  const act = async (action: "download" | "send") => {
    setBusy(action);
    try {
      if (action === "download") {
        await saveGpx(await apiClient.downloadActivityGpx(activityId));
      } else {
        const status = await apiClient.sendActivityToStrava(activityId);
        // Un envoi déjà publié ne passe pas par l'état « en cours ».
        wasPending.current = true;
        setExportStatus(status);
      }
    } catch {
      showToast({
        message:
          action === "download"
            ? "Impossible de télécharger le GPX."
            : "Impossible de demander l’envoi vers Strava.",
        tone: "error",
      });
    } finally {
      setBusy(undefined);
    }
  };

  const publishedId =
    exportStatus?.state === "published" ? exportStatus.activityId : undefined;
  const stravaButton: ActionSheetButton =
    state === "not-linked" || state === "unavailable"
      ? {
          text: "Connecter Strava dans les paramètres",
          handler: () => navigate("/parametres/applications"),
        }
      : publishedId
        ? {
            text: "Voir sur Strava",
            handler: () => {
              window.open(stravaUrl(publishedId), "_blank");
            },
          }
        : {
            text: "Envoyer vers Strava",
            disabled:
              Boolean(busy) || !(state === "ready" || state === "failed"),
            handler: () => void act("send"),
          };

  return (
    <>
      <IonButton
        fill="clear"
        aria-label="Options d’export de la sortie"
        onClick={() => setOpen(true)}
      >
        <IonIcon slot="icon-only" icon={ellipsisVertical} aria-hidden="true" />
      </IonButton>
      <IonActionSheet
        isOpen={open}
        cssClass="sq-export-sheet"
        header="Exporter la sortie"
        subHeader={state ? STATUS_MESSAGES[state] : undefined}
        onDidDismiss={() => setOpen(false)}
        buttons={[
          {
            text: "Télécharger le GPX",
            disabled: Boolean(busy) || state === "ineligible",
            handler: () => void act("download"),
          },
          stravaButton,
          { text: "Annuler", role: "cancel" },
        ]}
      />
    </>
  );
}
