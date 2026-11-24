/* Applique le thème avant l'affichage (évite le flash). Préférence : 'light' | 'dark' | 'auto' */
(function () {
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    function pref() {
        try { return localStorage.getItem('theme') || 'auto'; } catch (e) { return 'auto'; }
    }
    function apply() {
        var p = pref();
        var t = p === 'light' || p === 'dark' ? p : (mq && mq.matches ? 'dark' : 'light');
        document.documentElement.setAttribute('data-theme', t);
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', t === 'dark' ? '#2A262B' : '#FFFFFF');
    }
    apply();
    if (mq && mq.addEventListener) mq.addEventListener('change', apply);
    window.CosyTheme = {
        get: pref,
        set: function (p) {
            try { localStorage.setItem('theme', p); } catch (e) { /* ignore */ }
            apply();
        }
    };
})();
