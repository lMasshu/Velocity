(function () {
  var root = document.documentElement;
  var paletteSelect = document.getElementById('sq-palette-select');
  var themeToggle = document.getElementById('sq-theme-toggle');

  function updateToggleLabel(theme) {
    if (!themeToggle) return;
    themeToggle.textContent = theme === 'dark' ? 'Mode clair' : 'Mode sombre';
    themeToggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }

  var currentTheme = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  var currentPalette = root.getAttribute('data-palette') || 'lime-frost';

  if (paletteSelect) {
    paletteSelect.value = currentPalette;
    paletteSelect.addEventListener('change', function () {
      var next = paletteSelect.value;
      root.setAttribute('data-palette', next);
      try {
        localStorage.setItem('sq_admin_palette', next);
      } catch (_err) {
        // Stockage local désactivé
      }
    });
  }

  updateToggleLabel(currentTheme);
  if (themeToggle) {
    themeToggle.addEventListener('click', function () {
      var active = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      var next = active === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      updateToggleLabel(next);
      try {
        localStorage.setItem('sq_admin_theme', next);
      } catch (_err) {
        // Stockage local désactivé
      }
    });
  }
})();
