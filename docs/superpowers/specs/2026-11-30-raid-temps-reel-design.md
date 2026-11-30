# Combat de boss en temps réel — conception alpha

## Parcours joueur

Au lancement d’un enregistrement dans l’app, le joueur choisit Course, Vélo ou Natation. Les trois sports peuvent infliger des dégâts à chaque boss. La natation nécessite un tracé GPS exploitable en eau libre. Les séances importées après la sortie ne contribuent pas.

La carte montre le contour des zones et indique le boss ciblé. L’effort est attribué automatiquement au boss actif dont le centre est le plus proche parmi les zones qui couvrent la portion parcourue. En chevauchement, une même portion ne compte qu’une fois. La cible change automatiquement si un autre boss devient le plus proche ou si le boss ciblé est vaincu. Sans cible, l’enregistrement continue.

La fiche du boss affiche les PV, ses sensibilités et la contribution personnelle confirmée. Dans **Défis → Raids récents**, le joueur retrouve la fiche, le résultat et sa contribution. Supprimer la sortie ne retire aucun dégât confirmé.

## Premiers boss

| Boss | Zone |
| --- | --- |
| Géant Skelette | Cercle de **10 km de rayon** autour de Cuignière (60130). |
| Tasty Crousty | **France métropolitaine, Corse comprise**, représentée par ses limites géographiques. |

Pour la recette, Tasty Crousty a un épicentre provisoire au centre de la métropole (2,2137° E, 46,6034° N). Il sert uniquement à départager les zones qui se chevauchent.

## Calcul des dégâts

- Seule la portion effectuée en mouvement, dans la zone et pendant un enregistrement actif compte. Les pauses et arrêts n’ajoutent ni dégâts ni endurance.
- La distance en zone sert de base. Le bonus de vitesse est calculé sur chaque intervalle validé et pondéré par sa durée : à conditions égales, 30 secondes à 20 km/h rapportent six fois le bonus de vitesse de 5 secondes à cette allure.
- L’endurance progresse par paliers plafonnés. Un palier bonifie les efforts suivants. Le temps cumulé est conservé par boss pendant le même enregistrement, y compris après une pause, une sortie de zone ou un changement de cible.
- En course et à vélo, le dénivelé positif augmente les dégâts ; le dénivelé négatif les réduit légèrement sur les portions de descente seulement. Le dénivelé est neutre en natation.
- Les barèmes tiennent compte du sport et des sensibilités du boss. Les valeurs, seuils et plafonds restent à calibrer ; aucun sport ne doit être neutralisé.

## Approche retenue

Les simples lots toutes les cinq secondes suffisent pour les dégâts et la reprise, mais les événements du boss attendent le prochain rafraîchissement. Une connexion ouverte pour transmettre chaque relevé rend les échanges plus immédiats, tout en nécessitant une file locale et une reprise après déconnexion.

L’approche hybride retenue envoie les relevés par lots environ toutes les cinq secondes et pousse les événements marquants dès leur confirmation. Le rafraîchissement habituel prend le relais quand le canal d’événements est indisponible. Les PV et les dégâts affichés comme confirmés proviennent du serveur.

Le client conserve les relevés jusqu’à confirmation, indépendamment de la sauvegarde de l’activité. Le serveur authentifie la session, contrôle la cohérence des relevés avec le sport déclaré, écarte les mesures GPS aberrantes et tranche l’éligibilité dans PostGIS. L’écriture de la contribution et la réduction des PV sont atomiques et résistantes aux réessais et aux envois concurrents. Les PV ne peuvent pas devenir négatifs.

## Hors ligne et résultats définitifs

L’enregistrement peut démarrer sans réseau, même sans raid en cache. Si le raid est connu, l’app affiche une estimation provisoire et garde les derniers PV confirmés ; sinon, elle affiche « Vérification à la reconnexion ». Au retour du réseau, le total confirmé remplace l’estimation.

Le serveur retrouve le raid éligible d’après les relevés horodatés. Il accepte les contributions différées jusqu’à sept jours après la fin du raid. Si le raid est déjà terminé, l’effort éligible qui précède la victoire ou l’expiration alimente uniquement le bilan personnel et le joueur en est informé. Les PV, le résultat et l’heure de fin restent définitifs. Au-delà du délai, la contribution est refusée avec un motif ; la sortie reste enregistrable.

## Critères de recette

- Deux comptes voient les mêmes PV confirmés ; leurs contributions concurrentes comptent chacune une fois, y compris après renvoi.
- Une sortie en zone montre ses dégâts avant la sauvegarde. Supprimer la sortie ne modifie ni les PV ni le bilan.
- Vérifier l’entrée et la sortie de zone, le chevauchement, la bascule après une victoire et l’absence de raid actif.
- Vérifier les trois sports, les bonus proportionnels à la durée, les paliers, les pauses et la reprise du palier après retour en zone.
- Couper le réseau avant ou pendant la sortie ; vérifier la reprise avec et sans raid en cache, le bilan après victoire ou expiration, la limite de sept jours et le rafraîchissement de secours.
- Exécuter les tests d’intégration avec PostGIS et recetter les parcours sur Android avec deux comptes.
