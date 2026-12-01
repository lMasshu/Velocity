import { IonIcon, useIonRouter } from "@ionic/react";
import { arrowBack } from "ionicons/icons";
import "./TopBar.css";

export default function FriendsBackButton({
  to,
  label,
  accessibleLabel,
}: {
  to: string;
  label: string;
  accessibleLabel: string;
}) {
  const router = useIonRouter();

  return (
    <button
      type="button"
      className="friends-back-button"
      aria-label={accessibleLabel}
      onClick={() => router.push(to, "back", "replace")}
    >
      <IonIcon icon={arrowBack} aria-hidden="true" />
      {label}
    </button>
  );
}
