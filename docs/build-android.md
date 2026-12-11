# 🤖 Guide de Compilation & Déploiement Android — Stride Quest

Ce guide détaille la procédure complète pour compiler l'application mobile Stride Quest en fichier binaire Android (`app-debug.apk`) et l'installer sur un smartphone physique ou un émulateur.

---

## 1. Prérequis Système

Pour compiler l'application native Android, votre machine doit disposer de :
- **Node.js** : v22 récent (`node -v`).
- **Android Studio** : version Ladybug / Koala ou plus récente.
- **Android SDK** : API Level 34 à 36 installé via le SDK Manager d'Android Studio.
- **OpenJDK 21** : inclus directement avec Android Studio dans le répertoire JetBrains Runtime (`jbr`).

---

## 2. Configuration Cruciale du JDK (Java 21)

Capacitor 8 et le plugin Android Gradle moderne requièrent **Java 21** (`source release: 21`).

Afin d'éviter tout conflit de version (par exemple si un ancien JDK 17 ou 8 est présent dans vos variables d'environnement Windows), le projet est configuré de façon déterministe dans `mobile-ionic/android/gradle.properties` :

```properties
org.gradle.jvmargs=-Xmx1536m
org.gradle.java.home=C:/Program Files/Android/Android Studio/jbr
```

> **Attention sous Windows / cmd.exe** : Lors de l'affectation de variables en ligne de commande batch, veillez à ne jamais laisser d'espace avant `&&` (ex. `set "JAVA_HOME=..." &&`), sinon Windows intègre un espace parasite dans le chemin du JDK.

---

## 3. Procédure de Compilation Pas-à-Pas

La génération de l'APK s'effectue en 3 étapes successives :

### Étape 1 : Compilation des Assets Web (Vite)
Depuis la racine du projet :
```bash
npm run build
```
*Cette commande compile le code TypeScript et produit les fichiers statiques de production dans `mobile-ionic/dist/`.*

### Étape 2 : Synchronisation Capacitor
Injectez les assets web et les plugins natifs dans le projet Android :
```bash
cd mobile-ionic
npx cap sync android
```
*Capacitor copie les assets dans `android/app/src/main/assets/public` et met à jour les plugins (`geolocation`, `haptics`, `app`, `keyboard`, `status-bar`).*

Pour tester sur un téléphone avec l’API HTTP du PC, utiliser son adresse IP locale au build web (`$env:VITE_API_BASE_URL="http://<IP-du-PC>:3000"` sous PowerShell), puis définir `$env:STRIDE_ANDROID_LOCAL_API="1"` avant `cap sync android` et générer l’APK `debug`. Les deux appareils doivent partager le même réseau. Pour un build de distribution, utiliser une API HTTPS et retirer `STRIDE_ANDROID_LOCAL_API` avant la synchronisation.

### Étape 3 : Compilation Native Gradle (Génération APK)
Rendez-vous dans le dossier Android :
```bash
cd android
```

- **Depuis WSL (Windows Subsystem for Linux)** :
  ```bash
  cmd.exe /c "gradlew.bat assembleDebug"
  ```
- **Depuis PowerShell ou Invite de Commandes Windows** :
  ```cmd
  gradlew.bat assembleDebug
  ```
- **Depuis une machine Linux / Mac native** :
  ```bash
  ./gradlew assembleDebug
  ```

Résultat attendu : `BUILD SUCCESSFUL in ~15-20s`.

---

## 4. Emplacement de l'APK & Installation sur Smartphone

Une fois la compilation réussie, le fichier binaire se trouve dans :

```text
mobile-ionic/android/app/build/outputs/apk/debug/app-debug.apk
```

### Installation via ADB (Câble USB ou Wi-Fi) :
1. Activez le **Mode Développeur** et le **Débogage USB** sur votre smartphone Android.
2. Branchez votre téléphone à votre PC.
3. Vérifiez la détection de l'appareil :
   ```bash
   adb devices
   ```
4. Installez l'application :
   ```bash
   adb install -r mobile-ionic/android/app/build/outputs/apk/debug/app-debug.apk
   ```

---

## 5. Débogage & Consultation des Logs Natifs

Les traces du bridge Capacitor sont désactivées sur Android : certaines requêtes d’identité transportent un mot de passe. Utilisez les journaux propres aux plugins pour le diagnostic.

Pour inspecter la télémétrie GPS en direct ou observer les échanges réseau depuis le smartphone :

```bash
# Filtrer les logs Capacitor et Geolocation
adb logcat | grep -E "Capacitor|Geolocation|useActiveWorkout"
```

Vous pouvez également ouvrir le projet dans Android Studio pour profiter du profileur de performances :
```bash
cd mobile-ionic
npx cap open android
```

