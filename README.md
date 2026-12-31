# Modif PDF

Application web pour iPhone (iOS 27) qui scanne des documents, modifie des PDF et les range, directement sur l'appareil, même sans internet.

## Ce qu'elle fait

- **Scanner** : l'appareil photo suit les bords de la feuille et prend la photo tout seul quand l'image est stable ; plusieurs pages à la suite. On peut aussi partir d'une photo déjà prise.
- **Traitement des scans** : page redressée, bords bombés aplatis, ombres et teinte du papier effacées, encre renforcée, page remise à l'endroit. Quatre rendus au choix : couleur, gris, noir et blanc, photo. Recadrage à la main avec une loupe.
- **Enregistrement en PDF ou en JPEG**, et conversion de l'un vers l'autre à tout moment.
- **Mes documents** : dossiers, recherche, tri, liste ou vignettes, sélection multiple (partager, déplacer, fusionner, supprimer), renommer, dupliquer. Un document supprimé reste récupérable 30 jours.
- **Texte des PDF** : touchez un texte pour le corriger, le déplacer, le restyler ou le supprimer. La police, la taille, la couleur et l'alignement d'origine sont conservés ; les paragraphes se recomposent, et la suite de la page (textes, images, tableaux) descend si le texte s'allonge, puis remonte si vous le raccourcissez.
- **Ajout de texte** : écrivez où vous voulez sur la page.
- **Images** : remplacer, déplacer, redimensionner, pivoter, supprimer, ajouter.
- **Masquer** une zone, utile sur les pages numérisées.
- **Fusionner** plusieurs PDF ou images dans l'ordre choisi, avec un signet par document.
- **Pages** : réordonner, pivoter, supprimer, ajouter un scan, un fichier ou un autre document.
- **Formulaires et annotations** : remplir les champs, cocher, modifier les textes posés avec « Annoter » d'iOS.
- Annuler et rétablir, enregistrement automatique dans l'app, partage vers Fichiers ou Photos.

Aucun document n'est envoyé sur internet : ni les photos, ni les scans, ni les PDF.

## Mettre l'app en ligne avec GitHub Pages

1. Avec un compte GitHub gratuit, le dépôt doit être public : **Settings → General → Danger Zone → Change visibility**.
2. **Settings → Pages → Build and deployment** : *Deploy from a branch*, branche `main`, dossier `/ (root)`, puis **Save**.
3. Après une minute environ, l'app est à l'adresse `https://<compte>.github.io/mdfpdftt/`.

## L'installer sur l'iPhone

1. Ouvrir l'adresse dans Safari, toucher **Partager**, puis **Sur l'écran d'accueil**.
2. Lancer l'app une première fois avec internet, jusqu'au message « Prêt à fonctionner hors ligne ».

## Mettre à jour

L'app cherche une nouvelle version à chaque ouverture avec internet, puis affiche « Une nouvelle version est prête » : toucher **Mettre à jour**. Les documents restent en place.

## À savoir

- Les documents sont gardés dans l'app, sur l'appareil. Supprimer l'app de l'écran d'accueil les efface : partagez vers Fichiers ce qui compte vraiment.
- iOS peut redemander l'accès à l'appareil photo. S'il a été refusé : Réglages → Apps → Safari → Appareil photo.
- Pour un bon scan : feuille à plat, fond plus foncé que le papier, toute la page dans l'image. Sur une table blanche, les bords se placent au besoin à la main avec « Recadrer ».
- Un scan est une image : le texte ne s'y sélectionne pas. Pour le corriger, « Masquer » puis « Texte ».
- Un document JPEG garde sa photo d'origine : on peut le recadrer ou changer son rendu plus tard. Un scan enregistré en PDF ne garde que la page finie.
- La plupart des PDF n'embarquent que les lettres déjà utilisées. Si une lettre manque, le mot concerné est écrit avec une police libre proche ; l'app le signale pendant la saisie.
- « Masquer » cache une zone à l'écran et à l'impression, mais ce qui est dessous reste dans le fichier. Un texte ou une image *supprimés*, eux, en sont réellement retirés.
- Si la page est pleine, un texte allongé recouvre la suite : l'app prévient, et il suffit de réduire ou de déplacer un bloc.
- Un PDF protégé contre la modification demande le mot de passe de son propriétaire. La copie modifiée n'est plus protégée.
- Modifier un PDF signé rend sa signature invalide.

## Organisation du code

| Dossier | Rôle |
| --- | --- |
| `src/engine/` | Moteur : lecture du contenu des pages, polices, regroupement en paragraphes, réécriture, décalage de la suite, fusion, export |
| `src/scan/` | Scanner : repérage de la page, mise à plat, lisibilité, sens de lecture, fabrication du PDF |
| `src/ui/` | Interface |
| `src/static/` | Page, styles, manifeste, service worker, document d'exemple |
| `fonts/` | Polices libres pour les caractères manquants et le texte ajouté |
| `tools/` | Construction et génération des données |
| `tests/` | Tests du moteur et du scanner |

Les fichiers à la racine (`index.html`, `app.js`, `worker.js`, `scan.js`, `sw.js`…) sont construits à partir de `src/`.

```sh
npm install
npm run build   # reconstruit l'app
npm test        # tests du moteur et du scanner
npm run serve   # essai local sur http://localhost:8080/mdfpdftt/
```

Affichage par [PDFium](https://pdfium.googlesource.com/pdfium/), structure des fichiers par [pdf-lib (Cantoo)](https://github.com/cantoo-scribe/pdf-lib). Licences des composants : `licences.html`.
