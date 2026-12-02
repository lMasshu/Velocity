# Exporter une course vers Strava

Le téléchargement GPX est disponible pour les courses dont Stride Quest a conservé un tracé GPS horodaté. Il ne demande pas de compte Strava. Les simulations et les sorties anciennes sans enregistrement ne sont pas exportables.

## Activer la liaison

1. Renseigner les variables `STRAVA_*` du [fichier d’exemple de l’API](../apps/api/.env.example). `STRAVA_TOKEN_KEY` est une clé stable de 32 octets encodée en hexadécimal. En production, utiliser des URL HTTPS et déclarer chez Strava le domaine du callback.
2. Sur une base existante, appliquer `014_strava_connection.sql`, puis `015_strava_exports.sql`. Le worker d’export tourne dans le service API quand la configuration Strava est complète.
3. Dans **Paramètres → Strava**, connecter le compte. La section reste visible même si le serveur n’a pas de configuration Strava : le bouton est alors désactivé et un message l’explique. Sur Android, fermer l’onglet Strava après autorisation pour revenir aux paramètres de l’application.

## Intégration dans le détail d’une course

L’écran `/activites/:activityId` existe déjà : il place `<ActivityExportActions activityId={activity.id} />` en bas de la page. Le contenu de détail (tracé, statistiques, découpage) reste à intégrer, un TODO le signale. L’historique du profil ouvre cet écran par le lien « Voir le détail ».

Le composant gère le téléchargement GPX, l’envoi à la demande et le lien vers l’activité publiée. Les deux boutons restent visibles ; une sortie sans tracé GPS exportable les affiche désactivés avec une explication. Sur Android, le GPX s’ouvre dans le menu natif de partage pour être enregistré ou transmis.

Si l’état est « Résultat à vérifier », vérifier le compte Strava : la réponse à l’envoi a pu être perdue après l’acceptation du fichier. Stride Quest ne le renvoie pas automatiquement.

Le dédoublonnage s’applique à une course et à son compte Strava destinataire. Une course déjà envoyée à un compte peut être envoyée à un autre compte après l’avoir explicitement relié.
