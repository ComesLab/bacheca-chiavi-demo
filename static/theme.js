// Applica il tema subito per evitare flash di colori errati
(function () {
    var saved = localStorage.getItem('theme');
    document.documentElement.dataset.theme = saved || 'dark';
})();

document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;

    btn.addEventListener('click', function () {
        var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        localStorage.setItem('theme', next);
    });
});
