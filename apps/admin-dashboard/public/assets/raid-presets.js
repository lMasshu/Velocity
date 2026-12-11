(function () {
  var buttons = document.querySelectorAll('[data-raid-preset]');
  var latInput = document.getElementById('raid-lat');
  var lonInput = document.getElementById('raid-lon');
  var radiusInput = document.getElementById('raid-radius');

  if (buttons.length && latInput && lonInput) {
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        latInput.value = btn.getAttribute('data-lat') || '';
        lonInput.value = btn.getAttribute('data-lon') || '';
        if (radiusInput && btn.getAttribute('data-radius')) {
          radiusInput.value = btn.getAttribute('data-radius');
        }
      });
    });
  }

  var fileInput = document.getElementById('raid-boss-image');
  var previewWrap = document.getElementById('raid-image-preview-wrap');
  var previewImg = document.getElementById('raid-image-preview');
  var previewMeta = document.getElementById('raid-image-preview-meta');

  if (fileInput && previewWrap && previewImg && previewMeta) {
    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) {
        previewWrap.classList.add('is-hidden');
        previewImg.removeAttribute('src');
        previewMeta.textContent = '';
        return;
      }
      if (file.size > 1024 * 1024) {
        previewWrap.classList.remove('is-hidden');
        previewImg.removeAttribute('src');
        previewMeta.textContent = 'Fichier trop lourd (' + Math.round(file.size / 1024) + ' Ko / max 1024 Ko).';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        if (typeof reader.result === 'string') {
          previewImg.src = reader.result;
          previewMeta.textContent = file.name + ' (' + Math.round(file.size / 1024) + ' Ko)';
          previewWrap.classList.remove('is-hidden');
        }
      };
      reader.readAsDataURL(file);
    });
  }
})();
