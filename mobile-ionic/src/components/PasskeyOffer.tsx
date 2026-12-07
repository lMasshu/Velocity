import { useState } from "react";
import { IonAlert } from "@ionic/react";
import { authErrorMessage, useAuth } from "../auth/authContext";
import { createAndroidPasskey } from "../auth/createAndroidPasskey";

export default function PasskeyOffer() {
  const { passkeyOffer, dismissPasskeyOffer, player } = useAuth();
  const [error, setError] = useState<string>();

  if (!player) return null;
  return (
    <>
      <IonAlert
        isOpen={Boolean(passkeyOffer)}
        header="Créer une clé d’accès ?"
        message="Vous pourrez vous reconnecter avec le déverrouillage de votre appareil."
        onDidDismiss={dismissPasskeyOffer}
        buttons={[
          { text: "Plus tard", role: "cancel" },
          {
            text: "Créer une clé d’accès",
            handler: () => {
              void createAndroidPasskey().catch((cause) =>
                setError(authErrorMessage(cause)),
              );
            },
          },
        ]}
      />
      {error && (
        <IonAlert
          isOpen
          header="Clé d’accès non créée"
          message={error}
          buttons={["OK"]}
          onDidDismiss={() => setError(undefined)}
        />
      )}
    </>
  );
}
