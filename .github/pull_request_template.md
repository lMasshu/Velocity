## 🎯 Description des modifications
<!-- Résumez clairement ce que cette Pull Request apporte, corrige ou améliore. -->

Fixes #(issue) <!-- Remplacer par le numéro de l'issue associée si existante -->

### Type de changement
- [ ] 🐛 Correction de bug (`fix`)
- [ ] ✨ Nouvelle fonctionnalité (`feat`)
- [ ] ♻️ Refactorisation / Dette technique (`refactor`)
- [ ] 🎨 Style / UI / Retouches graphiques (`style`)
- [ ] 📝 Documentation (`docs`)
- [ ] 🔧 Configuration / CI / Dépendances (`chore`)

---

## 🔍 Périmètre d'impact
- [ ] Application Mobile (`mobile-ionic`)
- [ ] Backend REST API (`apps/api`)
- [ ] Base de données & Migrations (`database`)
- [ ] Infrastructure Docker & Déploiement (`infrastructure`)

---

## ✅ Checklist de validation (CI Locale)
<!-- Avant de soumettre, assurez-vous que toutes ces vérifications passent sans erreur. -->

- [ ] `npm --prefix mobile-ionic run format:check` (Prettier)
- [ ] `npm --prefix mobile-ionic run lint` (ESLint)
- [ ] `npm --prefix mobile-ionic run test.unit -- --run` (Tests Vitest Mobile)
- [ ] `npm --prefix mobile-ionic run build` (Compilation Vite Frontend)
- [ ] `npm --prefix apps/api run test` (Tests Vitest API)
- [ ] `npm --prefix apps/api run build` (Compilation TypeScript Backend)
- [ ] Aucun secret ni fichier `.env` inclus dans la PR
- [ ] Titre de la PR respectant le format Conventional Commits (`type(scope): description`)

---

## 📸 Captures d'écran / Démonstration (Optionnel pour l'UI)
<!-- Glissez des captures ou des GIF si la PR modifie l'interface utilisateur. -->
