/**
 * GPS refusé ou indisponible : le joueur est prévenu au lieu de lancer une course
 * vide. Rien n'est affiché pendant une simulation ou sans erreur GPS.
 */
export default function GpsNotice({
  error,
  denied,
  simulating,
  onRetry,
}: {
  error: string | null;
  denied: boolean;
  simulating: boolean;
  onRetry: () => void;
}): React.JSX.Element | null {
  if (simulating || !error) return null;
  return (
    <div className="sq-workout-gps-alert" role="alert">
      <p>
        {denied
          ? "Localisation refusée : autorise Velocity à utiliser ta position (réglages du téléphone ou du navigateur) pour enregistrer ta course."
          : error}
      </p>
      <button type="button" onClick={onRetry}>
        Réessayer
      </button>
    </div>
  );
}
