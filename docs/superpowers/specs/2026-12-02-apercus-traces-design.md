# Aperçus cartographiques des sorties et des quêtes

Sur `develop`, afficher un bandeau cartographique pour chaque sortie individuelle dont le tracé est présent, et pour les quêtes et parcours dont l’itinéraire est disponible. L’accueil et l’historique doivent utiliser le même rendu. Une statistique agrégée, une mention textuelle et un défi sans itinéraire n’affichent pas de carte.

## Approches

- **Retenue : image cartographique statique et tracé SVG local.** Le départ, l’arrivée et les coordonnées détaillées du trajet ne sont pas transmis à Mapbox. La requête révèle le centre et le zoom nécessaires au cadrage.
- **Carte interactive dans chaque carte de liste :** plus coûteuse à charger et à afficher pour un simple aperçu.
- **Tracé seul :** conservé comme repli hors ligne ou si le fond est indisponible.

Le bandeau s’adapte à la largeur de la carte. Le fond et le tracé respectent le thème clair ou sombre, avec un contour qui détache le tracé des rues. Le cadrage laisse une marge autour de l’itinéraire. Les vignettes se chargent à l’approche du défilement. En l’absence d’itinéraire, une illustration générique peut rester décorative, sans être annoncée comme le vrai tracé.

Pas de nouvelle dépendance, de changement de schéma ni d’élargissement de l’accès aux tracés entre joueurs.
