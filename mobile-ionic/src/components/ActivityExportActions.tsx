import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { IonButton } from "@ionic/react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ApiError,
  apiClient,
  type StravaExportStatus,
} from "../services/apiClient";
import "./ActivityExportActions.css";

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

export default function ActivityExportActions({
  activityId,
}: {
  activityId: string;
}) {
  return <ExportButtons key={activityId} activityId={activityId} />;
}

function ExportButtons({ activityId }: { activityId: string }) {
  const [exportStatus, setExportStatus] = useState<ExportState>();
  const [busy, setBusy] = useState<"download" | "send">();
  const [error, setError] = useState<string>();
  const state = exportStatus?.state;
  const pending = isPending(state);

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

  const ineligible = state === "ineligible";
  const canSend = state === "ready" || state === "failed";

  const act = async (action: "download" | "send") => {
    setBusy(action);
    setError(undefined);
    try {
      if (action === "download") {
        await saveGpx(await apiClient.downloadActivityGpx(activityId));
      } else {
        setExportStatus(await apiClient.sendActivityToStrava(activityId));
      }
    } catch {
      setError(
        action === "download"
          ? "Impossible de télécharger le GPX."
          : "Impossible de demander l’envoi vers Strava.",
      );
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section className="sq-export-actions" aria-label="Export de la course">
      <div className="sq-export-row">
        <button
          type="button"
          className="sq-export-download"
          disabled={Boolean(busy) || ineligible}
          onClick={() => void act("download")}
        >
          Télécharger le GPX
        </button>
        <IonButton
          disabled={Boolean(busy) || !canSend}
          onClick={() => void act("send")}
        >
          Envoyer vers Strava
        </IonButton>
      </div>
      {ineligible && (
        <p role="status">Cette sortie n’a pas de tracé GPS exportable.</p>
      )}
      {(state === "not-linked" || state === "unavailable") && (
        <Link to="/parametres">Connecter Strava dans les paramètres</Link>
      )}
      {pending && <p role="status">Envoi vers Strava en cours…</p>}
      {state === "unknown" && (
        <p role="status">Résultat à vérifier dans Strava.</p>
      )}
      {state === "failed" && (
        <p role="status">Échec de l’envoi. Vous pouvez réessayer.</p>
      )}
      {state === "unavailable" && (
        <p role="status">Envoi vers Strava indisponible.</p>
      )}
      {exportStatus?.state === "published" && exportStatus.activityId && (
        <a
          href={`https://www.strava.com/activities/${encodeURIComponent(exportStatus.activityId)}`}
          target="_blank"
          rel="noreferrer"
        >
          Voir sur Strava
        </a>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
