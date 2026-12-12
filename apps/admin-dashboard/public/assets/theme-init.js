(function () {
  var root = document.documentElement;
  var validThemes = { light: true, dark: true };

  try {
    localStorage.removeItem('sq_admin_palette');
    var savedTheme = localStorage.getItem('sq_admin_theme');
    var theme = savedTheme && validThemes[savedTheme]
      ? savedTheme
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.setAttribute('data-theme', theme);
  } catch (_err) {
    root.setAttribute('data-theme', 'light');
  }
})();
