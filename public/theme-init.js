// Apply stored theme and glass mode before first paint to avoid a flash.
(function () {
  try {
    var t = localStorage.getItem('orbit:theme');
    if (t) document.documentElement.dataset.theme = t;
    var g = localStorage.getItem('orbit:glass');
    if (g === 'off' || g === 'balanced' || g === 'immersive' || g === 'glass') {
      document.documentElement.dataset.glass = g;
    }
  } catch (e) {}
})();
