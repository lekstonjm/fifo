# Finger Foot

Jeu de football vu du dessus, pensé pour le tactile : l'index et le majeur sont les jambes du footballeur.

Pour jouer, ouvrir `index.html` dans un navigateur (de préférence sur téléphone). Aucune dépendance ni build.
Pour tester sur mobile en local : `python3 -m http.server` puis ouvrir `http://<ip-du-pc>:8000`.

## Commandes

| Geste | Action |
|---|---|
| Glisser l'index et le majeur **alternativement vers le bas** | Courir (le terrain défile). Alterner vite = courir vite ; le même doigt deux fois de suite est moins efficace. |
| Glisser un doigt **sur le côté** | Tourner (on « pousse » le sol : glisser à gauche fait tourner à droite) |
| **Coup de doigt rapide vers le haut**, ballon au pied | Frappe orientée selon l'angle du geste. Doux = **passe** (assistée vers le partenaire visé), fort = **tir** |
| Même geste **sans le ballon**, près d'un adversaire | **Tacle glissé** |

- Une passe à un partenaire fait tourner le terrain : on contrôle alors le receveur et le ballon arrive dans ses pieds par le bas de l'écran.
- Courir avec le ballon le pousse devant soi à chaque foulée.
- Les adversaires peuvent te tacler : tu perds le ballon et tu es déséquilibré un court instant.
- La mini-carte (en haut à droite) affiche toujours le but à attaquer en haut (en jaune), les partenaires (bleu), les adversaires (rouge) et le ballon. Une flèche « BUT » indique la direction du but adverse quand il est hors de l'écran.

Au clavier (pour tester sur ordinateur) : ↑ courir, ← → tourner, Espace (maintenir puis relâcher) pour frapper ou tacler.

## Fichiers

- `index.html` : page et écrans d'accueil et de fin
- `style.css` : styles
- `game.js` : moteur du jeu (physique, IA, contrôles tactiles, rendu, mini-carte)

## PWA et GitHub Pages

Le jeu est une PWA installable (manifeste, icônes, service worker pour jouer hors ligne).
Sur le téléphone, ouvrir la page puis « Ajouter à l'écran d'accueil ».

Le workflow `.github/workflows/pages.yml` publie le jeu sur GitHub Pages à chaque push sur `main`
(réglage requis une fois : *Settings → Pages → Source : GitHub Actions*).
Adresse : https://lekstonjm.github.io/fifo/

Après une modification des fichiers du jeu, incrémenter `VERSION` dans `sw.js`.
