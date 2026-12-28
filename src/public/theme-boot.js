// Lu avant les styles et l'interface : le bon thème dès la première image. Voir lib/theme.ts. Thème inconnu : styles/themes/paris-3.css s'applique.
try {
  document.documentElement.dataset.theme = localStorage.getItem('jcs.theme') || 'paris-3'
  document.documentElement.classList.toggle('dark', localStorage.getItem('jcs.theme.scheme') !== 'light')
} catch { /* Pas de mémoire : le thème par défaut. */ }
