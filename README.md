# Finger Foot

Jeu de football vu du dessus, pensé pour le tactile : l'index et le majeur sont les jambes du footballeur.

Pour jouer, ouvrir `index.html` dans un navigateur (de préférence sur téléphone). Aucune dépendance ni build.
Pour tester sur mobile en local : `python3 -m http.server` puis ouvrir `http://<ip-du-pc>:8000`.

## Commandes

| Geste | Action |
|---|---|
| Glisser l'index et le majeur **alternativement vers le bas** | Courir (le terrain défile). Alterner vite = courir vite ; le même doigt deux fois de suite est moins efficace. |
| **Tourner le téléphone** (boussole 🧭, activable au départ ou avec le bouton en jeu) | Tourner : le joueur pivote comme le téléphone |
| Glisser un doigt **sur le côté** | Tourner aussi (on « pousse » le sol : glisser à gauche fait tourner à droite) |
| **Coup de doigt rapide vers le haut**, ballon au pied | Frappe orientée selon l'angle du geste. Doux = **passe** (assistée vers le partenaire visé), fort = **tir** |
| **Taper sur un partenaire** (ou sur sa flèche bleue) avec le ballon | **Passe** directe vers lui |
| **Taper n'importe où** quand la cible jaune est sur le porteur adverse (moins de 7 m), ou taper sur un adversaire, ou coup de doigt vers le haut sans le ballon | **Tacle glissé** guidé vers lui |
| **Double tap** avec le ballon (à gauche ou à droite de l'écran) | **Feinte** de ce côté : les défenseurs proches sont souvent déséquilibrés |

- Le partenaire entouré d'un cercle vert pointillé est celui qui recevra une passe dans ta direction (coup de doigt doux).
- Après une passe, le passeur fait un appel de balle vers l'avant pour proposer une une-deux.
- À chaque arrêt de jeu (coup d'envoi, touche, corner, six mètres), un écran propose 6 stratégies collectives : Équilibré, Possession, Sur les ailes, Contre-attaque, Pressing, Bloc bas. Elles changent le placement, les appels et le pressing de tes partenaires. Les Rouges choisissent aussi la leur selon le score.
- Sans le ballon, ton joueur s'oriente tout seul vers le ballon : il suffit de courir pour aller le chercher.
- À la réception (passe, interception, tacle), le joueur se tourne vers le but adverse.
- Un coup de doigt doux à peu près vers un partenaire (tolérance d'environ 40°) fait une passe dont la trajectoire s'ajuste pour arriver dans ses pieds.
- Quand un gardien a le ballon en main, les adversaires doivent sortir de la surface ; il relance une fois la surface dégagée et ne peut pas être taclé.
- Quand tu as le ballon, tes partenaires sprintent plus vite que toi pour monter devant et cherchent l'espace le plus libre (loin des adversaires, ligne de passe dégagée).
- Une frappe forte hors de portée de tir (plus de 28 m du but) devient une **passe longue** vers le partenaire le plus démarqué dans la direction du geste. Le badge « 🎯 À portée de tir » indique quand une frappe forte sera un vrai tir.
- Une passe à un partenaire fait tourner le terrain : on contrôle alors le receveur et le ballon arrive dans ses pieds par le bas de l'écran.
- Courir avec le ballon le pousse devant soi à chaque foulée.
- Les adversaires peuvent te tacler : tu perds le ballon et tu es déséquilibré un court instant.
- La mini-carte (en haut à droite) affiche toujours le but à attaquer en haut (en jaune), les partenaires (bleu), les adversaires (rouge) et le ballon. Au bord de l'écran, une flèche jaune « BUT » indique le but adverse et des flèches bleues (avec la distance) les 3 partenaires les plus proches hors champ.

Au clavier (pour tester sur ordinateur) : ↑ courir, ← → tourner, Espace (maintenir puis relâcher) pour frapper ou tacler, F pour feinter, clic sur un adversaire pour tacler.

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
