# Modif PDF

Application web pour iPhone (iOS 27) qui scanne des documents, reconnaît leur texte, modifie des PDF et les range, directement sur l'appareil, même sans internet.

## Ce qu'elle fait

- **Scanner** : l'appareil photo suit les bords de la feuille et prend la photo tout seul quand l'image est stable ; plusieurs pages à la suite. On peut aussi partir d'une photo déjà prise.
- **Traitement des scans** : page redressée, bords bombés aplatis, ombres et teinte du papier effacées, encre renforcée, page remise à l'endroit. Quatre rendus au choix : couleur, gris, noir et blanc, photo. Recadrage à la main avec une loupe.
- **Texte des scans** : il est reconnu sur l'appareil, sans internet. On peut le chercher, le copier, le partager, et le corriger dans la page : seuls les mots changés sont réécrits, dans une police proche. Les scans plus anciens ou venus d'ailleurs se lisent avec « Reconnaître ».
- **Enregistrement en PDF ou en JPEG**, et conversion de l'un vers l'autre à tout moment.
- **Dossier dans Fichiers** : « Copier » range les documents dans un dossier de l'iPhone, « Modif PDF ». L'app signale ceux qui n'y ont pas encore de copie à jour ; elle sait vérifier ce dossier et tout y récupérer.
- **Mes documents** : dossiers, recherche dans les noms et dans le texte, tri, liste ou vignettes, sélection multiple (partager, déplacer, fusionner, supprimer), renommer, dupliquer. Un document supprimé reste récupérable 30 jours.
- **Texte des PDF** : touchez un texte pour le corriger, le déplacer, le restyler ou le supprimer. La police, la taille, la couleur et l'alignement d'origine sont conservés ; les paragraphes se recomposent, et la suite de la page (textes, images, tableaux) descend si le texte s'allonge, puis remonte si vous le raccourcissez.
- **Ajout de texte** : écrivez où vous voulez sur la page.
- **Images** : remplacer, déplacer, redimensionner, pivoter, supprimer, ajouter.
- **Masquer** une zone.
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

- Les documents sont gardés dans l'app, sur l'appareil. Supprimer l'app de l'écran d'accueil les efface, mais pas leurs copies dans Fichiers.
- iOS ne laisse aucune app web écrire seule dans Fichiers. La copie passe donc par la feuille de partage : **Copier**, **Enregistrer dans Fichiers**, **Sur mon iPhone**, dossier **Modif PDF**, **Enregistrer**. La première fois, il faut créer ce dossier. Pour tout retrouver ensuite, par exemple sur un nouvel iPhone : **Dossier dans Fichiers → Vérifier ou récupérer le dossier**.
- iOS peut redemander l'accès à l'appareil photo. S'il a été refusé : Réglages → Apps → Safari → Appareil photo.
- Pour un bon scan : feuille à plat, fond plus foncé que le papier, toute la page dans l'image. Sur une table blanche, les bords se placent au besoin à la main avec « Recadrer ».
- La reconnaissance du texte est faite pour le français. Elle lit aussi l'anglais et l'italien, un peu moins bien l'allemand et l'espagnol. L'écriture à la main n'est pas reconnue. Relisez les chiffres importants.
- Un scan enregistré en PDF contient son texte, invisible sous l'image : il se cherche et se copie aussi dans les autres lecteurs de PDF.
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
| `src/ocr/` | Reconnaissance du texte : préparation de la page, police et taille des mots, texte invisible du PDF |
| `src/ui/` | Interface |
| `src/static/` | Page, styles, manifeste, service worker, document d'exemple |
| `fonts/` | Polices libres pour les caractères manquants et le texte ajouté |
| `ocr/` | Tesseract compilé pour le web et son modèle français |
| `tools/` | Construction et génération des données |
| `tests/` | Tests du moteur, du scanner, de la reconnaissance du texte et du dossier |

Les fichiers à la racine (`index.html`, `app.js`, `worker.js`, `scan.js`, `ocr.js`, `sw.js`…) sont construits à partir de `src/`.

```sh
npm install
npm run build   # reconstruit l'app
npm test        # tous les tests
npm run serve   # essai local sur http://localhost:8080/mdfpdftt/
```

Affichage par [PDFium](https://pdfium.googlesource.com/pdfium/), structure des fichiers par [pdf-lib (Cantoo)](https://github.com/cantoo-scribe/pdf-lib), reconnaissance du texte par [Tesseract](https://github.com/tesseract-ocr/tesseract) avec [tesseract.js-core](https://github.com/naptha/tesseract.js-core). Licences des composants : `licences.html`.
