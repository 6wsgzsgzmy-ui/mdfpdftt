# Modif PDF

Application web pour iPhone (iOS 27) qui modifie des PDF directement sur l'appareil, même sans internet.

## Ce qu'elle fait

- **Texte** : touchez un texte pour le corriger, le déplacer, le restyler ou le supprimer. La police, la taille, la couleur et l'alignement d'origine sont conservés ; les paragraphes se recomposent, et la suite de la page (textes, images, tableaux) descend si le texte s'allonge, puis remonte si vous le raccourcissez.
- **Ajout de texte** : écrivez où vous voulez sur la page.
- **Images** : remplacer, déplacer, redimensionner, pivoter, supprimer, ajouter.
- **Masquer** une zone, utile sur les pages numérisées.
- **Fusionner** plusieurs PDF dans l'ordre choisi, avec un signet par document.
- **Pages** : réordonner, pivoter, supprimer, insérer un autre PDF.
- **Formulaires et annotations** : remplir les champs, cocher, modifier les textes posés avec « Annoter » d'iOS.
- Annuler et rétablir, enregistrement automatique dans l'app, partage vers Fichiers.

Aucun document n'est envoyé sur internet.

## Mettre l'app en ligne avec GitHub Pages

1. Avec un compte GitHub gratuit, le dépôt doit être public : **Settings → General → Danger Zone → Change visibility**.
2. **Settings → Pages → Build and deployment** : *Deploy from a branch*, branche `main`, dossier `/ (root)`, puis **Save**.
3. Après une minute environ, l'app est à l'adresse `https://<compte>.github.io/mdfpdftt/`.

## L'installer sur l'iPhone

1. Ouvrir l'adresse dans Safari, toucher **Partager**, puis **Sur l'écran d'accueil**.
2. Lancer l'app une première fois avec internet, jusqu'au message « Prêt à fonctionner hors ligne ».

## À savoir

- La plupart des PDF n'embarquent que les lettres déjà utilisées. Si une lettre manque, le mot concerné est écrit avec une police libre proche ; l'app le signale pendant la saisie.
- « Masquer » cache une zone à l'écran et à l'impression, mais ce qui est dessous reste dans le fichier. Un texte ou une image *supprimés*, eux, en sont réellement retirés.
- Si la page est pleine, un texte allongé recouvre la suite : l'app prévient, et il suffit de réduire ou de déplacer un bloc.
- Un PDF protégé contre la modification demande le mot de passe de son propriétaire. La copie modifiée n'est plus protégée.
- Modifier un PDF signé rend sa signature invalide.

## Organisation du code

| Dossier | Rôle |
| --- | --- |
| `src/engine/` | Moteur : lecture du contenu des pages, polices, regroupement en paragraphes, réécriture, décalage de la suite, fusion, export |
| `src/ui/` | Interface |
| `src/static/` | Page, styles, manifeste, service worker, document d'exemple |
| `fonts/` | Polices libres pour les caractères manquants et le texte ajouté |
| `tools/` | Construction et génération des données |
| `tests/` | Tests du moteur |

Les fichiers à la racine (`index.html`, `app.js`, `worker.js`, `sw.js`…) sont construits à partir de `src/`.

```sh
npm install
npm run build   # reconstruit l'app
npm test        # tests du moteur
npm run serve   # essai local sur http://localhost:8080/mdfpdftt/
```

Affichage par [PDFium](https://pdfium.googlesource.com/pdfium/), structure des fichiers par [pdf-lib (Cantoo)](https://github.com/cantoo-scribe/pdf-lib). Licences des composants : `licences.html`.
