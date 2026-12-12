// Applies the stored appearance choice before the stylesheet loads, so the
// page never flashes the wrong theme. Kept tiny and dependency-free; the
// app keeps it in step afterwards (lib/ui/theme.js).
(function () {
  try {
    var theme = localStorage.getItem('classact-theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  } catch (error) {
    // Storage unavailable: follow the system.
  }
})();