### Recette du Gestionnaire d’identifiants Android (#157)

Le parcours des mots de passe est désactivé par défaut. Pour le tester, définir `VITE_ANDROID_PASSWORD_CREDENTIALS=true` et `VITE_API_BASE_URL` vers l’API HTTPS de recette avant le build web, puis synchroniser Capacitor et lancer `:app:assembleRecette` avec Gradle depuis `mobile-ionic/android/`. Installer `app/build/outputs/apk/recette/app-recette.apk` et utiliser un compte de test.

« Velocity Recette » utilise le package `io.ionic.starter.recette`. On peut l’installer à côté de l’APK standard (`io.ionic.starter`) sans remplacer ses données ni partager ses entrées de mots de passe Android. La variante de recette d’identité n’embarque pas la configuration Firebase de l’APK standard et ne sert pas aux essais FCM.

1. Depuis le formulaire, réussir une inscription ou une connexion manuelle et accepter la proposition d’enregistrer le mot de passe. Vérifier qu’un seul dialogue de sauvegarde apparaît.
2. Se déconnecter, puis appuyer sur « Utiliser un mot de passe enregistré » et choisir le mot de passe. Vérifier que le compte s’ouvre sans nouvelle proposition de sauvegarde.
3. Refaire le parcours en refusant la sauvegarde : la session doit rester ouverte. Avec Retour ou sans identifiant enregistré, le formulaire doit rester utilisable.
4. Répéter sur Android 8 (API 26–27) avec les services Google Play à jour et sur Android 14+ avec un fournisseur tiers si disponible. Sur un appareil sans fournisseur compatible, le formulaire doit rester utilisable.

### Google natif et clés d’accès Android (#157)

Appliquer `032_auth_challenges.sql` et `033_passkeys.sql` avant d’activer les nouvelles méthodes. Garder des configurations distinctes pour la recette et la production : déclarer `io.ionic.starter.recette` dans OAuth et Digital Asset Links de recette, et réserver un domaine RP à la recette pour que ses clés d’accès restent séparées.

- Google : configurer le client OAuth Android pour le package et l’empreinte SHA‑1 de l’APK. Utiliser le même identifiant de **client Web** dans `GOOGLE_NATIVE_CLIENT_ID` (API) et `VITE_ANDROID_GOOGLE_CLIENT_ID` (APK). Laisser `GOOGLE_NATIVE_AUTH0_SUB_CONFIRMED` désactivé tant que la correspondance `google-oauth2|<sub Google>` n’a pas été vérifiée sur le tenant Auth0 utilisé, pour des comptes nouveaux et déjà liés.
- Clés d’accès : renseigner `PASSKEY_RP_ID` (nom DNS, sans schéma ni port) et `PASSKEY_ANDROID_ORIGINS` (liste séparée par des virgules des origines `android:apk-key-hash:<SHA-256 du certificat en base64url>`). Publier `/.well-known/assetlinks.json` en HTTPS sur le domaine du RP, avec `delegate_permission/common.get_login_creds`, le package et les certificats SHA‑256 des APK autorisées. Utiliser le certificat Play App Signing pour la distribution Play. Ne jamais autoriser le certificat debug en production. Définir `VITE_ANDROID_PASSKEYS=true` au build de recette (Android 9+).
- Sur appareil, vérifier le sélecteur commun, la première connexion Google, un compte déjà lié (même joueur et mêmes activités qu’avec Auth0), le refus d’une collision d’e-mail, puis la création, la connexion et le retrait d’une clé. Les changements de clés demandent une authentification datant de moins de cinq minutes (preuve `auth_time` pour Auth0) et le retrait doit laisser au moins une méthode active. Une clé retirée du compte peut rester visible dans le gestionnaire Android ; elle ne permet plus de se connecter.

---

## 6. Dépannage des Erreurs Fréquentes

| Erreur rencontrée | Cause | Solution |
| :--- | :--- | :--- |
| `invalid source release: 21` | Le démon Gradle tourne sur un ancien JDK (ex. JDK 17). | Arrêtez les démons existants (`gradlew.bat --stop`) et vérifiez que `gradle.properties` pointe vers `C:/Program Files/Android/Android Studio/jbr`. |
| `android platform has not been added yet` | La commande Capacitor a été lancée depuis la racine au lieu de `mobile-ionic`. | Exécutez `npx --prefix mobile-ionic cap sync android` ou placez-vous dans `mobile-ionic/`. |
| `JAVA_HOME is set to an invalid directory` | Espace involontaire dans la commande `set JAVA_HOME=... &&`. | Encadrez avec des guillemets : `set "JAVA_HOME=..." && gradlew.bat assembleDebug`. |
## Notifications push Android (FCM)

