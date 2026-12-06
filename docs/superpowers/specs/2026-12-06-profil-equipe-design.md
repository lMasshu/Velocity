# Profil d’équipe — conception

## Intention

Donner aux équipes une identité reconnaissable dans Stride Quest. Les joueurs doivent pouvoir consulter cette fiche, tandis que le capitaine peut modifier le nom et la photo sans changements répétés : chaque champ a son propre délai de sept jours.

## Objectifs

- Afficher le nom et la photo (ou un avatar neutre à initiales) sur une fiche d’équipe consultable par les autres joueurs.
- Rendre cette fiche atteignable depuis la découverte d’équipes et les contextes de duel pertinents.
- Permettre au capitaine actuel de modifier le nom et la photo.
- Faire respecter côté serveur un délai glissant de sept jours, indépendant pour le nom et la photo, y compris face aux requêtes simultanées.
- Préserver les règles de confidentialité existantes : ne pas exposer les membres, leurs comptes, leurs distances ou leur activité au public par cette fiche.

## Hors périmètre

- Roster public, classement, statistiques ou coordonnées de membres sur la fiche.
- Modification par les membres non capitaines, historique public des noms, description, bannière ou galerie.
- Refonte des profils personnels, des règles de duel ou du système de photo des joueurs.

## Approches considérées

1. **Réglages réservés à l’écran Mon équipe** : moins de routes et d’interface, mais aucune vraie fiche consultable et aucune identité dans la découverte. Écartée, car elle ne répond pas au besoin d’un profil d’équipe.
2. **Profil public d’équipe léger — retenu** : fiche accessible aux joueurs connectés, centrée sur l’identité, reliée aux équipes découvertes et aux duels ; édition réservée au capitaine. C’est le meilleur équilibre entre visibilité et confidentialité.
3. **Profil communautaire complet** : roster, palmarès et contenu d’équipe public. Écarté pour cette livraison : cela élargit fortement les règles de visibilité des comptes privés et des blocages.

## Conception retenue

- « Public » signifie consultable par un joueur authentifié dans l’application, pas une page web anonyme/indexée. Le fait que l’application soit mobile ne supprime pas les accès directs : la fiche peut être rouverte depuis une navigation interne, une notification ou un identifiant conservé. Si la règle de blocage rend l’équipe inaccessible au joueur, la lecture directe répond `404`, comme une ressource introuvable, au lieu de contourner la découverte.
- La fiche montre le nom, la photo, le nombre de membres non sanctionnés (même règle que la recherche actuelle) et le sport courant. Elle ne contient pas de liste de personnes ni de statistiques individuelles. Utiliser un avatar neutre à initiales en l’absence de photo.
- Exposer une lecture par identifiant de l’équipe, avec réponse en liste blanche, accessible aux joueurs authentifiés. La route de photo exige également une authentification, sans reprendre la route de photo de joueur qui est actuellement publique. La fiche est atteignable depuis la découverte d’adversaires et les équipes d’un duel, sans changer les permissions de lecture des données des membres. Appliquer à l’accès direct la même règle de blocage que pour rendre l’équipe introuvable dans la découverte ; ne pas faire fuiter de contenu individuel par une URL de fiche.
- Les duels continuent de lire le nom courant de l’équipe, comme aujourd’hui ; le renommage ne crée pas de copie historique du nom dans le duel.
- Le capitaine actuel seul peut modifier le nom ou la photo. Le dépôt revérifie le rôle sous le verrou de la ligne `teams`, conformément aux garanties des écritures d’équipe.
- Chaque champ possède son propre horodatage de dernière modification : un changement n’affecte pas le délai de l’autre. La première modification est possible immédiatement après création (horodatage initial nul) ; après une modification réussie, une nouvelle modification du même champ est refusée jusqu’à `dernière modification + 7 jours`. Le calcul utilise l’horloge serveur UTC. Le délai appartient à l’équipe et ne repart pas lors d’un transfert de capitanat. Renvoyer le succès sans consommer le délai si le nom envoyé est identique au nom actuel.
- La suppression/remise à l’avatar par défaut est une modification de photo et consomme le même délai ; cela empêche de contourner la limite par alternance upload/suppression.
- Réutiliser la validation d’image éprouvée des avatars joueurs (JPEG, PNG ou WebP, vérification des octets, limite de taille) et le principe d’URL versionnée. Ajouter un stockage propre à l’équipe et une route d’image qui n’expose aucun autre champ. Côté mobile, charger ces octets par une requête API authentifiée puis une URL objet : un élément `<img src>` seul ne transmet pas le jeton Bearer.
- Les équipes fermées restent accessibles dans leur contexte historique avec leur identité, sans édition. Les notifications déjà émises gardent leur nom figé selon leur comportement actuel.

## Contraintes du dépôt

- Les équipes ont un dépôt de domaine commun aux adaptateurs PostgreSQL et mémoire ; les écritures PostgreSQL commencent par le verrou de l’équipe.
- Les schémas initiaux et migrations doivent rester synchronisés ; toute évolution exige une migration rejouable.
- Le client valide les DTO d’équipe champ par champ dans `mobile-ionic/src/services/teamsDto.ts`.
- Les photos de joueur utilisent déjà `AvatarService`, `IAvatarRepository`, `avatarUploadSchema` et des tests de validation. Le code d’équipe ne doit pas contourner ces contrôles de contenu.

## Vérification attendue

- Tests domaine et HTTP : permissions capitaine/membre, équipe absente/fermée, limites invalides et valides, première modification, délai propre à chaque champ, échéance exacte, appels concurrents, suppression de photo, et absence de données individuelles dans la fiche publique.
- Tests PostgreSQL pour migration, verrouillage et persistance de la fenêtre ; tests mémoire alignés.
- Tests mobile DTO, édition avec compte à rebours/indication d’éligibilité, erreurs et relance, ainsi que navigation vers la fiche depuis découverte et duel.
- Vérifier les règles de taille/format, l’absence d’URL obsolète en cache, la mise en page téléphone/desktop et le vocabulaire sportif.
