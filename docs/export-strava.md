# Exporter une course vers Strava

Le téléchargement GPX et l’envoi vers Strava sont disponibles pour toute sortie, quel que soit le sport, dont Stride Quest a conservé un tracé GPS horodaté. Le GPX ne demande pas de compte Strava. Les simulations et les sorties anciennes sans enregistrement ne sont pas exportables.

À l’envoi, le sport est transmis à Strava (`sport_type`, `STRAVA_SPORT_TYPES` dans `apps/api/src/core/services/activityGpx.ts`) : course `Run`, trail `TrailRun`, marche `Walk`, randonnée `Hike`, vélo `Ride`, VTT `MountainBikeRide`, natation `Swim`, ski de fond `NordicSki`.

## Activer la liaison

1. Renseigner les variables `STRAVA_*` du [fichier d’exemple de l’API](../apps/api/.env.example). `STRAVA_TOKEN_KEY` est une clé stable de 32 octets encodée en hexadécimal. En production, utiliser des URL HTTPS et déclarer chez Strava le domaine du callback (« Authorization Callback Domain » : `localhost` en local, le domaine du serveur en recette). Strava n’accepte qu’un domaine par application.
2. Sur une base existante, appliquer `014_strava_connection.sql`, puis `015_strava_exports.sql`. Le worker d’export tourne dans le service API quand la configuration Strava est complète.
3. Dans **Paramètres → Strava**, connecter le compte. La section reste visible même si le serveur n’a pas de configuration Strava : le bouton est alors désactivé et un message l’explique. Sur Android, fermer l’onglet Strava après autorisation pour revenir aux paramètres de l’application.

## Intégration dans le détail d’une course

Depuis « Dernière sortie » sur l’accueil ou une carte de l’historique du profil, ouvrir la fiche pour consulter le parcours, les statistiques et les passages par kilomètre lorsque les relevés GPS le permettent. Les actions GPX et Strava figurent sous les détails de la sortie synchronisée.

Le composant gère le téléchargement GPX, l’envoi à la demande et le lien vers l’activité publiée. Les deux boutons restent visibles ; une sortie sans tracé GPS exportable les affiche désactivés avec une explication. Sur Android, le GPX s’ouvre dans le menu natif de partage pour être enregistré ou transmis.

Si l’état est « Résultat à vérifier », vérifier le compte Strava : la réponse à l’envoi a pu être perdue après l’acceptation du fichier. Stride Quest ne le renvoie pas automatiquement.

Le dédoublonnage s’applique à une course et à son compte Strava destinataire. Une course déjà envoyée à un compte peut être envoyée à un autre compte après l’avoir explicitement relié.
