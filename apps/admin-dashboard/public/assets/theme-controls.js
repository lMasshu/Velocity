(function () {
  var root = document.documentElement;
  var themeToggle = document.getElementById('sq-theme-toggle');

  function updateToggleLabel(theme) {
    if (!themeToggle) return;
    themeToggle.textContent = theme === 'dark' ? 'Mode clair' : 'Mode sombre';
    themeToggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }

  var currentTheme = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';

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