### Configuration de recette

1. Utiliser un projet Firebase de recette distinct. Y enregistrer l’application Android `io.ionic.starter`, activer l’API Firebase Cloud Messaging et placer le `google-services.json` Android dans `mobile-ionic/android/app/`. Ce fichier est ignoré par Git. Sans lui, un APK debug peut être compilé mais les réglages push affichent la fonction comme indisponible.
2. Sur l’API de recette, appliquer `database/migrations/028_android_push.sql`, `database/migrations/029_push_message_sender.sql` puis `database/migrations/046_apercu_messages_push.sql` (une base neuve lit déjà ce schéma dans `database/init.sql`). Appliquer avant le redémarrage de l'API et du worker des défis collectifs si celui-ci est utilisé.
3. Configurer `FCM_PROJECT_ID` et les Application Default Credentials Firebase côté API. Par exemple, monter le JSON d’un compte de service autorisé à envoyer avec FCM en lecture seule et pointer `GOOGLE_APPLICATION_CREDENTIALS` vers ce chemin **dans** le processus ou le conteneur API. Garder ce fichier privé, hors du dépôt, des journaux, de l’APK et des variables `VITE_*`. N’ajouter `FCM_PROJECT_ID` qu’à l’instance qui doit réellement envoyer ; sans cette variable, l’API ne lance pas l’expédition push.
4. Renseigner `VITE_API_BASE_URL` avec l’API de recette HTTPS, rebâtir et synchroniser : `npm --prefix mobile-ionic run build`, puis `npx cap sync android` depuis `mobile-ionic/`. Générer `:app:assembleDebug` avec JDK 21 et installer l’APK sur un téléphone Android 13+ avec les services Google Play.

### Recette à deux comptes

Utiliser A dans un navigateur et B sur le téléphone. Faire suivre A et B mutuellement. Dans **Paramètres → Notifications**, activer **Messages**, **Défis**, **Défis collectifs** ; Android doit proposer trois canaux distincts.

| Cas | Résultat attendu |
| --- | --- |
| A écrit à B ; B lit déjà cette conversation | Dernière page actualisée, aucune deuxième bannière. |
| B est sur un autre écran, en arrière-plan, écran verrouillé, puis après un retrait normal des récents | Une alerte « Nouveau message », sans nom ni contenu. Le toucher réveille l’app et ouvre le bon échange après restauration de session. |
| B active « Afficher le nom de l’expéditeur » | Notification de style conversation : le nom de A en titre et « T’a envoyé un message. » quand Android montre les détails. Si Android masque le contenu à l’écran verrouillé, le titre public reste « Nouveau message ». Sans l’option suivante, le texte privé n’est jamais envoyé à FCM. |
| B active aussi « Afficher le contenu des messages », puis A envoie trois messages | La notification déverrouillée montre les trois textes, du plus ancien au plus récent, avec leur heure ; un message long est coupé par « … ». Écran verrouillé avec contenu masqué : « Nouveau message » seulement. B lit la conversation, puis A envoie un quatrième message : la notification ne montre plus que celui-ci. Un message supprimé avant l’envoi n’apparaît pas. B coupe le nom de l’expéditeur : la notification revient à « Nouveau message », sans texte, et « Afficher le contenu des messages » se décoche ; rallumer le nom ne le rallume pas. |
| B refuse la permission, puis la rétablit dans les réglages système | Aucune alerte avant accord ; le bouton de l’app ouvre les réglages et l’état est relu au retour. Couper un seul canal ne masque pas les deux autres. |
| B a un défi disponible et ne l’a pas lancé/réussi | Une annonce par jour UTC ; le toucher ouvre Défis. Ouvrir ou rafraîchir la page n’entraîne aucun envoi. Tester aussi avec le quota déjà pris. |
| Ouverture d’un cycle national ou régional | Le national touche les abonnés éligibles, le régional seulement ceux dont le dernier départ GPS est dans la zone. Le toucher ouvre le défi collectif ; s’il a pris fin, il ouvre Défis. |
| B se déconnecte, en ligne puis hors ligne, et A se connecte sur le même appareil | Les alertes de B sont retirées, aucune arrivée tardive de B n’est affichée et une ancienne interaction ne navigue pas sous A. Un deuxième appareil encore inscrit au compte B doit continuer de fonctionner. |

Tester la fermeture normale en retirant l’app des récents ; **Forcer l’arrêt** depuis Android peut suspendre la remise jusqu’à une nouvelle ouverture. Consigner matériel, version Android, APK, compte de recette et cas effectivement passés dans la [checklist alpha](ALPHA_CHECKLIST.md). Le test Docker avec transport simulé ne valide pas les délais FCM ni le comportement des fabricants d’appareils.
