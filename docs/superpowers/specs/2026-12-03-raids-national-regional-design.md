# Raids nationaux et régionaux — V1

- Dragon des forêts récurrent : métropole, Corse comprise, du premier du mois à 00 h au premier du mois suivant. Un boss récurrent par région administrative métropolitaine, du lundi à 00 h au lundi suivant. Calendrier en `Europe/Paris`.
- Une portion GPS valide est découpée aux frontières géographiques et de cycle. Elle produit un seul calcul de dégâts ; chaque sous-portion est créditée à 100 % à son raid régional et au raid national, si chacun est éligible. La région choisie à l’écran ne change pas cette attribution.
- Un boss vaincu le reste et demeure visible jusqu’au renouvellement. Au renouvellement, le nouveau boss repart à plein. L’ancien accepte les portions enregistrées pendant son cycle et reçues dans les 24 h suivant sa clôture ; s’il est encore vivant après ce délai, son résultat devient « Temps écoulé ».
- Un bonus d’XP distinct par raid vaincu, automatique et unique par joueur ayant des dégâts confirmés. Un contributeur dont la sortie arrive dans le délai peut obtenir son bonus après la victoire. Le bonus national dépasse les bonus régionaux.
- Les PV et le bonus sont réglables entre cycles et figés à l’ouverture. Choisir les valeurs initiales d’après le barème et les dégâts observés.
- Dans Défis, afficher le Dragon, le boss de la région détectée ou choisie, leurs échéances et leur résultat. Garder l’illustration du Dragon et l’historique par cycle.

## Valeurs initiales

| Portée | PV | Bonus de victoire |
|---|---:|---:|
| Dragon des forêts | 2 500 000 | 500 XP |
| Chaque gardien régional | 250 000 | 150 XP |

Le Dragon reprend son plafond de PV existant. Les 19 contributions locales totalisaient 23 dégâts appliqués : cet échantillon de test ne permet pas de prédire une semaine de participation réelle. Les PV régionaux sont donc provisoires. Les bonus prennent pour repère la quête du jour, autour de 200 XP.

Modifier `max_health` et `reward_xp` dans `raid_cycle_configs` pour les futurs cycles (`code = 'national'` pour le Dragon, code INSEE pour une région). La migration `023_raid_cycles.sql` doit être appliquée avant de démarrer la nouvelle API sur une base existante.
