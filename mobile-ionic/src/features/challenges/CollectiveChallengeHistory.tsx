import { useEffect, useRef, useState } from "react";
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonModal,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import type { LiveRaid } from "../../data/liveRaid";
import { apiClient } from "../../services/apiClient";
import {
  collectiveChallengeScopeLabel,
  collectiveChallengeStateLabel,
} from "../../services/collectiveChallenge";

// Défis nationaux antérieurs aux cycles : mêmes identifiants que pgRaidCycles.
const legacyNationalIds = new Set([
  "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  "bbbbbbbc-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
]);

function HistoryList() {
  const [results, setResults] = useState<LiveRaid[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void apiClient.listRaids("recent", false).then(
      (raids) => {
        if (active)
          setResults(raids.filter((raid) => raid.status !== "active"));
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  if (failed) {
    return (
      <>
        <p role="status">Historique indisponible pour le moment.</p>
        <button
          type="button"
          className="sq-button-secondary"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          Réessayer
        </button>
      </>
    );
  }
  if (!results) return <p role="status">Chargement de l’historique…</p>;
  if (results.length === 0) return <p>Aucun défi collectif terminé.</p>;

  return (
    <ul className="sq-defis-raid-history">
      {results.map((raid) => (
        <li key={raid.id}>
          <strong>{raid.name}</strong>
          <span>
            {legacyNationalIds.has(raid.id)
              ? "National"
              : collectiveChallengeScopeLabel(raid)}
          </span>
          <span>{collectiveChallengeStateLabel(raid.status)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function CollectiveChallengeHistory({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const modal = useRef<HTMLIonModalElement>(null);

  return (
    <IonModal
      ref={modal}
      isOpen={isOpen}
      onDidDismiss={onClose}
      aria-label="Historique des défis collectifs"
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>Historique</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={() => void modal.current?.dismiss()}>
              Fermer
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        {isOpen && <HistoryList />}
      </IonContent>
    </IonModal>
  );
}
