# Flèches de sens sur le tracé de quête

## Intention

Sur la carte, une boucle de quête n'indique pas dans quel sens la parcourir. Le joueur doit pouvoir lire la direction d'un coup d'œil, sans lancer le guidage.

Le rendu attendu reprend la forme d'un trait ponctué de chevrons :

```text
-------------->------------------->--------------------->---------------->
```

## Objectifs

- Afficher des chevrons réguliers le long du tracé de quête, orientés dans l'ordre des coordonnées.
- Garder une densité lisible à tous les zooms utiles.
- Fonctionner aussi en mode carte de repli (tuiles raster, sans police ni sprite).

## Non-objectifs

- Pas de flèches sur le tracé d'activité enregistré en direct : le joueur est déjà en mouvement.
- Pas de flèches sur l'aperçu statique `QuestTracePreview`.
- Pas de guidage virage par virage ni de recalcul de direction.

## Approches

| Approche | Bilan |
| --- | --- |
| `symbol` avec une image de chevron créée à l'exécution | Alignement automatique sur les virages, espacement constant en pixels, compatible avec tous les styles. **Retenue.** |
| `line-pattern` avec une image répétée | Moins de code, mais le motif s'étire avec l'épaisseur du trait et se déforme dans les courbes. |
| Chevron en texte (`❯`) | Invisible sans glyphes, donc en mode de repli raster. Écartée. |

## Conception

- Une image de chevron vert (`#aff33e`) avec un contour sombre (`#020617`) est dessinée dans un canevas de 24 px logiques à 2× puis ajoutée à la carte sous l'identifiant `route-arrow`.
- Une couche `symbol` `route-arrows` consomme `route-source` avec `symbol-placement: "line"`, `symbol-spacing: 55`, `icon-rotation-alignment: "map"`, `icon-allow-overlap: true`.
- Les chevrons restent disponibles au zoom choisi automatiquement pour cadrer la quête.
- L'image et la couche sont reposées à chaque `style.load`, car un changement de thème recrée le style.

## Décisions laissées au constructeur

- Forme exacte du chevron (épaisseur du trait, débord sur la ligne) tant que le rendu reste lisible sur le vert `#aff33e`.
- Emplacement du module utilitaire dans `mobile-ionic/src/services/`.
