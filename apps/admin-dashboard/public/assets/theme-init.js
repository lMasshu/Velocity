(function () {
  var root = document.documentElement;
  var validThemes = { light: true, dark: true };
  var validPalettes = { 'lime-frost': true, 'violet-bloom': true, 'scarlet-snow': true };

  try {
    var savedTheme = localStorage.getItem('sq_admin_theme');
    var theme = savedTheme && validThemes[savedTheme]
      ? savedTheme
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    root.setAttribute('data-theme', theme);

    var savedPalette = localStorage.getItem('sq_admin_palette');
    var palette = savedPalette && validPalettes[savedPalette] ? savedPalette : 'lime-frost';
    root.setAttribute('data-palette', palette);
  } catch (_err) {
    root.setAttribute('data-theme', 'light');
    root.setAttribute('data-palette', 'lime-frost');
  }
})();
