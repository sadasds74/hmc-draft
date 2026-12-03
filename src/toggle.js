document.getElementById('t').addEventListener('click', () => window.hud && window.hud.toggleHud && window.hud.toggleHud());
if (window.hud && window.hud.onToggleState) window.hud.onToggleState((on) => document.body.classList.toggle('on', !!on));
